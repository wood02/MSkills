//! Skill 路由规则编译器：将激活规则编译为紧凑 Markdown 路由表并安全落盘

use std::collections::{BTreeMap, HashMap};
use std::path::Path;

use crate::app_config::{AppType, InstalledSkill};
use crate::config::write_text_file;
use crate::database::Database;
use crate::error::AppError;
use crate::prompt_files::{
    prompt_file_path, upsert_router_section, validate_prompt_content, ROUTER_END_MARKER,
    ROUTER_START_MARKER,
};
use crate::services::pi_prompt_files::PiAgentsFileGuard;
use crate::services::prompt::PROMPT_FILE_LOCK;
use crate::services::skill_group::SKILL_GROUP_APPS;

use super::matcher::route_applies_to_app;
use super::{SkillRoute, SkillRouteMode, SkillRouterPreview, SkillRouterSyncReport};

pub fn max_bytes_for_app(app: &AppType) -> Option<usize> {
    match app {
        AppType::Antigravity => Some(24_000),
        AppType::Mcode => Some(32 * 1024),
        _ => None,
    }
}

fn escape_table_cell(raw: &str) -> String {
    raw.replace('|', "\\|")
        .replace(['\r', '\n'], " ")
        .trim()
        .to_string()
}

fn format_triggers_cell(route: &SkillRoute) -> String {
    let mut parts = Vec::new();
    if !route.triggers.keywords.is_empty() {
        parts.push(format!("kw: {}", route.triggers.keywords.join(", ")));
    }
    if !route.triggers.file_globs.is_empty() {
        parts.push(format!("files: {}", route.triggers.file_globs.join(", ")));
    }
    if !route.triggers.slash_hints.is_empty() {
        parts.push(format!("cmd: {}", route.triggers.slash_hints.join(", ")));
    }
    if !route.triggers.intents.is_empty() {
        parts.push(format!("intent: {}", route.triggers.intents.join("; ")));
    }
    if let Some(regex) = route
        .triggers
        .regex
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        parts.push(format!("regex: `/{regex}/`"));
    }
    if parts.is_empty() {
        "-".to_string()
    } else {
        escape_table_cell(&parts.join(" ; "))
    }
}

fn format_excludes_cell(route: &SkillRoute) -> String {
    let mut parts = Vec::new();
    if !route.excludes.keywords.is_empty() {
        parts.push(route.excludes.keywords.join(", "));
    }
    if !route.excludes.intents.is_empty() {
        parts.push(route.excludes.intents.join("; "));
    }
    if !route.excludes.file_globs.is_empty() {
        parts.push(route.excludes.file_globs.join(", "));
    }
    if parts.is_empty() {
        "-".to_string()
    } else {
        escape_table_cell(&parts.join(" ; "))
    }
}

pub fn compile_markdown_block(
    app: &AppType,
    routes: &[SkillRoute],
    skills_by_id: &HashMap<String, InstalledSkill>,
) -> Option<String> {
    let mut active: Vec<&SkillRoute> = routes
        .iter()
        .filter(|r| {
            r.enabled
                && r.scope == "global"
                && route_applies_to_app(r, app.as_str())
                && skills_by_id.contains_key(&r.target_skill_id)
        })
        .collect();
    if active.is_empty() {
        return None;
    }

    active.sort_by(|a, b| {
        b.priority
            .cmp(&a.priority)
            .then_with(|| a.created_at.cmp(&b.created_at))
            .then_with(|| a.id.cmp(&b.id))
    });

    let mut lines = vec![
        ROUTER_START_MARKER.to_string(),
        "## Skill Routing Rules (Managed by MSkills)".to_string(),
        "Evaluate top-to-bottom by priority; stop at the first matching rule unless marked otherwise."
            .to_string(),
        "| Priority | When (Triggers / Files) | Exclude | Skill | Mode |".to_string(),
        "| --- | --- | --- | --- | --- |".to_string(),
    ];

    for route in active {
        let skill_dir = skills_by_id
            .get(&route.target_skill_id)
            .map(|s| s.directory.as_str())
            .unwrap_or(route.target_skill_id.as_str());
        let mode_label = match route.mode {
            SkillRouteMode::Force => "FORCE",
            SkillRouteMode::Prefer => "PREFER",
            SkillRouteMode::Deny => "DENY",
        };
        let note_suffix = route
            .note
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|n| format!(" ({})", escape_table_cell(n)))
            .unwrap_or_default();
        lines.push(format!(
            "| {} | {} | {} | `{}`{} | {} |",
            route.priority,
            format_triggers_cell(route),
            format_excludes_cell(route),
            escape_table_cell(skill_dir),
            note_suffix,
            mode_label
        ));
    }

    lines.push(ROUTER_END_MARKER.to_string());
    Some(lines.join("\n"))
}

pub fn preview_app(
    app: &AppType,
    routes: &[SkillRoute],
    skills_by_id: &HashMap<String, InstalledSkill>,
) -> Result<SkillRouterPreview, AppError> {
    let target_path = prompt_file_path(app)?;
    let block = compile_markdown_block(app, routes, skills_by_id);
    let existing = read_optional_text(&target_path)?;
    let projected = upsert_router_section(existing.as_deref().unwrap_or(""), block.as_deref());
    let max_bytes = max_bytes_for_app(app);
    let total_file_bytes = projected.len();
    let section_bytes = block.as_deref().map(str::len).unwrap_or(0);
    let active_route_count = routes
        .iter()
        .filter(|r| {
            r.enabled
                && r.scope == "global"
                && route_applies_to_app(r, app.as_str())
                && skills_by_id.contains_key(&r.target_skill_id)
        })
        .count();

    Ok(SkillRouterPreview {
        app: app.as_str().to_string(),
        target_file: target_path.to_string_lossy().to_string(),
        markdown: block.unwrap_or_default(),
        section_bytes,
        total_file_bytes,
        max_bytes,
        active_route_count,
        exceeds_limit: max_bytes.is_some_and(|limit| total_file_bytes > limit),
    })
}

fn read_optional_text(path: &Path) -> Result<Option<String>, AppError> {
    match std::fs::read_to_string(path) {
        Ok(content) => Ok(Some(content)),
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(err) => Err(AppError::io(path, err)),
    }
}

pub fn sync_router_to_apps(
    _db: &Database,
    apps: Option<Vec<AppType>>,
    routes: &[SkillRoute],
    skills_by_id: &HashMap<String, InstalledSkill>,
) -> Result<SkillRouterSyncReport, AppError> {
    let target_apps: Vec<AppType> = match apps {
        Some(list) if !list.is_empty() => list,
        _ => SKILL_GROUP_APPS.to_vec(),
    };

    let mut synced_apps = Vec::new();
    let mut removed_apps = Vec::new();
    let mut errors = BTreeMap::new();

    for app in target_apps {
        if matches!(app, AppType::ClaudeDesktop | AppType::OpenClaw) {
            continue;
        }
        let block = compile_markdown_block(&app, routes, skills_by_id);

        if matches!(app, AppType::Pi) {
            match sync_pi_router(block.as_deref()) {
                Ok(true) => synced_apps.push(app.as_str().to_string()),
                Ok(false) => removed_apps.push(app.as_str().to_string()),
                Err(err) => {
                    errors.insert(app.as_str().to_string(), err.to_string());
                }
            }
            continue;
        }

        match sync_standard_app_router(&app, block.as_deref()) {
            Ok(Some(true)) => synced_apps.push(app.as_str().to_string()),
            Ok(Some(false)) => removed_apps.push(app.as_str().to_string()),
            Ok(None) => {}
            Err(err) => {
                errors.insert(app.as_str().to_string(), err.to_string());
            }
        }
    }

    Ok(SkillRouterSyncReport {
        synced_apps,
        removed_apps,
        errors,
    })
}

fn sync_pi_router(block: Option<&str>) -> Result<bool, AppError> {
    let guard = PiAgentsFileGuard::acquire()?;
    let snapshot = guard.read()?;
    let existing = snapshot.content.unwrap_or_default();
    let next = upsert_router_section(&existing, block);
    if next.is_empty() && existing.is_empty() {
        return Ok(false);
    }
    if next.is_empty() {
        guard.delete(&snapshot.revision)?;
        return Ok(false);
    }
    guard.replace(&snapshot.revision, &next)?;
    Ok(block.is_some())
}

fn sync_standard_app_router(app: &AppType, block: Option<&str>) -> Result<Option<bool>, AppError> {
    let _guard = PROMPT_FILE_LOCK
        .lock()
        .map_err(|e| AppError::Message(e.to_string()))?;
    let path = prompt_file_path(app)?;
    let existing = read_optional_text(&path)?;
    match (existing, block) {
        (None, None) => Ok(None),
        (Some(raw), None) => {
            if !raw.contains(ROUTER_START_MARKER) {
                return Ok(None);
            }
            let next = upsert_router_section(&raw, None);
            if next.is_empty() {
                if let Err(err) = std::fs::remove_file(&path) {
                    if err.kind() != std::io::ErrorKind::NotFound {
                        return Err(AppError::io(&path, err));
                    }
                }
            } else {
                write_text_file(&path, &next)?;
            }
            Ok(Some(false))
        }
        (existing_opt, Some(section)) => {
            let next = upsert_router_section(existing_opt.as_deref().unwrap_or(""), Some(section));
            validate_prompt_content(app, &next)?;
            write_text_file(&path, &next)?;
            Ok(Some(true))
        }
    }
}
