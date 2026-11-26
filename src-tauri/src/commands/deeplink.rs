use crate::commands::skill::SkillServiceState;
use crate::deeplink::{
    import_bundle_from_deeplink, import_mcp_from_deeplink, import_prompt_from_deeplink,
    import_skill_with_install, parse_supported_deeplink_url, DeepLinkImportRequest,
};
use crate::store::AppState;
use tauri::State;

/// Parse a deep link URL and return the parsed request for frontend confirmation
#[tauri::command]
pub fn parse_deeplink(url: String) -> Result<DeepLinkImportRequest, String> {
    log::info!("Parsing deep link URL: {}", crate::url_for_log(&url));
    parse_supported_deeplink_url(&url).map_err(|e| e.to_string())
}

/// Import resource from a deep link request (unified handler)
#[tauri::command]
pub async fn import_from_deeplink_unified(
    state: State<'_, AppState>,
    skill_service: State<'_, SkillServiceState>,
    request: DeepLinkImportRequest,
) -> Result<serde_json::Value, String> {
    log::info!("Importing {} resource from deep link", request.resource);

    match request.resource.as_str() {
        "prompt" => {
            let prompt_id =
                import_prompt_from_deeplink(&state, request).map_err(|e| e.to_string())?;
            Ok(serde_json::json!({
                "type": "prompt",
                "id": prompt_id
            }))
        }
        "mcp" => {
            let result = import_mcp_from_deeplink(&state, request).map_err(|e| e.to_string())?;
            Ok(serde_json::json!({
                "type": "mcp",
                "importedCount": result.imported_count,
                "importedIds": result.imported_ids,
                "skippedIds": result.skipped_ids,
                "failed": result.failed
            }))
        }
        "skill" => {
            let result = import_skill_with_install(&state, &skill_service.0, request)
                .await
                .map_err(|e| e.to_string())?;
            Ok(serde_json::json!({
                "type": "skill",
                "key": result.key,
                "installed": result.installed,
                "installedId": result.installed_id
            }))
        }
        "bundle" => {
            let result = import_bundle_from_deeplink(&state, &skill_service.0, request)
                .await
                .map_err(|e| e.to_string())?;
            Ok(serde_json::json!({
                "type": "bundle",
                "skillsInstalled": result.skills_installed,
                "skillsReposAdded": result.skills_repos_added,
                "skillsFailed": result.skills_failed,
                "mcpImported": result.mcp_imported,
                "mcpSkipped": result.mcp_skipped,
                "mcpFailed": result.mcp_failed,
                "promptsImported": result.prompts_imported,
                "promptsFailed": result.prompts_failed
            }))
        }
        "provider" => Err("Provider import is not supported".to_string()),
        _ => Err(format!("Unsupported resource type: {}", request.resource)),
    }
}

/// Legacy compatibility alias for deep link import (handles skill/prompt/mcp/bundle, rejects provider)
#[tauri::command]
pub async fn merge_deeplink_config(
    state: State<'_, AppState>,
    skill_service: State<'_, SkillServiceState>,
    request: DeepLinkImportRequest,
) -> Result<serde_json::Value, String> {
    import_from_deeplink_unified(state, skill_service, request).await
}
