//! Multi-category share bundle import from deep link

use super::mcp::{import_mcp_servers_iter, parse_mcp_apps};
use super::prompt::import_single_prompt;
use super::skill::{install_and_sync_skill, parse_skill_apps};
use super::DeepLinkImportRequest;
use crate::app_config::AppType;
use crate::error::AppError;
use crate::services::skill::{SkillRepo, SkillService};
use crate::store::AppState;
use serde::{Deserialize, Serialize};
use std::str::FromStr;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BundleItemError {
    pub id: String,
    pub error: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BundleImportResult {
    pub skills_installed: Vec<String>,
    pub skills_repos_added: Vec<String>,
    pub skills_failed: Vec<BundleItemError>,
    pub mcp_imported: Vec<String>,
    pub mcp_skipped: Vec<String>,
    pub mcp_failed: Vec<BundleItemError>,
    pub prompts_imported: Vec<String>,
    pub prompts_failed: Vec<BundleItemError>,
}

pub async fn import_bundle_from_deeplink(
    state: &AppState,
    skill_service: &SkillService,
    request: DeepLinkImportRequest,
) -> Result<BundleImportResult, AppError> {
    if request.resource != "bundle" {
        return Err(AppError::InvalidInput(format!(
            "Expected bundle resource, got '{}'",
            request.resource
        )));
    }

    let bundle = request
        .bundle
        .ok_or_else(|| AppError::InvalidInput("Missing 'bundle' payload".to_string()))?;

    if bundle.skills.is_empty() && bundle.mcps.is_empty() && bundle.prompts.is_empty() {
        return Err(AppError::InvalidInput(
            "Bundle contains no items to import".to_string(),
        ));
    }

    let raw_apps = request
        .apps
        .as_deref()
        .or(bundle.apps.as_deref())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("claude");

    let mut skills_installed = Vec::new();
    let mut skills_repos_added = Vec::new();
    let mut skills_failed = Vec::new();

    if !bundle.skills.is_empty() {
        let should_install = bundle.install_skills.unwrap_or(true);
        let skill_apps = parse_skill_apps(raw_apps)?;

        for skill in &bundle.skills {
            let parts: Vec<&str> = skill.repo.split('/').collect();
            if parts.len() != 2 {
                skills_failed.push(BundleItemError {
                    id: skill.repo.clone(),
                    error: format!("Invalid repo format: '{}'", skill.repo),
                });
                continue;
            }
            let owner = parts[0];
            let name = parts[1];
            let branch = skill.branch.as_deref().unwrap_or("main");

            if let Err(e) = SkillService::validate_repo_ref(owner, name, branch) {
                skills_failed.push(BundleItemError {
                    id: format!("{owner}/{name}:{}", skill.directory),
                    error: e.to_string(),
                });
                continue;
            }

            let repo = SkillRepo {
                owner: owner.to_string(),
                name: name.to_string(),
                branch: branch.to_string(),
                enabled: true,
            };

            if let Err(e) = state.db.save_skill_repo(&repo) {
                skills_failed.push(BundleItemError {
                    id: format!("{owner}/{name}:{}", skill.directory),
                    error: e.to_string(),
                });
                continue;
            }
            skills_repos_added.push(format!("{owner}/{name}"));

            if should_install && !skill.directory.trim().is_empty() {
                match install_and_sync_skill(
                    state,
                    skill_service,
                    owner,
                    name,
                    branch,
                    &skill.directory,
                    skill.name.as_deref(),
                    skill.description.as_deref(),
                    &skill_apps,
                )
                .await
                {
                    Ok(installed_id) => skills_installed.push(installed_id),
                    Err(e) => skills_failed.push(BundleItemError {
                        id: format!("{owner}/{name}:{}", skill.directory),
                        error: e.to_string(),
                    }),
                }
            }
        }
    }

    let mut mcp_imported = Vec::new();
    let mut mcp_skipped = Vec::new();
    let mut mcp_failed = Vec::new();

    if !bundle.mcps.is_empty() {
        let target_mcp_apps = parse_mcp_apps(raw_apps)?;
        let mcp_result = import_mcp_servers_iter(
            state,
            &target_mcp_apps,
            bundle.mcps.iter().map(|(k, v)| (k.as_str(), v)),
            request.conflict_policies.as_ref(),
        )?;
        mcp_imported = mcp_result.imported_ids;
        mcp_skipped = mcp_result.skipped_ids;
        mcp_failed = mcp_result
            .failed
            .into_iter()
            .map(|f| BundleItemError {
                id: f.id,
                error: f.error,
            })
            .collect();
    }

    let mut prompts_imported = Vec::new();
    let mut prompts_failed = Vec::new();

    for prompt in &bundle.prompts {
        let app_type = match AppType::from_str(&prompt.app) {
            Ok(a) if !matches!(a, AppType::ClaudeDesktop) => a,
            _ => {
                prompts_failed.push(BundleItemError {
                    id: prompt.name.clone(),
                    error: format!("Invalid app type for prompt: '{}'", prompt.app),
                });
                continue;
            }
        };

        match import_single_prompt(
            state,
            app_type,
            prompt.name.clone(),
            prompt.content.clone(),
            prompt.description.clone(),
            prompt.enabled.unwrap_or(false),
        ) {
            Ok(id) => prompts_imported.push(id),
            Err(e) => prompts_failed.push(BundleItemError {
                id: prompt.name.clone(),
                error: e.to_string(),
            }),
        }
    }

    Ok(BundleImportResult {
        skills_installed,
        skills_repos_added,
        skills_failed,
        mcp_imported,
        mcp_skipped,
        mcp_failed,
        prompts_imported,
        prompts_failed,
    })
}
