//! Local Skill usage evidence. These cursors never share Token accounting state.
use crate::database::Database;
use chrono::DateTime;
use regex::Regex;
use rusqlite::params;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::fs::{self, File};
use std::io::{BufRead, BufReader, Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant, SystemTime};

#[derive(Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanStatus {
    pub scanning: bool,
    pub completed: bool,
    pub files_scanned: usize,
    pub files_total: usize,
    pub error: Option<String>,
}

#[derive(Default)]
struct ScanState {
    status: ScanStatus,
    started: Option<Instant>,
}

fn scan_state() -> &'static Arc<Mutex<ScanState>> {
    static STATE: OnceLock<Arc<Mutex<ScanState>>> = OnceLock::new();
    STATE.get_or_init(Default::default)
}

pub fn request_scan(db: Arc<Database>) -> Result<(), String> {
    let mut state = scan_state().lock().map_err(|e| e.to_string())?;
    if state.status.scanning
        || state
            .started
            .is_some_and(|at| at.elapsed() < Duration::from_secs(30))
    {
        return Ok(());
    }
    state.started = Some(Instant::now());
    state.status.scanning = true;
    state.status.completed = false;
    state.status.error = None;
    state.status.files_scanned = 0;
    drop(state);
    tauri::async_runtime::spawn(async move {
        let result = tauri::async_runtime::spawn_blocking(move || {
            let mut roots = vec![(
                "claude",
                crate::config::get_claude_config_dir().join("projects"),
            )];
            roots.extend(
                crate::session_manager::providers::codex::session_roots()
                    .into_iter()
                    .map(|path| ("codex", path)),
            );
            let mut files = Vec::new();
            let mut failed = 0;
            for (app, root) in roots {
                match root.try_exists() {
                    Ok(true) => collect_files(app, &root, &mut files, &mut failed),
                    Ok(false) => {}
                    Err(_) => failed += 1,
                }
            }
            collect_antigravity_transcripts(&mut files);
            if let Ok(mut state) = scan_state().lock() {
                state.status.files_total = files.len();
            }
            let hook_plugins = plugin_catalog(&[(
                "claude",
                crate::config::get_claude_config_dir().join("plugins/cache"),
            )])
            .hook_plugins;
            let known_skills = collect_known_skills(&db);
            for (index, (app, path)) in files.iter().enumerate() {
                if let Err(error) =
                    sync_file_with_skills(&db, app, path, &hook_plugins, &known_skills)
                {
                    log::warn!("[SKILL-USAGE] {}: {error}", path.display());
                    failed += 1;
                }
                if let Ok(mut state) = scan_state().lock() {
                    state.status.files_scanned = index + 1;
                }
            }
            if failed == 0 {
                Ok(())
            } else {
                Err(format!("{failed} files could not be fully scanned"))
            }
        })
        .await;
        if let Ok(mut state) = scan_state().lock() {
            state.status.scanning = false;
            let error = result
                .map_err(|e| e.to_string())
                .and_then(|result| result)
                .err();
            state.status.completed = error.is_none();
            state.status.error = error;
        }
    });
    Ok(())
}

fn collect_files(
    app: &'static str,
    root: &Path,
    files: &mut Vec<(&'static str, PathBuf)>,
    failed: &mut usize,
) {
    let entries = match fs::read_dir(root) {
        Ok(entries) => entries,
        Err(_) => {
            *failed += 1;
            return;
        }
    };
    for entry in entries {
        let Ok(entry) = entry else {
            *failed += 1;
            continue;
        };
        match entry.file_type() {
            Ok(kind) if kind.is_dir() => collect_files(app, &entry.path(), files, failed),
            Ok(kind)
                if kind.is_file() && entry.path().extension().is_some_and(|ext| ext == "jsonl") =>
            {
                files.push((app, entry.path()))
            }
            Err(_) => *failed += 1,
            _ => {}
        }
    }
}

fn collect_antigravity_transcripts(files: &mut Vec<(&'static str, PathBuf)>) {
    for brain_dir in crate::antigravity_config::all_brain_dirs() {
        let Ok(entries) = fs::read_dir(&brain_dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let conv_dir = entry.path();
            if !conv_dir.is_dir() {
                continue;
            }
            if conv_dir
                .file_name()
                .and_then(|n| n.to_str())
                .is_some_and(|s| s.starts_with('.'))
            {
                continue;
            }
            let transcript = conv_dir
                .join(".system_generated")
                .join("logs")
                .join("transcript.jsonl");
            if transcript.is_file() {
                files.push(("antigravity", transcript));
            }
        }
    }
}

const SESSION_HOOK: &str = "session_hook";
/// One session start writes a row per hook of a plugin, a few seconds apart.
const HOOK_LOAD_WINDOW_SECS: i64 = 60;
const ANTIGRAVITY_PARSER_VERSION: u32 = 2;

#[derive(Default, Serialize, Deserialize)]
struct Context {
    session: String,
    turn: String,
    fork_at: Option<i64>,
    #[serde(default)]
    pending_slash: Option<(String, i64, String)>,
    #[serde(default)]
    last_tokens: Option<(u64, u64, u64)>,
    #[serde(default)]
    parser_version: u32,
}

#[derive(Debug)]
struct Event {
    id: String,
    dedup: String,
    skill: String,
    app: String,
    session: String,
    turn: String,
    at: i64,
    source: &'static str,
    evidence: &'static str,
    input_tokens: u64,
    output_tokens: u64,
    cache_read_tokens: u64,
}

fn timestamp(value: &Value) -> Option<i64> {
    value
        .as_str()
        .and_then(|s| DateTime::parse_from_rfc3339(s).ok())
        .map(|at| at.timestamp())
}

/// Heuristic token estimator for markdown/plain text (CJK ~0.67 tokens/char, English ~0.25 tokens/char).
pub fn estimate_text_tokens(text: &str) -> usize {
    let mut cjk_count = 0;
    let mut other_count = 0;
    for c in text.chars() {
        if ('\u{4e00}'..='\u{9fff}').contains(&c)
            || ('\u{3040}'..='\u{30ff}').contains(&c)
            || ('\u{ac00}'..='\u{d7af}').contains(&c)
        {
            cjk_count += 1;
        } else {
            other_count += 1;
        }
    }
    let tokens = (cjk_count * 2 / 3) + (other_count / 4);
    tokens.max(if text.trim().is_empty() { 0 } else { 1 })
}

/// Keeps the `plugin:` namespace so plugin Skills stay apart from same-named managed Skills.
fn name(value: &str) -> Option<String> {
    let value = value.trim().trim_start_matches('/');
    (value.split(':').all(|part| {
        !part.is_empty()
            && part
                .chars()
                .all(|c| c.is_alphanumeric() || "-_.".contains(c))
    }))
    .then(|| value.to_string())
}

fn skill_path(path: &str) -> Option<String> {
    let path = Path::new(path);
    (path.file_name()?.to_str()? == "SKILL.md").then_some(())?;
    let parts: Vec<_> = path.iter().filter_map(|part| part.to_str()).collect();
    // .../plugins/cache/<marketplace>/<plugin>/<version>/skills/<skill>/SKILL.md
    if let Some(at) = parts
        .windows(2)
        .rposition(|pair| pair == ["plugins", "cache"])
    {
        if parts.len() == at + 8 && parts[at + 5] == "skills" {
            return name(&format!("{}:{}", parts[at + 3], parts[at + 6]));
        }
    }
    // .../plugins/<plugin>/skills/<skill>/SKILL.md (e.g. Antigravity plugin layout)
    if let Some(at) = parts.iter().rposition(|&p| p == "plugins") {
        if parts.len() == at + 5 && parts.get(at + 2) == Some(&"skills") {
            if let (Some(plugin), Some(skill)) = (parts.get(at + 1), parts.get(at + 3)) {
                return name(&format!("{plugin}:{skill}"));
            }
        }
    }
    name(path.parent()?.file_name()?.to_str()?)
}

/// Plugins and the Skills they ship, keyed by `plugin` and `plugin:skill`, with descriptions.
#[derive(Default)]
struct PluginCatalog {
    plugins: BTreeMap<String, String>,
    skills: BTreeMap<String, String>,
    sources: BTreeMap<String, BTreeSet<PluginSource>>,
    /// SessionStart hook log label to plugin; `None` when several plugins share the label.
    hook_plugins: HashMap<String, Option<String>>,
    doc_tokens: BTreeMap<String, usize>,
}

/// Where a plugin is installed: the agent, the marketplace it came from, and what it ships.
#[derive(Serialize, PartialEq, Eq, PartialOrd, Ord, Debug)]
#[serde(rename_all = "camelCase")]
struct PluginSource {
    app: String,
    marketplace: String,
    version: String,
    commands: usize,
}

/// Skills shipped by installed Claude/Codex plugins, as `plugin:skill`.
fn plugin_catalog(cache_roots: &[(&str, PathBuf)]) -> PluginCatalog {
    let children = |dir: &Path| -> Vec<PathBuf> {
        let mut paths: Vec<_> = fs::read_dir(dir)
            .into_iter()
            .flatten()
            .flatten()
            .map(|entry| entry.path())
            .filter(|path| path.is_dir())
            .collect();
        // shortcut: the last version by name wins for descriptions; 5.10 sorts before 5.9.
        paths.sort();
        paths
    };
    let mut catalog = PluginCatalog::default();
    for (app, root) in cache_roots {
        if *app == "antigravity" {
            add_antigravity_plugins(root, &mut catalog);
            continue;
        }
        for marketplace in children(root) {
            let Some(marketplace_name) = marketplace.file_name().and_then(|n| n.to_str()) else {
                continue;
            };
            // OpenAI's own marketplaces ship Codex built-ins; temp_git_* are leftovers of installs.
            if marketplace_name.starts_with("openai-") || marketplace_name.starts_with("temp_git_")
            {
                continue;
            }
            for plugin in children(&marketplace) {
                let Some(plugin_name) = plugin.file_name().and_then(|n| n.to_str()) else {
                    continue;
                };
                for version in children(&plugin) {
                    let mut has_skills = false;
                    for skill in children(&version.join("skills")) {
                        let skill_md = skill.join("SKILL.md");
                        if !skill_md.is_file() {
                            continue;
                        }
                        let Some(key) = skill
                            .file_name()
                            .and_then(|n| n.to_str())
                            .and_then(|n| name(&format!("{plugin_name}:{n}")))
                        else {
                            continue;
                        };
                        let description =
                            crate::services::skill::SkillService::parse_skill_metadata_static(
                                &skill_md,
                            )
                            .ok()
                            .and_then(|meta| meta.description)
                            .unwrap_or_default();
                        if let Ok(content) = fs::read_to_string(&skill_md) {
                            catalog
                                .doc_tokens
                                .insert(key.clone(), estimate_text_tokens(&content));
                        }
                        catalog.skills.insert(key, description.trim().to_string());
                        has_skills = true;
                    }
                    if has_skills {
                        let description = [".claude-plugin", ".codex-plugin"]
                            .iter()
                            .find_map(|dir| {
                                let text =
                                    fs::read_to_string(version.join(dir).join("plugin.json"))
                                        .ok()?;
                                serde_json::from_str::<Value>(&text).ok()?["description"]
                                    .as_str()
                                    .map(str::to_string)
                            })
                            .unwrap_or_default();
                        catalog.plugins.insert(plugin_name.to_string(), description);
                        add_hook_labels(&version, plugin_name, &mut catalog.hook_plugins);
                        let commands = fs::read_dir(version.join("commands"))
                            .into_iter()
                            .flatten()
                            .flatten()
                            .filter(|entry| entry.path().extension().is_some_and(|ext| ext == "md"))
                            .count();
                        let sources = catalog.sources.entry(plugin_name.to_string()).or_default();
                        // Versions are visited in order, so the later one replaces older caches.
                        sources.retain(|source| {
                            source.app != *app || source.marketplace != marketplace_name
                        });
                        sources.insert(PluginSource {
                            app: app.to_string(),
                            marketplace: marketplace_name.to_string(),
                            version: version
                                .file_name()
                                .and_then(|n| n.to_str())
                                .unwrap_or_default()
                                .to_string(),
                            commands,
                        });
                    }
                }
            }
        }
    }
    catalog
}

fn add_antigravity_plugins(plugins_dir: &Path, catalog: &mut PluginCatalog) {
    let Ok(entries) = fs::read_dir(plugins_dir) else {
        return;
    };
    for entry in entries.flatten() {
        let plugin_path = entry.path();
        if !plugin_path.is_dir() {
            continue;
        }
        let Some(plugin_name) = plugin_path.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        let mut has_skills = false;
        let skills_dir = plugin_path.join("skills");
        if let Ok(skills) = fs::read_dir(&skills_dir) {
            for skill in skills.flatten() {
                let skill_md = skill.path().join("SKILL.md");
                if !skill_md.is_file() {
                    continue;
                }
                let Some(key) = skill
                    .file_name()
                    .to_str()
                    .and_then(|n| name(&format!("{plugin_name}:{n}")))
                else {
                    continue;
                };
                let description =
                    crate::services::skill::SkillService::parse_skill_metadata_static(&skill_md)
                        .ok()
                        .and_then(|meta| meta.description)
                        .unwrap_or_default();
                if let Ok(content) = fs::read_to_string(&skill_md) {
                    catalog
                        .doc_tokens
                        .insert(key.clone(), estimate_text_tokens(&content));
                }
                catalog.skills.insert(key, description.trim().to_string());
                has_skills = true;
            }
        }
        if has_skills {
            let plugin_json_val = fs::read_to_string(plugin_path.join("plugin.json"))
                .ok()
                .and_then(|text| serde_json::from_str::<Value>(&text).ok());
            let description = plugin_json_val
                .as_ref()
                .and_then(|val| val.get("description").and_then(Value::as_str))
                .unwrap_or_default()
                .to_string();
            catalog.plugins.insert(plugin_name.to_string(), description);
            let version = plugin_json_val
                .as_ref()
                .and_then(|val| val.get("version").and_then(Value::as_str))
                .unwrap_or_default()
                .to_string();
            catalog
                .sources
                .entry(plugin_name.to_string())
                .or_default()
                .insert(PluginSource {
                    app: "antigravity".to_string(),
                    marketplace: "antigravity-plugins-official".to_string(),
                    version,
                    commands: 0,
                });
        }
    }
}

/// Claude logs a hook by its `statusMessage`, or else by its command and args.
fn add_hook_labels(version: &Path, plugin: &str, labels: &mut HashMap<String, Option<String>>) {
    for entry in fs::read_dir(version.join("hooks"))
        .into_iter()
        .flatten()
        .flatten()
    {
        let Some(config) = fs::read_to_string(entry.path())
            .ok()
            .and_then(|text| serde_json::from_str::<Value>(&text).ok())
        else {
            continue;
        };
        let groups = config["hooks"]["SessionStart"].as_array().into_iter();
        for hook in groups
            .flatten()
            .flat_map(|group| group["hooks"].as_array().into_iter().flatten())
        {
            let label = hook["statusMessage"]
                .as_str()
                .map(str::to_string)
                .or_else(|| {
                    let args = hook["args"].as_array().into_iter().flatten();
                    let words: Vec<_> = hook["command"]
                        .as_str()
                        .into_iter()
                        .chain(args.filter_map(Value::as_str))
                        .collect();
                    (!words.is_empty()).then(|| words.join(" "))
                });
            let Some(label) = label else { continue };
            labels
                .entry(label)
                .and_modify(|owner| {
                    if owner.as_deref() != Some(plugin) {
                        *owner = None;
                    }
                })
                .or_insert_with(|| Some(plugin.to_string()));
        }
    }
}

/// Plugin Skills match by `plugin:skill`; any other namespaced call falls back to a managed Skill.
fn resolve_skill(
    skill: &str,
    managed: &HashSet<String>,
    plugins: &BTreeMap<String, String>,
) -> Option<String> {
    if managed.contains(skill) || plugins.contains_key(skill) {
        return Some(skill.to_string());
    }
    let base = skill.rsplit(':').next()?;
    managed.contains(base).then(|| base.to_string())
}

fn content_text(content: &Value) -> String {
    if let Some(text) = content.as_str() {
        return text.to_string();
    }
    content
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|part| part.get("text").and_then(Value::as_str))
        .collect::<Vec<_>>()
        .join("\n")
}

#[allow(clippy::too_many_arguments)]
fn event(
    context: &Context,
    app: &str,
    id: &str,
    skill: String,
    at: i64,
    manual: bool,
    evidence: &'static str,
    input_tokens: u64,
    output_tokens: u64,
    cache_read_tokens: u64,
) -> Event {
    let id = format!("{app}:{id}:{skill}");
    // One use per skill per user turn: repeated loads within a turn are chunked reads or reloads.
    let dedup = if !context.turn.is_empty() {
        format!("{app}:{}:{}:{skill}", context.session, context.turn)
    } else {
        id.clone()
    };
    Event {
        id,
        dedup,
        skill,
        app: app.to_string(),
        session: context.session.clone(),
        turn: context.turn.clone(),
        at,
        source: if manual { "manual" } else { "agent" },
        evidence,
        input_tokens,
        output_tokens,
        cache_read_tokens,
    }
}

fn collect_known_skills(db: &Database) -> HashSet<String> {
    let mut set = HashSet::new();
    if let Ok(installed) = db.get_all_installed_skills() {
        for (_id, skill) in installed {
            if let Some(dir_name) = name(&skill.directory) {
                set.insert(dir_name);
            }
            if let Some(display_name) = name(&skill.name) {
                set.insert(display_name);
            }
        }
    }
    let agy_skills_dir = crate::antigravity_config::config_dir().join("skills");
    if let Ok(entries) = fs::read_dir(&agy_skills_dir) {
        for entry in entries.flatten() {
            if entry.path().is_dir() {
                if let Some(dir_name) = entry.file_name().to_str().and_then(name) {
                    set.insert(dir_name);
                }
            }
        }
    }
    set
}

fn extract_dollar_skill_mentions(text: &str, known_skills: &HashSet<String>) -> Vec<String> {
    if known_skills.is_empty() {
        return Vec::new();
    }
    let mut found = Vec::new();
    let mut seen = HashSet::new();
    for raw_word in text.split_whitespace() {
        let trimmed = raw_word
            .trim_matches(|c: char| !c.is_alphanumeric() && c != '$' && c != '-' && c != '_');
        let Some(after_dollar) = trimmed.strip_prefix('$') else {
            continue;
        };
        let ident =
            after_dollar.trim_end_matches(|c: char| !c.is_alphanumeric() && c != '-' && c != '_');
        if ident.is_empty() {
            continue;
        }
        if let Some(skill) = name(ident) {
            if known_skills.contains(&skill) && seen.insert(skill.clone()) {
                found.push(skill);
            }
        }
    }
    found
}

#[cfg(test)]
fn parse_line(row: &Value, app: &str, context: &mut Context, fallback_id: &str) -> Vec<Event> {
    parse_line_with_skills(row, app, context, fallback_id, &HashSet::new())
}

fn parse_line_with_skills(
    row: &Value,
    app: &str,
    context: &mut Context,
    fallback_id: &str,
    known_skills: &HashSet<String>,
) -> Vec<Event> {
    let payload = &row["payload"];
    if app == "codex" {
        if row["type"] == "session_meta" && context.session.is_empty() {
            context.session = payload["id"].as_str().unwrap_or(fallback_id).to_string();
            if payload.get("forked_from_id").is_some_and(|v| v.is_string())
                || payload
                    .pointer("/source/subagent/thread_spawn/parent_thread_id")
                    .is_some()
            {
                context.fork_at = timestamp(&row["timestamp"]);
            }
        }
        if row["type"] == "turn_context"
            || (row["type"] == "event_msg" && payload["type"] == "task_started")
        {
            if let Some(turn) = payload["turn_id"].as_str() {
                context.turn = turn.to_string();
            }
        }
        if row["type"] == "event_msg" && payload["type"] == "token_count" {
            if let Some(info) = payload.get("info").and_then(|i| i.get("total_token_usage")) {
                let input = info["input_tokens"].as_u64().unwrap_or(0);
                let output = info["output_tokens"].as_u64().unwrap_or(0);
                let cached = info["cached_input_tokens"].as_u64().unwrap_or(0);
                context.last_tokens = Some((input, output, cached));
            }
        }
    } else if let Some(session) = row["sessionId"].as_str() {
        context.session = session.to_string();
    } else if app == "antigravity" && context.session.is_empty() {
        context.session = fallback_id.to_string();
    }
    let Some(at) = timestamp(&row["timestamp"]).or_else(|| timestamp(&row["created_at"])) else {
        return vec![];
    };
    if context.fork_at.is_some_and(|fork| at < fork) {
        return vec![];
    }
    if context.session.is_empty() {
        return vec![];
    }
    let mut events = Vec::new();
    if app == "antigravity" {
        let step_type = row.get("type").and_then(Value::as_str).unwrap_or("");
        let step_index = row
            .get("step_index")
            .and_then(Value::as_i64)
            .map(|i| i.to_string())
            .unwrap_or_else(|| fallback_id.to_string());
        let session_id = if !context.session.is_empty() {
            &context.session
        } else {
            fallback_id
        };
        let input_tokens = row.get("input_tokens").and_then(Value::as_u64).unwrap_or(0);
        let output_tokens = row
            .get("output_tokens")
            .and_then(Value::as_u64)
            .unwrap_or(0);
        let cache_read_tokens = row
            .get("cache_read_tokens")
            .and_then(Value::as_u64)
            .unwrap_or(0);

        if step_type == "PLANNER_RESPONSE" {
            if let Some((skill, slash_at, id_suffix)) = context.pending_slash.take() {
                events.push(event(
                    context,
                    app,
                    &id_suffix,
                    skill,
                    slash_at,
                    true,
                    "slash_command",
                    input_tokens,
                    output_tokens,
                    cache_read_tokens,
                ));
            }
        }

        if step_type == "USER_INPUT" {
            context.turn = format!("step-{step_index}");
            if let Some(content) = row.get("content").and_then(Value::as_str) {
                let cleaned =
                    crate::session_manager::providers::antigravity::clean_user_input(content);
                let mut matched_slash: Option<String> = None;
                if let Some(first_word) = cleaned.split_whitespace().next() {
                    if let Some(cmd) = first_word.strip_prefix('/') {
                        let cmd = cmd.trim_end_matches(|c: char| {
                            !c.is_alphanumeric() && c != '-' && c != '_'
                        });
                        if let Some(skill) = name(cmd) {
                            let id_str = format!("{session_id}:user-{step_index}");
                            events.push(event(
                                context,
                                app,
                                &id_str,
                                skill.clone(),
                                at,
                                true,
                                "slash_command",
                                0,
                                0,
                                0,
                            ));
                            matched_slash = Some(skill.clone());
                            context.pending_slash = Some((skill, at, id_str));
                        }
                    }
                }
                for (m_idx, skill) in extract_dollar_skill_mentions(&cleaned, known_skills)
                    .into_iter()
                    .enumerate()
                {
                    if matched_slash.as_deref() == Some(skill.as_str()) {
                        continue;
                    }
                    let id_str = if m_idx == 0 && matched_slash.is_none() {
                        format!("{session_id}:user-{step_index}")
                    } else {
                        format!("{session_id}:user-{step_index}:mention-{m_idx}")
                    };
                    events.push(event(
                        context,
                        app,
                        &id_str,
                        skill.clone(),
                        at,
                        true,
                        "slash_command",
                        0,
                        0,
                        0,
                    ));
                    if context.pending_slash.is_none() {
                        context.pending_slash = Some((skill, at, id_str));
                    }
                }
            }
        } else if let Some(tool_calls) = row.get("tool_calls").and_then(Value::as_array) {
            if context.turn.is_empty() {
                context.turn = format!("step-{step_index}");
            }
            for (idx, call) in tool_calls.iter().enumerate() {
                let tool_name = call.get("name").and_then(Value::as_str).unwrap_or("");
                let short_name = tool_name.split(':').next_back().unwrap_or(tool_name);
                let args = &call["args"];
                if short_name == "read_file" || short_name == "view_file" {
                    let path_val = args
                        .get("Path")
                        .or_else(|| args.get("path"))
                        .or_else(|| args.get("file_path"))
                        .and_then(Value::as_str)
                        .unwrap_or("");
                    let clean_path = path_val.trim().trim_matches('"').trim_matches('\'');
                    if let Some(skill) = skill_path(clean_path) {
                        events.push(event(
                            context,
                            app,
                            &format!("{session_id}:call-{step_index}-{idx}"),
                            skill,
                            at,
                            false,
                            "skill_file_read",
                            input_tokens,
                            output_tokens,
                            cache_read_tokens,
                        ));
                    }
                } else if short_name == "run_command" {
                    if let Some(cmd) = args.get("CommandLine").or_else(|| args.get("command")) {
                        for skill in read_command_skills(cmd) {
                            events.push(event(
                                context,
                                app,
                                &format!("{session_id}:call-{step_index}-{idx}"),
                                skill,
                                at,
                                false,
                                "skill_file_read",
                                input_tokens,
                                output_tokens,
                                cache_read_tokens,
                            ));
                        }
                    }
                }
            }
        }
        return events;
    }
    if app == "claude" {
        let message = &row["message"];
        let content = &message["content"];
        let role = message["role"].as_str().or_else(|| row["type"].as_str());
        let usage = &message["usage"];
        let input_tokens = usage["input_tokens"].as_u64().unwrap_or(0);
        let output_tokens = usage["output_tokens"].as_u64().unwrap_or(0);
        let cache_read_tokens = usage["cache_read_input_tokens"].as_u64().unwrap_or(0);
        if role == Some("user") {
            let text = content_text(content);
            if let Some(prompt) = row["promptId"].as_str() {
                context.turn = prompt.to_string();
            } else if !text.is_empty() {
                // Older logs lack promptId; tool results carry no text and do not start a turn.
                context.turn = row["uuid"].as_str().unwrap_or(fallback_id).to_string();
            }
            if text.trim_start().starts_with("<command-") {
                static COMMAND: OnceLock<Regex> = OnceLock::new();
                let re = COMMAND.get_or_init(|| {
                    Regex::new(r"<command-name>/([^<\s]+)</command-name>").unwrap()
                });
                if let Some(skill) = re.captures(&text).and_then(|c| name(&c[1])) {
                    let id_str = row["uuid"].as_str().unwrap_or(fallback_id).to_string();
                    events.push(event(
                        context,
                        app,
                        &id_str,
                        skill.clone(),
                        at,
                        true,
                        "slash_command",
                        0,
                        0,
                        0,
                    ));
                    context.pending_slash = Some((skill, at, id_str));
                }
            }
        } else if role == Some("assistant") {
            if let Some((skill, slash_at, id_suffix)) = context.pending_slash.take() {
                events.push(event(
                    context,
                    app,
                    &id_suffix,
                    skill,
                    slash_at,
                    true,
                    "slash_command",
                    input_tokens,
                    output_tokens,
                    cache_read_tokens,
                ));
            }
            for item in content.as_array().into_iter().flatten() {
                if item["type"] == "tool_use" && item["name"] == "Skill" {
                    if let Some(skill) = item["input"]["skill"].as_str().and_then(name) {
                        events.push(event(
                            context,
                            app,
                            item["id"].as_str().unwrap_or(fallback_id),
                            skill,
                            at,
                            false,
                            "skill_tool",
                            input_tokens,
                            output_tokens,
                            cache_read_tokens,
                        ));
                    }
                }
            }
        }
    } else if row["type"] == "event_msg" && payload["type"] == "item_completed" {
        let (codex_input, codex_output, codex_cache) = context.last_tokens.unwrap_or((0, 0, 0));
        let item = &payload["item"];
        if item["type"] == "CommandExecution"
            && item["exit_code"].as_i64() == Some(0)
            && item["status"] == "completed"
        {
            let mut skills: HashSet<String> = item["parsed_cmd"]
                .as_array()
                .into_iter()
                .flatten()
                .filter(|part| part["type"] == "read")
                .filter_map(|part| part["path"].as_str().and_then(skill_path))
                .collect();
            skills.extend(read_command_skills(&item["command"]));
            if let Some(turn) = payload["turn_id"].as_str() {
                context.turn = turn.to_string();
            }
            for skill in skills {
                events.push(event(
                    context,
                    app,
                    item["id"].as_str().unwrap_or(fallback_id),
                    skill,
                    at,
                    false,
                    "skill_file_read",
                    codex_input,
                    codex_output,
                    codex_cache,
                ));
            }
        }
    } else if row["type"] == "response_item"
        && payload["type"] == "message"
        && payload["role"] == "user"
    {
        let (codex_input, codex_output, codex_cache) = context.last_tokens.unwrap_or((0, 0, 0));
        let text = content_text(&payload["content"]);
        if text.trim_start().starts_with("<skill>") {
            static SKILL: OnceLock<Regex> = OnceLock::new();
            let re = SKILL.get_or_init(|| {
                Regex::new(r"(?s)<skill>\s*<name>([^<]+)</name>\s*<path>([^<]+)</path>").unwrap()
            });
            for capture in re.captures_iter(&text) {
                if let Some(skill) =
                    skill_path(capture[2].trim()).or_else(|| name(capture[1].trim()))
                {
                    events.push(event(
                        context,
                        app,
                        payload["id"].as_str().unwrap_or(fallback_id),
                        skill,
                        at,
                        true,
                        "skill_injection",
                        codex_input,
                        codex_output,
                        codex_cache,
                    ));
                }
            }
        }
    }
    events
}

/// A plugin loaded by a successful SessionStart hook; resume and compact restarts merge per session.
/// Only the plugin name is stored: hook commands can be long and hold private paths.
fn session_hook_event(
    row: &Value,
    context: &Context,
    hook_plugins: &HashMap<String, Option<String>>,
) -> Option<Event> {
    let hook = &row["attachment"];
    if row["type"] != "attachment"
        || hook["hookEvent"] != "SessionStart"
        || hook["exitCode"].as_i64() != Some(0)
        || context.session.is_empty()
    {
        return None;
    }
    let plugin = hook["pluginId"]
        .as_str()
        .and_then(|id| id.split('@').next())
        .or_else(|| hook_plugins.get(hook["command"].as_str()?)?.as_deref())?;
    let at = timestamp(&row["timestamp"])?;
    // Keep each load so a session resumed days later still counts in that later range.
    let id = format!("claude:hook:{}:{plugin}:{at}", context.session);
    Some(Event {
        dedup: id.clone(),
        id,
        skill: plugin.to_string(),
        app: "claude".to_string(),
        session: context.session.clone(),
        turn: String::new(),
        at,
        source: "agent",
        evidence: SESSION_HOOK,
        input_tokens: 0,
        output_tokens: 0,
        cache_read_tokens: 0,
    })
}

// Tokenize simple shell commands split at `;`, `|`, `&` and newlines; never inspect output or execute log content.
fn shell_words(command: &str) -> Vec<Vec<String>> {
    let mut commands = vec![Vec::new()];
    let mut word = String::new();
    let mut quote = None;
    let mut escaped = false;
    // A redirection target is written, not read.
    let mut redirect = false;
    fn finish(word: &mut String, commands: &mut [Vec<String>], redirect: &mut bool) {
        if !word.is_empty() {
            let word = std::mem::take(word);
            if !std::mem::take(redirect) {
                commands.last_mut().unwrap().push(word);
            }
        }
    }
    for c in command.chars() {
        if escaped {
            word.push(c);
            escaped = false;
            continue;
        }
        if c == '\\' && quote != Some('\'') {
            escaped = true;
            continue;
        }
        if quote == Some(c) {
            quote = None;
            continue;
        }
        if quote.is_none() && (c == '\'' || c == '"') {
            quote = Some(c);
            continue;
        }
        if quote.is_none() && ";|&\n".contains(c) {
            finish(&mut word, &mut commands, &mut redirect);
            redirect = false;
            commands.push(Vec::new());
        } else if quote.is_none() && "<>".contains(c) {
            finish(&mut word, &mut commands, &mut redirect);
            redirect = true;
        } else if quote.is_none() && c.is_whitespace() {
            finish(&mut word, &mut commands, &mut redirect);
        } else {
            word.push(c);
        }
    }
    if quote.is_some() || escaped {
        return Vec::new();
    }
    finish(&mut word, &mut commands, &mut redirect);
    commands.retain(|words| !words.is_empty());
    commands
}

fn read_command_skills(command: &Value) -> HashSet<String> {
    let commands = if let Some(command) = command.as_str() {
        shell_words(command)
    } else {
        let words = command.as_array().into_iter().flatten();
        vec![words
            .filter_map(Value::as_str)
            .map(str::to_string)
            .collect()]
    };
    commands
        .into_iter()
        .flat_map(|words| command_skills(words, 4))
        .collect()
}

fn command_skills(mut words: Vec<String>, depth: u8) -> Vec<String> {
    let program =
        |words: &[String]| Some(Path::new(words.first()?).file_name()?.to_str()?.to_string());
    loop {
        match program(&words).as_deref() {
            Some("rtk") => {
                words.remove(0);
                if words.first().is_some_and(|word| word == "proxy") {
                    words.remove(0);
                }
            }
            Some("sh" | "bash" | "zsh")
                if depth > 0 && words.get(1).is_some_and(|w| w == "-c" || w == "-lc") =>
            {
                let Some(script) = words.get(2) else {
                    return Vec::new();
                };
                return shell_words(script)
                    .into_iter()
                    .flat_map(|words| command_skills(words, depth - 1))
                    .collect();
            }
            _ => break,
        }
    }
    let Some(program) = program(&words) else {
        return Vec::new();
    };
    if !matches!(
        program.as_str(),
        "cat" | "sed" | "head" | "tail" | "bat" | "rg" | "grep"
    ) {
        return Vec::new();
    }
    if matches!(program.as_str(), "rg" | "grep")
        && words.iter().any(|w| {
            matches!(
                w.as_str(),
                "-l" | "--files" | "--files-with-matches" | "-q" | "--quiet" | "-c" | "--count"
            )
        })
    {
        return Vec::new();
    }
    // Readers take every file operand; only operands that are themselves SKILL.md count.
    words
        .iter()
        .skip(1)
        .filter(|word| !word.starts_with('-'))
        .filter_map(|path| skill_path(path))
        .collect()
}

fn fingerprint(file: &mut File, offset: u64) -> Result<String, String> {
    let start = offset.saturating_sub(4096);
    file.seek(SeekFrom::Start(start))
        .map_err(|e| e.to_string())?;
    let mut tail = vec![0; (offset - start) as usize];
    file.read_exact(&mut tail).map_err(|e| e.to_string())?;
    Ok(format!("{:x}", Sha256::digest(tail)))
}

fn metadata_modified_nanos(metadata: &fs::Metadata) -> i64 {
    metadata
        .modified()
        .ok()
        .and_then(|t| t.duration_since(SystemTime::UNIX_EPOCH).ok())
        .map(|d| d.as_nanos().min(i64::MAX as u128) as i64)
        .unwrap_or(0)
}

#[cfg(test)]
fn sync_file(
    db: &Database,
    app: &str,
    path: &Path,
    hook_plugins: &HashMap<String, Option<String>>,
) -> Result<(), String> {
    sync_file_with_skills(db, app, path, hook_plugins, &HashSet::new())
}

fn sync_file_with_skills(
    db: &Database,
    app: &str,
    path: &Path,
    hook_plugins: &HashMap<String, Option<String>>,
    known_skills: &HashSet<String>,
) -> Result<(), String> {
    let mut file = File::open(path).map_err(|e| e.to_string())?;
    let metadata = file.metadata().map_err(|e| e.to_string())?;
    let modified = metadata_modified_nanos(&metadata);
    let file_path = path.to_string_lossy().to_string();
    let cursor = {
        let conn = db.conn.lock().map_err(|e| e.to_string())?;
        use rusqlite::OptionalExtension;
        conn.query_row("SELECT last_modified, file_size, last_byte_offset, last_tail_fingerprint, context FROM skill_usage_sync WHERE file_path=?1", [&file_path], |row| {
            Ok((row.get::<_, i64>(0)?, row.get::<_, u64>(1)?, row.get::<_, u64>(2)?, row.get::<_, String>(3)?, row.get::<_, String>(4)?))
        }).optional().map_err(|e| e.to_string())?
    };
    let mut offset = 0;
    let mut context = Context::default();
    if app == "antigravity" {
        context.parser_version = ANTIGRAVITY_PARSER_VERSION;
        if let Some(conv_id) = path
            .ancestors()
            .nth(3)
            .and_then(|p| p.file_name())
            .and_then(|n| n.to_str())
        {
            context.session = conv_id.to_string();
        }
    }
    if let Some((last_modified, size, position, tail, stored_context)) = cursor {
        if position <= metadata.len() && fingerprint(&mut file, position)? == tail {
            let parsed_context: Context =
                serde_json::from_str(&stored_context).map_err(|e| e.to_string())?;
            let needs_antigravity_rescan =
                app == "antigravity" && parsed_context.parser_version < ANTIGRAVITY_PARSER_VERSION;
            if !needs_antigravity_rescan {
                if modified == last_modified && size == metadata.len() {
                    return Ok(());
                }
                offset = position;
                context = parsed_context;
            }
        }
        // Rewritten files can be replayed safely: event IDs and activation keys are durable.
    }
    if context.session.is_empty() && app == "antigravity" {
        if let Some(conv_id) = path
            .ancestors()
            .nth(3)
            .and_then(|p| p.file_name())
            .and_then(|n| n.to_str())
        {
            context.session = conv_id.to_string();
        }
    }
    file.seek(SeekFrom::Start(offset))
        .map_err(|e| e.to_string())?;
    let mut reader = BufReader::new(file);
    let mut events = Vec::new();
    loop {
        let mut bytes = Vec::new();
        let read = reader
            .read_until(b'\n', &mut bytes)
            .map_err(|e| e.to_string())?;
        if read == 0 {
            break;
        }
        // An unterminated tail may still be written; the cursor stays before it until the file grows.
        if bytes.last() != Some(&b'\n') {
            break;
        }
        let id = format!("{:x}", Sha256::digest(&bytes));
        match serde_json::from_slice::<Value>(&bytes) {
            Ok(row) => {
                events.extend(parse_line_with_skills(
                    &row,
                    app,
                    &mut context,
                    &id,
                    known_skills,
                ));
                if app == "claude" {
                    events.extend(session_hook_event(&row, &context, hook_plugins));
                }
            }
            Err(_) if bytes.iter().all(u8::is_ascii_whitespace) => {}
            // A corrupt line costs only itself; it must not keep the whole scan from completing.
            Err(error) => log::warn!(
                "[SKILL-USAGE] {}: skipped malformed line at byte {offset}: {error}",
                path.display()
            ),
        }
        offset += read as u64;
    }
    if let Some((skill, slash_at, id_suffix)) = context.pending_slash.take() {
        events.push(event(
            &context,
            app,
            &id_suffix,
            skill,
            slash_at,
            true,
            "slash_command",
            0,
            0,
            0,
        ));
    }
    let tail = fingerprint(reader.get_mut(), offset)?;
    let serialized = serde_json::to_string(&context).map_err(|e| e.to_string())?;
    let mut conn = db.conn.lock().map_err(|e| e.to_string())?;
    let tx = conn.transaction().map_err(|e| e.to_string())?;
    for event in events {
        tx.execute("INSERT INTO skill_usage_events(event_id,dedup_key,skill_name,app,session_id,turn_id,used_at,source,evidence,input_tokens,output_tokens,cache_read_tokens)
            VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12)
            ON CONFLICT DO UPDATE SET
                used_at=MIN(skill_usage_events.used_at,excluded.used_at),
                source=CASE WHEN excluded.source='manual' THEN 'manual' ELSE skill_usage_events.source END,
                evidence=CASE WHEN excluded.source='manual' THEN excluded.evidence ELSE skill_usage_events.evidence END,
                input_tokens=MAX(skill_usage_events.input_tokens, excluded.input_tokens),
                output_tokens=MAX(skill_usage_events.output_tokens, excluded.output_tokens),
                cache_read_tokens=MAX(skill_usage_events.cache_read_tokens, excluded.cache_read_tokens)",
            params![event.id,event.dedup,event.skill,event.app,event.session,event.turn,event.at,event.source,event.evidence,event.input_tokens,event.output_tokens,event.cache_read_tokens])
            .map_err(|e| e.to_string())?;
    }
    tx.execute(
        "INSERT OR REPLACE INTO skill_usage_sync VALUES (?1,?2,?3,?4,?5,?6)",
        params![
            file_path,
            modified,
            metadata.len(),
            offset,
            tail,
            serialized
        ],
    )
    .map_err(|e| e.to_string())?;
    tx.commit().map_err(|e| e.to_string())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillUsageSummary {
    skill_name: String,
    app: String,
    count: u32,
    sessions: usize,
    last_used: i64,
    manual_count: u32,
    agent_count: u32,
    buckets: Vec<u32>,
    #[serde(skip)]
    session_ids: BTreeSet<String>,
    input_tokens: u64,
    output_tokens: u64,
    cache_read_tokens: u64,
    token_buckets: Vec<u64>,
    input_token_buckets: Vec<u64>,
    output_token_buckets: Vec<u64>,
}

#[allow(clippy::too_many_arguments)]
fn add_usage(
    summaries: &mut HashMap<(String, String), SkillUsageSummary>,
    name: String,
    app: String,
    session: &str,
    at: i64,
    manual: bool,
    boundaries: &[i64],
    input_tokens: u64,
    output_tokens: u64,
    cache_read_tokens: u64,
) {
    let summary = summaries
        .entry((name.clone(), app.clone()))
        .or_insert_with(|| SkillUsageSummary {
            skill_name: name,
            app,
            count: 0,
            sessions: 0,
            last_used: at,
            manual_count: 0,
            agent_count: 0,
            buckets: vec![0; boundaries.len() - 1],
            session_ids: BTreeSet::new(),
            input_tokens: 0,
            output_tokens: 0,
            cache_read_tokens: 0,
            token_buckets: vec![0; boundaries.len() - 1],
            input_token_buckets: vec![0; boundaries.len() - 1],
            output_token_buckets: vec![0; boundaries.len() - 1],
        });
    summary.count += 1;
    summary.last_used = summary.last_used.max(at);
    summary.session_ids.insert(session.to_string());
    summary.sessions = summary.session_ids.len();
    summary.input_tokens += input_tokens;
    summary.output_tokens += output_tokens;
    summary.cache_read_tokens += cache_read_tokens;
    if manual {
        summary.manual_count += 1;
    } else {
        summary.agent_count += 1;
    }
    let total_tokens = input_tokens + output_tokens;
    if let Some(bucket) = boundaries.windows(2).position(|p| at >= p[0] && at < p[1]) {
        summary.buckets[bucket] += 1;
        summary.token_buckets[bucket] += total_tokens;
        summary.input_token_buckets[bucket] += input_tokens;
        summary.output_token_buckets[bucket] += output_tokens;
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillUsageSnapshot {
    #[serde(flatten)]
    status: ScanStatus,
    records: Vec<SkillUsageSummary>,
    /// Hook loads per plugin and agent; Skill calls remain in `records` for filtering.
    plugin_hook_records: Vec<SkillUsageSummary>,
    /// Installed plugin Skills and their descriptions, so unused ones can still show 0.
    plugin_skills: BTreeMap<String, String>,
    plugin_descriptions: BTreeMap<String, String>,
    plugin_sources: BTreeMap<String, BTreeSet<PluginSource>>,
    skill_doc_tokens: BTreeMap<String, usize>,
}

pub fn get_usage(db: &Database, boundaries: &[i64]) -> Result<SkillUsageSnapshot, String> {
    // A skipped local hour at daylight-saving time has an empty bucket.
    if !(2..=25).contains(&boundaries.len())
        || boundaries.windows(2).any(|p| p[0] > p[1])
        || boundaries
            .last()
            .unwrap()
            .checked_sub(boundaries[0])
            .is_none_or(|span| span <= 0 || span > 8 * 86400)
    {
        return Err("Invalid usage time range".to_string());
    }
    let catalog = plugin_catalog(&[
        (
            "claude",
            crate::config::get_claude_config_dir().join("plugins/cache"),
        ),
        (
            "codex",
            crate::codex_config::get_codex_config_dir().join("plugins/cache"),
        ),
        (
            "antigravity",
            crate::antigravity_config::config_dir().join("plugins"),
        ),
    ]);
    usage_with_catalog(db, boundaries, catalog)
}

fn usage_with_catalog(
    db: &Database,
    boundaries: &[i64],
    catalog: PluginCatalog,
) -> Result<SkillUsageSnapshot, String> {
    let installed = db.get_all_installed_skills().map_err(|e| e.to_string())?;
    let managed: HashSet<_> = installed
        .values()
        .filter_map(|skill| {
            Path::new(&skill.directory)
                .file_name()?
                .to_str()
                .and_then(name)
        })
        .collect();
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    // Check predecessors outside the selected range too, so midnight never splits one load.
    let mut statement = conn
        .prepare(
            "SELECT e.skill_name, e.app, e.session_id, e.used_at, e.source, e.evidence,
                    e.input_tokens, e.output_tokens, e.cache_read_tokens
             FROM skill_usage_events e
             WHERE e.used_at>=?1 AND e.used_at<?2
               AND (e.evidence<>?3 OR NOT EXISTS (
                 SELECT 1 FROM skill_usage_events previous
                 WHERE previous.evidence=?3 AND previous.app=e.app
                   AND previous.session_id=e.session_id AND previous.skill_name=e.skill_name
                   AND previous.used_at>e.used_at-?4 AND previous.used_at<e.used_at
               ))",
        )
        .map_err(|e| e.to_string())?;
    let rows = statement
        .query_map(
            params![
                boundaries[0],
                boundaries.last().unwrap(),
                SESSION_HOOK,
                HOOK_LOAD_WINDOW_SECS
            ],
            |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, String>(2)?,
                    row.get::<_, i64>(3)?,
                    row.get::<_, String>(4)?,
                    row.get::<_, String>(5)?,
                    row.get::<_, u64>(6).unwrap_or(0),
                    row.get::<_, u64>(7).unwrap_or(0),
                    row.get::<_, u64>(8).unwrap_or(0),
                ))
            },
        )
        .map_err(|e| e.to_string())?;
    let mut summaries = HashMap::new();
    let mut plugin_hook_summaries = HashMap::new();
    for row in rows {
        let (
            name,
            app,
            session,
            at,
            source,
            evidence,
            input_tokens,
            output_tokens,
            cache_read_tokens,
        ) = row.map_err(|e| e.to_string())?;
        let manual = source == "manual";
        let (summaries, name) = if evidence == SESSION_HOOK {
            if !catalog.plugins.contains_key(&name) {
                continue;
            }
            (&mut plugin_hook_summaries, name)
        } else {
            let Some(skill) = resolve_skill(&name, &managed, &catalog.skills) else {
                continue;
            };
            (&mut summaries, skill)
        };
        add_usage(
            summaries,
            name,
            app,
            &session,
            at,
            manual,
            boundaries,
            input_tokens,
            output_tokens,
            cache_read_tokens,
        );
    }
    let mut skill_doc_tokens = catalog.doc_tokens;
    for skill in installed.values() {
        let skill_md = Path::new(&skill.directory).join("SKILL.md");
        if let Ok(content) = fs::read_to_string(&skill_md) {
            if let Some(skill_name) = Path::new(&skill.directory)
                .file_name()
                .and_then(|n| n.to_str())
                .and_then(name)
            {
                skill_doc_tokens.insert(skill_name, estimate_text_tokens(&content));
            }
        }
    }
    Ok(SkillUsageSnapshot {
        status: scan_state()
            .lock()
            .map_err(|e| e.to_string())?
            .status
            .clone(),
        records: summaries.into_values().collect(),
        plugin_hook_records: plugin_hook_summaries.into_values().collect(),
        plugin_skills: catalog.skills,
        plugin_descriptions: catalog.plugins,
        plugin_sources: catalog.sources,
        skill_doc_tokens,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::io::Write;

    #[test]
    fn migration_adds_independent_tables_without_changing_existing_rows() {
        let db = Database::memory().unwrap();
        let conn = db.conn.lock().unwrap();
        conn.execute_batch(
            "DROP TABLE skill_usage_events; DROP TABLE skill_usage_sync;
            INSERT INTO settings(key, value) VALUES ('keep-me', 'ok');
            PRAGMA user_version=19;",
        )
        .unwrap();
        Database::apply_schema_migrations_on_conn(&conn).unwrap();
        assert_eq!(
            conn.query_row("PRAGMA user_version", [], |row| row.get::<_, i32>(0))
                .unwrap(),
            crate::database::SCHEMA_VERSION
        );
        assert_eq!(
            conn.query_row(
                "SELECT value FROM settings WHERE key='keep-me'",
                [],
                |row| row.get::<_, String>(0)
            )
            .unwrap(),
            "ok"
        );
        for table in ["skill_usage_sync", "skill_usage_events"] {
            assert_eq!(
                conn.query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |row| row
                    .get::<_, i64>(0))
                    .unwrap(),
                0
            );
        }
    }

    #[test]
    fn time_ranges_reject_overflow_and_accept_a_skipped_local_hour() {
        let db = Database::memory().unwrap();
        assert!(get_usage(&db, &[i64::MIN, i64::MAX]).is_err());
        assert!(get_usage(&db, &[]).is_err());
        assert!(get_usage(&db, &[10, 10]).is_err());
        assert!(get_usage(&db, &[10, 11, 11, 12]).is_ok());
    }

    fn command(id: &str, turn: &str, cmd: &str, exit: i32) -> Value {
        json!({"type":"event_msg","timestamp":"2026-10-16T01:00:00Z","payload":{
            "type":"item_completed","turn_id":turn,"item":{"type":"CommandExecution","id":id,
            "status":"completed","exit_code":exit,"command":["/bin/zsh","-lc",cmd],"parsed_cmd":[{"type":"unknown"}]}}})
    }

    #[test]
    fn rtk_fallback_recognizes_readers_and_rejects_path_mentions() {
        for command in [
            "rtk proxy cat '/some skills/archify/SKILL.md'",
            "rtk proxy sed -n '1,120p' /skills/archify/SKILL.md",
            "rtk proxy sh -c 'cat /skills/archify/SKILL.md'",
            "rtk rg -n diagrams /skills/archify/SKILL.md",
            "rtk proxy cat /home/RTK.md /skills/archify/SKILL.md",
            "cat /tmp/example.md; cat /skills/archify/SKILL.md",
            "sed -n 1p /home/RTK.md && sed -n '1,260p' /skills/archify/SKILL.md 2>&1 | head",
        ] {
            assert_eq!(
                read_command_skills(&json!(["/bin/zsh", "-lc", command])),
                HashSet::from(["archify".to_string()]),
                "{command}"
            );
        }
        assert_eq!(
            read_command_skills(&json!("cat /s/grill-me/SKILL.md /s/grilling/SKILL.md")).len(),
            2
        );
        for command in [
            "echo /skills/archify/SKILL.md",
            "ls /skills/archify/SKILL.md",
            "rg -l foo /skills/archify/SKILL.md",
            "cat /tmp/example.md > /skills/archify/SKILL.md",
            "cat /tmp/example.md >/skills/archify/SKILL.md",
            "echo '/skills/archify/SKILL.md; cat x'",
        ] {
            assert!(
                read_command_skills(&json!(["/bin/zsh", "-lc", command])).is_empty(),
                "{command}"
            );
        }
    }

    #[test]
    fn codex_requires_success_and_ignores_catalogues_and_failed_commands() {
        let mut context = Context {
            session: "session".into(),
            ..Default::default()
        };
        assert!(parse_line(
            &command("failed", "turn", "cat /skills/archify/SKILL.md", 1),
            "codex",
            &mut context,
            "fallback"
        )
        .is_empty());
        let catalogue = json!({"type":"response_item","timestamp":"2026-10-16T01:00:00Z","payload":{"type":"message","role":"developer","content":[{"text":"<skill><name>archify</name><path>/skills/archify/SKILL.md</path></skill>"}]}});
        assert!(parse_line(&catalogue, "codex", &mut context, "fallback").is_empty());
        let mut read = command("structured", "turn", "unrecognized-reader", 0);
        read["payload"]["item"]["parsed_cmd"] =
            json!([{"type":"read","path":"/skills/archify/SKILL.md"}]);
        assert_eq!(
            parse_line(&read, "codex", &mut context, "fallback")[0].skill,
            "archify"
        );
    }

    #[test]
    fn claude_namespaces_stream_replays_and_manual_source() {
        let mut context = Context::default();
        let manual = json!({"type":"user","sessionId":"session","uuid":"user-1","timestamp":"2026-10-16T01:00:00Z","message":{"role":"user","content":"<command-name>/plugin:archify</command-name>"}});
        let manual = parse_line(&manual, "claude", &mut context, "fallback")
            .pop()
            .unwrap();
        let tool = json!({"type":"assistant","sessionId":"session","timestamp":"2026-10-16T01:01:00Z","message":{"role":"assistant","content":[{"type":"tool_use","id":"tool-1","name":"Skill","input":{"skill":"plugin:archify"}}]}});
        let automatic = parse_line(&tool, "claude", &mut context, "fallback")
            .pop()
            .unwrap();
        assert_eq!(manual.skill, "plugin:archify");
        assert_eq!(manual.dedup, automatic.dedup);
        let mut again = tool.clone();
        again["message"]["content"][0]["id"] = json!("tool-2");
        assert_eq!(
            parse_line(&again, "claude", &mut context, "fallback")[0].dedup,
            automatic.dedup
        );
        let prompt = json!({"type":"user","sessionId":"session","uuid":"user-2","promptId":"prompt-2","timestamp":"2026-10-16T01:02:00Z","message":{"role":"user","content":"again"}});
        parse_line(&prompt, "claude", &mut context, "fallback");
        let next = parse_line(&again, "claude", &mut context, "fallback")
            .pop()
            .unwrap();
        assert_ne!(next.dedup, automatic.dedup);
        let result = json!({"type":"user","sessionId":"session","uuid":"user-3","promptId":"prompt-2","timestamp":"2026-10-16T01:03:00Z","message":{"role":"user","content":[{"type":"tool_result","tool_use_id":"tool-2","content":"ok"}]}});
        parse_line(&result, "claude", &mut context, "fallback");
        assert_eq!(context.turn, "prompt-2");
    }

    #[test]
    fn plugin_skills_keep_their_namespace_and_skip_openai_builtins() {
        assert_eq!(
            skill_path("/h/.codex/plugins/cache/ponytail/ponytail/5.3.2/skills/ponytail/SKILL.md")
                .as_deref(),
            Some("ponytail:ponytail")
        );
        assert_eq!(
            skill_path("/h/.codex/skills/.system/imagegen/SKILL.md").as_deref(),
            Some("imagegen")
        );
        assert_eq!(
            name("/frontend-design:frontend-design").as_deref(),
            Some("frontend-design:frontend-design")
        );
        assert_eq!(name("a::b"), None);

        let dir = tempfile::tempdir().unwrap();
        for skill in [
            "official/frontend-design/v1/skills/frontend-design",
            "official/frontend-design/v2/skills/frontend-design",
            "openai-bundled/visualize/1.0/skills/visualize",
            "temp_git_1/half/1.0/skills/half",
        ] {
            let path = dir.path().join(skill);
            fs::create_dir_all(&path).unwrap();
            fs::write(
                path.join("SKILL.md"),
                "---\nname: x\ndescription: >\n  Build\n  pages.\n---\n",
            )
            .unwrap();
        }
        let manifest = dir
            .path()
            .join("official/frontend-design/v2/.claude-plugin");
        fs::create_dir_all(&manifest).unwrap();
        fs::write(manifest.join("plugin.json"), r#"{"description":"UI"}"#).unwrap();
        let commands = dir.path().join("official/frontend-design/v2/commands");
        fs::create_dir_all(&commands).unwrap();
        fs::write(commands.join("polish.md"), "").unwrap();
        fs::write(commands.join("notes.txt"), "").unwrap();
        let catalog = plugin_catalog(&[
            ("claude", dir.path().to_path_buf()),
            ("codex", dir.path().join("missing")),
        ]);
        assert_eq!(
            catalog.skills,
            BTreeMap::from([(
                "frontend-design:frontend-design".to_string(),
                "Build pages.".to_string()
            )])
        );
        assert_eq!(
            catalog.plugins,
            BTreeMap::from([("frontend-design".to_string(), "UI".to_string())])
        );
        assert_eq!(
            catalog.sources["frontend-design"],
            BTreeSet::from([PluginSource {
                app: "claude".to_string(),
                marketplace: "official".to_string(),
                version: "v2".to_string(),
                commands: 1,
            }])
        );
        let plugins = catalog.skills;

        let managed = HashSet::from(["frontend-design".to_string(), "archify".to_string()]);
        let resolve = |skill| resolve_skill(skill, &managed, &plugins);
        assert_eq!(
            resolve("frontend-design:frontend-design").as_deref(),
            Some("frontend-design:frontend-design")
        );
        assert_eq!(
            resolve("frontend-design").as_deref(),
            Some("frontend-design")
        );
        assert_eq!(
            resolve("anthropic-skills:archify").as_deref(),
            Some("archify")
        );
        assert_eq!(resolve("visualize:visualize"), None);
        assert_eq!(resolve("compact"), None);
    }

    #[test]
    fn migration_rescans_usage_for_plugin_namespaces() {
        let db = Database::memory().unwrap();
        let conn = db.conn.lock().unwrap();
        conn.execute_batch("INSERT INTO skill_usage_events(event_id,dedup_key,skill_name,app,session_id,turn_id,used_at,source,evidence) VALUES
                ('codex:x:ponytail','codex:s:t:ponytail','ponytail','codex','s','t',30,'agent','skill_file_read');
            INSERT INTO skill_usage_sync VALUES ('f',1,1,1,'x','{}');
            PRAGMA user_version=20;").unwrap();
        Database::apply_schema_migrations_on_conn(&conn).unwrap();
        for table in ["skill_usage_sync", "skill_usage_events"] {
            let count: i64 = conn
                .query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |row| {
                    row.get(0)
                })
                .unwrap();
            assert_eq!(count, 0);
        }
    }

    fn append(path: &Path, rows: &[Value]) {
        let mut file = fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(path)
            .unwrap();
        for row in rows {
            writeln!(file, "{row}").unwrap();
        }
    }

    fn setup() -> (Database, tempfile::TempDir, PathBuf) {
        let db = Database::memory().unwrap();
        db.conn
            .lock()
            .unwrap()
            .execute(
                "INSERT INTO skills(id,name,directory) VALUES ('archify','archify','archify')",
                [],
            )
            .unwrap();
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("rollout.jsonl");
        append(
            &path,
            &[
                json!({"type":"session_meta","timestamp":"2026-10-16T00:00:00Z","payload":{"id":"session"}}),
            ],
        );
        (db, dir, path)
    }

    #[test]
    fn incremental_scan_merges_reads_per_turn_not_per_session_and_preserves_manual_source() {
        let (db, _dir, path) = setup();
        append(
            &path,
            &[
                json!({"type":"event_msg","timestamp":"2026-10-16T00:59:00Z","payload":{"type":"task_started","turn_id":"turn-1"}}),
                json!({"type":"response_item","timestamp":"2026-10-16T00:59:30Z","payload":{"type":"message","role":"user","id":"user-1","content":[{"text":"<skill><name>archify</name><path>/skills/archify/SKILL.md</path></skill>"}]}}),
                command(
                    "read-1",
                    "turn-1",
                    "rtk proxy cat /skills/archify/SKILL.md",
                    0,
                ),
                command("read-2", "turn-1", "cat /skills/archify/SKILL.md", 0),
            ],
        );
        sync_file(&db, "codex", &path, &HashMap::new()).unwrap();
        sync_file(&db, "codex", &path, &HashMap::new()).unwrap();
        let mut next = command("read-3", "turn-2", "cat /skills/archify/SKILL.md", 0);
        next["timestamp"] = json!("2026-10-16T02:00:00Z");
        append(&path, &[next]);
        sync_file(&db, "codex", &path, &HashMap::new()).unwrap();
        let snapshot = get_usage(&db, &[1792108800, 1792116000, 1792123200]).unwrap();
        assert_eq!(snapshot.records.len(), 1);
        let row = &snapshot.records[0];
        assert_eq!(
            (row.count, row.sessions, row.manual_count, row.agent_count),
            (2, 1, 1, 1)
        );
        assert_eq!(row.buckets, vec![1, 1]);
    }

    fn hook_row(session: &str, attachment: Value) -> Value {
        json!({"type":"attachment","sessionId":session,"timestamp":"2026-10-16T01:00:00Z","attachment":attachment})
    }

    #[test]
    fn session_hooks_count_each_load_toward_their_plugin() {
        let (db, dir, path) = setup();
        let official = dir.path().join("cache/market/ponytail/1.0");
        fs::create_dir_all(official.join("skills/ponytail")).unwrap();
        fs::write(
            official.join("skills/ponytail/SKILL.md"),
            "---
name: x
---
",
        )
        .unwrap();
        fs::create_dir_all(official.join("hooks")).unwrap();
        fs::write(
            official.join("hooks/hooks.json"),
            json!({"hooks":{"SessionStart":[{"hooks":[
                {"command":"node -e secret","statusMessage":"Loading ponytail"},
                {"command":"ponytail","args":["hook","start"]}
            ]}]}})
            .to_string(),
        )
        .unwrap();
        let labels = plugin_catalog(&[("claude", dir.path().join("cache"))]).hook_plugins;
        let hook = |session, command: &str, exit: i32| {
            hook_row(
                session,
                json!({"type":"hook_success","hookEvent":"SessionStart","command":command,"exitCode":exit}),
            )
        };
        append(
            &path,
            &[
                hook("s1", "Loading ponytail", 0),
                // A second hook of the same start, in the same second.
                hook("s1", "ponytail hook start", 0),
                // Another hook of that start, seconds later: still one load.
                {
                    let mut row = hook("s1", "ponytail hook start", 0);
                    row["timestamp"] = json!("2026-10-16T01:00:30Z");
                    row
                },
                hook("s2", "ponytail hook start", 1),
                hook("s3", "some user script", 0),
                hook_row(
                    "s4",
                    json!({"type":"hook_success","hookEvent":"PreToolUse","command":"Loading ponytail","exitCode":0}),
                ),
                hook_row(
                    "s5",
                    json!({"type":"async_hook_response","hookEvent":"SessionStart","pluginId":"ponytail@market","command":"x","exitCode":0}),
                ),
                json!({"type":"assistant","sessionId":"s1","timestamp":"2026-10-16T01:01:00Z","message":{"role":"assistant","content":[{"type":"tool_use","id":"t1","name":"Skill","input":{"skill":"ponytail:ponytail"}}]}}),
                json!({"type":"assistant","sessionId":"s6","timestamp":"2026-10-16T01:01:00Z","message":{"role":"assistant","content":[{"type":"tool_use","id":"t2","name":"Skill","input":{"skill":"ponytail:ponytail"}}]}}),
            ],
        );
        sync_file(&db, "claude", &path, &labels).unwrap();
        let stored: i64 = db
            .conn
            .lock()
            .unwrap()
            .query_row(
                "SELECT COUNT(*) FROM skill_usage_events WHERE evidence='session_hook'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(stored, 3);

        let snapshot = usage_with_catalog(
            &db,
            &[1792108800, 1792195200],
            plugin_catalog(&[("claude", dir.path().join("cache"))]),
        )
        .unwrap();
        assert_eq!(snapshot.records.len(), 1);
        assert_eq!(snapshot.records[0].skill_name, "ponytail:ponytail");
        assert_eq!(snapshot.records[0].count, 2);
        assert_eq!(snapshot.plugin_hook_records.len(), 1);
        let plugin = &snapshot.plugin_hook_records[0];
        assert_eq!(plugin.skill_name, "ponytail");
        assert_eq!(plugin.count, 2, "the hook loads of s1 and s5");
        assert_eq!(plugin.sessions, 2);
        assert_eq!(plugin.buckets, vec![2]);

        append(
            &path,
            &[
                json!({"type":"attachment","sessionId":"s1","timestamp":"2026-10-17T01:00:00Z","attachment":{"type":"hook_success","hookEvent":"SessionStart","command":"Loading ponytail","exitCode":0}}),
            ],
        );
        sync_file(&db, "claude", &path, &labels).unwrap();
        let next_day = usage_with_catalog(
            &db,
            &[1792195200, 1792281600],
            plugin_catalog(&[("claude", dir.path().join("cache"))]),
        )
        .unwrap();
        assert_eq!(
            next_day.plugin_hook_records[0].count, 1,
            "a resumed session is another load"
        );
    }

    #[test]
    fn hook_loads_crossing_midnight_have_the_same_counts_in_every_range() {
        let (db, _dir, path) = setup();
        let rows: Vec<_> = [
            "2026-10-16T23:59:20Z",
            "2026-10-16T23:59:50Z",
            "2026-10-17T00:00:10Z",
            "2026-10-17T01:00:00Z",
        ]
        .into_iter()
        .map(|at| {
            let mut row = hook_row(
                "session",
                json!({"type":"hook_success","hookEvent":"SessionStart","pluginId":"ponytail@market","exitCode":0}),
            );
            row["timestamp"] = json!(at);
            row
        })
        .collect();
        append(&path, &rows);
        sync_file(&db, "claude", &path, &HashMap::new()).unwrap();
        let catalog = || PluginCatalog {
            plugins: BTreeMap::from([("ponytail".into(), String::new())]),
            ..Default::default()
        };
        let previous = usage_with_catalog(&db, &[1792108800, 1792195200], catalog()).unwrap();
        let today = usage_with_catalog(&db, &[1792195200, 1792281600], catalog()).unwrap();
        let combined =
            usage_with_catalog(&db, &[1792108800, 1792195200, 1792281600], catalog()).unwrap();
        assert_eq!(today.plugin_hook_records[0].count, 1);
        assert_eq!(previous.plugin_hook_records[0].count, 1);
        assert_eq!(combined.plugin_hook_records[0].count, 2);
        assert_eq!(combined.plugin_hook_records[0].buckets, vec![1, 1]);
        assert_eq!(today.plugin_hook_records[0].buckets, vec![1]);
    }

    #[test]
    fn hook_labels_shared_by_plugins_stay_unattributed() {
        let dir = tempfile::tempdir().unwrap();
        let config = json!({"hooks":{"SessionStart":[{"hooks":[{"command":"node run.js"}]}]}});
        for plugin in ["one", "two"] {
            let path = dir.path().join(plugin).join("hooks");
            fs::create_dir_all(&path).unwrap();
            fs::write(path.join("hooks.json"), config.to_string()).unwrap();
        }
        let mut labels = HashMap::new();
        add_hook_labels(&dir.path().join("one"), "one", &mut labels);
        add_hook_labels(&dir.path().join("one"), "one", &mut labels);
        assert_eq!(labels["node run.js"].as_deref(), Some("one"));
        add_hook_labels(&dir.path().join("two"), "two", &mut labels);
        assert_eq!(labels["node run.js"], None);
    }

    #[test]
    fn migration_rescans_for_hook_records_and_keeps_existing_events() {
        let db = Database::memory().unwrap();
        let conn = db.conn.lock().unwrap();
        conn.execute_batch("INSERT INTO skill_usage_events(event_id,dedup_key,skill_name,app,session_id,turn_id,used_at,source,evidence) VALUES
                ('codex:x:ponytail','codex:s:t:ponytail','ponytail','codex','s','t',30,'agent','skill_file_read');
            INSERT INTO skill_usage_sync VALUES ('f',1,1,1,'x','{}');
            PRAGMA user_version=23;").unwrap();
        Database::apply_schema_migrations_on_conn(&conn).unwrap();
        let count = |table: &str| -> i64 {
            conn.query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |row| {
                row.get(0)
            })
            .unwrap()
        };
        assert_eq!(count("skill_usage_sync"), 0);
        assert_eq!(count("skill_usage_events"), 1);
    }

    #[test]
    fn partial_tail_archiving_rewrites_and_fork_replays_do_not_double_count() {
        let (db, dir, path) = setup();
        let row = command("read-1", "turn-1", "cat /skills/archify/SKILL.md", 0);
        let text = row.to_string();
        let mut file = fs::OpenOptions::new().append(true).open(&path).unwrap();
        write!(file, "{}", &text[..text.len() / 2]).unwrap();
        sync_file(&db, "codex", &path, &HashMap::new()).unwrap();
        sync_file(&db, "codex", &path, &HashMap::new()).unwrap();
        let count = |db: &Database| {
            db.conn
                .lock()
                .unwrap()
                .query_row("SELECT COUNT(*) FROM skill_usage_events", [], |r| {
                    r.get::<_, i64>(0)
                })
                .unwrap()
        };
        assert_eq!(count(&db), 0);
        writeln!(file, "{}", &text[text.len() / 2..]).unwrap();
        sync_file(&db, "codex", &path, &HashMap::new()).unwrap();
        let archived = dir.path().join("archived.jsonl");
        fs::copy(&path, &archived).unwrap();
        sync_file(&db, "codex", &archived, &HashMap::new()).unwrap();
        fs::write(&path, fs::read(&archived).unwrap()).unwrap();
        sync_file(&db, "codex", &path, &HashMap::new()).unwrap();
        let fork = dir.path().join("fork.jsonl");
        append(
            &fork,
            &[
                json!({"type":"session_meta","timestamp":"2026-10-16T01:30:00Z","payload":{"id":"child","forked_from_id":"session"}}),
                row,
            ],
        );
        sync_file(&db, "codex", &fork, &HashMap::new()).unwrap();
        assert_eq!(
            db.conn
                .lock()
                .unwrap()
                .query_row("SELECT COUNT(*) FROM skill_usage_events", [], |r| r
                    .get::<_, i64>(0))
                .unwrap(),
            1
        );
    }

    #[test]
    fn malformed_lines_are_skipped_without_failing_the_file() {
        let (db, _dir, path) = setup();
        let mut file = fs::OpenOptions::new().append(true).open(&path).unwrap();
        writeln!(file, "{{not json").unwrap();
        append(
            &path,
            &[command(
                "read-1",
                "turn-1",
                "cat /skills/archify/SKILL.md",
                0,
            )],
        );
        sync_file(&db, "codex", &path, &HashMap::new()).unwrap();
        sync_file(&db, "codex", &path, &HashMap::new()).unwrap();
        let snapshot = get_usage(&db, &[1792108800, 1792195200]).unwrap();
        assert_eq!(snapshot.records[0].count, 1);
    }

    #[test]
    fn builtin_slash_commands_are_not_returned_and_disabled_skills_are_counted() {
        let (db, _dir, path) = setup();
        append(
            &path,
            &[
                json!({"type":"user","sessionId":"session","uuid":"u1","timestamp":"2026-10-16T01:00:00Z","message":{"role":"user","content":"<command-name>/compact</command-name>"}}),
                json!({"type":"user","sessionId":"session","uuid":"u2","timestamp":"2026-10-16T01:00:00Z","message":{"role":"user","content":"<command-name>/plugin:archify</command-name>"}}),
            ],
        );
        sync_file(&db, "claude", &path, &HashMap::new()).unwrap();
        let snapshot = get_usage(&db, &[1792108800, 1792195200]).unwrap();
        assert_eq!(snapshot.records.len(), 1);
        assert_eq!(snapshot.records[0].skill_name, "archify");
        assert_eq!(snapshot.records[0].count, 1);
    }

    #[test]
    fn antigravity_slash_commands_and_tool_calls_are_parsed_and_counted() {
        let (db, _dir, _path) = setup();
        db.conn
            .lock()
            .unwrap()
            .execute(
                "INSERT INTO skills(id,name,directory) VALUES ('hunt','hunt','hunt')",
                [],
            )
            .unwrap();
        let dir = tempfile::tempdir().unwrap();
        let transcript = dir
            .path()
            .join("conv-123")
            .join(".system_generated")
            .join("logs")
            .join("transcript.jsonl");
        fs::create_dir_all(transcript.parent().unwrap()).unwrap();

        append(
            &transcript,
            &[
                json!({
                    "step_index": 0,
                    "type": "USER_INPUT",
                    "created_at": "2026-10-16T01:00:00Z",
                    "content": "<USER_REQUEST>\n/archify system architecture\n</USER_REQUEST>"
                }),
                json!({
                    "step_index": 1,
                    "type": "PLANNER_RESPONSE",
                    "created_at": "2026-10-16T01:01:00Z",
                    "tool_calls": [{
                        "name": "read_file",
                        "args": {
                            "Path": "\"/Users/w_ood/.gemini/config/skills/archify/SKILL.md\""
                        }
                    }]
                }),
                json!({
                    "step_index": 2,
                    "type": "USER_INPUT",
                    "created_at": "2026-10-16T01:05:00Z",
                    "content": "<USER_REQUEST>\nrun hunt\n</USER_REQUEST>"
                }),
                json!({
                    "step_index": 3,
                    "type": "PLANNER_RESPONSE",
                    "created_at": "2026-10-16T01:06:00Z",
                    "tool_calls": [{
                        "name": "run_command",
                        "args": {
                            "CommandLine": "cat ~/.gemini/config/skills/hunt/SKILL.md"
                        }
                    }]
                }),
            ],
        );

        sync_file(&db, "antigravity", &transcript, &HashMap::new()).unwrap();
        let snapshot = get_usage(&db, &[1792108800, 1792195200]).unwrap();
        let by_name: HashMap<_, _> = snapshot
            .records
            .into_iter()
            .filter(|r| r.app == "antigravity")
            .map(|r| (r.skill_name.clone(), r))
            .collect();

        assert_eq!(by_name["archify"].count, 1);
        assert_eq!(by_name["archify"].manual_count, 1);
        assert_eq!(by_name["archify"].sessions, 1);

        assert_eq!(by_name["hunt"].count, 1);
        assert_eq!(by_name["hunt"].agent_count, 1);
        assert_eq!(by_name["hunt"].sessions, 1);
    }

    #[test]
    fn antigravity_dollar_skill_mentions_count_only_known_skills() {
        let (db, _dir, _path) = setup();
        db.conn
            .lock()
            .unwrap()
            .execute(
                "INSERT INTO skills(id,name,directory) VALUES ('impeccable','impeccable','impeccable')",
                [],
            )
            .unwrap();
        let dir = tempfile::tempdir().unwrap();
        let transcript = dir
            .path()
            .join("conv-dollar")
            .join(".system_generated")
            .join("logs")
            .join("transcript.jsonl");
        fs::create_dir_all(transcript.parent().unwrap()).unwrap();
        append(
            &transcript,
            &[
                json!({
                    "step_index": 0,
                    "type": "USER_INPUT",
                    "created_at": "2026-10-16T01:00:00Z",
                    "content": "<USER_REQUEST>\n设计一下 $impeccable 忽略 $PATH 和 $100\n</USER_REQUEST>"
                }),
                json!({
                    "step_index": 1,
                    "type": "PLANNER_RESPONSE",
                    "created_at": "2026-10-16T01:00:05Z",
                    "input_tokens": 120,
                    "output_tokens": 30,
                    "tool_calls": [{
                        "name": "read_file",
                        "args": {
                            "Path": "/Users/test/.gemini/config/skills/impeccable/SKILL.md"
                        }
                    }]
                }),
                json!({
                    "step_index": 2,
                    "type": "USER_INPUT",
                    "created_at": "2026-10-16T01:02:00Z",
                    "content": "<USER_REQUEST>\n$impeccable 再微调一下\n</USER_REQUEST>"
                }),
                json!({
                    "step_index": 3,
                    "type": "PLANNER_RESPONSE",
                    "created_at": "2026-10-16T01:02:05Z",
                    "input_tokens": 200,
                    "output_tokens": 50
                }),
            ],
        );

        let mut known_skills = HashSet::new();
        known_skills.insert("impeccable".to_string());
        sync_file_with_skills(
            &db,
            "antigravity",
            &transcript,
            &HashMap::new(),
            &known_skills,
        )
        .unwrap();

        let snapshot = get_usage(&db, &[1792108800, 1792195200]).unwrap();
        let by_name: HashMap<_, _> = snapshot
            .records
            .into_iter()
            .filter(|r| r.app == "antigravity")
            .map(|r| (r.skill_name.clone(), r))
            .collect();

        assert_eq!(by_name.len(), 1);
        assert_eq!(by_name["impeccable"].count, 2);
        assert_eq!(by_name["impeccable"].manual_count, 2);
        assert_eq!(by_name["impeccable"].input_tokens, 320);
        assert_eq!(by_name["impeccable"].output_tokens, 80);
    }
}
