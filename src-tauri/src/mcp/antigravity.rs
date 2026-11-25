//! Antigravity MCP synchronization and import module.
//!
//! Antigravity reads user-level MCP servers from `~/.gemini/config/mcp_config.json`
//! under the top-level `mcpServers` object. It supports `stdio` (`command`, `args`, `env`)
//! and Streamable HTTP (`url`, or legacy `serverUrl` on import), and does not support
//! legacy HTTP+SSE (`sse`).

use serde_json::{json, Map, Value};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};

use crate::app_config::{AppType, McpApps, McpServer};
use crate::config::atomic_write_private;
use crate::error::AppError;
use crate::store::AppState;

use super::validation::validate_server_spec;

fn write_lock() -> &'static Mutex<()> {
    static LOCK: OnceLock<Mutex<()>> = OnceLock::new();
    LOCK.get_or_init(|| Mutex::new(()))
}

fn read_mcp_config_at(path: &Path) -> Result<Value, AppError> {
    if !path.exists() {
        return Ok(json!({}));
    }
    let content = std::fs::read_to_string(path).map_err(|e| AppError::io(path, e))?;
    if content.trim().is_empty() {
        return Ok(json!({}));
    }
    let value: Value = serde_json::from_str(&content).map_err(|e| AppError::json(path, e))?;
    if !value.is_object() {
        return Err(AppError::McpValidation(format!(
            "{} root must be a JSON object",
            path.display()
        )));
    }
    Ok(value)
}

fn ensure_mcp_servers_map_at<'a>(
    root: &'a mut Value,
    path: &Path,
) -> Result<&'a mut Map<String, Value>, AppError> {
    let root_obj = root.as_object_mut().ok_or_else(|| {
        AppError::McpValidation(format!("{} root must be a JSON object", path.display()))
    })?;
    if !root_obj.contains_key("mcpServers") {
        root_obj.insert("mcpServers".to_string(), Value::Object(Map::new()));
    }
    root_obj
        .get_mut("mcpServers")
        .and_then(Value::as_object_mut)
        .ok_or_else(|| {
            AppError::McpValidation(format!(
                "{} mcpServers must be a JSON object",
                path.display()
            ))
        })
}

fn build_antigravity_entry(existing: Option<&Value>, spec: &Value) -> Result<Value, AppError> {
    validate_server_spec(spec)?;
    let obj = spec
        .as_object()
        .ok_or_else(|| AppError::McpValidation("MCP server spec must be a JSON object".into()))?;
    let mut out = existing
        .and_then(Value::as_object)
        .cloned()
        .unwrap_or_default();

    let typ = obj.get("type").and_then(Value::as_str).unwrap_or("stdio");
    match typ {
        "stdio" => {
            for key in ["type", "url", "serverUrl", "headers"] {
                out.remove(key);
            }
            let command = obj.get("command").and_then(Value::as_str).unwrap_or("");
            out.insert("command".to_string(), Value::String(command.to_string()));
            match obj.get("args").and_then(Value::as_array) {
                Some(args) if !args.is_empty() => {
                    out.insert("args".to_string(), Value::Array(args.clone()));
                }
                _ => {
                    out.remove("args");
                }
            }
            match obj.get("env").and_then(Value::as_object) {
                Some(env) if !env.is_empty() => {
                    out.insert("env".to_string(), Value::Object(env.clone()));
                }
                _ => {
                    out.remove("env");
                }
            }
        }
        "http" => {
            for key in ["type", "command", "args", "env", "cwd", "serverUrl"] {
                out.remove(key);
            }
            let url = obj.get("url").and_then(Value::as_str).unwrap_or("");
            out.insert("url".to_string(), Value::String(url.to_string()));
            match obj.get("headers").and_then(Value::as_object) {
                Some(headers) if !headers.is_empty() => {
                    out.insert("headers".to_string(), Value::Object(headers.clone()));
                }
                _ => {
                    out.remove("headers");
                }
            }
        }
        "sse" => {
            return Err(AppError::McpValidation(
                "Antigravity does not support legacy HTTP+SSE MCP servers; use stdio or Streamable HTTP (url) instead"
                    .into(),
            ));
        }
        other => {
            return Err(AppError::McpValidation(format!(
                "Unsupported Antigravity MCP server type '{other}'"
            )));
        }
    }

    Ok(Value::Object(out))
}

fn write_mcp_config_at(path: &Path, root: &Value) -> Result<(), AppError> {
    let mut text = serde_json::to_string_pretty(root)
        .map_err(|e| AppError::Message(format!("Failed to serialize Antigravity MCP JSON: {e}")))?;
    text.push('\n');
    atomic_write_private(path, text.as_bytes())
}

fn t3_mirror_paths(primary_path: &Path) -> Vec<PathBuf> {
    if !crate::settings::should_sync_antigravity_mcp_to_t3() {
        return Vec::new();
    }
    crate::antigravity_config::t3_mcp_config_paths()
        .into_iter()
        .filter(|path| path != primary_path)
        .collect()
}

fn sync_server_at(path: &Path, id: &str, spec: &Value) -> Result<(), AppError> {
    let mut root = read_mcp_config_at(path)?;
    let servers = ensure_mcp_servers_map_at(&mut root, path)?;
    let entry = build_antigravity_entry(servers.get(id), spec)?;
    servers.insert(id.to_string(), entry);
    write_mcp_config_at(path, &root)
}

fn remove_server_at(path: &Path, id: &str) -> Result<(), AppError> {
    if !path.exists() {
        return Ok(());
    }
    let mut root = read_mcp_config_at(path)?;
    let Some(servers) = root.get_mut("mcpServers").and_then(Value::as_object_mut) else {
        return Ok(());
    };
    if servers.remove(id).is_none() {
        return Ok(());
    }
    write_mcp_config_at(path, &root)
}

fn replace_servers_at(path: &Path, servers: &HashMap<String, Value>) -> Result<(), AppError> {
    if servers.is_empty() && !path.exists() {
        return Ok(());
    }
    let mut root = read_mcp_config_at(path)?;
    let existing = root
        .get("mcpServers")
        .and_then(Value::as_object)
        .cloned()
        .unwrap_or_default();
    let target = ensure_mcp_servers_map_at(&mut root, path)?;
    let mut next = Map::new();
    let mut ids: Vec<&String> = servers.keys().collect();
    ids.sort();
    for id in ids {
        let spec = &servers[id];
        next.insert(id.clone(), build_antigravity_entry(existing.get(id), spec)?);
    }
    *target = next;
    write_mcp_config_at(path, &root)
}

/// Sync a single MCP server to Antigravity's `mcp_config.json` (and T3 Code instances if enabled).
pub fn sync_server(id: &str, spec: &Value) -> Result<(), AppError> {
    let _guard = write_lock()
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    let primary_path = crate::antigravity_config::mcp_config_path();
    sync_server_at(&primary_path, id, spec)?;
    for t3_path in t3_mirror_paths(&primary_path) {
        sync_server_at(&t3_path, id, spec)?;
    }
    Ok(())
}

/// Remove a single MCP server from Antigravity's `mcp_config.json` (and T3 Code instances if enabled).
pub fn remove_server(id: &str) -> Result<(), AppError> {
    let _guard = write_lock()
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    let primary_path = crate::antigravity_config::mcp_config_path();
    remove_server_at(&primary_path, id)?;
    for t3_path in t3_mirror_paths(&primary_path) {
        remove_server_at(&t3_path, id)?;
    }
    Ok(())
}

/// Replace all Antigravity MCP servers in `mcp_config.json` with the given set.
#[allow(dead_code)]
pub fn replace_servers(servers: &HashMap<String, Value>) -> Result<(), AppError> {
    let _guard = write_lock()
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    let primary_path = crate::antigravity_config::mcp_config_path();
    replace_servers_at(&primary_path, servers)?;
    for t3_path in t3_mirror_paths(&primary_path) {
        replace_servers_at(&t3_path, servers)?;
    }
    Ok(())
}

fn sync_existing_to_t3_with(primary_path: &Path, t3_paths: &[PathBuf]) -> Result<usize, AppError> {
    let primary_root = read_mcp_config_at(primary_path)?;
    let primary_servers = primary_root
        .get("mcpServers")
        .and_then(Value::as_object)
        .cloned()
        .unwrap_or_default();

    let mut synced = 0usize;
    for t3_path in t3_paths {
        if t3_path == primary_path {
            continue;
        }
        let mut target_root = read_mcp_config_at(t3_path)?;
        let target_servers = ensure_mcp_servers_map_at(&mut target_root, t3_path)?;
        *target_servers = primary_servers.clone();
        write_mcp_config_at(t3_path, &target_root)?;
        synced += 1;
    }
    Ok(synced)
}

/// Mirror the current Antigravity `mcp_config.json` servers into all T3 Code Antigravity instances.
pub fn sync_existing_to_t3() -> Result<usize, AppError> {
    let _guard = write_lock()
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    let primary_path = crate::antigravity_config::mcp_config_path();
    let t3_paths = crate::antigravity_config::t3_mcp_config_paths();
    sync_existing_to_t3_with(&primary_path, &t3_paths)
}

fn normalize_imported_spec(raw: &Value) -> Option<Value> {
    let obj = raw.as_object()?;
    let mut out = Map::new();

    if let Some(cmd) = obj
        .get("command")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        out.insert("type".to_string(), Value::String("stdio".to_string()));
        out.insert("command".to_string(), Value::String(cmd.to_string()));
        if let Some(args) = obj.get("args").and_then(Value::as_array) {
            if !args.is_empty() {
                out.insert("args".to_string(), Value::Array(args.clone()));
            }
        }
        if let Some(env) = obj.get("env").and_then(Value::as_object) {
            if !env.is_empty() {
                out.insert("env".to_string(), Value::Object(env.clone()));
            }
        }
        return Some(Value::Object(out));
    }

    let url = obj
        .get("url")
        .or_else(|| obj.get("serverUrl"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())?;
    out.insert("type".to_string(), Value::String("http".to_string()));
    out.insert("url".to_string(), Value::String(url.to_string()));
    if let Some(headers) = obj.get("headers").and_then(Value::as_object) {
        if !headers.is_empty() {
            out.insert("headers".to_string(), Value::Object(headers.clone()));
        }
    }
    Some(Value::Object(out))
}

/// Import MCP servers from Antigravity's `mcp_config.json` into unified storage.
pub fn import(state: &AppState) -> Result<usize, AppError> {
    let path = crate::antigravity_config::mcp_config_path();
    if !path.exists() {
        return Ok(0);
    }
    let root = read_mcp_config_at(&path)?;
    let Some(map) = root.get("mcpServers").and_then(Value::as_object) else {
        return Ok(0);
    };

    let mut existing = state.db.get_all_mcp_servers()?;
    let mut changed = 0usize;

    for (id, raw_entry) in map {
        let Some(spec) = normalize_imported_spec(raw_entry) else {
            log::warn!("Skipping Antigravity MCP server '{id}': missing command or url");
            continue;
        };
        if let Err(err) = validate_server_spec(&spec) {
            log::warn!("Skipping invalid Antigravity MCP server '{id}': {err}");
            continue;
        }

        if let Some(mut server) = existing.shift_remove(id) {
            if !server.apps.antigravity {
                server.apps.antigravity = true;
                state.db.save_mcp_server(&server)?;
                changed += 1;
            }
        } else {
            let mut apps = McpApps::default();
            apps.set_enabled_for(&AppType::Antigravity, true);
            let server = McpServer {
                id: id.clone(),
                name: id.clone(),
                server: spec,
                apps,
                description: None,
                homepage: None,
                docs: None,
                tags: Vec::new(),
            };
            state.db.save_mcp_server(&server)?;
            changed += 1;
        }
    }

    Ok(changed)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn antigravity_mcp_builds_stdio_and_http_and_rejects_sse() {
        let stdio = build_antigravity_entry(
            Some(&json!({"customField": 42, "url": "https://old.example.com"})),
            &json!({"type": "stdio", "command": "npx", "args": ["-y", "mcp-test"]}),
        )
        .unwrap();
        assert_eq!(stdio["command"], "npx");
        assert_eq!(stdio["args"], json!(["-y", "mcp-test"]));
        assert_eq!(stdio["customField"], 42);
        assert!(stdio.get("type").is_none());
        assert!(stdio.get("url").is_none());

        let http = build_antigravity_entry(
            None,
            &json!({"type": "http", "url": "https://example.com/mcp", "headers": {"Authorization": "Bearer tok"}}),
        )
        .unwrap();
        assert_eq!(http["url"], "https://example.com/mcp");
        assert_eq!(http["headers"]["Authorization"], "Bearer tok");
        assert!(http.get("type").is_none());

        let sse = build_antigravity_entry(
            None,
            &json!({"type": "sse", "url": "https://example.com/sse"}),
        );
        assert!(sse.is_err());

        let imported =
            normalize_imported_spec(&json!({"serverUrl": "https://legacy.example.com/mcp"}))
                .unwrap();
        assert_eq!(imported["type"], "http");
        assert_eq!(imported["url"], "https://legacy.example.com/mcp");
    }

    #[test]
    fn sync_existing_to_t3_mirrors_mcp_servers_into_empty_or_existing_t3_configs() {
        let temp = tempfile::TempDir::new().unwrap();
        let primary = temp.path().join("primary/mcp_config.json");
        let t3_empty = temp.path().join("t3-a/config/mcp_config.json");
        let t3_existing = temp.path().join("t3-b/config/mcp_config.json");

        std::fs::create_dir_all(primary.parent().unwrap()).unwrap();
        std::fs::create_dir_all(t3_empty.parent().unwrap()).unwrap();
        std::fs::create_dir_all(t3_existing.parent().unwrap()).unwrap();

        std::fs::write(
            &primary,
            r#"{"mcpServers":{"apifox-new-mcp":{"command":"npx","args":["-y","apifox-mcp"]}}}"#,
        )
        .unwrap();
        std::fs::write(&t3_empty, "").unwrap();
        std::fs::write(
            &t3_existing,
            r#"{"otherKey":"keep","mcpServers":{"stale":{"command":"old"}}}"#,
        )
        .unwrap();

        let count =
            sync_existing_to_t3_with(&primary, &[t3_empty.clone(), t3_existing.clone()]).unwrap();
        assert_eq!(count, 2);

        let a: Value = serde_json::from_str(&std::fs::read_to_string(&t3_empty).unwrap()).unwrap();
        assert_eq!(a["mcpServers"]["apifox-new-mcp"]["command"], "npx");

        let b: Value =
            serde_json::from_str(&std::fs::read_to_string(&t3_existing).unwrap()).unwrap();
        assert_eq!(b["otherKey"], "keep");
        assert!(b["mcpServers"].get("stale").is_none());
        assert_eq!(b["mcpServers"]["apifox-new-mcp"]["command"], "npx");
    }
}
