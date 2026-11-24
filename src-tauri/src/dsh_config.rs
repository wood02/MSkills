//! DeepSeek Harness profile patches. Model selection and account login stay native.
use crate::{
    config::{atomic_write_private, get_home_dir},
    error::AppError,
};
use serde_json::{json, Value};
use serde_yaml::Value as Yaml;
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
};

pub(crate) fn home_dir() -> PathBuf {
    crate::settings::get_dsh_override_dir().unwrap_or_else(default_home_dir)
}

pub(crate) fn default_home_dir() -> PathBuf {
    let value = std::env::var("DSH_HOME").unwrap_or_default();
    resolve_default_home_dir(get_home_dir(), &value)
}

fn resolve_default_home_dir(home: PathBuf, value: &str) -> PathBuf {
    let value = value.trim();
    if value.is_empty() {
        home.join(".dsh")
    } else if value == "~" {
        home
    } else if let Some(rest) = value
        .strip_prefix("~/")
        .or_else(|| value.strip_prefix("~\\"))
    {
        home.join(rest)
    } else {
        PathBuf::from(value)
    }
}

pub(crate) fn profile_name(value: Option<&str>) -> String {
    value
        .map(str::trim)
        .filter(|p| !p.is_empty())
        .unwrap_or("web")
        .into()
}

pub(crate) fn profile_dir() -> Result<PathBuf, AppError> {
    let profile = profile_name(crate::settings::get_settings().dsh_profile.as_deref());
    if !profile
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_'))
    {
        return Err(AppError::InvalidInput("Invalid DSH profile name".into()));
    }
    Ok(home_dir().join("profiles").join(profile))
}

pub(crate) fn config_path() -> Result<PathBuf, AppError> {
    Ok(profile_dir()?.join("cordis.patch.yml"))
}

// Use DSH's exclusive <file>.lock protocol. A lock is stale only when it names a process that has exited.
struct FileLock(PathBuf);

fn clear_stale_lock(lock: &Path) -> bool {
    let Ok(text) = fs::read_to_string(lock) else {
        return false;
    };
    let Ok(pid) = text.trim().parse::<u32>() else {
        return false;
    };
    if pid == 0 || process_alive(pid) {
        return false;
    }
    // shortcut: re-reading narrows but does not close the race with another cleaner; fine while MSkills is single-instance.
    fs::read_to_string(lock).is_ok_and(|now| now == text) && fs::remove_file(lock).is_ok()
}

#[cfg(unix)]
fn process_alive(pid: u32) -> bool {
    let Ok(pid) = libc::pid_t::try_from(pid) else {
        return true;
    };
    // SAFETY: signal 0 performs only the existence and permission check.
    let alive = unsafe { libc::kill(pid, 0) == 0 };
    alive || std::io::Error::last_os_error().raw_os_error() == Some(libc::EPERM)
}

#[cfg(windows)]
fn process_alive(pid: u32) -> bool {
    use windows_sys::Win32::Foundation::{
        CloseHandle, GetLastError, ERROR_INVALID_PARAMETER, STILL_ACTIVE,
    };
    use windows_sys::Win32::System::Threading::{
        GetExitCodeProcess, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION,
    };
    // SAFETY: the handle is checked for null and closed before returning.
    unsafe {
        let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if handle.is_null() {
            return GetLastError() != ERROR_INVALID_PARAMETER;
        }
        let mut code = 0u32;
        let queried = GetExitCodeProcess(handle, &mut code) != 0;
        CloseHandle(handle);
        !queried || code == STILL_ACTIVE as u32
    }
}

impl FileLock {
    fn acquire(path: &Path) -> Result<Self, AppError> {
        fs::create_dir_all(
            path.parent()
                .ok_or_else(|| AppError::Config("Invalid DSH path".into()))?,
        )
        .map_err(|e| AppError::io(path, e))?;
        let lock = PathBuf::from(format!("{}.lock", path.display()));
        let mut options = fs::OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        let busy = |e: std::io::Error| {
            if e.kind() == std::io::ErrorKind::AlreadyExists {
                AppError::Conflict(
                    "DSH configuration is busy; retry after its current save finishes".into(),
                )
            } else {
                AppError::io(&lock, e)
            }
        };
        let mut file = match options.open(&lock) {
            Ok(file) => file,
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists && clear_stale_lock(&lock) => {
                options.open(&lock).map_err(busy)?
            }
            Err(e) => return Err(busy(e)),
        };
        let guard = Self(lock.clone());
        writeln!(file, "{}", std::process::id()).map_err(|e| AppError::io(&lock, e))?;
        Ok(guard)
    }
}
impl Drop for FileLock {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}

/// Detect real YAML `!!js` / `tag:yaml.org,2002:js` tags while ignoring YAML
/// comments (such as DSH's own default header comment mentioning `` `!!js` ``)
/// and quoted string literals.
fn yaml_contains_js_tag(text: &str) -> bool {
    for line in text.lines() {
        let bytes = line.as_bytes();
        let mut i = 0;
        let mut in_single = false;
        let mut in_double = false;
        let mut unquoted = String::with_capacity(line.len());

        while i < bytes.len() {
            let b = bytes[i];
            if in_single {
                if b == b'\'' {
                    if i + 1 < bytes.len() && bytes[i + 1] == b'\'' {
                        i += 2;
                        continue;
                    }
                    in_single = false;
                }
                i += 1;
                continue;
            }
            if in_double {
                if b == b'\\' && i + 1 < bytes.len() {
                    i += 2;
                    continue;
                }
                if b == b'"' {
                    in_double = false;
                }
                i += 1;
                continue;
            }
            if b == b'\'' {
                in_single = true;
                i += 1;
                continue;
            }
            if b == b'"' {
                in_double = true;
                i += 1;
                continue;
            }
            if b == b'#' && (i == 0 || bytes[i - 1].is_ascii_whitespace()) {
                break;
            }
            unquoted.push(b as char);
            i += 1;
        }

        if unquoted.contains("!!js") || unquoted.contains("tag:yaml.org,2002:js") {
            return true;
        }
    }
    false
}

fn read_yaml(path: &Path, empty: Yaml) -> Result<Yaml, AppError> {
    let text = match fs::read_to_string(path) {
        Ok(text) => text,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(empty),
        Err(e) => return Err(AppError::io(path, e)),
    };
    // serde_yaml discards global !!js tags. Refuse before parsing rather than turn code into literal strings.
    if yaml_contains_js_tag(&text) {
        return Err(AppError::Config(format!(
            "DSH YAML contains JavaScript expressions; edit it in DSH to preserve its dynamic configuration: {}",
            path.display()
        )));
    }
    let value: Yaml = serde_yaml::from_str(&text)
        .map_err(|_| AppError::Config(format!("Invalid DSH YAML: {}", path.display())))?;
    Ok(if value.is_null() { empty } else { value })
}

fn read_patch(path: &Path) -> Result<Vec<Yaml>, AppError> {
    read_yaml(path, Yaml::Sequence(vec![]))?
        .as_sequence()
        .cloned()
        .ok_or_else(|| AppError::Config("DSH patch must be a YAML sequence".into()))
}

fn write_yaml(path: &Path, value: &Yaml) -> Result<(), AppError> {
    let text = serde_yaml::to_string(value)
        .map_err(|_| AppError::Config("Cannot encode DSH configuration".into()))?;
    atomic_write_private(path, text.as_bytes())
}

fn restore(path: &Path, before: Option<Vec<u8>>) -> Result<(), AppError> {
    match before {
        Some(bytes) => atomic_write_private(path, &bytes),
        None => match fs::remove_file(path) {
            Ok(()) => Ok(()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(e) => Err(AppError::io(path, e)),
        },
    }
}

pub(crate) fn sync_mcp(id: &str, spec: Option<&Value>) -> Result<(), AppError> {
    sync_mcp_and_commit(id, spec, || Ok(()))
}

pub(crate) fn sync_mcp_and_commit<T>(
    id: &str,
    spec: Option<&Value>,
    commit: impl FnOnce() -> Result<T, AppError>,
) -> Result<T, AppError> {
    mutate_mcp(&profile_dir()?, id, spec, false, commit)
}

pub(crate) fn delete_mcp_and_commit<T>(
    id: &str,
    commit: impl FnOnce() -> Result<T, AppError>,
) -> Result<T, AppError> {
    mutate_mcp(&profile_dir()?, id, None, true, commit)
}

/// Whether the selected profile still holds a (possibly disabled) row for this server.
pub(crate) fn has_mcp(id: &str) -> bool {
    let name = mcp_name(id);
    let row_id = format!("mskills-mcp-{name}");
    config_path()
        .and_then(|path| read_patch(&path))
        .is_ok_and(|rows| {
            rows.iter()
                .filter_map(|r| r["insert"].as_sequence())
                .flatten()
                .any(|r| is_mcp_entry(r, &row_id, &name))
        })
}

fn is_mcp_entry(entry: &Yaml, row_id: &str, name: &str) -> bool {
    entry["id"].as_str() == Some(row_id)
        || (entry["name"].as_str() == Some("@deepseek-ai/dsh-mcp-client")
            && entry["config"]["serverName"].as_str() == Some(name))
}

fn mutate_mcp<T>(
    profile: &Path,
    id: &str,
    spec: Option<&Value>,
    delete: bool,
    commit: impl FnOnce() -> Result<T, AppError>,
) -> Result<T, AppError> {
    let _lock = FileLock::acquire(&profile.join("package.json"))?;
    let path = profile.join("cordis.patch.yml");
    let before = match fs::read(&path) {
        Ok(bytes) => Some(bytes),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => None,
        Err(e) => return Err(AppError::io(&path, e)),
    };
    let mut rows = read_patch(&path)?;
    patch_mcp(&mut rows, id, spec, delete)?;
    write_yaml(&path, &Yaml::Sequence(rows))?;
    match commit() {
        Ok(value) => Ok(value),
        Err(error) => {
            restore(&path, before)?;
            Err(error)
        }
    }
}

fn mcp_name(id: &str) -> String {
    if !id.is_empty()
        && id.len() <= 32
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '-'))
    {
        return id.into();
    }
    use sha2::{Digest, Sha256};
    format!("mskills-{:x}", Sha256::digest(id.as_bytes()))[..32].into()
}

fn patch_mcp(
    rows: &mut Vec<Yaml>,
    id: &str,
    spec: Option<&Value>,
    delete: bool,
) -> Result<(), AppError> {
    let name = mcp_name(id);
    let row_id = format!("mskills-mcp-{name}");
    if spec.is_none() && !delete {
        // Disable in place so fields tuned in DSH survive re-enabling.
        for entry in rows
            .iter_mut()
            .filter_map(|r| r["insert"].as_sequence_mut())
            .flatten()
            .filter(|r| is_mcp_entry(r, &row_id, &name))
        {
            entry["disabled"] = Yaml::Bool(true);
        }
        return Ok(());
    }
    let mut previous = None;
    for row in rows.iter_mut() {
        if let Some(inserts) = row["insert"].as_sequence_mut() {
            inserts.retain(|r| {
                let matches = is_mcp_entry(r, &row_id, &name);
                if matches {
                    previous = Some(r.clone());
                }
                !matches
            });
        }
    }
    rows.retain(|r| r["insert"].as_sequence().is_none_or(|a| !a.is_empty()));
    if let Some(spec) = spec {
        crate::mcp::validation::validate_server_spec(spec)?;
        let transport = match spec["type"]
            .as_str()
            .unwrap_or(if spec.get("command").is_some() {
                "stdio"
            } else {
                "http"
            }) {
            "stdio" => "stdio",
            "http" | "streamable-http" => "streamable-http",
            _ => {
                return Err(AppError::InvalidInput(
                    "DSH supports stdio and Streamable HTTP MCP transports".into(),
                ))
            }
        };
        let mut config = previous
            .as_ref()
            .map(|r| r["config"].clone())
            .unwrap_or_else(|| Yaml::Mapping(Default::default()));
        if !config.is_mapping() {
            return Err(AppError::Config(
                "Invalid native DSH MCP configuration".into(),
            ));
        }
        let object = config.as_mapping_mut().unwrap();
        for field in [
            "transport",
            "command",
            "args",
            "env",
            "cwd",
            "url",
            "headers",
        ] {
            object.remove(Yaml::String(field.into()));
        }
        for field in ["command", "args", "env", "cwd", "url", "headers"] {
            if let Some(value) = spec.get(field) {
                object.insert(
                    Yaml::String(field.into()),
                    serde_yaml::to_value(value)
                        .map_err(|_| AppError::InvalidInput("Invalid DSH MCP field".into()))?,
                );
            }
        }
        object.insert("transport".into(), Yaml::String(transport.into()));
        object.insert("serverName".into(), Yaml::String(name));
        let mut entry = previous.unwrap_or_else(|| {
            serde_yaml::to_value(json!({"id":row_id,"name":"@deepseek-ai/dsh-mcp-client"})).unwrap()
        });
        entry["config"] = config;
        entry
            .as_mapping_mut()
            .unwrap()
            .remove(Yaml::String("disabled".into()));
        let mut insert = serde_yaml::Mapping::new();
        insert.insert("insert".into(), Yaml::Sequence(vec![entry]));
        rows.push(Yaml::Mapping(insert));
    }
    Ok(())
}

pub(crate) fn import_mcp(state: &crate::store::AppState) -> Result<usize, AppError> {
    let rows = read_patch(&config_path()?)?;
    let existing = state.db.get_all_mcp_servers()?;
    let mut count = 0;
    for row in rows
        .iter()
        .filter_map(|r| r["insert"].as_sequence())
        .flatten()
    {
        if row["name"].as_str() != Some("@deepseek-ai/dsh-mcp-client") {
            continue;
        }
        let Ok(mut spec) = serde_yaml::from_value::<Value>(row["config"].clone()) else {
            continue;
        };
        let Some(id) = spec["serverName"].as_str().map(str::to_owned) else {
            continue;
        };
        let id = if row["id"].as_str() == Some(&format!("mskills-mcp-{id}")) {
            existing
                .keys()
                .find(|key| mcp_name(key) == id)
                .cloned()
                .unwrap_or(id)
        } else {
            id
        };
        spec["type"] = json!(match spec["transport"].as_str() {
            Some("stdio") => "stdio",
            Some("streamable-http") => "http",
            _ => continue,
        });
        spec.as_object_mut().unwrap().remove("transport");
        spec.as_object_mut().unwrap().remove("serverName");
        if crate::mcp::validation::validate_server_spec(&spec).is_err() {
            continue;
        }
        let enabled = row["disabled"].as_bool() != Some(true);
        if let Some(server) = existing.get(&id) {
            if server.server == spec {
                let mut server = server.clone();
                server.apps.dsh = enabled;
                state.db.save_mcp_server(&server)?;
            }
            continue;
        }
        state.db.save_mcp_server(&crate::app_config::McpServer {
            id: id.clone(),
            name: id,
            server: spec,
            apps: crate::app_config::McpApps {
                dsh: enabled,
                ..Default::default()
            },
            description: None,
            homepage: None,
            docs: None,
            tags: vec![],
        })?;
        count += 1;
    }
    Ok(count)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn dsh_default_home_preserves_environment_and_tilde_paths() {
        let home = std::env::temp_dir().join("dsh-home-test");
        assert_eq!(
            resolve_default_home_dir(home.clone(), "  "),
            home.join(".dsh")
        );
        assert_eq!(
            resolve_default_home_dir(home.clone(), " ~/custom-dsh "),
            home.join("custom-dsh")
        );
        assert_eq!(resolve_default_home_dir(home.clone(), "~"), home);
        let custom = std::env::temp_dir().join("dsh-custom-root");
        assert_eq!(
            resolve_default_home_dir(home, custom.to_str().unwrap()),
            custom
        );
    }

    #[test]
    fn dsh_rolls_back_mcp_when_commit_fails() {
        let dir = tempfile::tempdir().unwrap();
        let profile = dir.path().join("profiles/web");
        fs::create_dir_all(&profile).unwrap();
        let path = profile.join("cordis.patch.yml");
        let before = "- id: untouched\n  config: {keep: true}\n";
        fs::write(&path, before).unwrap();
        assert!(mutate_mcp(
            &profile,
            "echo",
            Some(&json!({"command":"node"})),
            false,
            || Err::<(), _>(AppError::Database("read only".into()))
        )
        .is_err());
        assert_eq!(fs::read_to_string(&path).unwrap(), before);
    }
    #[test]
    fn dsh_refuses_expression_documents_without_changing_their_bytes() {
        let dir = tempfile::tempdir().unwrap();
        let profile = dir.path().join("profiles/web");
        fs::create_dir_all(&profile).unwrap();
        let path = profile.join("cordis.patch.yml");
        for before in [
            "- id: unrelated\n  config:\n    value: !!js process.cwd()\n",
            "- id: llm-pi-ai\n  config:\n    providers: !<tag:yaml.org,2002:js> process.env.PROVIDERS\n",
        ] {
            fs::write(&path, before).unwrap();
            assert!(mutate_mcp(&profile, "echo", None, false, || Ok(())).is_err());
            assert_eq!(fs::read_to_string(&path).unwrap(), before);
        }
    }
    #[test]
    fn dsh_allows_header_comment_mentioning_js_tags() {
        let dir = tempfile::tempdir().unwrap();
        let profile = dir.path().join("profiles/desktop");
        fs::create_dir_all(&profile).unwrap();
        let path = profile.join("cordis.patch.yml");
        let with_header_comment = "\
# Your patch layer for this dsh profile, applied after every bundle layer:
# overrides, disables, and insert lists; `!!js` expressions allowed.
- id: ui-chat
  config:
    note: \"literal !!js string\"
";
        fs::write(&path, with_header_comment).unwrap();
        let rows = read_patch(&path).unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0]["id"].as_str(), Some("ui-chat"));
    }
    #[test]
    fn dsh_mcp_transports_and_removal_preserve_other_plugins() {
        let mut rows = vec![serde_yaml::from_str("id: unrelated\nconfig: {keep: true}").unwrap()];
        patch_mcp(&mut rows,"echo",Some(&json!({"type":"stdio","command":"node","args":["server.js"],"env":{"KEY":"value"}})),false).unwrap();
        assert_eq!(
            rows[1]["insert"][0]["config"]["transport"].as_str(),
            Some("stdio")
        );
        patch_mcp(
            &mut rows,
            "remote",
            Some(&json!({"type":"http","url":"https://example.com/mcp"})),
            false,
        )
        .unwrap();
        assert_eq!(
            rows[2]["insert"][0]["config"]["transport"].as_str(),
            Some("streamable-http")
        );
        assert!(patch_mcp(
            &mut rows,
            "bad",
            Some(&json!({"type":"sse","url":"https://example.com/sse"})),
            false,
        )
        .is_err());
        // Disabling keeps DSH-side tuning; re-enabling clears the flag without losing it.
        rows[1]["insert"][0]["config"]["timeout"] = Yaml::Number(30.into());
        patch_mcp(&mut rows, "echo", None, false).unwrap();
        assert_eq!(rows[1]["insert"][0]["disabled"].as_bool(), Some(true));
        patch_mcp(&mut rows, "echo", Some(&json!({"command":"node"})), false).unwrap();
        let echo = &rows[2]["insert"][0];
        assert!(echo["disabled"].is_null());
        assert_eq!(echo["config"]["timeout"].as_u64(), Some(30));
        patch_mcp(&mut rows, "echo", None, true).unwrap();
        assert_eq!(rows.len(), 2);
        assert_eq!(rows[0]["id"].as_str(), Some("unrelated"));
    }
    #[test]
    fn dsh_clears_only_locks_of_exited_processes() {
        let dir = tempfile::tempdir().unwrap();
        let target = dir.path().join("package.json");
        let lock = dir.path().join("package.json.lock");
        let mut child = std::process::Command::new(if cfg!(windows) { "cmd" } else { "true" })
            .args(if cfg!(windows) {
                &["/C", "exit"][..]
            } else {
                &[][..]
            })
            .spawn()
            .unwrap();
        child.wait().unwrap();
        fs::write(&lock, format!("{}\n", child.id())).unwrap();
        drop(FileLock::acquire(&target).unwrap());
        assert!(!lock.exists());
        for held in [format!("{}\n", std::process::id()), "not-a-pid\n".into()] {
            fs::write(&lock, &held).unwrap();
            assert!(FileLock::acquire(&target).is_err());
            assert_eq!(fs::read_to_string(&lock).unwrap(), held);
        }
    }
    #[test]
    fn dsh_profile_name_falls_back_to_web() {
        assert_eq!(profile_name(None), "web");
        assert_eq!(profile_name(Some("  ")), "web");
        assert_eq!(profile_name(Some(" desktop ")), "desktop");
    }
    #[test]
    fn dsh_refuses_busy_and_malformed_configuration() {
        let dir = tempfile::tempdir().unwrap();
        let profile = dir.path().join("profiles/web");
        fs::create_dir_all(&profile).unwrap();
        let path = profile.join("cordis.patch.yml");
        fs::write(&path, "invalid: document").unwrap();
        assert!(mutate_mcp(&profile, "echo", None, false, || Ok(())).is_err());
        assert_eq!(fs::read_to_string(&path).unwrap(), "invalid: document");
        fs::write(&path, "[]").unwrap();
        let lock = FileLock::acquire(&profile.join("package.json")).unwrap();
        assert!(mutate_mcp(&profile, "echo", None, false, || Ok(())).is_err());
        drop(lock);
    }
}
