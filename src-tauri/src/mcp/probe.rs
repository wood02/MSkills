//! MCP 服务器运行时连通性探测模块
//!
//! 通过只读的 MCP 协议握手（`initialize` -> `notifications/initialized` -> `tools/list`）
//! 验证 `stdio`、`http`（Streamable HTTP）和 `sse`（Legacy HTTP+SSE）传输层是否可用。

use futures::StreamExt;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::env;
use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::sync::watch;

use crate::commands::misc::effective_path_os;
use crate::error::AppError;

fn mask_url(url: &str) -> String {
    if let Ok(parsed) = url::Url::parse(url) {
        let host = parsed.host_str().unwrap_or("?");
        match parsed.port() {
            Some(port) => format!("{}://{}:{}", parsed.scheme(), host, port),
            None => format!("{}://{}", parsed.scheme(), host),
        }
    } else {
        url.to_string()
    }
}

const DEFAULT_PROBE_TIMEOUT_SECS: u64 = 20;
const MAX_ERROR_DETAIL_BYTES: usize = 2048;
const MAX_TOOL_PAGES: usize = 5;
const MAX_TOOLS_COLLECTED: usize = 200;
const MCP_PROTOCOL_VERSION: &str = "2025-03-26";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum McpTestStatus {
    Ok,
    AuthError,
    CommandNotFound,
    Timeout,
    ProtocolError,
    Failed,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum McpTransportKind {
    Stdio,
    Http,
    Sse,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpServerInfo {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub version: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub protocol_version: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpToolParam {
    pub name: String,
    #[serde(rename = "type")]
    pub param_type: String,
    pub required: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpToolInfo {
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub params: Vec<McpToolParam>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpTestResult {
    pub status: McpTestStatus,
    pub transport: McpTransportKind,
    pub latency_ms: u64,
    pub checked_at: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub server_info: Option<McpServerInfo>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tool_count: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tools: Option<Vec<McpToolInfo>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub http_status: Option<u16>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error_summary: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error_detail: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub hint: Option<String>,
}

static ACTIVE_TESTS: OnceLock<Mutex<HashMap<String, watch::Sender<bool>>>> = OnceLock::new();

fn active_tests() -> &'static Mutex<HashMap<String, watch::Sender<bool>>> {
    ACTIVE_TESTS.get_or_init(|| Mutex::new(HashMap::new()))
}

struct TestRegistrationGuard {
    test_id: Option<String>,
    _tx: watch::Sender<bool>,
}

impl Drop for TestRegistrationGuard {
    fn drop(&mut self) {
        if let Some(id) = self.test_id.as_ref() {
            if let Ok(mut map) = active_tests().lock() {
                map.remove(id);
            }
        }
    }
}

fn register_cancel_signal(test_id: Option<&str>) -> (watch::Receiver<bool>, TestRegistrationGuard) {
    let (tx, rx) = watch::channel(false);
    let owned_id = test_id
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    if let Some(id) = owned_id.as_ref() {
        if let Ok(mut map) = active_tests().lock() {
            if let Some(prev) = map.insert(id.clone(), tx.clone()) {
                let _ = prev.send(true);
            }
        }
    }
    (
        rx,
        TestRegistrationGuard {
            test_id: owned_id,
            _tx: tx,
        },
    )
}

/// 取消指定 `test_id` 的在途探测。
pub fn cancel_test(test_id: &str) -> bool {
    let trimmed = test_id.trim();
    if trimmed.is_empty() {
        return false;
    }
    if let Ok(map) = active_tests().lock() {
        if let Some(tx) = map.get(trimmed) {
            let _ = tx.send(true);
            return true;
        }
    }
    false
}

fn now_unix_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn truncate_utf8(input: &str, max_bytes: usize) -> String {
    if input.len() <= max_bytes {
        return input.to_string();
    }
    let mut end = max_bytes;
    while end > 0 && !input.is_char_boundary(end) {
        end -= 1;
    }
    format!("{}...(truncated)", &input[..end])
}

fn collect_secrets(spec: &Value) -> Vec<String> {
    let mut secrets = Vec::new();
    for field in ["headers", "env"] {
        if let Some(map) = spec.get(field).and_then(|v| v.as_object()) {
            for (k, v) in map {
                let Some(raw) = v.as_str() else { continue };
                let trimmed = raw.trim();
                if trimmed.len() < 4 {
                    continue;
                }
                let lower_key = k.to_ascii_lowercase();
                let is_sensitive_key = field == "headers"
                    || lower_key.contains("key")
                    || lower_key.contains("token")
                    || lower_key.contains("secret")
                    || lower_key.contains("password")
                    || lower_key.contains("auth");
                if is_sensitive_key {
                    secrets.push(trimmed.to_string());
                    if let Some(stripped) = trimmed
                        .strip_prefix("Bearer ")
                        .or_else(|| trimmed.strip_prefix("bearer "))
                    {
                        if stripped.trim().len() >= 4 {
                            secrets.push(stripped.trim().to_string());
                        }
                    }
                }
            }
        }
    }
    secrets.sort_by_key(|s| std::cmp::Reverse(s.len()));
    secrets.dedup();
    secrets
}

fn sanitize_text(raw: &str, spec: &Value, secrets: &[String]) -> String {
    let mut text = raw.to_string();
    if let Some(url) = spec.get("url").and_then(|v| v.as_str()) {
        if let Ok(mut parsed) = url::Url::parse(url) {
            if !parsed.username().is_empty() || parsed.password().is_some() {
                let _ = parsed.set_username("***");
                let _ = parsed.set_password(None);
                text = text.replace(url, parsed.as_str());
            } else {
                let masked = mask_url(url);
                if masked != url {
                    text = text.replace(url, &masked);
                }
            }
        }
    }
    for secret in secrets {
        if !secret.is_empty() {
            text = text.replace(secret, "***");
        }
    }
    truncate_utf8(text.trim(), MAX_ERROR_DETAIL_BYTES)
}

#[allow(clippy::too_many_arguments)]
fn make_failure_result(
    transport: McpTransportKind,
    started: Instant,
    status: McpTestStatus,
    http_status: Option<u16>,
    summary: impl Into<String>,
    detail: Option<String>,
    hint: Option<String>,
    spec: &Value,
    secrets: &[String],
) -> McpTestResult {
    let summary_clean = sanitize_text(&summary.into(), spec, secrets);
    let detail_clean = detail
        .map(|d| sanitize_text(&d, spec, secrets))
        .filter(|d| !d.is_empty());
    McpTestResult {
        status,
        transport,
        latency_ms: started.elapsed().as_millis() as u64,
        checked_at: now_unix_ms(),
        server_info: None,
        tool_count: None,
        tools: None,
        http_status,
        error_summary: Some(summary_clean),
        error_detail: detail_clean,
        hint,
    }
}

fn detect_transport(spec: &Value) -> Result<McpTransportKind, AppError> {
    if !spec.is_object() {
        return Err(AppError::McpValidation(
            "MCP 服务器连接定义必须为 JSON 对象".into(),
        ));
    }
    match spec.get("type").and_then(|v| v.as_str()) {
        None | Some("stdio") => Ok(McpTransportKind::Stdio),
        Some("http") => Ok(McpTransportKind::Http),
        Some("sse") => Ok(McpTransportKind::Sse),
        Some(other) => Err(AppError::McpValidation(format!(
            "不支持的 MCP 传输类型: {other}"
        ))),
    }
}

/// 测试给定的 MCP Server 配置规范（无需先落库）。
pub async fn probe_spec(spec: &Value, test_id: Option<&str>) -> Result<McpTestResult, AppError> {
    let timeout =
        crate::settings::get_mcp_probe_timeout_secs().unwrap_or(DEFAULT_PROBE_TIMEOUT_SECS);
    probe_spec_with_timeouts(spec, test_id, timeout, timeout).await
}

pub(crate) async fn probe_spec_with_timeouts(
    spec: &Value,
    test_id: Option<&str>,
    stdio_timeout_secs: u64,
    http_timeout_secs: u64,
) -> Result<McpTestResult, AppError> {
    let transport = detect_transport(spec)?;
    let secrets = collect_secrets(spec);
    let (mut cancel_rx, _guard) = register_cancel_signal(test_id);
    let started = Instant::now();

    match transport {
        McpTransportKind::Stdio => {
            probe_stdio(
                spec,
                started,
                Duration::from_secs(stdio_timeout_secs),
                &mut cancel_rx,
                &secrets,
            )
            .await
        }
        McpTransportKind::Http => {
            probe_http(
                spec,
                started,
                Duration::from_secs(http_timeout_secs),
                &mut cancel_rx,
                &secrets,
            )
            .await
        }
        McpTransportKind::Sse => {
            probe_sse(
                spec,
                started,
                Duration::from_secs(http_timeout_secs),
                &mut cancel_rx,
                &secrets,
            )
            .await
        }
    }
}

// ============================================================================
// JSON-RPC 2.0 请求与解析辅助
// ============================================================================

fn build_initialize_request(id: u64) -> Value {
    json!({
        "jsonrpc": "2.0",
        "id": id,
        "method": "initialize",
        "params": {
            "protocolVersion": MCP_PROTOCOL_VERSION,
            "capabilities": {},
            "clientInfo": {
                "name": "MSkills",
                "version": env!("CARGO_PKG_VERSION")
            }
        }
    })
}

fn build_initialized_notification() -> Value {
    json!({
        "jsonrpc": "2.0",
        "method": "notifications/initialized"
    })
}

fn build_tools_list_request(id: u64, cursor: Option<&str>) -> Value {
    match cursor {
        Some(c) => json!({
            "jsonrpc": "2.0",
            "id": id,
            "method": "tools/list",
            "params": { "cursor": c }
        }),
        None => json!({
            "jsonrpc": "2.0",
            "id": id,
            "method": "tools/list",
            "params": {}
        }),
    }
}

fn parse_server_info(result: &Value) -> McpServerInfo {
    let info = result.get("serverInfo");
    McpServerInfo {
        name: info
            .and_then(|v| v.get("name"))
            .and_then(|v| v.as_str())
            .map(str::to_string),
        version: info
            .and_then(|v| v.get("version"))
            .and_then(|v| v.as_str())
            .map(str::to_string),
        protocol_version: result
            .get("protocolVersion")
            .and_then(|v| v.as_str())
            .map(str::to_string),
    }
}

fn parse_tools_page(result: &Value) -> (Vec<McpToolInfo>, Option<String>) {
    let next_cursor = result
        .get("nextCursor")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .map(str::to_string);

    let Some(arr) = result.get("tools").and_then(|v| v.as_array()) else {
        return (Vec::new(), next_cursor);
    };

    let mut tools = Vec::with_capacity(arr.len());
    for item in arr {
        let Some(name) = item.get("name").and_then(|v| v.as_str()) else {
            continue;
        };
        let title = item
            .get("title")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string);
        let description = item
            .get("description")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string);

        let mut params = Vec::new();
        if let Some(schema) = item.get("inputSchema").and_then(|v| v.as_object()) {
            let required_set: HashSet<&str> = schema
                .get("required")
                .and_then(|v| v.as_array())
                .map(|list| list.iter().filter_map(|v| v.as_str()).collect())
                .unwrap_or_default();

            if let Some(props) = schema.get("properties").and_then(|v| v.as_object()) {
                for (prop_name, prop_val) in props {
                    let param_type = prop_val
                        .get("type")
                        .and_then(|v| v.as_str())
                        .or_else(|| {
                            prop_val
                                .get("enum")
                                .and_then(|v| v.as_array())
                                .map(|_| "enum")
                        })
                        .unwrap_or("any")
                        .to_string();
                    params.push(McpToolParam {
                        name: prop_name.clone(),
                        param_type,
                        required: required_set.contains(prop_name.as_str()),
                    });
                }
            }
        }

        tools.push(McpToolInfo {
            name: name.to_string(),
            title,
            description,
            params,
        });
    }

    (tools, next_cursor)
}

fn check_jsonrpc_response(msg: &Value) -> Result<&Value, (Option<i64>, String)> {
    if let Some(err) = msg.get("error") {
        let code = err.get("code").and_then(|v| v.as_i64());
        let message = err
            .get("message")
            .and_then(|v| v.as_str())
            .unwrap_or("Unknown JSON-RPC error")
            .to_string();
        return Err((code, message));
    }
    msg.get("result")
        .ok_or_else(|| (None, "JSON-RPC 响应缺少 result 字段".to_string()))
}

// ============================================================================
// STDIO 探测（含登录 Shell PATH 与进程组清理）
// ============================================================================

fn build_merged_path(env_override: Option<&serde_json::Map<String, Value>>) -> OsString {
    let mut parts: Vec<PathBuf> = Vec::new();
    if let Some(map) = env_override {
        if let Some(custom_path) = map.get("PATH").and_then(|v| v.as_str()) {
            parts.extend(env::split_paths(custom_path));
        }
    }
    if let Some(eff) = effective_path_os() {
        parts.extend(env::split_paths(&eff));
    } else if let Some(proc_path) = env::var_os("PATH") {
        parts.extend(env::split_paths(&proc_path));
    }
    env::join_paths(parts).unwrap_or_else(|_| env::var_os("PATH").unwrap_or_default())
}

fn resolve_command_path(cmd: &str, path_os: &OsString, cwd: Option<&str>) -> Option<PathBuf> {
    let trimmed = cmd.trim();
    if trimmed.is_empty() {
        return None;
    }

    if trimmed.contains('/') || trimmed.contains('\\') {
        let direct = Path::new(trimmed);
        if direct.is_file() {
            return Some(direct.to_path_buf());
        }
        if direct.is_relative() {
            if let Some(dir) = cwd {
                let joined = Path::new(dir).join(direct);
                if joined.is_file() {
                    return Some(joined);
                }
            }
        }
        return None;
    }

    #[cfg(windows)]
    let exts: Vec<String> = env::var("PATHEXT")
        .unwrap_or_else(|_| ".COM;.EXE;.BAT;.CMD".to_string())
        .split(';')
        .map(|s| s.trim().to_ascii_uppercase())
        .filter(|s| !s.is_empty())
        .collect();

    for dir in env::split_paths(path_os) {
        let candidate = dir.join(trimmed);
        if candidate.is_file() {
            return Some(candidate);
        }
        #[cfg(windows)]
        {
            for ext in &exts {
                let with_ext = dir.join(format!("{trimmed}{ext}"));
                if with_ext.is_file() {
                    return Some(with_ext);
                }
            }
        }
    }
    None
}

async fn kill_process_tree(child: &mut tokio::process::Child) {
    #[cfg(not(windows))]
    if let Some(pid) = child.id() {
        unsafe {
            libc::kill(-(pid as libc::pid_t), libc::SIGKILL);
        }
    }
    #[cfg(windows)]
    if let Some(pid) = child.id() {
        let _ = std::process::Command::new("taskkill")
            .args(["/PID", &pid.to_string(), "/T", "/F"])
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
    }
    let _ = child.kill().await;
    let _ = child.wait().await;
}

async fn probe_stdio(
    spec: &Value,
    started: Instant,
    timeout: Duration,
    cancel_rx: &mut watch::Receiver<bool>,
    secrets: &[String],
) -> Result<McpTestResult, AppError> {
    let cmd_str = spec
        .get("command")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .unwrap_or("");
    if cmd_str.is_empty() {
        return Err(AppError::McpValidation(
            "stdio 类型的 MCP 服务器缺少 command 字段".into(),
        ));
    }

    let args: Vec<String> = spec
        .get("args")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|v| v.as_str().map(str::to_string))
                .collect()
        })
        .unwrap_or_default();

    let env_map = spec.get("env").and_then(|v| v.as_object());
    let cwd = spec
        .get("cwd")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty());

    let merged_path = build_merged_path(env_map);
    let Some(resolved_bin) = resolve_command_path(cmd_str, &merged_path, cwd) else {
        return Ok(make_failure_result(
            McpTransportKind::Stdio,
            started,
            McpTestStatus::CommandNotFound,
            None,
            format!("命令未找到: {cmd_str}"),
            Some(format!("在有效 PATH 中未找到可执行文件 '{cmd_str}'")),
            Some("请确认已安装该 CLI，或在配置中填写可执行文件的绝对路径。".into()),
            spec,
            secrets,
        ));
    };

    #[cfg(windows)]
    let mut command = {
        let ext = resolved_bin
            .extension()
            .and_then(|e| e.to_str())
            .map(|s| s.to_ascii_lowercase());
        if matches!(ext.as_deref(), Some("cmd") | Some("bat")) {
            let mut c = tokio::process::Command::new("cmd");
            c.arg("/C").arg(&resolved_bin).args(&args);
            c
        } else {
            let mut c = tokio::process::Command::new(&resolved_bin);
            c.args(&args);
            c
        }
    };

    #[cfg(not(windows))]
    let mut command = {
        let mut c = tokio::process::Command::new(&resolved_bin);
        c.args(&args);
        c
    };

    command
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .env("PATH", &merged_path)
        .kill_on_drop(true);

    if let Some(dir) = cwd {
        command.current_dir(dir);
    }
    if let Some(map) = env_map {
        for (k, v) in map {
            if k != "PATH" {
                if let Some(val) = v.as_str() {
                    command.env(k, val);
                }
            }
        }
    }

    #[cfg(not(windows))]
    unsafe {
        command.pre_exec(|| {
            if libc::setsid() == -1 {
                return Err(std::io::Error::last_os_error());
            }
            Ok(())
        });
    }

    let mut child = match command.spawn() {
        Ok(c) => c,
        Err(e) => {
            let status = if e.kind() == std::io::ErrorKind::NotFound {
                McpTestStatus::CommandNotFound
            } else {
                McpTestStatus::Failed
            };
            return Ok(make_failure_result(
                McpTransportKind::Stdio,
                started,
                status,
                None,
                format!("启动进程失败: {e}"),
                None,
                None,
                spec,
                secrets,
            ));
        }
    };

    let mut stdin = child.stdin.take().expect("stdin piped");
    let stdout = child.stdout.take().expect("stdout piped");
    let stderr = child.stderr.take().expect("stderr piped");

    // 后台收集 stderr 尾部，防止子进程写满管道阻塞
    let stderr_task = tokio::spawn(async move {
        let mut reader = BufReader::new(stderr).lines();
        let mut buf = String::new();
        while let Ok(Some(line)) = reader.next_line().await {
            if !buf.is_empty() {
                buf.push('\n');
            }
            buf.push_str(&line);
            if buf.len() > MAX_ERROR_DETAIL_BYTES * 2 {
                let keep_from = buf.len() - MAX_ERROR_DETAIL_BYTES;
                let cut = (keep_from..buf.len())
                    .find(|&i| buf.is_char_boundary(i))
                    .unwrap_or(buf.len());
                buf = buf[cut..].to_string();
            }
        }
        buf
    });

    let mut stdout_lines = BufReader::new(stdout).lines();

    let session_fut = async {
        let init_req = serde_json::to_string(&build_initialize_request(1))
            .map_err(|e| format!("序列化失败: {e}"))?;
        stdin
            .write_all(format!("{init_req}\n").as_bytes())
            .await
            .map_err(|e| format!("写入 stdin 失败: {e}"))?;
        stdin
            .flush()
            .await
            .map_err(|e| format!("刷新 stdin 失败: {e}"))?;

        let init_msg = read_rpc_response(&mut stdout_lines, 1).await?;
        let init_result = check_jsonrpc_response(&init_msg)
            .map_err(|(_, msg)| format!("initialize 返回错误: {msg}"))?;
        let server_info = parse_server_info(init_result);

        let notif = serde_json::to_string(&build_initialized_notification())
            .map_err(|e| format!("序列化失败: {e}"))?;
        stdin
            .write_all(format!("{notif}\n").as_bytes())
            .await
            .map_err(|e| format!("写入 initialized 通知失败: {e}"))?;
        stdin
            .flush()
            .await
            .map_err(|e| format!("刷新 stdin 失败: {e}"))?;

        let mut all_tools = Vec::new();
        let mut cursor: Option<String> = None;
        let mut req_id = 2u64;

        for _ in 0..MAX_TOOL_PAGES {
            let list_req =
                serde_json::to_string(&build_tools_list_request(req_id, cursor.as_deref()))
                    .map_err(|e| format!("序列化失败: {e}"))?;
            stdin
                .write_all(format!("{list_req}\n").as_bytes())
                .await
                .map_err(|e| format!("写入 tools/list 失败: {e}"))?;
            stdin
                .flush()
                .await
                .map_err(|e| format!("刷新 stdin 失败: {e}"))?;

            let list_msg = read_rpc_response(&mut stdout_lines, req_id).await?;
            match check_jsonrpc_response(&list_msg) {
                Ok(result) => {
                    let (page_tools, next) = parse_tools_page(result);
                    all_tools.extend(page_tools);
                    if all_tools.len() >= MAX_TOOLS_COLLECTED || next.is_none() {
                        break;
                    }
                    cursor = next;
                    req_id += 1;
                }
                Err((Some(-32601), _)) => {
                    // 部分服务端仅实现 initialize 未声明 tools capability（Method not found）
                    break;
                }
                Err((_, msg)) => {
                    return Err(format!("tools/list 返回错误: {msg}"));
                }
            }
        }

        all_tools.truncate(MAX_TOOLS_COLLECTED);
        Ok::<_, String>((server_info, all_tools))
    };

    let outcome = tokio::select! {
        res = tokio::time::timeout(timeout, session_fut) => {
            match res {
                Ok(inner) => Ok(inner),
                Err(_) => Err(McpTestStatus::Timeout),
            }
        }
        _ = cancel_rx.changed() => {
            Err(McpTestStatus::Failed)
        }
    };

    drop(stdin);
    kill_process_tree(&mut child).await;
    let stderr_tail = tokio::time::timeout(Duration::from_millis(200), stderr_task)
        .await
        .ok()
        .and_then(|r| r.ok())
        .unwrap_or_default();

    match outcome {
        Ok(Ok((server_info, tools))) => Ok(McpTestResult {
            status: McpTestStatus::Ok,
            transport: McpTransportKind::Stdio,
            latency_ms: started.elapsed().as_millis() as u64,
            checked_at: now_unix_ms(),
            server_info: Some(server_info),
            tool_count: Some(tools.len()),
            tools: Some(tools),
            http_status: None,
            error_summary: None,
            error_detail: None,
            hint: None,
        }),
        Ok(Err(err_msg)) => {
            let is_proto = err_msg.contains("JSON") || err_msg.contains("协议");
            Ok(make_failure_result(
                McpTransportKind::Stdio,
                started,
                if is_proto {
                    McpTestStatus::ProtocolError
                } else {
                    McpTestStatus::Failed
                },
                None,
                err_msg,
                (!stderr_tail.trim().is_empty()).then_some(stderr_tail),
                Some("请检查命令参数、环境变量或依赖包是否完整。".into()),
                spec,
                secrets,
            ))
        }
        Err(McpTestStatus::Timeout) => Ok(make_failure_result(
            McpTransportKind::Stdio,
            started,
            McpTestStatus::Timeout,
            None,
            format!(
                "连接超时（{}s）· 未在超时前完成 MCP 握手",
                timeout.as_secs()
            ),
            (!stderr_tail.trim().is_empty()).then_some(stderr_tail),
            Some("若首次通过 npx/uvx 拉取包，可能耗时较长；可检查网络或代理设置后重试。".into()),
            spec,
            secrets,
        )),
        Err(_) => Ok(make_failure_result(
            McpTransportKind::Stdio,
            started,
            McpTestStatus::Failed,
            None,
            "检测已取消",
            None,
            None,
            spec,
            secrets,
        )),
    }
}

async fn read_rpc_response<R: tokio::io::AsyncBufRead + Unpin>(
    lines: &mut tokio::io::Lines<R>,
    expected_id: u64,
) -> Result<Value, String> {
    loop {
        match lines.next_line().await {
            Ok(Some(line)) => {
                let trimmed = line.trim();
                if trimmed.is_empty() || !trimmed.starts_with('{') {
                    // 跳过非 JSON 启动输出或空行
                    continue;
                }
                let Ok(val) = serde_json::from_str::<Value>(trimmed) else {
                    continue;
                };
                if val.get("id").and_then(|v| v.as_u64()) == Some(expected_id) {
                    return Ok(val);
                }
            }
            Ok(None) => {
                return Err("MCP 进程在完成握手前已退出 (EOF)".to_string());
            }
            Err(e) => {
                return Err(format!("读取 stdout 失败: {e}"));
            }
        }
    }
}

// ============================================================================
// HTTP (Streamable HTTP) 与 SSE (Legacy HTTP+SSE) 探测
// ============================================================================

fn is_loopback_url(raw_url: &str) -> bool {
    url::Url::parse(raw_url)
        .ok()
        .and_then(|u| {
            u.host_str().map(|host| {
                host.eq_ignore_ascii_case("localhost")
                    || host
                        .parse::<std::net::IpAddr>()
                        .map(|ip| ip.is_loopback())
                        .unwrap_or(false)
            })
        })
        .unwrap_or(false)
}

fn build_probe_http_client(
    timeout: Duration,
    target_url: &str,
) -> Result<reqwest::Client, AppError> {
    let mut builder = reqwest::Client::builder()
        .timeout(timeout)
        .connect_timeout(Duration::from_secs(10));

    if is_loopback_url(target_url) {
        builder = builder.no_proxy();
    }

    builder
        .build()
        .map_err(|e| AppError::McpValidation(format!("构建 HTTP 客户端失败: {e}")))
}

fn apply_custom_headers(mut req: reqwest::RequestBuilder, spec: &Value) -> reqwest::RequestBuilder {
    if let Some(headers) = spec.get("headers").and_then(|v| v.as_object()) {
        for (k, v) in headers {
            if let Some(val) = v.as_str() {
                req = req.header(k, val);
            }
        }
    }
    req
}

fn extract_http_url(spec: &Value) -> Result<String, AppError> {
    let url = spec
        .get("url")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .unwrap_or("");
    if url.is_empty() {
        return Err(AppError::McpValidation("MCP 服务器缺少 url 字段".into()));
    }
    url::Url::parse(url).map_err(|e| AppError::McpValidation(format!("URL 格式无效: {e}")))?;
    Ok(url.to_string())
}

fn parse_sse_json_for_id(body: &str, expected_id: u64) -> Option<Value> {
    let mut data_lines: Vec<&str> = Vec::new();
    for line in body.lines().chain(std::iter::once("")) {
        let line = line.trim_end_matches('\r');
        if line.is_empty() {
            if !data_lines.is_empty() {
                let payload = data_lines.join("\n");
                data_lines.clear();
                if let Ok(val) = serde_json::from_str::<Value>(&payload) {
                    if val.get("id").and_then(|v| v.as_u64()) == Some(expected_id) {
                        return Some(val);
                    }
                }
            }
            continue;
        }
        if let Some(data) = line.strip_prefix("data:") {
            data_lines.push(data.trim_start());
        }
    }
    None
}

async fn post_streamable_jsonrpc(
    client: &reqwest::Client,
    url: &str,
    spec: &Value,
    session_id: Option<&str>,
    payload: &Value,
    expected_id: Option<u64>,
) -> Result<
    (Option<String>, Option<Value>),
    (
        McpTestStatus,
        Option<u16>,
        String,
        Option<String>,
        Option<String>,
    ),
> {
    let mut req = client
        .post(url)
        .header("Content-Type", "application/json")
        .header("Accept", "application/json, text/event-stream");
    if let Some(sid) = session_id {
        req = req.header("Mcp-Session-Id", sid);
    }
    req = apply_custom_headers(req, spec).json(payload);

    let resp = req.send().await.map_err(|e| {
        if e.is_timeout() {
            (
                McpTestStatus::Timeout,
                None,
                "HTTP 请求超时".to_string(),
                Some(e.to_string()),
                Some("请检查网络连通性或全局代理设置。".to_string()),
            )
        } else {
            (
                McpTestStatus::Failed,
                None,
                format!("HTTP 请求失败: {e}"),
                Some(e.to_string()),
                Some("请确认服务地址可访问、TLS 证书有效或本地端口已启动。".to_string()),
            )
        }
    })?;

    let status = resp.status();
    let status_code = status.as_u16();
    let next_sid = resp
        .headers()
        .get("mcp-session-id")
        .and_then(|v| v.to_str().ok())
        .map(str::to_string);
    let content_type = resp
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_ascii_lowercase();
    let has_www_auth = resp
        .headers()
        .contains_key(reqwest::header::WWW_AUTHENTICATE);

    let body_text = resp.text().await.unwrap_or_default();

    if status_code == 401 || status_code == 403 || has_www_auth {
        return Err((
            McpTestStatus::AuthError,
            Some(status_code),
            format!("HTTP {status_code} · 鉴权失败或凭据已过期"),
            Some(body_text),
            Some("请检查 headers 中的 Token / API Key 是否正确或已过期。".to_string()),
        ));
    }
    if status_code == 405 {
        return Err((
            McpTestStatus::ProtocolError,
            Some(status_code),
            "HTTP 405 Method Not Allowed".to_string(),
            Some(body_text),
            Some(
                "服务端拒绝 POST 请求，可能使用旧版 HTTP+SSE 协议，建议将类型切换为 sse。"
                    .to_string(),
            ),
        ));
    }
    if !status.is_success() {
        return Err((
            McpTestStatus::Failed,
            Some(status_code),
            format!("HTTP 请求返回 {status_code}"),
            Some(body_text),
            None,
        ));
    }

    let Some(exp_id) = expected_id else {
        return Ok((next_sid, None));
    };

    if content_type.contains("text/event-stream") {
        let parsed = parse_sse_json_for_id(&body_text, exp_id).ok_or_else(|| {
            (
                McpTestStatus::ProtocolError,
                Some(status_code),
                "SSE 响应流中未找到匹配的 JSON-RPC 消息".to_string(),
                Some(body_text.clone()),
                None,
            )
        })?;
        return Ok((next_sid, Some(parsed)));
    }

    let parsed = serde_json::from_str::<Value>(&body_text).map_err(|_| {
        (
            McpTestStatus::ProtocolError,
            Some(status_code),
            "响应体不是有效的 JSON-RPC 格式".to_string(),
            Some(body_text),
            Some("请确认该 URL 为 MCP 端点而非普通网页或 REST API。".to_string()),
        )
    })?;

    Ok((next_sid, Some(parsed)))
}

async fn probe_http(
    spec: &Value,
    started: Instant,
    timeout: Duration,
    cancel_rx: &mut watch::Receiver<bool>,
    secrets: &[String],
) -> Result<McpTestResult, AppError> {
    let url = extract_http_url(spec)?;
    let client = build_probe_http_client(timeout, &url)?;

    let session_fut = async {
        let (sid, init_msg_opt) = post_streamable_jsonrpc(
            &client,
            &url,
            spec,
            None,
            &build_initialize_request(1),
            Some(1),
        )
        .await?;
        let init_msg = init_msg_opt.ok_or_else(|| {
            (
                McpTestStatus::ProtocolError,
                None,
                "initialize 响应为空".to_string(),
                None,
                None,
            )
        })?;
        let init_result = check_jsonrpc_response(&init_msg).map_err(|(_, m)| {
            (
                McpTestStatus::ProtocolError,
                None,
                format!("initialize 返回错误: {m}"),
                None,
                None,
            )
        })?;
        let server_info = parse_server_info(init_result);

        // notifications/initialized（部分服务端不严格要求但按规范发送）
        let _ = post_streamable_jsonrpc(
            &client,
            &url,
            spec,
            sid.as_deref(),
            &build_initialized_notification(),
            None,
        )
        .await;

        let mut all_tools = Vec::new();
        let mut cursor: Option<String> = None;
        let mut req_id = 2u64;

        for _ in 0..MAX_TOOL_PAGES {
            let (_, list_msg_opt) = post_streamable_jsonrpc(
                &client,
                &url,
                spec,
                sid.as_deref(),
                &build_tools_list_request(req_id, cursor.as_deref()),
                Some(req_id),
            )
            .await?;

            let list_msg = list_msg_opt.ok_or_else(|| {
                (
                    McpTestStatus::ProtocolError,
                    None,
                    "tools/list 响应为空".to_string(),
                    None,
                    None,
                )
            })?;

            match check_jsonrpc_response(&list_msg) {
                Ok(result) => {
                    let (page_tools, next) = parse_tools_page(result);
                    all_tools.extend(page_tools);
                    if all_tools.len() >= MAX_TOOLS_COLLECTED || next.is_none() {
                        break;
                    }
                    cursor = next;
                    req_id += 1;
                }
                Err((Some(-32601), _)) => break,
                Err((_, m)) => {
                    return Err((
                        McpTestStatus::ProtocolError,
                        None,
                        format!("tools/list 返回错误: {m}"),
                        None,
                        None,
                    ));
                }
            }
        }

        if let Some(session_id) = sid {
            let del = apply_custom_headers(client.delete(&url), spec)
                .header("Mcp-Session-Id", session_id);
            let _ = del.send().await;
        }

        all_tools.truncate(MAX_TOOLS_COLLECTED);
        Ok::<
            _,
            (
                McpTestStatus,
                Option<u16>,
                String,
                Option<String>,
                Option<String>,
            ),
        >((server_info, all_tools))
    };

    tokio::select! {
        res = tokio::time::timeout(timeout, session_fut) => {
            match res {
                Ok(Ok((server_info, tools))) => Ok(McpTestResult {
                    status: McpTestStatus::Ok,
                    transport: McpTransportKind::Http,
                    latency_ms: started.elapsed().as_millis() as u64,
                    checked_at: now_unix_ms(),
                    server_info: Some(server_info),
                    tool_count: Some(tools.len()),
                    tools: Some(tools),
                    http_status: Some(200),
                    error_summary: None,
                    error_detail: None,
                    hint: None,
                }),
                Ok(Err((st, code, summary, detail, hint))) => Ok(make_failure_result(
                    McpTransportKind::Http,
                    started,
                    st,
                    code,
                    summary,
                    detail,
                    hint,
                    spec,
                    secrets,
                )),
                Err(_) => Ok(make_failure_result(
                    McpTransportKind::Http,
                    started,
                    McpTestStatus::Timeout,
                    None,
                    format!("连接超时（{}s）", timeout.as_secs()),
                    None,
                    Some("请检查网络、代理或远端服务状态。".into()),
                    spec,
                    secrets,
                )),
            }
        }
        _ = cancel_rx.changed() => Ok(make_failure_result(
            McpTransportKind::Http,
            started,
            McpTestStatus::Failed,
            None,
            "检测已取消",
            None,
            None,
            spec,
            secrets,
        )),
    }
}

async fn probe_sse(
    spec: &Value,
    started: Instant,
    timeout: Duration,
    cancel_rx: &mut watch::Receiver<bool>,
    secrets: &[String],
) -> Result<McpTestResult, AppError> {
    let url = extract_http_url(spec)?;
    let base_url =
        url::Url::parse(&url).map_err(|e| AppError::McpValidation(format!("URL 格式无效: {e}")))?;
    let client = build_probe_http_client(timeout, &url)?;

    let session_fut = async {
        let req =
            apply_custom_headers(client.get(&url), spec).header("Accept", "text/event-stream");
        let resp = req.send().await.map_err(|e| {
            (
                if e.is_timeout() {
                    McpTestStatus::Timeout
                } else {
                    McpTestStatus::Failed
                },
                None,
                format!("SSE 连接失败: {e}"),
                Some(e.to_string()),
                Some("请检查 URL 与网络连接。".to_string()),
            )
        })?;

        let status_code = resp.status().as_u16();
        let has_www_auth = resp
            .headers()
            .contains_key(reqwest::header::WWW_AUTHENTICATE);
        let content_type = resp
            .headers()
            .get(reqwest::header::CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .unwrap_or("")
            .to_ascii_lowercase();

        if status_code == 401 || status_code == 403 || has_www_auth {
            let body = resp.text().await.unwrap_or_default();
            return Err((
                McpTestStatus::AuthError,
                Some(status_code),
                format!("HTTP {status_code} · 鉴权失败或凭据已过期"),
                Some(body),
                Some("请检查 headers 中的 Token / API Key。".to_string()),
            ));
        }

        if !resp.status().is_success() {
            let body = resp.text().await.unwrap_or_default();
            return Err((
                McpTestStatus::Failed,
                Some(status_code),
                format!("SSE 端点返回 HTTP {status_code}"),
                Some(body),
                (status_code == 405).then(|| {
                    "服务端拒绝 GET SSE，可能使用的是 Streamable HTTP，建议将类型切换为 http。"
                        .to_string()
                }),
            ));
        }

        if !content_type.contains("text/event-stream") {
            let body = resp.text().await.unwrap_or_default();
            return Err((
                McpTestStatus::ProtocolError,
                Some(status_code),
                format!("响应 Content-Type 非 text/event-stream ({content_type})"),
                Some(body),
                Some("若该服务为 Streamable HTTP，请将类型切换为 http。".to_string()),
            ));
        }

        let mut stream = resp.bytes_stream();
        let mut sse_buf = String::new();

        // 1. 等待 endpoint 事件
        let endpoint_str = loop {
            let (event_name, data) =
                next_sse_event(&mut stream, &mut sse_buf)
                    .await
                    .map_err(|m| {
                        (
                            McpTestStatus::ProtocolError,
                            Some(status_code),
                            m,
                            None,
                            None,
                        )
                    })?;
            if event_name.as_deref() == Some("endpoint") && !data.trim().is_empty() {
                break data.trim().to_string();
            }
        };

        let post_url = base_url
            .join(&endpoint_str)
            .map_err(|e| {
                (
                    McpTestStatus::ProtocolError,
                    Some(status_code),
                    format!("解析 SSE endpoint 地址失败: {e}"),
                    Some(endpoint_str),
                    None,
                )
            })?
            .to_string();

        // 2. 发送 initialize 并从 SSE 流等待 id=1
        post_sse_message(&client, &post_url, spec, &build_initialize_request(1)).await?;
        let init_msg = wait_sse_jsonrpc_id(&mut stream, &mut sse_buf, 1).await?;
        let init_result = check_jsonrpc_response(&init_msg).map_err(|(_, m)| {
            (
                McpTestStatus::ProtocolError,
                None,
                format!("initialize 返回错误: {m}"),
                None,
                None,
            )
        })?;
        let server_info = parse_server_info(init_result);

        let _ = post_sse_message(&client, &post_url, spec, &build_initialized_notification()).await;

        // 3. 发送 tools/list
        let mut all_tools = Vec::new();
        let mut cursor: Option<String> = None;
        let mut req_id = 2u64;
        for _ in 0..MAX_TOOL_PAGES {
            post_sse_message(
                &client,
                &post_url,
                spec,
                &build_tools_list_request(req_id, cursor.as_deref()),
            )
            .await?;
            let list_msg = wait_sse_jsonrpc_id(&mut stream, &mut sse_buf, req_id).await?;
            match check_jsonrpc_response(&list_msg) {
                Ok(result) => {
                    let (page_tools, next) = parse_tools_page(result);
                    all_tools.extend(page_tools);
                    if all_tools.len() >= MAX_TOOLS_COLLECTED || next.is_none() {
                        break;
                    }
                    cursor = next;
                    req_id += 1;
                }
                Err((Some(-32601), _)) => break,
                Err((_, m)) => {
                    return Err((
                        McpTestStatus::ProtocolError,
                        None,
                        format!("tools/list 返回错误: {m}"),
                        None,
                        None,
                    ));
                }
            }
        }

        all_tools.truncate(MAX_TOOLS_COLLECTED);
        Ok::<
            _,
            (
                McpTestStatus,
                Option<u16>,
                String,
                Option<String>,
                Option<String>,
            ),
        >((server_info, all_tools))
    };

    tokio::select! {
        res = tokio::time::timeout(timeout, session_fut) => {
            match res {
                Ok(Ok((server_info, tools))) => Ok(McpTestResult {
                    status: McpTestStatus::Ok,
                    transport: McpTransportKind::Sse,
                    latency_ms: started.elapsed().as_millis() as u64,
                    checked_at: now_unix_ms(),
                    server_info: Some(server_info),
                    tool_count: Some(tools.len()),
                    tools: Some(tools),
                    http_status: Some(200),
                    error_summary: None,
                    error_detail: None,
                    hint: None,
                }),
                Ok(Err((st, code, summary, detail, hint))) => Ok(make_failure_result(
                    McpTransportKind::Sse,
                    started,
                    st,
                    code,
                    summary,
                    detail,
                    hint,
                    spec,
                    secrets,
                )),
                Err(_) => Ok(make_failure_result(
                    McpTransportKind::Sse,
                    started,
                    McpTestStatus::Timeout,
                    None,
                    format!("连接超时（{}s）· 未收到 SSE 握手响应", timeout.as_secs()),
                    None,
                    Some("请检查网络、代理设置，或确认该服务是否已改用 Streamable HTTP（type: http）。".into()),
                    spec,
                    secrets,
                )),
            }
        }
        _ = cancel_rx.changed() => Ok(make_failure_result(
            McpTransportKind::Sse,
            started,
            McpTestStatus::Failed,
            None,
            "检测已取消",
            None,
            None,
            spec,
            secrets,
        )),
    }
}

async fn post_sse_message(
    client: &reqwest::Client,
    post_url: &str,
    spec: &Value,
    payload: &Value,
) -> Result<
    (),
    (
        McpTestStatus,
        Option<u16>,
        String,
        Option<String>,
        Option<String>,
    ),
> {
    let req = apply_custom_headers(client.post(post_url), spec)
        .header("Content-Type", "application/json")
        .json(payload);
    let resp = req.send().await.map_err(|e| {
        (
            McpTestStatus::Failed,
            None,
            format!("发送 SSE 消息失败: {e}"),
            Some(e.to_string()),
            None,
        )
    })?;
    if !resp.status().is_success() {
        let code = resp.status().as_u16();
        let body = resp.text().await.unwrap_or_default();
        let st = if code == 401 || code == 403 {
            McpTestStatus::AuthError
        } else {
            McpTestStatus::Failed
        };
        return Err((
            st,
            Some(code),
            format!("SSE 消息接口返回 HTTP {code}"),
            Some(body),
            None,
        ));
    }
    Ok(())
}

async fn next_sse_event<S, B>(
    stream: &mut S,
    buf: &mut String,
) -> Result<(Option<String>, String), String>
where
    S: futures::Stream<Item = Result<B, reqwest::Error>> + Unpin,
    B: AsRef<[u8]>,
{
    loop {
        if let Some((block, rest_idx)) = take_sse_block(buf) {
            *buf = buf[rest_idx..].to_string();
            let mut event_name: Option<String> = None;
            let mut data_lines: Vec<String> = Vec::new();
            for raw_line in block.lines() {
                let line = raw_line.trim_end_matches('\r');
                if let Some(ev) = line.strip_prefix("event:") {
                    event_name = Some(ev.trim().to_string());
                } else if let Some(d) = line.strip_prefix("data:") {
                    data_lines.push(d.trim_start().to_string());
                }
            }
            if !data_lines.is_empty() || event_name.is_some() {
                return Ok((event_name, data_lines.join("\n")));
            }
        }

        match stream.next().await {
            Some(Ok(chunk)) => {
                buf.push_str(&String::from_utf8_lossy(chunk.as_ref()));
            }
            Some(Err(e)) => return Err(format!("读取 SSE 流失败: {e}")),
            None => return Err("SSE 连接意外关闭 (EOF)".to_string()),
        }
    }
}

fn take_sse_block(buf: &str) -> Option<(String, usize)> {
    if let Some(pos) = buf.find("\r\n\r\n") {
        return Some((buf[..pos].to_string(), pos + 4));
    }
    if let Some(pos) = buf.find("\n\n") {
        return Some((buf[..pos].to_string(), pos + 2));
    }
    None
}

async fn wait_sse_jsonrpc_id<S, B>(
    stream: &mut S,
    buf: &mut String,
    expected_id: u64,
) -> Result<
    Value,
    (
        McpTestStatus,
        Option<u16>,
        String,
        Option<String>,
        Option<String>,
    ),
>
where
    S: futures::Stream<Item = Result<B, reqwest::Error>> + Unpin,
    B: AsRef<[u8]>,
{
    loop {
        let (_, data) = next_sse_event(stream, buf)
            .await
            .map_err(|m| (McpTestStatus::ProtocolError, None, m, None, None))?;
        if data.trim().is_empty() {
            continue;
        }
        if let Ok(val) = serde_json::from_str::<Value>(&data) {
            if val.get("id").and_then(|v| v.as_u64()) == Some(expected_id) {
                return Ok(val);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    #[test]
    fn sanitize_text_masks_tokens_and_url_credentials() {
        let spec = json!({
            "type": "http",
            "url": "https://user:secretpass@example.com/mcp",
            "headers": {
                "Authorization": "Bearer ghp_supersecret12345"
            },
            "env": {
                "API_KEY": "sk-test-abcdef1234"
            }
        });
        let secrets = collect_secrets(&spec);
        let raw = "Error calling https://user:secretpass@example.com/mcp with Bearer ghp_supersecret12345 and sk-test-abcdef1234";
        let sanitized = sanitize_text(raw, &spec, &secrets);
        assert!(!sanitized.contains("secretpass"));
        assert!(!sanitized.contains("ghp_supersecret12345"));
        assert!(!sanitized.contains("sk-test-abcdef1234"));
        assert!(sanitized.contains("https://***@example.com/mcp"));
    }

    #[tokio::test]
    async fn probe_stdio_mock_success_and_tools() {
        #[cfg(not(windows))]
        {
            let dir = tempfile::tempdir().unwrap();
            let script_path = dir.path().join("mock_mcp.py");
            std::fs::write(
                &script_path,
                r#"import sys, json
for line in sys.stdin:
    line = line.strip()
    if not line:
        continue
    msg = json.loads(line)
    mid = msg.get("id")
    method = msg.get("method")
    if method == "initialize":
        print(json.dumps({"jsonrpc":"2.0","id":mid,"result":{"protocolVersion":"2025-03-26","serverInfo":{"name":"mock-py","version":"0.1.0"}}}), flush=True)
    elif method == "tools/list":
        print(json.dumps({"jsonrpc":"2.0","id":mid,"result":{"tools":[{"name":"echo","title":"Echo Text","description":"Echo back input","inputSchema":{"type":"object","properties":{"text":{"type":"string"}},"required":["text"]}}]}}), flush=True)
"#,
            )
            .unwrap();

            let spec = json!({
                "type": "stdio",
                "command": "python3",
                "args": [script_path.to_string_lossy()]
            });

            let res = probe_spec(&spec, Some("test-stdio-ok")).await.unwrap();
            assert_eq!(res.status, McpTestStatus::Ok);
            assert_eq!(res.tool_count, Some(1));
            let tools = res.tools.unwrap();
            assert_eq!(tools[0].name, "echo");
            assert_eq!(tools[0].title.as_deref(), Some("Echo Text"));
            assert_eq!(tools[0].description.as_deref(), Some("Echo back input"));
            assert_eq!(tools[0].params.len(), 1);
            assert_eq!(tools[0].params[0].name, "text");
            assert!(tools[0].params[0].required);
        }
    }

    #[tokio::test]
    async fn probe_stdio_command_not_found() {
        let spec = json!({
            "type": "stdio",
            "command": "definitely_nonexistent_mcp_binary_xyz_123"
        });
        let res = probe_spec(&spec, None).await.unwrap();
        assert_eq!(res.status, McpTestStatus::CommandNotFound);
    }

    #[tokio::test]
    async fn probe_http_streamable_ok_and_401_and_405() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();

        tokio::spawn(async move {
            loop {
                let Ok((mut socket, _)) = listener.accept().await else {
                    break;
                };
                tokio::spawn(async move {
                    let mut raw = Vec::new();
                    let mut tmp = [0u8; 2048];
                    loop {
                        let n = socket.read(&mut tmp).await.unwrap_or(0);
                        if n == 0 {
                            break;
                        }
                        raw.extend_from_slice(&tmp[..n]);
                        let s = String::from_utf8_lossy(&raw);
                        if let Some(hdr_end) = s.find("\r\n\r\n") {
                            let headers = &s[..hdr_end];
                            let content_len: usize = headers
                                .lines()
                                .find_map(|l| {
                                    let (k, v) = l.split_once(':')?;
                                    k.eq_ignore_ascii_case("content-length")
                                        .then(|| v.trim().parse().ok())
                                        .flatten()
                                })
                                .unwrap_or(0);
                            if raw.len() >= hdr_end + 4 + content_len {
                                break;
                            }
                        }
                    }

                    let req = String::from_utf8_lossy(&raw);
                    let first_line = req.lines().next().unwrap_or("");

                    if first_line.contains("/auth") {
                        let resp = "HTTP/1.1 401 Unauthorized\r\nWWW-Authenticate: Bearer\r\nConnection: close\r\nContent-Length: 15\r\n\r\nBad credentials";
                        let _ = socket.write_all(resp.as_bytes()).await;
                    } else if first_line.contains("/legacy") {
                        let resp = "HTTP/1.1 405 Method Not Allowed\r\nConnection: close\r\nContent-Length: 0\r\n\r\n";
                        let _ = socket.write_all(resp.as_bytes()).await;
                    } else if first_line.starts_with("DELETE ") {
                        let resp =
                            "HTTP/1.1 200 OK\r\nConnection: close\r\nContent-Length: 0\r\n\r\n";
                        let _ = socket.write_all(resp.as_bytes()).await;
                    } else if req.contains("\"initialize\"") {
                        let body = r#"{"jsonrpc":"2.0","id":1,"result":{"protocolVersion":"2025-03-26","serverInfo":{"name":"mock-http","version":"1.2.3"}}}"#;
                        let resp = format!(
                            "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nMcp-Session-Id: sess-1\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{}",
                            body.len(),
                            body
                        );
                        let _ = socket.write_all(resp.as_bytes()).await;
                    } else if req.contains("\"tools/list\"") {
                        let body = r#"{"jsonrpc":"2.0","id":2,"result":{"tools":[{"name":"ping","description":"Health ping"}]}}"#;
                        let resp = format!(
                            "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{}",
                            body.len(),
                            body
                        );
                        let _ = socket.write_all(resp.as_bytes()).await;
                    } else {
                        let resp = "HTTP/1.1 202 Accepted\r\nConnection: close\r\nContent-Length: 0\r\n\r\n";
                        let _ = socket.write_all(resp.as_bytes()).await;
                    }
                });
            }
        });

        let ok_res = probe_spec(
            &json!({ "type": "http", "url": format!("http://{addr}/mcp") }),
            None,
        )
        .await
        .unwrap();
        assert_eq!(ok_res.status, McpTestStatus::Ok, "{ok_res:?}");
        assert_eq!(ok_res.tool_count, Some(1));
        assert_eq!(
            ok_res.server_info.as_ref().and_then(|s| s.name.as_deref()),
            Some("mock-http")
        );

        let auth_res = probe_spec(
            &json!({ "type": "http", "url": format!("http://{addr}/auth") }),
            None,
        )
        .await
        .unwrap();
        assert_eq!(auth_res.status, McpTestStatus::AuthError);
        assert_eq!(auth_res.http_status, Some(401));

        let proto_res = probe_spec(
            &json!({ "type": "http", "url": format!("http://{addr}/legacy") }),
            None,
        )
        .await
        .unwrap();
        assert_eq!(proto_res.status, McpTestStatus::ProtocolError);
        assert_eq!(proto_res.http_status, Some(405));
    }
}
