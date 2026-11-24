//! Hermes Agent 配置文件读写模块
//!
//! 处理 `~/.hermes/config.yaml` 配置文件的读写操作（YAML 格式）。
//! Hermes 使用累加式供应商管理，所有供应商配置共存于同一配置文件中。
//!
//! ## 配置结构示例
//!
//! ```yaml
//! model:
//!   default: "anthropic/claude-opus-4-8"
//!   provider: "openrouter"
//!   base_url: "https://openrouter.ai/api/v1"
//!
//! agent:
//!   max_turns: 50
//!   reasoning_effort: "high"
//!
//! custom_providers:
//!   - name: openrouter
//!     base_url: https://openrouter.ai/api/v1
//!     api_key: sk-or-...
//!     model: anthropic/claude-opus-4-8
//!     models:
//!       anthropic/claude-opus-4-8:
//!         context_length: 200000
//!
//! mcp_servers:
//!   filesystem:
//!     command: npx
//!     args: ["-y", "@modelcontextprotocol/server-filesystem"]
//! ```

use crate::config::{atomic_write, get_app_config_dir};
use crate::error::AppError;
use crate::settings::{effective_backup_retain_count, get_hermes_override_dir};
use chrono::Local;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};

// ============================================================================
// Path Functions
// ============================================================================

/// 获取 Hermes 配置目录
///
/// 解析顺序对齐 Hermes 自身的 `get_hermes_home()`:
///   1. CCS 设置 `hermes_config_dir`(显式覆盖)
///   2. `HERMES_HOME` 环境变量(trim 后非空;按原样,不展开 `~`,与 Hermes `Path(val)` 一致)
///   3. 平台默认(Windows: `%LOCALAPPDATA%\hermes`,Mac/Linux: `~/.hermes`)
pub fn get_hermes_dir() -> PathBuf {
    if let Some(override_dir) = get_hermes_override_dir() {
        return override_dir;
    }

    if let Some(raw) = std::env::var_os("HERMES_HOME") {
        let value = raw.to_string_lossy();
        let trimmed = value.trim();
        if !trimmed.is_empty() {
            return PathBuf::from(trimmed);
        }
    }

    default_hermes_dir()
}

/// 平台默认 Hermes 目录(Windows):对齐 Hermes `_get_platform_default_hermes_home()`——
/// 读 `LOCALAPPDATA` 环境变量,缺失/空时回退 `~\AppData\Local`,再拼 `hermes`。
#[cfg(target_os = "windows")]
fn default_hermes_dir() -> PathBuf {
    windows_local_hermes_dir(
        std::env::var_os("LOCALAPPDATA").as_deref(),
        &crate::config::get_home_dir(),
    )
}

/// 平台默认 Hermes 目录(Mac/Linux):`~/.hermes`。
#[cfg(not(target_os = "windows"))]
fn default_hermes_dir() -> PathBuf {
    crate::config::get_home_dir().join(".hermes")
}

/// Windows `%LOCALAPPDATA%\hermes` 路径计算(纯函数,便于跨平台单测)。
/// 对齐 Hermes 的 `os.environ.get("LOCALAPPDATA", "").strip()`:trim 后为空
/// (缺失/空/纯空白)则回退 `<home>\AppData\Local\hermes`。
#[cfg(any(target_os = "windows", test))]
fn windows_local_hermes_dir(localappdata: Option<&std::ffi::OsStr>, home: &Path) -> PathBuf {
    localappdata
        .map(|value| value.to_string_lossy().trim().to_string())
        .filter(|value| !value.is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| home.join("AppData").join("Local"))
        .join("hermes")
}

/// 获取 Hermes 配置文件路径
///
/// 返回 `~/.hermes/config.yaml`
pub fn get_hermes_config_path() -> PathBuf {
    get_hermes_dir().join("config.yaml")
}

fn hermes_write_lock() -> &'static Mutex<()> {
    static LOCK: OnceLock<Mutex<()>> = OnceLock::new();
    LOCK.get_or_init(|| Mutex::new(()))
}

// ============================================================================
// Type Definitions
// ============================================================================

/// Hermes 写入结果
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct HermesWriteOutcome {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub backup_path: Option<String>,
}

// ============================================================================
// Core YAML Read Functions
// ============================================================================

/// 读取 Hermes 配置文件为 serde_yaml::Value
///
/// 如果文件不存在，返回空 Mapping
pub fn read_hermes_config() -> Result<serde_yaml::Value, AppError> {
    let path = get_hermes_config_path();
    if !path.exists() {
        return Ok(serde_yaml::Value::Mapping(serde_yaml::Mapping::new()));
    }

    let content = fs::read_to_string(&path).map_err(|e| AppError::io(&path, e))?;
    if content.trim().is_empty() {
        return Ok(serde_yaml::Value::Mapping(serde_yaml::Mapping::new()));
    }

    // Heal duplicate top-level keys left behind by the pre-CRLF-fix append
    // bug (#3633); serde_yaml rejects them outright, which bricked the panel.
    let deduped = deduplicate_top_level_keys(&content);

    serde_yaml::from_str(&deduped)
        .map_err(|e| AppError::Config(format!("Failed to parse Hermes config as YAML: {e}")))
}

/// Remove duplicate top-level YAML sections, keeping the LAST occurrence of
/// each key.
///
/// Keep-last is deliberate, not arbitrary: the duplicates come from section
/// replacement degrading into appends (#3633), so the last block is the
/// newest data — and Hermes itself reads the file with PyYAML, whose
/// duplicate-key semantics are last-wins. Keeping the first occurrence would
/// silently roll the user back to stale config and diverge from what Hermes
/// actually runs with.
fn deduplicate_top_level_keys(raw: &str) -> String {
    use std::collections::HashMap;

    // Pass 1: locate every top-level key line as (key, byte offset).
    let mut sections: Vec<(&str, usize)> = Vec::new();
    let mut offset = 0;
    for line in raw.split('\n') {
        if is_top_level_key_line(line) {
            if let Some(colon_pos) = line.find(':') {
                sections.push((&line[..colon_pos], offset));
            }
        }
        offset += line.len() + 1;
    }

    let mut remaining: HashMap<&str, usize> = HashMap::new();
    for (key, _) in &sections {
        *remaining.entry(key).or_insert(0) += 1;
    }
    if remaining.values().all(|&count| count <= 1) {
        return raw.to_string();
    }

    // Pass 2: re-emit, dropping every section that has a later occurrence of
    // the same key. A section spans from its key line to the next top-level
    // key line (or EOF), matching find_yaml_section_range. Content before the
    // first section (comments, document markers) is always kept.
    let mut result = String::with_capacity(raw.len());
    let head_end = sections
        .first()
        .map(|&(_, start)| start)
        .unwrap_or(raw.len());
    result.push_str(&raw[..head_end]);

    for (i, &(key, start)) in sections.iter().enumerate() {
        let end = sections
            .get(i + 1)
            .map(|&(_, next_start)| next_start)
            .unwrap_or(raw.len());
        let count = remaining.get_mut(key).expect("key collected in pass 1");
        *count -= 1;
        if *count > 0 {
            log::warn!(
                "Hermes config: dropped duplicate top-level section '{key}' (keeping the last occurrence)"
            );
            continue;
        }
        result.push_str(&raw[start..end]);
    }

    result
}

// ============================================================================
// YAML Section-Level Replacement
// ============================================================================

/// Check if a line is a YAML top-level key (mapping key at column 0).
///
/// A top-level key line must:
/// - Start at column 0 (no leading whitespace)
/// - Not be empty or whitespace-only
/// - Not be a comment (starting with `#`)
/// - Not be a sequence item (starting with `-`)
/// - Contain `:` followed by space, tab, newline, or end-of-line
///
/// Lines may carry a trailing `\r` (CRLF files split on `\n`) or `\n`
/// (callers using `split_inclusive`); both count as end-of-line after the
/// colon. Rejecting `\r` here used to make every section lookup miss on
/// CRLF configs, turning section replacement into endless appends (#3633).
fn is_top_level_key_line(line: &str) -> bool {
    if line.is_empty() {
        return false;
    }
    let first_char = line.as_bytes()[0];
    if first_char == b' ' || first_char == b'\t' || first_char == b'#' || first_char == b'-' {
        return false;
    }
    if let Some(colon_pos) = line.find(':') {
        let after_colon = &line[colon_pos + 1..];
        after_colon.is_empty() || after_colon.starts_with([' ', '\t', '\r', '\n'])
    } else {
        false
    }
}

/// Find the byte range of a top-level YAML section.
///
/// A YAML top-level key is a line that starts at column 0 (no leading
/// whitespace), is not a comment, and contains `:` after the key name.
///
/// Returns `(start_byte_inclusive, end_byte_exclusive)` or `None` if not found.
fn find_yaml_section_range(raw: &str, section_key: &str) -> Option<(usize, usize)> {
    let target = format!("{}:", section_key);
    let mut section_start = None;
    let mut offset = 0;

    for line in raw.split('\n') {
        if section_start.is_none() && is_top_level_key_line(line) && line.starts_with(&target) {
            // Verify exact match: after "key:" must be whitespace or EOL
            let after_target = &line[target.len()..];
            if after_target.is_empty()
                || after_target.starts_with(' ')
                || after_target.starts_with('\t')
                || after_target.starts_with('\r')
            {
                section_start = Some(offset);
            }
        } else if section_start.is_some() && is_top_level_key_line(line) {
            // Found the next top-level key — this is the end of our section
            return Some((section_start.unwrap(), offset));
        }
        offset += line.len() + 1; // +1 for the \n
    }

    // Section extends to end of file
    section_start.map(|start| (start, raw.len()))
}

/// Serialize a section key + value into a YAML fragment like:
///
/// ```yaml
/// model:
///   default: "anthropic/claude-opus-4-8"
///   provider: "openrouter"
/// ```
fn serialize_yaml_section(key: &str, value: &serde_yaml::Value) -> Result<String, AppError> {
    let mut section = serde_yaml::Mapping::new();
    section.insert(serde_yaml::Value::String(key.to_string()), value.clone());
    let yaml_str = serde_yaml::to_string(&serde_yaml::Value::Mapping(section))
        .map_err(|e| AppError::Config(format!("Failed to serialize YAML section '{key}': {e}")))?;
    Ok(yaml_str)
}

/// Remove every top-level section with the given key from raw YAML text.
/// Used to clean residual duplicates of a key after replacing its first
/// occurrence; safe values come from the keep-last healed read, so dropping
/// all on-disk copies here loses nothing.
fn remove_all_sections(raw: &str, section_key: &str) -> String {
    let mut result = String::with_capacity(raw.len());
    let mut rest = raw;
    while let Some((start, end)) = find_yaml_section_range(rest, section_key) {
        result.push_str(&rest[..start]);
        rest = &rest[end..];
    }
    result.push_str(rest);
    result
}

/// Replace a YAML section in raw text, or append it if not found.
fn replace_yaml_section(
    raw: &str,
    section_key: &str,
    value: &serde_yaml::Value,
) -> Result<String, AppError> {
    let serialized = serialize_yaml_section(section_key, value)?;

    if let Some((start, end)) = find_yaml_section_range(raw, section_key) {
        let mut result = String::with_capacity(raw.len());
        result.push_str(&raw[..start]);
        result.push_str(&serialized);
        // Drop duplicate sections of this key from the remainder — configs
        // written before the CRLF fix may carry several appended copies.
        let remainder = remove_all_sections(&raw[end..], section_key);
        // Ensure proper separation between sections
        if !serialized.ends_with('\n') && !remainder.is_empty() && !remainder.starts_with('\n') {
            result.push('\n');
        }
        result.push_str(&remainder);
        Ok(result)
    } else {
        // Section not found — append at end
        let mut result = raw.to_string();
        if !result.is_empty() && !result.ends_with('\n') {
            result.push('\n');
        }
        result.push_str(&serialized);
        if !result.ends_with('\n') {
            result.push('\n');
        }
        Ok(result)
    }
}

// ============================================================================
// Backup & Cleanup
// ============================================================================

fn create_hermes_backup(source: &str) -> Result<PathBuf, AppError> {
    let backup_dir = get_app_config_dir().join("backups").join("hermes");
    fs::create_dir_all(&backup_dir).map_err(|e| AppError::io(&backup_dir, e))?;

    let base_id = format!("hermes_{}", Local::now().format("%Y%m%d_%H%M%S"));
    let mut filename = format!("{base_id}.yaml");
    let mut backup_path = backup_dir.join(&filename);
    let mut counter = 1;

    while backup_path.exists() {
        filename = format!("{base_id}_{counter}.yaml");
        backup_path = backup_dir.join(&filename);
        counter += 1;
    }

    atomic_write(&backup_path, source.as_bytes())?;
    cleanup_hermes_backups(&backup_dir)?;
    Ok(backup_path)
}

fn cleanup_hermes_backups(dir: &Path) -> Result<(), AppError> {
    let retain = effective_backup_retain_count();
    let mut entries = fs::read_dir(dir)
        .map_err(|e| AppError::io(dir, e))?
        .filter_map(|entry| entry.ok())
        .filter(|entry| {
            entry
                .path()
                .extension()
                .map(|ext| ext == "yaml" || ext == "yml")
                .unwrap_or(false)
        })
        .collect::<Vec<_>>();

    if entries.len() <= retain {
        return Ok(());
    }

    entries.sort_by_key(|entry| entry.metadata().and_then(|m| m.modified()).ok());
    let remove_count = entries.len().saturating_sub(retain);
    for entry in entries.into_iter().take(remove_count) {
        if let Err(err) = fs::remove_file(entry.path()) {
            log::warn!(
                "Failed to remove old Hermes config backup {}: {err}",
                entry.path().display()
            );
        }
    }

    Ok(())
}

// ============================================================================
// High-level Write Helper
// ============================================================================

/// Write a single top-level YAML section to config.yaml using section-level replacement.
///
/// This preserves comments and unrelated sections while only modifying the
/// target section.
/// Inner write helper — caller must already hold the write lock.
fn write_yaml_section_to_config_locked(
    section_key: &str,
    value: &serde_yaml::Value,
) -> Result<HermesWriteOutcome, AppError> {
    let config_path = get_hermes_config_path();
    let raw = if config_path.exists() {
        fs::read_to_string(&config_path).map_err(|e| AppError::io(&config_path, e))?
    } else {
        String::new()
    };

    let new_raw = replace_yaml_section(&raw, section_key, value)?;

    if new_raw == raw {
        return Ok(HermesWriteOutcome::default());
    }

    let backup_path = if !raw.is_empty() {
        Some(create_hermes_backup(&raw)?)
    } else {
        None
    };

    if let Some(parent) = config_path.parent() {
        fs::create_dir_all(parent).map_err(|e| AppError::io(parent, e))?;
    }

    atomic_write(&config_path, new_raw.as_bytes())?;

    log::debug!(
        "Hermes config section '{}' written to {:?}",
        section_key,
        config_path
    );
    Ok(HermesWriteOutcome {
        backup_path: backup_path.map(|p| p.display().to_string()),
    })
}

pub fn get_mcp_servers_yaml() -> Result<serde_yaml::Mapping, AppError> {
    let config = read_hermes_config()?;
    Ok(config
        .get("mcp_servers")
        .and_then(|v| v.as_mapping())
        .cloned()
        .unwrap_or_default())
}

/// Atomically read-modify-write the `mcp_servers` section under the write lock.
///
/// Prevents TOCTOU races when multiple sync operations run concurrently.
pub fn update_mcp_servers_yaml<F>(updater: F) -> Result<(), AppError>
where
    F: FnOnce(&mut serde_yaml::Mapping) -> Result<(), AppError>,
{
    let _guard = hermes_write_lock().lock()?;
    let config = read_hermes_config()?;
    let mut servers = config
        .get("mcp_servers")
        .and_then(|v| v.as_mapping())
        .cloned()
        .unwrap_or_default();
    updater(&mut servers)?;
    let value = serde_yaml::Value::Mapping(servers);
    write_yaml_section_to_config_locked("mcp_servers", &value)?;
    Ok(())
}

// ============================================================================
// YAML ↔ JSON Conversion Helpers
// ============================================================================

/// Convert a `serde_yaml::Value` to a `serde_json::Value`.
pub(crate) fn yaml_to_json(yaml: &serde_yaml::Value) -> Result<serde_json::Value, AppError> {
    // Serialize YAML value to string, then parse as JSON value.
    // This handles all type mappings correctly.
    let yaml_str = serde_yaml::to_string(yaml)
        .map_err(|e| AppError::Config(format!("Failed to serialize YAML value: {e}")))?;
    serde_yaml::from_str::<serde_json::Value>(&yaml_str)
        .map_err(|e| AppError::Config(format!("Failed to convert YAML to JSON: {e}")))
}

/// Convert a `serde_json::Value` to a `serde_yaml::Value`.
pub(crate) fn json_to_yaml(json: &serde_json::Value) -> Result<serde_yaml::Value, AppError> {
    let json_str = serde_json::to_string(json)
        .map_err(|e| AppError::Config(format!("Failed to serialize JSON value: {e}")))?;
    serde_yaml::from_str(&json_str)
        .map_err(|e| AppError::Config(format!("Failed to convert JSON to YAML: {e}")))
}

// ============================================================================

#[cfg(test)]
mod tests {
    use super::*;
    use serial_test::serial;
    use std::sync::{Mutex, OnceLock};

    fn test_guard() -> std::sync::MutexGuard<'static, ()> {
        static LOCK: OnceLock<Mutex<()>> = OnceLock::new();
        LOCK.get_or_init(|| Mutex::new(()))
            .lock()
            .unwrap_or_else(|err| err.into_inner())
    }

    /// Run a test with an isolated temp home directory.
    ///
    /// Saves and restores `MSKILLS_TEST_HOME` to avoid interfering with
    /// parallel tests in other modules.
    fn with_test_home<T>(test_fn: impl FnOnce() -> T) -> T {
        let _guard = test_guard();
        let tmp = tempfile::tempdir().unwrap();
        let old_test_home = std::env::var_os("MSKILLS_TEST_HOME");
        std::env::set_var("MSKILLS_TEST_HOME", tmp.path());
        // Neutralize the env vars get_hermes_dir() consults, so an ambient
        // HERMES_HOME / LOCALAPPDATA (e.g. set by a Hermes install) can't make
        // tests escape the temp home. Restored below.
        let old_hermes_home = std::env::var_os("HERMES_HOME");
        let old_local_appdata = std::env::var_os("LOCALAPPDATA");
        std::env::remove_var("HERMES_HOME");
        std::env::remove_var("LOCALAPPDATA");
        let result = test_fn();
        match old_local_appdata {
            Some(value) => std::env::set_var("LOCALAPPDATA", value),
            None => std::env::remove_var("LOCALAPPDATA"),
        }
        match old_hermes_home {
            Some(value) => std::env::set_var("HERMES_HOME", value),
            None => std::env::remove_var("HERMES_HOME"),
        }
        match old_test_home {
            Some(value) => std::env::set_var("MSKILLS_TEST_HOME", value),
            None => std::env::remove_var("MSKILLS_TEST_HOME"),
        }
        result
    }

    #[test]
    fn find_section_in_multi_section_yaml() {
        let yaml = "\
model:
  default: gpt-4
  provider: openai
agent:
  max_turns: 10
custom_providers:
  - name: foo
";
        let (start, end) = find_yaml_section_range(yaml, "agent").unwrap();
        let section = &yaml[start..end];
        assert!(section.starts_with("agent:"));
        assert!(section.contains("max_turns"));
        assert!(!section.contains("custom_providers"));
    }

    #[test]
    fn find_section_at_end_of_file() {
        let yaml = "\
model:
  default: gpt-4
agent:
  max_turns: 10
";
        let (start, end) = find_yaml_section_range(yaml, "agent").unwrap();
        let section = &yaml[start..end];
        assert!(section.starts_with("agent:"));
        assert!(section.contains("max_turns"));
        assert_eq!(end, yaml.len());
    }

    #[test]
    fn find_section_not_found() {
        let yaml = "\
model:
  default: gpt-4
";
        assert!(find_yaml_section_range(yaml, "agent").is_none());
    }

    #[test]
    fn find_section_with_comments_between() {
        let yaml = "\
model:
  default: gpt-4

# This is a comment
  # indented comment

agent:
  max_turns: 10
";
        // model section should span from start to "agent:"
        let (start, end) = find_yaml_section_range(yaml, "model").unwrap();
        let section = &yaml[start..end];
        assert!(section.starts_with("model:"));
        // Comments and blank lines between sections are included in the prior section
        assert!(section.contains("# This is a comment"));
    }

    #[test]
    fn find_section_with_empty_lines() {
        let yaml = "\
model:
  default: gpt-4

agent:
  max_turns: 10
";
        let (start, end) = find_yaml_section_range(yaml, "model").unwrap();
        let section = &yaml[start..end];
        assert!(section.starts_with("model:"));
        // Empty lines don't terminate a section
        assert!(section.contains('\n'));
    }

    #[test]
    fn find_section_does_not_match_substring_key() {
        let yaml = "\
model_extra:
  foo: bar
model:
  default: gpt-4
";
        let (start, _end) = find_yaml_section_range(yaml, "model").unwrap();
        let section = &yaml[start..];
        // Should match "model:", not "model_extra:"
        assert!(section.starts_with("model:"));
        assert!(!section.starts_with("model_extra:"));
    }

    #[test]
    fn find_section_handles_crlf() {
        // Regression for #3633: CRLF line endings must not hide sections.
        let yaml = "model:\r\n  default: gpt-4\r\nagent:\r\n  max_turns: 10\r\n";
        let (start, end) = find_yaml_section_range(yaml, "model").unwrap();
        let section = &yaml[start..end];
        assert!(section.starts_with("model:"));
        assert!(section.contains("default: gpt-4"));
        assert!(!section.contains("agent:"));
    }

    // ---- deduplicate_top_level_keys tests ----

    #[test]
    fn dedup_keeps_last_occurrence() {
        // Duplicates come from replace-degraded-to-append, so the last block
        // is the newest data and must win (PyYAML last-wins, like Hermes).
        let yaml = "\
model:
  default: gpt-4
agent:
  max_turns: 10
model:
  default: claude-opus-4-8
";
        let result = deduplicate_top_level_keys(yaml);
        assert_eq!(
            result.lines().filter(|l| *l == "model:").count(),
            1,
            "duplicate model: section was not removed"
        );
        assert!(result.contains("claude-opus-4-8"));
        assert!(!result.contains("gpt-4"));
        assert!(result.contains("max_turns"));
    }

    #[test]
    fn dedup_handles_crlf() {
        let yaml = "model:\r\n  default: gpt-4\r\nagent:\r\n  max_turns: 10\r\nmodel:\r\n  default: claude\r\n";
        let result = deduplicate_top_level_keys(yaml);
        assert_eq!(result.lines().filter(|l| l.trim() == "model:").count(), 1);
        assert!(result.contains("default: claude"));
        assert!(!result.contains("gpt-4"));
    }

    #[test]
    fn dedup_is_identity_without_duplicates() {
        let yaml = "\
# Hermes config
model:
  default: gpt-4

agent:
  max_turns: 10
";
        assert_eq!(deduplicate_top_level_keys(yaml), yaml);
    }

    #[test]
    fn dedup_result_parses_with_last_value() {
        // End-to-end: a config that serde_yaml rejects today must parse after
        // healing, and expose the newest (last) value.
        let yaml = "\
custom_providers:
  - name: old-provider
model:
  default: gpt-4
custom_providers:
  - name: old-provider
  - name: new-provider
";
        let healed = deduplicate_top_level_keys(yaml);
        let value: serde_yaml::Value = serde_yaml::from_str(&healed).unwrap();
        let providers = value
            .get("custom_providers")
            .unwrap()
            .as_sequence()
            .unwrap();
        assert_eq!(providers.len(), 2);
        assert_eq!(
            providers[1].get("name").unwrap().as_str().unwrap(),
            "new-provider"
        );
    }

    // ---- remove_all_sections tests ----

    #[test]
    fn remove_all_sections_strips_every_occurrence() {
        let yaml = "\
model:
  default: gpt-4
agent:
  max_turns: 10
model:
  default: claude
model:
  default: gemini
";
        let result = remove_all_sections(yaml, "model");
        assert!(!result.contains("model:"));
        assert!(result.contains("agent:"));
        assert!(result.contains("max_turns"));
    }

    // ---- replace_yaml_section tests ----

    #[test]
    fn replace_existing_section() {
        let yaml = "\
model:
  default: gpt-4
  provider: openai
agent:
  max_turns: 10
";
        let new_model = serde_yaml::Value::Mapping({
            let mut m = serde_yaml::Mapping::new();
            m.insert(
                serde_yaml::Value::String("default".to_string()),
                serde_yaml::Value::String("claude-opus-4-8".to_string()),
            );
            m.insert(
                serde_yaml::Value::String("provider".to_string()),
                serde_yaml::Value::String("anthropic".to_string()),
            );
            m
        });

        let result = replace_yaml_section(yaml, "model", &new_model).unwrap();
        // The result should still contain the agent section
        assert!(result.contains("agent:"));
        assert!(result.contains("max_turns"));
        // And the model section should be updated
        assert!(result.contains("claude-opus-4-8"));
        assert!(result.contains("anthropic"));
        assert!(!result.contains("gpt-4"));
        assert!(!result.contains("openai"));
    }

    #[test]
    fn replace_section_in_crlf_config_replaces_in_place() {
        // Regression for #3633: on CRLF configs every "replace" used to
        // degrade into an append, piling up duplicate sections.
        let yaml = "model:\r\n  default: gpt-4\r\nagent:\r\n  max_turns: 10\r\n";
        let new_model = serde_yaml::Value::Mapping({
            let mut m = serde_yaml::Mapping::new();
            m.insert(
                serde_yaml::Value::String("default".to_string()),
                serde_yaml::Value::String("claude-opus-4-8".to_string()),
            );
            m
        });

        let result = replace_yaml_section(yaml, "model", &new_model).unwrap();
        assert_eq!(
            result.lines().filter(|l| l.trim() == "model:").count(),
            1,
            "model: must be replaced in place, not appended"
        );
        assert!(result.contains("claude-opus-4-8"));
        assert!(!result.contains("gpt-4"));
        assert!(result.contains("max_turns"));
    }

    #[test]
    fn replace_section_removes_residual_duplicates() {
        // A config already broken by the append bug: replacing the section
        // must also clean the stale duplicate copies after it.
        let yaml = "\
model:
  default: gpt-4
agent:
  max_turns: 10
model:
  default: stale-copy
";
        let new_model = serde_yaml::Value::Mapping({
            let mut m = serde_yaml::Mapping::new();
            m.insert(
                serde_yaml::Value::String("default".to_string()),
                serde_yaml::Value::String("claude-opus-4-8".to_string()),
            );
            m
        });

        let result = replace_yaml_section(yaml, "model", &new_model).unwrap();
        assert_eq!(result.lines().filter(|l| *l == "model:").count(), 1);
        assert!(result.contains("claude-opus-4-8"));
        assert!(!result.contains("stale-copy"));
        assert!(result.contains("agent:"));
        // The healed output must be valid YAML again
        let parsed: Result<serde_yaml::Value, _> = serde_yaml::from_str(&result);
        assert!(parsed.is_ok());
    }

    #[test]
    fn append_new_section() {
        let yaml = "\
model:
  default: gpt-4
";
        let new_agent = serde_yaml::Value::Mapping({
            let mut m = serde_yaml::Mapping::new();
            m.insert(
                serde_yaml::Value::String("max_turns".to_string()),
                serde_yaml::Value::Number(serde_yaml::Number::from(50)),
            );
            m
        });

        let result = replace_yaml_section(yaml, "agent", &new_agent).unwrap();
        assert!(result.contains("model:"));
        assert!(result.contains("gpt-4"));
        assert!(result.contains("agent:"));
        assert!(result.contains("max_turns: 50"));
    }

    #[test]
    fn replace_section_in_empty_file() {
        let yaml = "";
        let new_model = serde_yaml::Value::Mapping({
            let mut m = serde_yaml::Mapping::new();
            m.insert(
                serde_yaml::Value::String("default".to_string()),
                serde_yaml::Value::String("gpt-4".to_string()),
            );
            m
        });

        let result = replace_yaml_section(yaml, "model", &new_model).unwrap();
        assert!(result.contains("model:"));
        assert!(result.contains("gpt-4"));
        assert!(result.ends_with('\n'));
    }

    // ---- Provider CRUD via mock config ----
    // ---- yaml_to_json / json_to_yaml ----

    #[test]
    fn yaml_json_conversion_roundtrip() {
        let json = serde_json::json!({
            "name": "test",
            "count": 42,
            "nested": {
                "flag": true
            }
        });
        let yaml = json_to_yaml(&json).unwrap();
        let back = yaml_to_json(&yaml).unwrap();
        assert_eq!(json, back);
    }

    // ---- get_hermes_dir resolution (platform default + HERMES_HOME) ----

    #[test]
    #[serial]
    fn hermes_home_env_takes_precedence_over_platform_default() {
        with_test_home(|| {
            // Clear any settings override so resolution reaches the HERMES_HOME branch.
            let mut s = crate::settings::get_settings();
            s.hermes_config_dir = None;
            crate::settings::update_settings(s).unwrap();

            let old = std::env::var_os("HERMES_HOME");
            let custom = std::env::temp_dir().join("ccs-hermes-home-precedence");
            std::env::set_var("HERMES_HOME", &custom);

            let dir = get_hermes_dir();

            match old {
                Some(v) => std::env::set_var("HERMES_HOME", v),
                None => std::env::remove_var("HERMES_HOME"),
            }

            assert_eq!(
                dir, custom,
                "HERMES_HOME should take precedence over the platform default, got {dir:?}"
            );
        });
    }

    #[test]
    #[serial]
    fn settings_override_takes_precedence_over_hermes_home() {
        with_test_home(|| {
            let custom = tempfile::tempdir().unwrap();
            let custom_path = custom.path().to_path_buf();

            let mut s = crate::settings::get_settings();
            s.hermes_config_dir = Some(custom_path.to_string_lossy().to_string());
            crate::settings::update_settings(s).unwrap();

            let old = std::env::var_os("HERMES_HOME");
            std::env::set_var("HERMES_HOME", "/tmp/should-be-ignored");

            let dir = get_hermes_dir();

            match old {
                Some(v) => std::env::set_var("HERMES_HOME", v),
                None => std::env::remove_var("HERMES_HOME"),
            }
            let mut s = crate::settings::get_settings();
            s.hermes_config_dir = None;
            crate::settings::update_settings(s).unwrap();

            assert_eq!(
                dir, custom_path,
                "settings override should win over HERMES_HOME, got {dir:?}"
            );
        });
    }

    #[test]
    #[serial]
    fn blank_hermes_home_falls_through_to_platform_default() {
        with_test_home(|| {
            let mut s = crate::settings::get_settings();
            s.hermes_config_dir = None;
            crate::settings::update_settings(s).unwrap();

            let old = std::env::var_os("HERMES_HOME");
            std::env::set_var("HERMES_HOME", "   ");

            let dir = get_hermes_dir();

            match old {
                Some(v) => std::env::set_var("HERMES_HOME", v),
                None => std::env::remove_var("HERMES_HOME"),
            }

            // Blank HERMES_HOME is ignored (matches Hermes' `.strip()` non-empty check),
            // so resolution must reach the platform default, never the literal blank path.
            assert_ne!(dir, PathBuf::from("   "));
            assert_eq!(dir, default_hermes_dir());
        });
    }

    #[test]
    #[serial]
    fn default_hermes_dir_without_override_is_platform_correct() {
        with_test_home(|| {
            let mut s = crate::settings::get_settings();
            s.hermes_config_dir = None;
            crate::settings::update_settings(s).unwrap();

            let old = std::env::var_os("HERMES_HOME");
            std::env::remove_var("HERMES_HOME");

            let dir = get_hermes_dir();

            if let Some(v) = old {
                std::env::set_var("HERMES_HOME", v);
            }

            #[cfg(target_os = "windows")]
            assert!(
                dir.ends_with("hermes") && dir.to_string_lossy().to_lowercase().contains("local"),
                "Windows default should be %LOCALAPPDATA%\\hermes, got {dir:?}"
            );
            #[cfg(not(target_os = "windows"))]
            assert!(
                dir.ends_with(".hermes"),
                "Unix default should be ~/.hermes, got {dir:?}"
            );
        });
    }

    #[test]
    fn windows_local_hermes_dir_uses_localappdata_when_set() {
        let local = std::ffi::OsString::from("C:\\Users\\tester\\AppData\\Local");
        let home = Path::new("C:\\Users\\tester");
        // Uses LOCALAPPDATA (ignoring home) and appends `hermes`. Build the expected
        // path with `join` so the separator matches the host OS.
        assert_eq!(
            windows_local_hermes_dir(Some(local.as_os_str()), home),
            PathBuf::from(&local).join("hermes"),
        );
    }

    #[test]
    fn windows_local_hermes_dir_falls_back_to_home_when_localappdata_missing_or_empty() {
        let home = Path::new("C:\\Users\\tester");
        let expected = home.join("AppData").join("Local").join("hermes");
        assert_eq!(windows_local_hermes_dir(None, home), expected);
        let empty = std::ffi::OsString::from("");
        assert_eq!(
            windows_local_hermes_dir(Some(empty.as_os_str()), home),
            expected,
        );
    }

    #[test]
    fn windows_local_hermes_dir_trims_localappdata() {
        // Mirror Hermes' `os.environ.get("LOCALAPPDATA", "").strip()`.
        let home = Path::new("C:\\Users\\tester");
        // Whitespace-only -> treated as unset, fall back to <home>\AppData\Local.
        let blank = std::ffi::OsString::from("   ");
        assert_eq!(
            windows_local_hermes_dir(Some(blank.as_os_str()), home),
            home.join("AppData").join("Local").join("hermes"),
        );
        // Padded value -> trimmed before use.
        let padded = std::ffi::OsString::from("  C:\\Custom\\Local  ");
        assert_eq!(
            windows_local_hermes_dir(Some(padded.as_os_str()), home),
            PathBuf::from("C:\\Custom\\Local").join("hermes"),
        );
    }

    #[test]
    #[serial]
    fn with_test_home_neutralizes_hermes_env_vars() {
        // An ambient HERMES_HOME / LOCALAPPDATA (e.g. set by a Hermes install)
        // must not leak into the test home — otherwise other tests in this
        // module would read/write a real Hermes config via get_hermes_config_path().
        let saved_hh = std::env::var_os("HERMES_HOME");
        let saved_la = std::env::var_os("LOCALAPPDATA");
        std::env::set_var("HERMES_HOME", "/ambient/hermes-home");
        std::env::set_var("LOCALAPPDATA", "/ambient/local-appdata");

        let inside = with_test_home(|| {
            (
                std::env::var_os("HERMES_HOME"),
                std::env::var_os("LOCALAPPDATA"),
            )
        });

        match saved_hh {
            Some(v) => std::env::set_var("HERMES_HOME", v),
            None => std::env::remove_var("HERMES_HOME"),
        }
        match saved_la {
            Some(v) => std::env::set_var("LOCALAPPDATA", v),
            None => std::env::remove_var("LOCALAPPDATA"),
        }

        assert_eq!(
            inside.0, None,
            "with_test_home must clear ambient HERMES_HOME"
        );
        assert_eq!(
            inside.1, None,
            "with_test_home must clear ambient LOCALAPPDATA"
        );
    }
}
