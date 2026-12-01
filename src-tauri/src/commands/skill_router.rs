//! Skill 路由 Tauri Commands

use std::str::FromStr;

use tauri::State;

use crate::app_config::AppType;
use crate::database::SkillDeliveryMode;
use crate::services::skill_router::{
    SkillRoute, SkillRouteDiagnostic, SkillRouteDraft, SkillRouteInput,
    SkillRouteSimulationRequest, SkillRouteSimulationResponse, SkillRouterFoldPreview,
    SkillRouterFoldService, SkillRouterPreview, SkillRouterService, SkillRouterStateSnapshot,
    SkillRouterSyncReport,
};
use crate::store::AppState;

fn parse_app(app: &str) -> Result<AppType, String> {
    AppType::from_str(app).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn list_skill_routes(
    state: State<'_, AppState>,
    scope: Option<String>,
    project_id: Option<String>,
) -> Result<Vec<SkillRoute>, String> {
    SkillRouterService::list(&state.db, scope.as_deref(), project_id.as_deref())
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn upsert_skill_route(
    state: State<'_, AppState>,
    route: SkillRouteInput,
) -> Result<SkillRoute, String> {
    SkillRouterService::upsert(&state.db, route).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn delete_skill_route(state: State<'_, AppState>, id: String) -> Result<(), String> {
    SkillRouterService::delete(&state.db, &id).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn reorder_skill_routes(state: State<'_, AppState>, ids: Vec<String>) -> Result<(), String> {
    SkillRouterService::reorder(&state.db, &ids).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn extract_skill_route_draft(
    state: State<'_, AppState>,
    skill_id: String,
) -> Result<SkillRouteDraft, String> {
    SkillRouterService::extract_draft(&state.db, &skill_id).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn diagnose_skill_routes(
    state: State<'_, AppState>,
) -> Result<Vec<SkillRouteDiagnostic>, String> {
    SkillRouterService::diagnose(&state.db).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn simulate_skill_route(
    state: State<'_, AppState>,
    request: SkillRouteSimulationRequest,
) -> Result<SkillRouteSimulationResponse, String> {
    SkillRouterService::simulate(&state.db, &request).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn preview_skill_router_output(
    state: State<'_, AppState>,
    app: String,
) -> Result<SkillRouterPreview, String> {
    let parsed = parse_app(&app)?;
    SkillRouterService::preview_output(&state.db, &parsed).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn sync_skill_router(
    state: State<'_, AppState>,
    apps: Option<Vec<String>>,
) -> Result<SkillRouterSyncReport, String> {
    let parsed = match apps {
        Some(list) => Some(
            list.into_iter()
                .map(|a| parse_app(&a))
                .collect::<Result<Vec<_>, _>>()?,
        ),
        None => None,
    };
    SkillRouterService::sync_to_apps(&state.db, parsed).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn get_skill_router_state(
    state: State<'_, AppState>,
) -> Result<SkillRouterStateSnapshot, String> {
    SkillRouterFoldService::get_state(&state.db).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn switch_skill_delivery_mode(
    state: State<'_, AppState>,
    mode: String,
    sync_from_main: Option<bool>,
) -> Result<SkillRouterStateSnapshot, String> {
    let parsed: SkillDeliveryMode = mode
        .parse()
        .map_err(|e: crate::error::AppError| e.to_string())?;
    SkillRouterFoldService::switch_delivery_mode(&state.db, parsed, sync_from_main.unwrap_or(false))
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn toggle_skill_router_fold_app(
    state: State<'_, AppState>,
    skill_id: String,
    app: String,
    enabled: bool,
) -> Result<SkillRouterStateSnapshot, String> {
    let parsed = parse_app(&app)?;
    SkillRouterFoldService::toggle_fold_app(&state.db, &skill_id, &parsed, enabled)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn bulk_toggle_skill_router_fold_app(
    state: State<'_, AppState>,
    skill_ids: Vec<String>,
    app: String,
    enabled: bool,
) -> Result<SkillRouterStateSnapshot, String> {
    let parsed = parse_app(&app)?;
    SkillRouterFoldService::bulk_toggle_fold_app(&state.db, &skill_ids, &parsed, enabled)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn toggle_skill_router_hybrid_pin(
    state: State<'_, AppState>,
    skill_id: String,
    pinned: bool,
) -> Result<SkillRouterStateSnapshot, String> {
    SkillRouterFoldService::toggle_hybrid_pin(&state.db, &skill_id, pinned)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn sync_main_skills_to_fold(
    state: State<'_, AppState>,
) -> Result<SkillRouterStateSnapshot, String> {
    SkillRouterFoldService::sync_main_to_fold(&state.db).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn set_skill_router_bidirectional_sync(
    state: State<'_, AppState>,
    enabled: bool,
) -> Result<SkillRouterStateSnapshot, String> {
    SkillRouterFoldService::set_bidirectional_sync(&state.db, enabled).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn preview_skill_router_fold(
    state: State<'_, AppState>,
    app: String,
) -> Result<SkillRouterFoldPreview, String> {
    let parsed = parse_app(&app)?;
    SkillRouterFoldService::preview_fold(&state.db, &parsed).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn resync_skill_router_app(
    state: State<'_, AppState>,
    app: String,
) -> Result<SkillRouterStateSnapshot, String> {
    let parsed = parse_app(&app)?;
    SkillRouterFoldService::resync_app(&state.db, &parsed).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn open_skill_router_fold_dir(handle: tauri::AppHandle, app: String) -> Result<bool, String> {
    let parsed = parse_app(&app)?;
    let app_dir = crate::services::skill::SkillService::get_app_skills_dir(&parsed)
        .map_err(|e| e.to_string())?;
    let router_dir = app_dir.join("mskills-router");
    let target = if router_dir.exists() {
        router_dir
    } else if app_dir.exists() {
        app_dir
    } else {
        std::fs::create_dir_all(&app_dir).map_err(|e| format!("创建目录失败: {e}"))?;
        app_dir
    };
    use tauri_plugin_opener::OpenerExt;
    handle
        .opener()
        .open_path(target.to_string_lossy().to_string(), None::<String>)
        .map_err(|e| format!("打开文件夹失败: {e}"))?;
    Ok(true)
}
