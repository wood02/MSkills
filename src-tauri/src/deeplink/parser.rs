//! Deep link URL parser
//!
//! Parses mskills:// URLs into DeepLinkImportRequest structures.

use super::mcp::parse_mcp_apps;
use super::skill::parse_skill_apps;
use super::utils::{decode_bundle_json_param, normalize_maybe_gzip_base64_param};
use super::{BundleImportPayload, BundlePromptItem, BundleSkillItem, DeepLinkImportRequest};
use crate::app_config::AppType;
use crate::error::AppError;
use crate::services::skill::SkillService;
use serde::Deserialize;
use std::collections::HashMap;
use std::str::FromStr;
use url::Url;

pub fn is_deeplink_url(url: &str) -> bool {
    url.starts_with("mskills://")
}

/// Parse a mskills:// URL into a DeepLinkImportRequest
///
/// Expected format:
/// mskills://v1/import?resource={type}&...
pub fn parse_deeplink_url(url_str: &str) -> Result<DeepLinkImportRequest, AppError> {
    let url = Url::parse(url_str)
        .map_err(|e| AppError::InvalidInput(format!("Invalid deep link URL: {e}")))?;

    let scheme = url.scheme();
    if scheme != "mskills" {
        return Err(AppError::InvalidInput(format!(
            "Invalid scheme: expected 'mskills', got '{scheme}'"
        )));
    }

    let version = url
        .host_str()
        .ok_or_else(|| AppError::InvalidInput("Missing version in URL host".to_string()))?
        .to_string();

    if version != "v1" {
        return Err(AppError::InvalidInput(format!(
            "Unsupported protocol version: {version}"
        )));
    }

    let path = url.path();
    if path != "/import" {
        return Err(AppError::InvalidInput(format!(
            "Invalid path: expected '/import', got '{path}'"
        )));
    }

    let params: HashMap<String, String> = url.query_pairs().into_owned().collect();

    let resource = params
        .get("resource")
        .ok_or_else(|| AppError::InvalidInput("Missing 'resource' parameter".to_string()))?
        .clone();

    match resource.as_str() {
        "prompt" => parse_prompt_deeplink(&params, version, resource),
        "mcp" => parse_mcp_deeplink(&params, version, resource),
        "skill" => parse_skill_deeplink(&params, version, resource),
        "bundle" => parse_bundle_deeplink(&params, version, resource),
        "provider" => Err(AppError::InvalidInput(
            "Provider import is not supported".to_string(),
        )),
        _ => Err(AppError::InvalidInput(format!(
            "Unsupported resource type: {resource}"
        ))),
    }
}

fn validate_prompt_app(raw_app: &str) -> Result<String, AppError> {
    let app_type = AppType::from_str(raw_app)
        .map_err(|_| AppError::InvalidInput(format!("Invalid app type for prompt: '{raw_app}'")))?;
    match app_type {
        AppType::Claude
        | AppType::Codex
        | AppType::Gemini
        | AppType::Antigravity
        | AppType::GrokBuild
        | AppType::OpenCode
        | AppType::OpenClaw
        | AppType::Hermes
        | AppType::Pi
        | AppType::Mcode
        | AppType::Dsh => Ok(app_type.as_str().to_string()),
        AppType::ClaudeDesktop => Err(AppError::InvalidInput(format!(
            "Invalid app type for prompt: '{raw_app}'"
        ))),
    }
}

/// Parse prompt deep link parameters
fn parse_prompt_deeplink(
    params: &HashMap<String, String>,
    version: String,
    resource: String,
) -> Result<DeepLinkImportRequest, AppError> {
    let raw_app = params
        .get("app")
        .ok_or_else(|| AppError::InvalidInput("Missing 'app' parameter for prompt".to_string()))?;

    let app = validate_prompt_app(raw_app)?;

    let name = params
        .get("name")
        .ok_or_else(|| AppError::InvalidInput("Missing 'name' parameter for prompt".to_string()))?
        .clone();

    let raw_content = params.get("content").ok_or_else(|| {
        AppError::InvalidInput("Missing 'content' parameter for prompt".to_string())
    })?;
    let content = normalize_maybe_gzip_base64_param("content", raw_content)?;

    let description = params.get("description").cloned();
    let enabled = params.get("enabled").and_then(|v| v.parse::<bool>().ok());
    let note = params
        .get("note")
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    Ok(DeepLinkImportRequest {
        version,
        resource,
        app: Some(app),
        name: Some(name),
        enabled,
        note,
        content: Some(content),
        description,
        ..Default::default()
    })
}

/// Parse MCP deep link parameters
fn parse_mcp_deeplink(
    params: &HashMap<String, String>,
    version: String,
    resource: String,
) -> Result<DeepLinkImportRequest, AppError> {
    let raw_apps = params
        .get("apps")
        .ok_or_else(|| AppError::InvalidInput("Missing 'apps' parameter for MCP".to_string()))?;

    let parsed_apps = parse_mcp_apps(raw_apps)?;
    let mut normalized_apps: Vec<String> = Vec::new();
    for token in raw_apps.split(',') {
        let trimmed = token.trim();
        if let Ok(app_type) = AppType::from_str(trimmed) {
            if parsed_apps.is_enabled_for(&app_type) {
                let canonical = app_type.as_str().to_string();
                if !normalized_apps.contains(&canonical) {
                    normalized_apps.push(canonical);
                }
            }
        }
    }
    let apps = normalized_apps.join(",");

    let raw_config = params
        .get("config")
        .ok_or_else(|| AppError::InvalidInput("Missing 'config' parameter for MCP".to_string()))?;
    let config = normalize_maybe_gzip_base64_param("config", raw_config)?;

    let enabled = params.get("enabled").and_then(|v| v.parse::<bool>().ok());
    let note = params
        .get("note")
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    Ok(DeepLinkImportRequest {
        version,
        resource,
        apps: Some(apps),
        enabled,
        note,
        config: Some(config),
        config_format: Some("json".to_string()),
        ..Default::default()
    })
}

/// Parse skill deep link parameters
fn parse_skill_deeplink(
    params: &HashMap<String, String>,
    version: String,
    resource: String,
) -> Result<DeepLinkImportRequest, AppError> {
    let repo = params
        .get("repo")
        .ok_or_else(|| AppError::InvalidInput("Missing 'repo' parameter for skill".to_string()))?
        .clone();

    if !repo.contains('/') || repo.split('/').count() != 2 {
        return Err(AppError::InvalidInput(format!(
            "Invalid repo format: expected 'owner/name', got '{repo}'"
        )));
    }

    let directory = params
        .get("directory")
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let branch = params
        .get("branch")
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let name = params
        .get("name")
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let description = params
        .get("description")
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let note = params
        .get("note")
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let install = params.get("install").and_then(|v| v.parse::<bool>().ok());

    let apps = match params.get("apps") {
        Some(raw) if !raw.trim().is_empty() => {
            let parsed = parse_skill_apps(raw)?;
            let canonical: Vec<String> =
                parsed.into_iter().map(|a| a.as_str().to_string()).collect();
            Some(canonical.join(","))
        }
        _ => None,
    };

    Ok(DeepLinkImportRequest {
        version,
        resource,
        repo: Some(repo),
        directory,
        branch,
        name,
        description,
        note,
        install,
        apps,
        app: Some("claude".to_string()),
        ..Default::default()
    })
}

#[derive(Debug, Deserialize)]
#[serde(untagged)]
enum CompactSkillEntry {
    Dir(String),
    DirAndName(String, String),
}

#[derive(Debug, Deserialize)]
struct CompactSkillGroup(String, String, Vec<CompactSkillEntry>);

#[derive(Debug, Deserialize)]
struct CompactPromptItem {
    n: String,
    a: String,
    c: String,
    #[serde(default)]
    d: Option<String>,
    #[serde(default)]
    e: Option<bool>,
}

#[derive(Debug, Deserialize)]
struct CompactBundlePayload {
    v: u32,
    #[serde(default)]
    n: Option<String>,
    #[serde(default)]
    a: Option<String>,
    #[serde(default)]
    s: Vec<CompactSkillGroup>,
    #[serde(default)]
    m: indexmap::IndexMap<String, serde_json::Value>,
    #[serde(default)]
    p: Vec<CompactPromptItem>,
    #[serde(default)]
    i: Option<bool>,
}

fn expand_compact_bundle(compact: CompactBundlePayload) -> BundleImportPayload {
    let mut skills = Vec::new();
    for CompactSkillGroup(repo, branch, entries) in compact.s {
        let branch_opt = if branch.trim().is_empty() {
            None
        } else {
            Some(branch)
        };
        for entry in entries {
            let (directory, name) = match entry {
                CompactSkillEntry::Dir(dir) => (dir, None),
                CompactSkillEntry::DirAndName(dir, name) => (dir, Some(name)),
            };
            skills.push(BundleSkillItem {
                name,
                repo: repo.clone(),
                directory,
                branch: branch_opt.clone(),
                description: None,
            });
        }
    }

    let prompts = compact
        .p
        .into_iter()
        .map(|p| BundlePromptItem {
            name: p.n,
            app: p.a,
            content: p.c,
            description: p.d,
            enabled: Some(p.e.unwrap_or(false)),
        })
        .collect();

    BundleImportPayload {
        version: Some(compact.v),
        note: compact.n,
        skills,
        mcps: compact.m,
        prompts,
        apps: compact.a.or_else(|| Some("claude".to_string())),
        install_skills: Some(compact.i.unwrap_or(true)),
    }
}

/// Parse multi-category share bundle deep link parameters
fn parse_bundle_deeplink(
    params: &HashMap<String, String>,
    version: String,
    resource: String,
) -> Result<DeepLinkImportRequest, AppError> {
    let raw_data = params
        .get("data")
        .ok_or_else(|| AppError::InvalidInput("Missing 'data' parameter for bundle".to_string()))?;

    let json_str = decode_bundle_json_param(raw_data)?;
    let raw_value: serde_json::Value = serde_json::from_str(&json_str)
        .map_err(|e| AppError::InvalidInput(format!("Invalid JSON in bundle data: {e}")))?;
    let mut bundle: BundleImportPayload = if raw_value.get("v").and_then(|v| v.as_u64()) == Some(2)
    {
        let compact: CompactBundlePayload = serde_json::from_value(raw_value)
            .map_err(|e| AppError::InvalidInput(format!("Invalid compact bundle data: {e}")))?;
        expand_compact_bundle(compact)
    } else {
        serde_json::from_value(raw_value)
            .map_err(|e| AppError::InvalidInput(format!("Invalid JSON in bundle data: {e}")))?
    };

    if bundle.skills.is_empty() && bundle.mcps.is_empty() && bundle.prompts.is_empty() {
        return Err(AppError::InvalidInput(
            "Bundle must contain at least one skill, mcp, or prompt".to_string(),
        ));
    }

    for skill in &bundle.skills {
        let parts: Vec<&str> = skill.repo.split('/').collect();
        if parts.len() != 2 {
            return Err(AppError::InvalidInput(format!(
                "Invalid repo format in bundle skill: '{}'",
                skill.repo
            )));
        }
        let branch = skill.branch.as_deref().unwrap_or("main");
        SkillService::validate_repo_ref(parts[0], parts[1], branch).map_err(|_| {
            AppError::InvalidInput(format!(
                "Invalid skill repository reference in bundle: '{}' branch '{branch}'",
                skill.repo
            ))
        })?;
        if skill.directory.trim().is_empty() {
            return Err(AppError::InvalidInput(format!(
                "Missing directory for bundle skill '{}'",
                skill.repo
            )));
        }
    }

    for prompt in &mut bundle.prompts {
        prompt.app = validate_prompt_app(&prompt.app)?;
        if prompt.name.trim().is_empty() {
            return Err(AppError::InvalidInput(
                "Bundle prompt name cannot be empty".to_string(),
            ));
        }
    }

    let note = params
        .get("note")
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .or_else(|| {
            bundle
                .note
                .as_ref()
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
        });

    bundle.note = note.clone();

    Ok(DeepLinkImportRequest {
        version,
        resource,
        note,
        apps: bundle.apps.clone(),
        bundle: Some(bundle),
        ..Default::default()
    })
}
