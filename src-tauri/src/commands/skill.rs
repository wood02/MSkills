//! Skills 命令层
//!
//! v3.10.0+ 统一管理架构：
//! - 支持三应用开关（Claude/Codex/Gemini）
//! - SSOT 存储在 ~/.mskills/skills/

use crate::app_config::{AppType, InstalledSkill, UnmanagedSkill};
use crate::services::skill::{
    BatchInstallResult, DiscoverableSkill, ImportSkillSelection, MigrationResult, SkillBackupEntry,
    SkillDocument, SkillDocumentSaveResult, SkillFileEntry, SkillRepo, SkillService,
    SkillStorageLocation, SkillUninstallResult, SkillUpdateInfo, SkillsShLeaderboardResult,
    SkillsShLeaderboardView, SkillsShSearchResult,
};
use crate::store::AppState;
use std::str::FromStr;
use std::sync::Arc;
use tauri::{AppHandle, State};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;

/// SkillService 状态包装
pub struct SkillServiceState(pub Arc<SkillService>);

#[tauri::command]
pub async fn get_skill_usage(
    boundaries: Vec<i64>,
    app_state: State<'_, AppState>,
) -> Result<crate::services::skill_usage::SkillUsageSnapshot, String> {
    let db = app_state.db.clone();
    crate::services::skill_usage::request_scan(db.clone())?;
    tauri::async_runtime::spawn_blocking(move || {
        crate::services::skill_usage::get_usage(&db, &boundaries)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// 解析 app 参数为 AppType
fn parse_app_type(app: &str) -> Result<AppType, String> {
    AppType::from_str(app).map_err(|e| e.to_string())
}

// ========== 统一管理命令 ==========

/// 获取所有已安装的 Skills
#[tauri::command]
pub fn get_installed_skills(app_state: State<'_, AppState>) -> Result<Vec<InstalledSkill>, String> {
    SkillService::get_all_installed(&app_state.db).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn create_local_skill(
    directory: String,
    description: String,
    app_state: State<'_, AppState>,
) -> Result<InstalledSkill, String> {
    SkillService::create_local_skill(&app_state.db, &directory, &description)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn read_skill_document(
    id: String,
    app_state: State<'_, AppState>,
) -> Result<SkillDocument, String> {
    SkillService::read_skill_document(&app_state.db, &id).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn list_skill_files(
    id: String,
    app_state: State<'_, AppState>,
) -> Result<Vec<SkillFileEntry>, String> {
    SkillService::list_skill_files(&app_state.db, &id).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn open_skill_folder(
    id: String,
    handle: AppHandle,
    app_state: State<'_, AppState>,
) -> Result<bool, String> {
    let dir = SkillService::get_skill_folder_path(&app_state.db, &id).map_err(|e| e.to_string())?;
    handle
        .opener()
        .open_path(dir.to_string_lossy().to_string(), None::<String>)
        .map_err(|e| format!("打开技能目录失败: {e}"))?;
    Ok(true)
}

#[tauri::command]
pub fn read_skill_file(
    id: String,
    relative_path: String,
    app_state: State<'_, AppState>,
) -> Result<SkillDocument, String> {
    SkillService::read_skill_file(&app_state.db, &id, &relative_path).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn save_skill_document(
    id: String,
    content: String,
    expected_revision: String,
    app_state: State<'_, AppState>,
) -> Result<SkillDocumentSaveResult, String> {
    let db = app_state.db.clone();
    tauri::async_runtime::spawn_blocking(move || {
        SkillService::save_skill_document(&db, &id, &content, &expected_revision)
    })
    .await
    .map_err(|e| format!("保存 SKILL.md 失败: {e}"))?
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn save_skill_file(
    id: String,
    relative_path: String,
    content: String,
    expected_revision: String,
    app_state: State<'_, AppState>,
) -> Result<SkillDocumentSaveResult, String> {
    let db = app_state.db.clone();
    tauri::async_runtime::spawn_blocking(move || {
        SkillService::save_skill_file(&db, &id, &relative_path, &content, &expected_revision)
    })
    .await
    .map_err(|e| format!("保存技能文件失败: {e}"))?
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn get_skill_backups() -> Result<Vec<SkillBackupEntry>, String> {
    SkillService::list_backups().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn delete_skill_backup(backup_id: String) -> Result<bool, String> {
    SkillService::delete_backup(&backup_id).map_err(|e| e.to_string())?;
    Ok(true)
}

/// 安装 Skill（新版统一安装）
///
/// 参数：
/// - skill: 从发现列表获取的技能信息
/// - current_app: 当前选中的应用，安装后默认启用该应用
#[tauri::command]
pub async fn install_skill_unified(
    skill: DiscoverableSkill,
    current_app: String,
    service: State<'_, SkillServiceState>,
    app_state: State<'_, AppState>,
) -> Result<InstalledSkill, String> {
    let app_type = parse_app_type(&current_app)?;

    service
        .0
        .install(&app_state.db, &skill, &app_type)
        .await
        .map_err(|e| e.to_string())
}

/// 批量安装 Skills（按仓库分组复用下载归档）
#[tauri::command]
pub async fn install_skills_batch(
    skills: Vec<DiscoverableSkill>,
    current_app: String,
    service: State<'_, SkillServiceState>,
    app_state: State<'_, AppState>,
) -> Result<BatchInstallResult, String> {
    let app_type = parse_app_type(&current_app)?;

    service
        .0
        .install_batch(&app_state.db, &skills, &app_type)
        .await
        .map_err(|e| e.to_string())
}

/// 卸载 Skill（新版统一卸载）
#[tauri::command]
pub fn uninstall_skill_unified(
    id: String,
    app_state: State<'_, AppState>,
) -> Result<SkillUninstallResult, String> {
    SkillService::uninstall(&app_state.db, &id).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn restore_skill_backup(
    backup_id: String,
    current_app: String,
    app_state: State<'_, AppState>,
) -> Result<InstalledSkill, String> {
    let app_type = parse_app_type(&current_app)?;
    SkillService::restore_from_backup(&app_state.db, &backup_id, &app_type)
        .map_err(|e| e.to_string())
}

/// 切换 Skill 的应用启用状态
#[tauri::command]
pub fn toggle_skill_app(
    id: String,
    app: String,
    enabled: bool,
    app_state: State<'_, AppState>,
) -> Result<bool, String> {
    let app_type = parse_app_type(&app)?;
    SkillService::toggle_app(&app_state.db, &id, &app_type, enabled).map_err(|e| e.to_string())?;
    Ok(true)
}

/// 扫描未管理的 Skills
#[tauri::command]
pub fn scan_unmanaged_skills(
    app_state: State<'_, AppState>,
) -> Result<Vec<UnmanagedSkill>, String> {
    SkillService::scan_unmanaged(&app_state.db).map_err(|e| e.to_string())
}

/// 从应用目录导入 Skills
#[tauri::command]
pub fn import_skills_from_apps(
    imports: Vec<ImportSkillSelection>,
    app_state: State<'_, AppState>,
) -> Result<Vec<InstalledSkill>, String> {
    SkillService::import_from_apps(&app_state.db, imports).map_err(|e| e.to_string())
}

// ========== 发现功能命令 ==========

/// 发现可安装的 Skills（从仓库获取）
#[tauri::command]
pub async fn discover_available_skills(
    service: State<'_, SkillServiceState>,
    app_state: State<'_, AppState>,
) -> Result<Vec<DiscoverableSkill>, String> {
    let repos = app_state.db.get_skill_repos().map_err(|e| e.to_string())?;
    service
        .0
        .discover_available(repos)
        .await
        .map_err(|e| e.to_string())
}

/// 检查 Skills 更新
#[tauri::command]
pub async fn check_skill_updates(
    service: State<'_, SkillServiceState>,
    app_state: State<'_, AppState>,
) -> Result<Vec<SkillUpdateInfo>, String> {
    service
        .0
        .check_updates(&app_state.db)
        .await
        .map_err(|e| e.to_string())
}

/// 更新单个 Skill
#[tauri::command]
pub async fn update_skill(
    id: String,
    service: State<'_, SkillServiceState>,
    app_state: State<'_, AppState>,
) -> Result<InstalledSkill, String> {
    service
        .0
        .update_skill(&app_state.db, &id)
        .await
        .map_err(|e| e.to_string())
}

/// 迁移 Skill 存储位置
#[tauri::command]
pub async fn migrate_skill_storage(
    target: SkillStorageLocation,
    app_state: State<'_, AppState>,
) -> Result<MigrationResult, String> {
    SkillService::migrate_storage(&app_state.db, target).map_err(|e| e.to_string())
}

/// 搜索 skills.sh 公共目录
#[tauri::command]
pub async fn search_skills_sh(
    query: String,
    limit: usize,
    offset: usize,
) -> Result<SkillsShSearchResult, String> {
    SkillService::search_skills_sh(&query, limit, offset)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn get_skills_sh_leaderboard(
    view: SkillsShLeaderboardView,
    page: usize,
) -> Result<SkillsShLeaderboardResult, String> {
    SkillService::get_skills_sh_leaderboard(view, page)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn get_best_skills_dates() -> Result<Vec<String>, String> {
    Ok(crate::services::best_skills::dates(
        chrono::Utc::now().date_naive(),
    ))
}

#[tauri::command]
pub async fn get_best_skills_ranking(
    ranking: String,
    date: String,
) -> Result<Option<String>, String> {
    // Upstream details (URL, data source) stay in the log, never reach the UI.
    crate::services::best_skills::ranking(&ranking, &date)
        .await
        .map_err(|e| {
            log::warn!("ranking fetch failed: {e}");
            "ranking unavailable".to_string()
        })
}

// ========== 仓库管理命令 ==========

/// 获取技能仓库列表
#[tauri::command]
pub fn get_skill_repos(app_state: State<'_, AppState>) -> Result<Vec<SkillRepo>, String> {
    app_state.db.get_skill_repos().map_err(|e| e.to_string())
}

/// 添加技能仓库
#[tauri::command]
pub fn add_skill_repo(repo: SkillRepo, app_state: State<'_, AppState>) -> Result<bool, String> {
    // 整个结构体由前端反序列化而来，owner/name/branch 会被拼进归档下载 URL。
    // 主防线在 download_repo，这里让非法值当场报错而不是沉淀进表。
    SkillService::validate_repo_ref(&repo.owner, &repo.name, &repo.branch)
        .map_err(|e| e.to_string())?;
    app_state
        .db
        .save_skill_repo(&repo)
        .map_err(|e| e.to_string())?;
    Ok(true)
}

/// 删除技能仓库
#[tauri::command]
pub fn remove_skill_repo(
    owner: String,
    name: String,
    app_state: State<'_, AppState>,
) -> Result<bool, String> {
    app_state
        .db
        .delete_skill_repo(&owner, &name)
        .map_err(|e| e.to_string())?;
    Ok(true)
}

#[tauri::command]
pub async fn export_local_skills_zip(
    app: AppHandle,
    ids: Vec<String>,
    app_state: State<'_, AppState>,
) -> Result<bool, String> {
    let db = app_state.db.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let Some(file) = app
            .dialog()
            .file()
            .add_filter("ZIP", &["zip"])
            .set_file_name("mskills-local-skills.zip")
            .blocking_save_file()
        else {
            return Ok(false);
        };
        let path = file.simplified().into_path().map_err(|e| e.to_string())?;
        SkillService::export_local_skills_zip(&db, &ids, &path).map_err(|e| format!("{e:#}"))?;
        Ok(true)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// 从 ZIP 文件安装 Skills
#[tauri::command]
pub fn install_skills_from_zip(
    file_path: String,
    current_app: String,
    app_state: State<'_, AppState>,
) -> Result<Vec<InstalledSkill>, String> {
    let app_type = parse_app_type(&current_app)?;
    let path = std::path::Path::new(&file_path);

    SkillService::install_from_zip(&app_state.db, path, &app_type).map_err(|e| e.to_string())
}
