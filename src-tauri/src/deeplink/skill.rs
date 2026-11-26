//! Skill import from deep link
//!
//! Handles importing skill repository configurations and optional direct installation via mskills:// URLs.

use super::DeepLinkImportRequest;
use crate::app_config::AppType;
use crate::error::AppError;
use crate::services::skill::{DiscoverableSkill, SkillRepo, SkillService};
use crate::store::AppState;
use serde::{Deserialize, Serialize};
use std::str::FromStr;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillImportResult {
    pub key: String,
    pub installed: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub installed_id: Option<String>,
}

/// Parse comma-separated skill target apps.
pub(crate) fn parse_skill_apps(apps_str: &str) -> Result<Vec<AppType>, AppError> {
    let mut apps = Vec::new();
    for raw in apps_str.split(',') {
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            continue;
        }
        let app_type = AppType::from_str(trimmed)
            .map_err(|_| AppError::InvalidInput(format!("Invalid app in 'apps': {trimmed}")))?;
        match app_type {
            AppType::ClaudeDesktop | AppType::OpenClaw => {
                // Unsupported for skills; ignore silently
            }
            _ => {
                if !apps.contains(&app_type) {
                    apps.push(app_type);
                }
            }
        }
    }
    if apps.is_empty() {
        return Err(AppError::InvalidInput(
            "At least one skill-compatible app must be specified in 'apps'".to_string(),
        ));
    }
    Ok(apps)
}

fn validate_and_save_repo(
    state: &AppState,
    repo_str: &str,
    branch_opt: Option<&str>,
    enabled: bool,
) -> Result<(String, String, String), AppError> {
    let parts: Vec<&str> = repo_str.split('/').collect();
    if parts.len() != 2 {
        return Err(AppError::InvalidInput(format!(
            "Invalid repo format: expected 'owner/name', got '{repo_str}'"
        )));
    }
    let owner = parts[0].to_string();
    let name = parts[1].to_string();
    let branch = branch_opt.unwrap_or("main").to_string();

    // deeplink 是不可信输入，且 branch 会被拼进归档下载 URL：URL 解析会消解点段，
    // `../../../releases/download/v1/evil` 之类会把落点改写成攻击者可上传的
    // release asset。主防线在 SkillService::download_repo，这里是入库前的纵深拦截，
    // 让用户当场看到错误而不是让脏数据沉淀进 skill_repos 表。
    SkillService::validate_repo_ref(&owner, &name, &branch).map_err(|_| {
        AppError::InvalidInput(format!(
            "Invalid skill repository reference: '{owner}/{name}' branch '{branch}'"
        ))
    })?;

    let repo = SkillRepo {
        owner: owner.clone(),
        name: name.clone(),
        branch: branch.clone(),
        enabled,
    };

    state.db.save_skill_repo(&repo)?;
    log::info!("Successfully added skill repo '{owner}/{name}'");

    Ok((owner, name, branch))
}

/// Import a skill repository from deep link request (synchronous legacy entrypoint)
pub fn import_skill_from_deeplink(
    state: &AppState,
    request: DeepLinkImportRequest,
) -> Result<String, AppError> {
    if request.resource != "skill" {
        return Err(AppError::InvalidInput(format!(
            "Expected skill resource, got '{}'",
            request.resource
        )));
    }

    let repo_str = request
        .repo
        .ok_or_else(|| AppError::InvalidInput("Missing 'repo' field for skill".to_string()))?;

    let (owner, name, _) = validate_and_save_repo(
        state,
        &repo_str,
        request.branch.as_deref(),
        request.enabled.unwrap_or(true),
    )?;

    Ok(format!("{owner}/{name}"))
}

/// Import a skill from deep link and optionally download/install & sync to target apps.
pub async fn import_skill_with_install(
    state: &AppState,
    skill_service: &SkillService,
    request: DeepLinkImportRequest,
) -> Result<SkillImportResult, AppError> {
    if request.resource != "skill" {
        return Err(AppError::InvalidInput(format!(
            "Expected skill resource, got '{}'",
            request.resource
        )));
    }

    let repo_str = request
        .repo
        .as_deref()
        .ok_or_else(|| AppError::InvalidInput("Missing 'repo' field for skill".to_string()))?;

    let (owner, name, branch) = validate_and_save_repo(
        state,
        repo_str,
        request.branch.as_deref(),
        request.enabled.unwrap_or(true),
    )?;

    let directory = request
        .directory
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());

    if request.install != Some(true) || directory.is_none() {
        return Ok(SkillImportResult {
            key: format!("{owner}/{name}"),
            installed: false,
            installed_id: None,
        });
    }

    let dir = directory.expect("checked Some above");
    let target_apps = match request
        .apps
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        Some(raw) => parse_skill_apps(raw)?,
        None => vec![AppType::Claude],
    };

    let installed = install_and_sync_skill(
        state,
        skill_service,
        &owner,
        &name,
        &branch,
        dir,
        request.name.as_deref(),
        request.description.as_deref(),
        &target_apps,
    )
    .await?;

    Ok(SkillImportResult {
        key: format!("{owner}/{name}"),
        installed: true,
        installed_id: Some(installed),
    })
}

#[allow(clippy::too_many_arguments)]
pub(crate) async fn install_and_sync_skill(
    state: &AppState,
    skill_service: &SkillService,
    owner: &str,
    name: &str,
    branch: &str,
    directory: &str,
    display_name: Option<&str>,
    description: Option<&str>,
    target_apps: &[AppType],
) -> Result<String, AppError> {
    let fallback_name = directory
        .trim_end_matches('/')
        .rsplit('/')
        .next()
        .filter(|s| !s.is_empty())
        .unwrap_or(directory)
        .to_string();

    let discoverable = DiscoverableSkill {
        key: format!("{owner}/{name}:{directory}"),
        name: display_name
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToString::to_string)
            .unwrap_or(fallback_name),
        description: description.unwrap_or_default().to_string(),
        directory: directory.to_string(),
        readme_url: None,
        repo_owner: owner.to_string(),
        repo_name: name.to_string(),
        repo_branch: branch.to_string(),
    };

    let primary_app = target_apps.first().cloned().unwrap_or(AppType::Claude);
    let installed = skill_service
        .install(&state.db, &discoverable, &primary_app)
        .await
        .map_err(|e| AppError::Message(e.to_string()))?;

    for app in target_apps.iter().skip(1) {
        SkillService::toggle_app(&state.db, &installed.id, app, true)
            .map_err(|e| AppError::Message(e.to_string()))?;
    }

    Ok(installed.id)
}
