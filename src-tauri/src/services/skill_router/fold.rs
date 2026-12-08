//! Skill 折叠路由（`mskills-router`）投影、模式切换与双向同步服务

use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::Path;
use std::sync::Arc;

use indexmap::IndexMap;
use serde::Serialize;

use crate::app_config::{AppType, InstalledSkill, SkillApps};
use crate::config::write_text_file;
use crate::database::{Database, SkillDeliveryMode};
use crate::error::AppError;
use crate::services::skill::{skill_state_read_guard, skill_state_write_guard, SkillService};

pub const ROUTER_SKILL_DIR: &str = "mskills-router";
pub const ROUTER_HIDDEN_SKILLS_DIR: &str = ".skills";
pub const ROUTER_MARKER_FILE: &str = ".mskills-router-managed";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillRouterStateSnapshot {
    pub delivery_mode: String,
    pub bidirectional_sync: bool,
    pub fold_apps: HashMap<String, SkillApps>,
    pub hybrid_pinned_skill_ids: Vec<String>,
    pub supported_fold_apps: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub sync_warnings: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillRouterFoldPreview {
    pub app: String,
    pub delivery_mode: String,
    pub app_skills_dir: String,
    pub router_dir: String,
    pub skill_md_path: String,
    pub skill_md_content: String,
    pub flat_directories: Vec<String>,
    pub flat_count: usize,
    pub folded_directories: Vec<String>,
    pub folded_count: usize,
    pub estimated_flat_tokens: usize,
    pub estimated_fold_tokens: usize,
    pub estimated_hybrid_tokens: usize,
    pub disk_synced: bool,
    pub missing_router_entry: bool,
    pub missing_flat_directories: Vec<String>,
    pub missing_folded_directories: Vec<String>,
}

/// 判断应用是否支持 `mskills-router` 折叠目录投影
pub fn app_supports_fold(app: &AppType) -> bool {
    !matches!(
        app,
        AppType::ClaudeDesktop | AppType::OpenClaw | AppType::Pi
    )
}

/// 所有支持折叠投影的应用列表
pub fn fold_apps_list() -> Vec<AppType> {
    AppType::all().filter(app_supports_fold).collect()
}

fn app_display_name(app: &AppType) -> &'static str {
    match app {
        AppType::Claude => "Claude",
        AppType::ClaudeDesktop => "Claude Desktop",
        AppType::Codex => "Codex",
        AppType::Gemini => "Gemini",
        AppType::Antigravity => "Antigravity",
        AppType::GrokBuild => "Grok Build",
        AppType::OpenCode => "OpenCode",
        AppType::OpenClaw => "OpenClaw",
        AppType::Hermes => "Hermes",
        AppType::Pi => "Pi",
        AppType::Mcode => "MiniMax Code",
        AppType::Dsh => "DSH",
    }
}

fn collapse_whitespace(raw: &str) -> String {
    raw.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn truncate_chars(text: &str, max_chars: usize) -> String {
    let mut iter = text.chars();
    let collected: String = iter.by_ref().take(max_chars).collect();
    if iter.next().is_some() {
        format!("{}...", collected.trim_end())
    } else {
        collected
    }
}

/// 为指定 Agent 编译 `mskills-router/SKILL.md` 内容
pub fn compile_router_skill_md(
    app: &AppType,
    router_dir: &Path,
    folded_skills: &[&InstalledSkill],
) -> String {
    let mut sorted: Vec<&InstalledSkill> = folded_skills.to_vec();
    sorted.sort_by(|a, b| {
        a.directory
            .to_ascii_lowercase()
            .cmp(&b.directory.to_ascii_lowercase())
            .then_with(|| a.id.cmp(&b.id))
    });

    let mut summary_parts = Vec::new();
    let mut total_summary_chars = 0usize;
    let mut omitted = 0usize;
    for skill in &sorted {
        let desc = skill
            .description
            .as_deref()
            .map(collapse_whitespace)
            .filter(|s| !s.is_empty())
            .map(|s| truncate_chars(&s, 48));
        let item = match desc {
            Some(short) => format!("{} ({})", skill.name, short),
            None => skill.name.clone(),
        };
        let added = item.chars().count() + 2;
        if total_summary_chars + added > 1200 && !summary_parts.is_empty() {
            omitted += 1;
            continue;
        }
        total_summary_chars += added;
        summary_parts.push(item);
    }
    if omitted > 0 {
        summary_parts.push(format!("... and {omitted} more"));
    }

    let frontmatter_description = format!(
        "The user's folded skills for {}. Read this before any task one of them may fit: {}.",
        app_display_name(app),
        summary_parts.join("; ")
    );
    let escaped_description = serde_json::to_string(&frontmatter_description)
        .unwrap_or_else(|_| "\"The user's folded skills.\"".to_string());

    let mut lines = vec![
        "---".to_string(),
        format!("name: {ROUTER_SKILL_DIR}"),
        format!("description: {escaped_description}"),
        "---".to_string(),
        String::new(),
        format!("# MSkills Router ({})", app_display_name(app)),
        String::new(),
        "Before starting a task that matches one of the skills below, read that skill's `SKILL.md` at the exact path given (it is there, so don't search for it). A file or script a skill names is in that skill's own folder, beside its `SKILL.md`.".to_string(),
    ];

    for skill in sorted {
        let skill_md_path = router_dir
            .join(ROUTER_HIDDEN_SKILLS_DIR)
            .join(&skill.directory)
            .join("SKILL.md");
        lines.push(String::new());
        lines.push(format!("### {}", skill.name));
        if let Some(desc) = skill
            .description
            .as_deref()
            .map(collapse_whitespace)
            .filter(|s| !s.is_empty())
        {
            lines.push(desc);
        }
        lines.push(format!("SKILL.md: {}", skill_md_path.display()));
    }

    lines.push(String::new());
    lines.join("\n")
}

/// 验证 `mskills-router/` 是否为 MSkills 生成并托管的目录（兼容早期未写标记文件的已生成目录）
pub fn is_managed_router_dir(router_dir: &Path) -> bool {
    if router_dir.join(ROUTER_MARKER_FILE).is_file() {
        return true;
    }
    let skill_md = router_dir.join("SKILL.md");
    if let Ok(content) = fs::read_to_string(&skill_md) {
        return content.contains("name: mskills-router") && content.contains("# MSkills Router (");
    }
    false
}

/// 删除指定 Agent 下的 `mskills-router/` 目录（切回主列表或折叠列表为空时调用）
pub fn remove_fold_directory_for_app(app: &AppType) -> Result<(), AppError> {
    if !app_supports_fold(app) {
        return Ok(());
    }
    let ssot_dir = SkillService::get_ssot_dir().map_err(|e| AppError::Config(e.to_string()))?;
    let app_dir = SkillService::get_distinct_app_skills_dir(&ssot_dir, app)
        .map_err(|e| AppError::Config(e.to_string()))?;
    let router_dir = app_dir.join(ROUTER_SKILL_DIR);
    if router_dir.exists() || SkillService::is_symlink(&router_dir) {
        if !SkillService::is_symlink(&router_dir) && !is_managed_router_dir(&router_dir) {
            return Err(AppError::Message(format!(
                "目录 {} 非 MSkills 托管的路由目录，已保留以避免误删用户文件",
                router_dir.display()
            )));
        }
        SkillService::remove_path(&router_dir).map_err(|e| AppError::Config(e.to_string()))?;
    }
    Ok(())
}

/// 在已持有 Skills 锁的情况下，重建指定 Agent 的 `mskills-router/` 折叠目录
pub fn sync_fold_directory_for_app_unlocked(
    db: &Database,
    app: &AppType,
    skills: &IndexMap<String, InstalledSkill>,
    excluded_skill_ids: Option<&HashSet<String>>,
) -> Result<(), AppError> {
    if !app_supports_fold(app) {
        return Ok(());
    }
    let ssot_dir = SkillService::get_ssot_dir().map_err(|e| AppError::Config(e.to_string()))?;
    let app_dir = SkillService::get_distinct_app_skills_dir(&ssot_dir, app)
        .map_err(|e| AppError::Config(e.to_string()))?;
    let router_dir = app_dir.join(ROUTER_SKILL_DIR);
    let fold_map = db.list_skill_router_fold_apps()?;

    let mut folded_skills: Vec<&InstalledSkill> = skills
        .values()
        .filter(|skill| {
            fold_map
                .get(&skill.id)
                .is_some_and(|apps| apps.is_enabled_for(app))
                && excluded_skill_ids.is_none_or(|excluded| !excluded.contains(&skill.id))
                && SkillService::require_valid_directory(&skill.directory).is_ok()
                && !skill.directory.eq_ignore_ascii_case(ROUTER_SKILL_DIR)
                && ssot_dir.join(&skill.directory).join("SKILL.md").is_file()
        })
        .collect();

    folded_skills.sort_by(|a, b| {
        a.directory
            .to_ascii_lowercase()
            .cmp(&b.directory.to_ascii_lowercase())
            .then_with(|| a.id.cmp(&b.id))
    });

    if folded_skills.is_empty() {
        return remove_fold_directory_for_app(app);
    }

    if router_dir.exists()
        && !SkillService::is_symlink(&router_dir)
        && !is_managed_router_dir(&router_dir)
    {
        return Err(AppError::Message(format!(
            "目录 {} 非 MSkills 托管的路由目录，拒绝覆盖以保护用户文件",
            router_dir.display()
        )));
    }

    if SkillService::is_symlink(&router_dir) {
        SkillService::remove_path(&router_dir).map_err(|e| AppError::Config(e.to_string()))?;
    }
    let hidden_dir = router_dir.join(ROUTER_HIDDEN_SKILLS_DIR);
    fs::create_dir_all(&hidden_dir).map_err(|e| AppError::io(&hidden_dir, e))?;
    write_text_file(
        &router_dir.join(ROUTER_MARKER_FILE),
        "managed-by=mskills-router\n",
    )?;

    let active_dirs: HashSet<String> = folded_skills
        .iter()
        .map(|s| s.directory.to_ascii_lowercase())
        .collect();

    if let Ok(entries) = fs::read_dir(&hidden_dir) {
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().to_string();
            if !active_dirs.contains(&name.to_ascii_lowercase()) {
                let _ = SkillService::remove_path(&entry.path());
            }
        }
    }

    let mut materialized_skills: Vec<&InstalledSkill> = Vec::with_capacity(folded_skills.len());
    for skill in folded_skills {
        let source = ssot_dir.join(&skill.directory);
        let dest = hidden_dir.join(&skill.directory);
        if let Err(err) = SkillService::project_skill_dir_to_dest(&source, &dest, &skill.directory)
        {
            log::warn!(
                "折叠同步 skill {} 到 {:?} 失败，跳过该条: {err}",
                skill.directory,
                app
            );
            continue;
        }
        materialized_skills.push(skill);
    }

    if materialized_skills.is_empty() {
        let _ = SkillService::remove_path(&router_dir);
        return Ok(());
    }

    let compiled_md = compile_router_skill_md(app, &router_dir, &materialized_skills);
    write_text_file(&router_dir.join("SKILL.md"), &compiled_md)?;
    Ok(())
}

pub struct SkillRouterFoldService;

impl SkillRouterFoldService {
    pub fn get_state(db: &Arc<Database>) -> Result<SkillRouterStateSnapshot, AppError> {
        let delivery_mode = db.get_skill_delivery_mode()?;
        let fold_apps = db.list_skill_router_fold_apps()?;
        let hybrid_pinned_skill_ids = db.list_skill_router_hybrid_pins()?;
        Ok(SkillRouterStateSnapshot {
            delivery_mode: delivery_mode.as_str().to_string(),
            bidirectional_sync: crate::settings::get_skill_router_bidirectional_sync(),
            fold_apps,
            hybrid_pinned_skill_ids,
            supported_fold_apps: fold_apps_list()
                .into_iter()
                .map(|a| a.as_str().to_string())
                .collect(),
            sync_warnings: Vec::new(),
        })
    }

    /// 切换分发模式（`main` / `router` / `hybrid`）并立即同步磁盘
    pub fn switch_delivery_mode(
        db: &Arc<Database>,
        target_mode: SkillDeliveryMode,
        sync_from_main: bool,
    ) -> Result<SkillRouterStateSnapshot, AppError> {
        let _guard = skill_state_write_guard();
        if target_mode.is_router_managed() && sync_from_main {
            db.replace_all_skill_router_fold_from_main()?;
        }
        db.set_skill_delivery_mode(target_mode)?;
        let mut sync_warnings = Vec::new();
        for app in fold_apps_list() {
            if let Err(err) = SkillService::sync_to_app_unlocked(db, &app) {
                log::warn!("切换 Skill 模式同步 {app:?} 时出错: {err}");
                sync_warnings.push(format!("{}: {err}", app.as_str()));
            }
        }
        let mut snapshot = Self::get_state(db)?;
        snapshot.sync_warnings = sync_warnings;
        Ok(snapshot)
    }

    /// 在路由/混合模式中切换单个 Skill 对指定 Agent 的启用状态
    pub fn toggle_fold_app(
        db: &Arc<Database>,
        skill_id: &str,
        app: &AppType,
        enabled: bool,
    ) -> Result<SkillRouterStateSnapshot, AppError> {
        if !app_supports_fold(app) {
            return Err(AppError::InvalidInput(format!(
                "{} 不支持折叠路由投影",
                app.as_str()
            )));
        }
        let _guard = skill_state_write_guard();
        let skill = db
            .get_installed_skill(skill_id)?
            .ok_or_else(|| AppError::InvalidInput(format!("Skill not found: {skill_id}")))?;

        db.set_skill_router_fold_app(skill_id, app, enabled)?;
        if crate::settings::get_skill_router_bidirectional_sync() {
            let mut next_apps = skill.apps.clone();
            next_apps.set_enabled_for(app, enabled);
            db.update_skill_selection(skill_id, app, &next_apps)?;
        }

        if db.get_skill_delivery_mode()?.is_router_managed() {
            SkillService::sync_to_app_unlocked(db, app)
                .map_err(|e| AppError::Config(e.to_string()))?;
        }

        Self::get_state(db)
    }

    /// 批量在路由/混合模式中切换多个 Skill 对指定 Agent 的启用状态（写入全部勾选后再重建一次磁盘投影）
    pub fn bulk_toggle_fold_app(
        db: &Arc<Database>,
        skill_ids: &[String],
        app: &AppType,
        enabled: bool,
    ) -> Result<SkillRouterStateSnapshot, AppError> {
        if !app_supports_fold(app) {
            return Err(AppError::InvalidInput(format!(
                "{} 不支持折叠路由投影",
                app.as_str()
            )));
        }
        let _guard = skill_state_write_guard();
        let bidirectional = crate::settings::get_skill_router_bidirectional_sync();
        for skill_id in skill_ids {
            let Some(skill) = db.get_installed_skill(skill_id)? else {
                continue;
            };
            db.set_skill_router_fold_app(skill_id, app, enabled)?;
            if bidirectional {
                let mut next_apps = skill.apps.clone();
                next_apps.set_enabled_for(app, enabled);
                db.update_skill_selection(skill_id, app, &next_apps)?;
            }
        }
        if db.get_skill_delivery_mode()?.is_router_managed() {
            SkillService::sync_to_app_unlocked(db, app)
                .map_err(|e| AppError::Config(e.to_string()))?;
        }
        Self::get_state(db)
    }

    /// 切换单个 Skill 在混合模式下的置顶平铺（Pin）状态，并在混合模式下立即同步磁盘
    pub fn toggle_hybrid_pin(
        db: &Arc<Database>,
        skill_id: &str,
        pinned: bool,
    ) -> Result<SkillRouterStateSnapshot, AppError> {
        let _guard = skill_state_write_guard();
        if db.get_installed_skill(skill_id)?.is_none() {
            return Err(AppError::InvalidInput(format!(
                "Skill not found: {skill_id}"
            )));
        }
        db.set_skill_router_hybrid_pin(skill_id, pinned)?;
        if db.get_skill_delivery_mode()? == SkillDeliveryMode::Hybrid {
            for app in fold_apps_list() {
                if let Err(err) = SkillService::sync_to_app_unlocked(db, &app) {
                    log::warn!("切换混合置顶同步 {app:?} 时出错: {err}");
                }
            }
        }
        Self::get_state(db)
    }

    /// 手动把主列表当前勾选状态同步覆盖到技能路由
    pub fn sync_main_to_fold(db: &Arc<Database>) -> Result<SkillRouterStateSnapshot, AppError> {
        let _guard = skill_state_write_guard();
        db.replace_all_skill_router_fold_from_main()?;
        if db.get_skill_delivery_mode()?.is_router_managed() {
            for app in fold_apps_list() {
                if let Err(err) = SkillService::sync_to_app_unlocked(db, &app) {
                    log::warn!("同步主列表勾选到折叠目录 {app:?} 失败: {err}");
                }
            }
        }
        Self::get_state(db)
    }

    /// 开启/关闭「主列表与技能路由勾选双向同步」全局开关
    pub fn set_bidirectional_sync(
        db: &Arc<Database>,
        enabled: bool,
    ) -> Result<SkillRouterStateSnapshot, AppError> {
        let _guard = skill_state_write_guard();
        crate::settings::set_skill_router_bidirectional_sync(enabled)?;
        if enabled {
            match db.get_skill_delivery_mode()? {
                SkillDeliveryMode::Main => db.replace_all_skill_router_fold_from_main()?,
                SkillDeliveryMode::Router | SkillDeliveryMode::Hybrid => {
                    db.replace_all_main_from_skill_router_fold()?
                }
            }
        }
        Self::get_state(db)
    }

    /// 预览指定 Agent 下的目录结构与 `SKILL.md` 内容（兼容纯路由与混合模式）
    pub fn preview_fold(
        db: &Arc<Database>,
        app: &AppType,
    ) -> Result<SkillRouterFoldPreview, AppError> {
        let _guard = skill_state_read_guard();
        let delivery_mode = db.get_skill_delivery_mode()?;
        let skills = db.get_all_installed_skills()?;
        let fold_map = db.list_skill_router_fold_apps()?;
        let pin_set: HashSet<String> = if delivery_mode == SkillDeliveryMode::Hybrid {
            db.list_skill_router_hybrid_pins()?.into_iter().collect()
        } else {
            HashSet::new()
        };

        let ssot_dir = SkillService::get_ssot_dir().map_err(|e| AppError::Config(e.to_string()))?;
        let app_dir =
            SkillService::get_app_skills_dir(app).map_err(|e| AppError::Config(e.to_string()))?;
        let router_dir = app_dir.join(ROUTER_SKILL_DIR);

        let mut flat_skills: Vec<&InstalledSkill> = Vec::new();
        let mut folded_skills: Vec<&InstalledSkill> = Vec::new();
        if delivery_mode == SkillDeliveryMode::Main {
            for skill in skills.values() {
                if !skill.apps.is_enabled_for(app)
                    || SkillService::require_valid_directory(&skill.directory).is_err()
                    || skill.directory.eq_ignore_ascii_case(ROUTER_SKILL_DIR)
                    || !ssot_dir.join(&skill.directory).join("SKILL.md").is_file()
                {
                    continue;
                }
                flat_skills.push(skill);
            }
        } else if app_supports_fold(app) {
            for skill in skills.values() {
                let enabled = fold_map
                    .get(&skill.id)
                    .is_some_and(|apps| apps.is_enabled_for(app));
                if !enabled
                    || SkillService::require_valid_directory(&skill.directory).is_err()
                    || skill.directory.eq_ignore_ascii_case(ROUTER_SKILL_DIR)
                    || !ssot_dir.join(&skill.directory).join("SKILL.md").is_file()
                {
                    continue;
                }
                if pin_set.contains(&skill.id) {
                    flat_skills.push(skill);
                } else {
                    folded_skills.push(skill);
                }
            }
        }

        let sort_by_dir = |a: &&InstalledSkill, b: &&InstalledSkill| {
            a.directory
                .to_ascii_lowercase()
                .cmp(&b.directory.to_ascii_lowercase())
                .then_with(|| a.id.cmp(&b.id))
        };
        flat_skills.sort_by(sort_by_dir);
        folded_skills.sort_by(sort_by_dir);

        let flat_directories: Vec<String> =
            flat_skills.iter().map(|s| s.directory.clone()).collect();
        let flat_count = flat_directories.len();

        let folded_directories: Vec<String> =
            folded_skills.iter().map(|s| s.directory.clone()).collect();
        let folded_count = folded_directories.len();
        let skill_md_content = if folded_count == 0 {
            String::new()
        } else {
            compile_router_skill_md(app, &router_dir, &folded_skills)
        };

        let total_enabled = flat_count + folded_count;
        let estimated_flat_tokens = total_enabled * 160;
        let estimated_fold_tokens = if folded_count == 0 {
            0
        } else {
            90 + folded_count * 22
        };
        let estimated_hybrid_tokens = flat_count * 160 + estimated_fold_tokens;

        let (missing_router_entry, missing_flat_directories, missing_folded_directories) =
            if delivery_mode == SkillDeliveryMode::Main {
                let missing_flat: Vec<String> = flat_directories
                    .iter()
                    .filter(|dir| !app_dir.join(dir).join("SKILL.md").is_file())
                    .cloned()
                    .collect();
                (false, missing_flat, Vec::new())
            } else if delivery_mode.is_router_managed() && app_supports_fold(app) {
                let missing_entry = folded_count > 0 && !router_dir.join("SKILL.md").is_file();
                let missing_flat: Vec<String> = flat_directories
                    .iter()
                    .filter(|dir| !app_dir.join(dir).join("SKILL.md").is_file())
                    .cloned()
                    .collect();
                let hidden_dir = router_dir.join(ROUTER_HIDDEN_SKILLS_DIR);
                let missing_folded: Vec<String> = folded_directories
                    .iter()
                    .filter(|dir| !hidden_dir.join(dir).join("SKILL.md").is_file())
                    .cloned()
                    .collect();
                (missing_entry, missing_flat, missing_folded)
            } else {
                (false, Vec::new(), Vec::new())
            };
        let disk_synced = !missing_router_entry
            && missing_flat_directories.is_empty()
            && missing_folded_directories.is_empty();

        Ok(SkillRouterFoldPreview {
            app: app.as_str().to_string(),
            delivery_mode: delivery_mode.as_str().to_string(),
            app_skills_dir: app_dir.display().to_string(),
            router_dir: router_dir.display().to_string(),
            skill_md_path: router_dir.join("SKILL.md").display().to_string(),
            skill_md_content,
            flat_directories,
            flat_count,
            folded_directories,
            folded_count,
            estimated_flat_tokens,
            estimated_fold_tokens,
            estimated_hybrid_tokens,
            disk_synced,
            missing_router_entry,
            missing_flat_directories,
            missing_folded_directories,
        })
    }

    /// 仅对单个 Agent 重新应用当前分发模式（保留现有勾选与 Pin）
    pub fn resync_app(
        db: &Arc<Database>,
        app: &AppType,
    ) -> Result<SkillRouterStateSnapshot, AppError> {
        if !app_supports_fold(app) {
            return Err(AppError::InvalidInput(format!(
                "{} 不支持折叠路由投影",
                app.as_str()
            )));
        }
        let _guard = skill_state_write_guard();
        SkillService::sync_to_app_unlocked(db, app).map_err(|e| AppError::Config(e.to_string()))?;
        Self::get_state(db)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::services::skill::SkillStorageLocation;
    use tempfile::tempdir;

    struct TestHomeGuard(Option<std::ffi::OsString>);
    impl TestHomeGuard {
        fn set(home: &Path) -> Self {
            let guard = Self(std::env::var_os("MSKILLS_TEST_HOME"));
            std::env::set_var("MSKILLS_TEST_HOME", home);
            guard
        }
    }
    impl Drop for TestHomeGuard {
        fn drop(&mut self) {
            match self.0.take() {
                Some(value) => std::env::set_var("MSKILLS_TEST_HOME", value),
                None => std::env::remove_var("MSKILLS_TEST_HOME"),
            }
        }
    }

    struct BidirGuard(bool);
    impl BidirGuard {
        fn set(enabled: bool) -> Self {
            let prev = crate::settings::get_skill_router_bidirectional_sync();
            crate::settings::set_skill_router_bidirectional_sync(enabled).ok();
            Self(prev)
        }
    }
    impl Drop for BidirGuard {
        fn drop(&mut self) {
            let _ = crate::settings::set_skill_router_bidirectional_sync(self.0);
        }
    }

    struct StorageLocationGuard(SkillStorageLocation);
    impl StorageLocationGuard {
        fn set(loc: SkillStorageLocation) -> Self {
            let prev = crate::settings::get_skill_storage_location();
            crate::settings::set_skill_storage_location(loc).ok();
            Self(prev)
        }
    }
    impl Drop for StorageLocationGuard {
        fn drop(&mut self) {
            let _ = crate::settings::set_skill_storage_location(self.0);
        }
    }

    fn seed_skill(db: &Arc<Database>, id: &str, dir: &str, desc: &str, claude: bool) {
        let ssot = SkillService::get_ssot_dir().expect("ssot dir");
        let skill_dir = ssot.join(dir);
        fs::create_dir_all(&skill_dir).expect("create skill dir");
        fs::write(
            skill_dir.join("SKILL.md"),
            format!("---\nname: {dir}\ndescription: {desc}\n---\n# {dir}\n"),
        )
        .expect("write SKILL.md");

        let mut apps = SkillApps::default();
        apps.claude = claude;
        let skill = InstalledSkill {
            id: id.to_string(),
            installation_id: format!("inst-{id}"),
            name: dir.to_string(),
            description: Some(desc.to_string()),
            directory: dir.to_string(),
            repo_owner: None,
            repo_name: None,
            repo_branch: None,
            readme_url: None,
            apps,
            installed_at: 1,
            content_hash: None,
            updated_at: 1,
        };
        db.save_skill(&skill).expect("save skill");
    }

    #[test]
    #[serial_test::serial]
    fn switch_delivery_mode_folds_and_restores_without_losing_unmanaged_or_state() {
        let temp = tempdir().expect("tempdir");
        let _home = TestHomeGuard::set(temp.path());
        let _loc = StorageLocationGuard::set(SkillStorageLocation::MSkills);
        let _bidir = BidirGuard::set(false);

        let db = Arc::new(Database::memory().expect("memory db"));
        seed_skill(&db, "local:alpha", "alpha", "Alpha skill helper", true);
        seed_skill(&db, "local:beta", "beta", "Beta skill helper", false);

        SkillService::sync_to_app(&db, &AppType::Claude).expect("initial flat sync");
        let claude_skills = SkillService::get_app_skills_dir(&AppType::Claude).expect("claude dir");
        assert!(claude_skills.join("alpha").exists());
        assert!(!claude_skills.join("beta").exists());

        // Create an unmanaged user skill in Claude skills dir; switching modes must preserve it.
        let unmanaged_dir = claude_skills.join("custom-user-skill");
        fs::create_dir_all(&unmanaged_dir).expect("create unmanaged dir");
        fs::write(
            unmanaged_dir.join("SKILL.md"),
            "---\nname: custom-user-skill\n---\n",
        )
        .expect("write unmanaged SKILL.md");

        // Switch to Router mode (sync_from_main = true)
        let state =
            SkillRouterFoldService::switch_delivery_mode(&db, SkillDeliveryMode::Router, true)
                .expect("switch to router");
        assert_eq!(state.delivery_mode, "router");

        // Flat symlink for alpha removed; mskills-router created; unmanaged preserved.
        assert!(!claude_skills.join("alpha").exists());
        assert!(unmanaged_dir.exists());
        let router_dir = claude_skills.join(ROUTER_SKILL_DIR);
        assert!(router_dir.join("SKILL.md").is_file());
        assert!(router_dir.join(".skills").join("alpha").exists());
        assert!(!router_dir.join(".skills").join("beta").exists());

        let md = fs::read_to_string(router_dir.join("SKILL.md")).expect("read router SKILL.md");
        assert!(md.contains("alpha"));
        assert!(md.contains(
            &router_dir
                .join(".skills")
                .join("alpha")
                .join("SKILL.md")
                .display()
                .to_string()
        ));

        // scan_unmanaged must never treat mskills-router as an unmanaged skill
        let unmanaged = SkillService::scan_unmanaged(&db).expect("scan unmanaged");
        assert!(!unmanaged.iter().any(|u| u.directory == ROUTER_SKILL_DIR));
        assert!(unmanaged.iter().any(|u| u.directory == "custom-user-skill"));

        // Toggle beta ON in fold mode; alpha & beta should both appear in mskills-router
        SkillRouterFoldService::toggle_fold_app(&db, "local:beta", &AppType::Claude, true)
            .expect("toggle beta in fold");
        assert!(router_dir.join(".skills").join("beta").exists());
        // Main list must remain untouched because bidirectional sync is OFF
        let main_beta = db.get_installed_skill("local:beta").unwrap().unwrap();
        assert!(!main_beta.apps.claude);

        // Switch back to Main mode: mskills-router removed, flat alpha restored, fold state preserved
        let state_main =
            SkillRouterFoldService::switch_delivery_mode(&db, SkillDeliveryMode::Main, false)
                .expect("switch back to main");
        assert_eq!(state_main.delivery_mode, "main");
        assert!(!router_dir.exists());
        assert!(claude_skills.join("alpha").exists());
        assert!(!claude_skills.join("beta").exists());
        assert!(state_main
            .fold_apps
            .get("local:beta")
            .is_some_and(|a| a.claude));
    }

    #[test]
    #[serial_test::serial]
    fn bidirectional_sync_keeps_main_and_fold_aligned() {
        let temp = tempdir().expect("tempdir");
        let _home = TestHomeGuard::set(temp.path());
        let _loc = StorageLocationGuard::set(SkillStorageLocation::MSkills);
        let _bidir = BidirGuard::set(false);

        let db = Arc::new(Database::memory().expect("memory db"));
        seed_skill(&db, "local:alpha", "alpha", "Alpha skill", true);
        seed_skill(&db, "local:beta", "beta", "Beta skill", false);

        // Turn ON bidirectional sync while in Main mode -> copies main to fold
        let state = SkillRouterFoldService::set_bidirectional_sync(&db, true)
            .expect("enable bidirectional sync");
        assert!(state.bidirectional_sync);
        assert!(state.fold_apps.get("local:alpha").is_some_and(|a| a.claude));
        assert!(!state.fold_apps.get("local:beta").is_some_and(|a| a.claude));

        // Toggle beta ON in Main list -> updates fold too
        SkillService::toggle_app(&db, "local:beta", &AppType::Claude, true)
            .expect("toggle main beta");
        let state_after_main = SkillRouterFoldService::get_state(&db).expect("get state");
        assert!(state_after_main
            .fold_apps
            .get("local:beta")
            .is_some_and(|a| a.claude));

        // Switch to Router mode and toggle alpha OFF in fold -> updates Main list too
        SkillRouterFoldService::switch_delivery_mode(&db, SkillDeliveryMode::Router, false)
            .expect("switch to router");
        SkillRouterFoldService::toggle_fold_app(&db, "local:alpha", &AppType::Claude, false)
            .expect("toggle fold alpha off");

        let main_alpha = db.get_installed_skill("local:alpha").unwrap().unwrap();
        assert!(!main_alpha.apps.claude);
        let claude_skills = SkillService::get_app_skills_dir(&AppType::Claude).expect("claude dir");
        assert!(!claude_skills
            .join(ROUTER_SKILL_DIR)
            .join(".skills")
            .join("alpha")
            .exists());
        assert!(claude_skills
            .join(ROUTER_SKILL_DIR)
            .join(".skills")
            .join("beta")
            .exists());
    }

    #[test]
    #[serial_test::serial]
    fn hybrid_mode_splits_pinned_flat_and_folded_without_duplicates() {
        let temp = tempdir().expect("tempdir");
        let _home = TestHomeGuard::set(temp.path());
        let _loc = StorageLocationGuard::set(SkillStorageLocation::MSkills);
        let _bidir = BidirGuard::set(false);

        let db = Arc::new(Database::memory().expect("memory db"));
        seed_skill(&db, "local:alpha", "alpha", "Alpha skill", true);
        seed_skill(&db, "local:beta", "beta", "Beta skill", true);

        // Pin alpha and switch to Hybrid mode syncing from main
        let pinned_state =
            SkillRouterFoldService::toggle_hybrid_pin(&db, "local:alpha", true).expect("pin alpha");
        assert_eq!(pinned_state.hybrid_pinned_skill_ids, vec!["local:alpha"]);

        let hybrid_state =
            SkillRouterFoldService::switch_delivery_mode(&db, SkillDeliveryMode::Hybrid, true)
                .expect("switch to hybrid");
        assert_eq!(hybrid_state.delivery_mode, "hybrid");

        let claude_skills = SkillService::get_app_skills_dir(&AppType::Claude).expect("claude dir");
        // alpha is pinned -> flat outer directory, NOT in .skills/
        assert!(claude_skills.join("alpha").exists());
        assert!(!claude_skills
            .join(ROUTER_SKILL_DIR)
            .join(".skills")
            .join("alpha")
            .exists());
        // beta is unpinned -> folded into mskills-router/.skills/, NOT in outer dir
        assert!(!claude_skills.join("beta").exists());
        assert!(claude_skills
            .join(ROUTER_SKILL_DIR)
            .join(".skills")
            .join("beta")
            .exists());

        let preview =
            SkillRouterFoldService::preview_fold(&db, &AppType::Claude).expect("preview hybrid");
        assert_eq!(preview.flat_directories, vec!["alpha"]);
        assert_eq!(preview.flat_count, 1);
        assert_eq!(preview.folded_directories, vec!["beta"]);
        assert_eq!(preview.folded_count, 1);
        assert_eq!(preview.estimated_flat_tokens, 320);
        assert_eq!(preview.estimated_hybrid_tokens, 160 + (90 + 22));

        // Unpin alpha -> moves into mskills-router/.skills/ and removes outer alpha
        SkillRouterFoldService::toggle_hybrid_pin(&db, "local:alpha", false).expect("unpin alpha");
        assert!(!claude_skills.join("alpha").exists());
        assert!(claude_skills
            .join(ROUTER_SKILL_DIR)
            .join(".skills")
            .join("alpha")
            .exists());
    }

    #[test]
    #[serial_test::serial]
    fn preserves_unmanaged_user_directories_and_reports_sync_warnings() {
        let temp = tempdir().expect("tempdir");
        let _home = TestHomeGuard::set(temp.path());
        let _loc = StorageLocationGuard::set(SkillStorageLocation::MSkills);
        let _bidir = BidirGuard::set(false);

        let db = Arc::new(Database::memory().expect("memory db"));
        seed_skill(&db, "local:alpha", "alpha", "Alpha skill", true);

        // User maintains an independent non-MSkills `alpha` in Gemini and an unmanaged `mskills-router` in Codex
        let gemini_alpha = SkillService::get_app_skills_dir(&AppType::Gemini)
            .expect("gemini dir")
            .join("alpha");
        fs::create_dir_all(&gemini_alpha).unwrap();
        fs::write(
            gemini_alpha.join("SKILL.md"),
            "# User custom Gemini alpha\n",
        )
        .unwrap();

        let codex_router = SkillService::get_app_skills_dir(&AppType::Codex)
            .expect("codex dir")
            .join(ROUTER_SKILL_DIR);
        fs::create_dir_all(&codex_router).unwrap();
        fs::write(codex_router.join("SKILL.md"), "# User custom router\n").unwrap();

        let state =
            SkillRouterFoldService::switch_delivery_mode(&db, SkillDeliveryMode::Router, true)
                .expect("switch to router");

        // Both user-owned directories must still exist untouched, and warnings must be surfaced
        assert!(gemini_alpha.join("SKILL.md").is_file());
        assert!(codex_router.join("SKILL.md").is_file());
        assert!(
            state.sync_warnings.iter().any(|w| w.contains("gemini")),
            "expected gemini conflict warning, got {:?}",
            state.sync_warnings
        );
        assert!(
            state.sync_warnings.iter().any(|w| w.contains("codex")),
            "expected codex unmanaged router warning, got {:?}",
            state.sync_warnings
        );
    }

    #[test]
    #[serial_test::serial]
    fn refresh_enabled_app_directories_respects_router_mode_and_bulk_toggle_works() {
        let temp = tempdir().expect("tempdir");
        let _home = TestHomeGuard::set(temp.path());
        let _loc = StorageLocationGuard::set(SkillStorageLocation::MSkills);
        let _bidir = BidirGuard::set(false);

        let db = Arc::new(Database::memory().expect("memory db"));
        seed_skill(&db, "local:alpha", "alpha", "Alpha skill", true);
        seed_skill(&db, "local:beta", "beta", "Beta skill", false);

        SkillRouterFoldService::switch_delivery_mode(&db, SkillDeliveryMode::Router, true)
            .expect("switch to router");

        // Simulates push / journal recovery refresh in Router mode
        SkillService::refresh_enabled_app_directories_for_dir(&db, "alpha")
            .expect("refresh in router mode");
        let claude_skills = SkillService::get_app_skills_dir(&AppType::Claude).expect("claude dir");
        assert!(
            !claude_skills.join("alpha").exists(),
            "router mode refresh must not leak alpha into outer dir"
        );
        assert!(claude_skills
            .join(ROUTER_SKILL_DIR)
            .join(".skills")
            .join("alpha")
            .exists());

        // Bulk toggle enables both alpha and beta in one sync pass
        let bulk_state = SkillRouterFoldService::bulk_toggle_fold_app(
            &db,
            &["local:alpha".to_string(), "local:beta".to_string()],
            &AppType::Claude,
            true,
        )
        .expect("bulk toggle on");
        assert!(bulk_state
            .fold_apps
            .get("local:beta")
            .is_some_and(|apps| apps.claude));
        assert!(claude_skills
            .join(ROUTER_SKILL_DIR)
            .join(".skills")
            .join("beta")
            .exists());
    }

    #[test]
    #[serial_test::serial]
    fn preview_detects_disk_drift_and_resync_app_recovers() {
        let temp = tempdir().expect("tempdir");
        let _home = TestHomeGuard::set(temp.path());
        let _loc = StorageLocationGuard::set(SkillStorageLocation::MSkills);
        let _bidir = BidirGuard::set(false);

        let db = Arc::new(Database::memory().expect("memory db"));
        seed_skill(&db, "local:alpha", "alpha", "Alpha skill", true);
        seed_skill(&db, "local:beta", "beta", "Beta skill", true);

        SkillRouterFoldService::toggle_hybrid_pin(&db, "local:alpha", true).expect("pin alpha");
        SkillRouterFoldService::switch_delivery_mode(&db, SkillDeliveryMode::Hybrid, true)
            .expect("switch to hybrid");

        let clean =
            SkillRouterFoldService::preview_fold(&db, &AppType::Claude).expect("clean preview");
        assert!(clean.disk_synced);
        assert!(!clean.missing_router_entry);
        assert!(clean.missing_flat_directories.is_empty());
        assert!(clean.missing_folded_directories.is_empty());

        // Simulate disk drift: remove router SKILL.md and flat alpha link
        let claude_skills = SkillService::get_app_skills_dir(&AppType::Claude).expect("claude dir");
        fs::remove_file(claude_skills.join(ROUTER_SKILL_DIR).join("SKILL.md")).unwrap();
        SkillService::remove_path(&claude_skills.join("alpha")).unwrap();

        let drifted =
            SkillRouterFoldService::preview_fold(&db, &AppType::Claude).expect("drifted preview");
        assert!(!drifted.disk_synced);
        assert!(drifted.missing_router_entry);
        assert_eq!(drifted.missing_flat_directories, vec!["alpha"]);

        // Single-app resync restores both without losing pins or fold selections
        SkillRouterFoldService::resync_app(&db, &AppType::Claude).expect("resync claude");
        let recovered =
            SkillRouterFoldService::preview_fold(&db, &AppType::Claude).expect("recovered preview");
        assert!(recovered.disk_synced);
        assert!(!recovered.missing_router_entry);
        assert!(recovered.missing_flat_directories.is_empty());
        assert!(recovered.missing_folded_directories.is_empty());
    }
}
