//! Skill 路由核心服务（Phase 1 MVP）

pub mod compiler;
pub mod fold;
pub mod matcher;

pub use fold::{
    app_supports_fold, fold_apps_list, remove_fold_directory_for_app,
    sync_fold_directory_for_app_unlocked, SkillRouterFoldPreview, SkillRouterFoldService,
    SkillRouterStateSnapshot, ROUTER_SKILL_DIR,
};

use std::collections::HashMap;
use std::str::FromStr;
use std::sync::Arc;

use chrono::Utc;
use regex::Regex;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::app_config::{AppType, InstalledSkill};
use crate::database::{Database, SkillRouteRow};
use crate::error::AppError;
use crate::services::skill::SkillService;

use self::compiler::{preview_app, sync_router_to_apps};
use self::matcher::{
    diagnose_routes, extract_draft_from_skill_md, normalize_apps, normalize_string_list,
    simulate_routes,
};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum SkillRouteMode {
    Force,
    #[default]
    Prefer,
    Deny,
}

impl SkillRouteMode {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Force => "force",
            Self::Prefer => "prefer",
            Self::Deny => "deny",
        }
    }
}

impl FromStr for SkillRouteMode {
    type Err = AppError;

    fn from_str(s: &str) -> Result<Self, Self::Err> {
        match s.trim().to_ascii_lowercase().as_str() {
            "force" => Ok(Self::Force),
            "prefer" | "" => Ok(Self::Prefer),
            "deny" => Ok(Self::Deny),
            other => Err(AppError::InvalidInput(format!("不支持的路由模式: {other}"))),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct SkillRouteTriggers {
    #[serde(default)]
    pub keywords: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub regex: Option<String>,
    #[serde(default)]
    pub intents: Vec<String>,
    #[serde(default)]
    pub file_globs: Vec<String>,
    #[serde(default)]
    pub slash_hints: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct SkillRouteExcludes {
    #[serde(default)]
    pub keywords: Vec<String>,
    #[serde(default)]
    pub intents: Vec<String>,
    #[serde(default)]
    pub file_globs: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillRoute {
    pub id: String,
    pub name: String,
    pub enabled: bool,
    pub priority: i64,
    pub scope: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub project_id: Option<String>,
    pub target_skill_id: String,
    pub mode: SkillRouteMode,
    pub triggers: SkillRouteTriggers,
    pub excludes: SkillRouteExcludes,
    pub apps: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillRouteInput {
    pub id: Option<String>,
    pub name: String,
    #[serde(default = "default_true")]
    pub enabled: bool,
    pub priority: Option<i64>,
    pub scope: Option<String>,
    pub project_id: Option<String>,
    pub target_skill_id: String,
    #[serde(default)]
    pub mode: SkillRouteMode,
    #[serde(default)]
    pub triggers: SkillRouteTriggers,
    #[serde(default)]
    pub excludes: SkillRouteExcludes,
    #[serde(default)]
    pub apps: Vec<String>,
    pub note: Option<String>,
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillRouteDraft {
    pub name: String,
    pub target_skill_id: String,
    pub triggers: SkillRouteTriggers,
    pub excludes: SkillRouteExcludes,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
    pub source_summary: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillRouteDiagnostic {
    pub severity: String,
    pub code: String,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub route_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub related_route_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub app: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillRouteSimulationRequest {
    pub prompt: String,
    pub app: Option<String>,
    #[serde(default)]
    pub files: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillRouteMatchResult {
    pub route_id: String,
    pub route_name: String,
    pub target_skill_id: String,
    pub target_skill_name: String,
    pub mode: SkillRouteMode,
    pub priority: i64,
    pub score: i64,
    pub matched_reasons: Vec<String>,
    pub excluded_reasons: Vec<String>,
    pub status: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillRouteSimulationResponse {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub winner: Option<SkillRouteMatchResult>,
    pub candidates: Vec<SkillRouteMatchResult>,
    pub compiled_context_preview: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillRouterPreview {
    pub app: String,
    pub target_file: String,
    pub markdown: String,
    pub section_bytes: usize,
    pub total_file_bytes: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub max_bytes: Option<usize>,
    pub active_route_count: usize,
    pub exceeds_limit: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillRouterSyncReport {
    pub synced_apps: Vec<String>,
    pub removed_apps: Vec<String>,
    pub errors: std::collections::BTreeMap<String, String>,
}

fn row_to_route(row: SkillRouteRow) -> SkillRoute {
    let triggers = serde_json::from_str(&row.triggers_json).unwrap_or_default();
    let excludes = serde_json::from_str(&row.excludes_json).unwrap_or_default();
    let apps = serde_json::from_str::<Vec<String>>(&row.apps_json)
        .ok()
        .filter(|v| !v.is_empty())
        .unwrap_or_else(|| vec!["*".to_string()]);
    let mode = row.mode.parse().unwrap_or(SkillRouteMode::Prefer);
    SkillRoute {
        id: row.id,
        name: row.name,
        enabled: row.enabled,
        priority: row.priority,
        scope: row.scope,
        project_id: row.project_id,
        target_skill_id: row.target_skill_id,
        mode,
        triggers,
        excludes,
        apps,
        note: row.note,
        created_at: row.created_at,
        updated_at: row.updated_at,
    }
}

fn skills_map(db: &Arc<Database>) -> Result<HashMap<String, InstalledSkill>, AppError> {
    let list = SkillService::get_all_installed(db).map_err(|e| AppError::Config(e.to_string()))?;
    Ok(list.into_iter().map(|s| (s.id.clone(), s)).collect())
}

pub struct SkillRouterService;

impl SkillRouterService {
    pub fn list(
        db: &Database,
        scope: Option<&str>,
        project_id: Option<&str>,
    ) -> Result<Vec<SkillRoute>, AppError> {
        Ok(db
            .list_skill_routes(scope, project_id)?
            .into_iter()
            .map(row_to_route)
            .collect())
    }

    pub fn upsert(db: &Database, input: SkillRouteInput) -> Result<SkillRoute, AppError> {
        let name = input.name.trim().to_string();
        if name.is_empty() {
            return Err(AppError::InvalidInput("路由规则名称不能为空".to_string()));
        }
        let target_skill_id = input.target_skill_id.trim().to_string();
        if target_skill_id.is_empty() {
            return Err(AppError::InvalidInput("请选择目标 Skill".to_string()));
        }

        let regex = input
            .triggers
            .regex
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string);
        if let Some(ref pattern) = regex {
            Regex::new(pattern)
                .map_err(|e| AppError::InvalidInput(format!("正则表达式无效: {e}")))?;
        }

        let triggers = SkillRouteTriggers {
            keywords: normalize_string_list(input.triggers.keywords),
            regex,
            intents: normalize_string_list(input.triggers.intents),
            file_globs: normalize_string_list(input.triggers.file_globs),
            slash_hints: normalize_string_list(input.triggers.slash_hints),
        };
        let excludes = SkillRouteExcludes {
            keywords: normalize_string_list(input.excludes.keywords),
            intents: normalize_string_list(input.excludes.intents),
            file_globs: normalize_string_list(input.excludes.file_globs),
        };
        let apps = normalize_apps(input.apps);
        let note = input
            .note
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string);

        let now = Utc::now().timestamp();
        let existing = match input.id.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            Some(id) => db.get_skill_route(id)?,
            None => None,
        };
        let id = existing
            .as_ref()
            .map(|r| r.id.clone())
            .or_else(|| input.id.filter(|s| !s.trim().is_empty()))
            .unwrap_or_else(|| Uuid::new_v4().to_string());
        let created_at = existing.as_ref().map(|r| r.created_at).unwrap_or(now);
        let scope = input
            .scope
            .as_deref()
            .map(str::trim)
            .filter(|s| *s == "global" || *s == "project")
            .unwrap_or("global")
            .to_string();
        let priority = input
            .priority
            .unwrap_or_else(|| existing.as_ref().map(|r| r.priority).unwrap_or(100));

        let row = SkillRouteRow {
            id,
            name,
            enabled: input.enabled,
            priority,
            scope,
            project_id: input.project_id.filter(|s| !s.trim().is_empty()),
            target_skill_id,
            mode: input.mode.as_str().to_string(),
            triggers_json: serde_json::to_string(&triggers)
                .map_err(|e| AppError::Config(e.to_string()))?,
            excludes_json: serde_json::to_string(&excludes)
                .map_err(|e| AppError::Config(e.to_string()))?,
            apps_json: serde_json::to_string(&apps).map_err(|e| AppError::Config(e.to_string()))?,
            note,
            created_at,
            updated_at: now,
        };
        db.save_skill_route(&row)?;
        Ok(row_to_route(row))
    }

    pub fn delete(db: &Database, id: &str) -> Result<(), AppError> {
        if !db.delete_skill_route(id)? {
            return Err(AppError::InvalidInput(format!("未找到路由规则: {id}")));
        }
        Ok(())
    }

    pub fn reorder(db: &Database, ordered_ids: &[String]) -> Result<(), AppError> {
        db.reorder_skill_routes(ordered_ids, Utc::now().timestamp())
    }

    pub fn extract_draft(db: &Arc<Database>, skill_id: &str) -> Result<SkillRouteDraft, AppError> {
        let skill = db
            .get_installed_skill(skill_id)?
            .ok_or_else(|| AppError::InvalidInput(format!("Skill 不存在: {skill_id}")))?;
        let content = SkillService::read_skill_document(db, skill_id)
            .map(|doc| doc.content)
            .unwrap_or_else(|_| skill.description.clone().unwrap_or_default());
        Ok(extract_draft_from_skill_md(&skill, &content))
    }

    pub fn diagnose(db: &Arc<Database>) -> Result<Vec<SkillRouteDiagnostic>, AppError> {
        let routes = Self::list(db, None, None)?;
        let skills = skills_map(db)?;
        Ok(diagnose_routes(&routes, &skills))
    }

    pub fn simulate(
        db: &Arc<Database>,
        req: &SkillRouteSimulationRequest,
    ) -> Result<SkillRouteSimulationResponse, AppError> {
        let routes = Self::list(db, None, None)?;
        let skills = skills_map(db)?;
        Ok(simulate_routes(&routes, &skills, req))
    }

    pub fn preview_output(
        db: &Arc<Database>,
        app: &AppType,
    ) -> Result<SkillRouterPreview, AppError> {
        let routes = Self::list(db, Some("global"), None)?;
        let skills = skills_map(db)?;
        preview_app(app, &routes, &skills)
    }

    pub fn sync_to_apps(
        db: &Arc<Database>,
        apps: Option<Vec<AppType>>,
    ) -> Result<SkillRouterSyncReport, AppError> {
        let routes = Self::list(db, Some("global"), None)?;
        let skills = skills_map(db)?;
        sync_router_to_apps(db, apps, &routes, &skills)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::app_config::SkillApps;
    use crate::prompt_files::{extract_router_section, upsert_router_section};

    fn sample_skill(id: &str, dir: &str, claude: bool, codex: bool) -> InstalledSkill {
        InstalledSkill {
            id: id.to_string(),
            installation_id: String::new(),
            name: dir.to_string(),
            description: Some("Release flow".to_string()),
            directory: dir.to_string(),
            repo_owner: None,
            repo_name: None,
            repo_branch: None,
            readme_url: None,
            apps: SkillApps {
                claude,
                codex,
                ..Default::default()
            },
            installed_at: 0,
            content_hash: None,
            updated_at: 0,
        }
    }

    #[test]
    fn upsert_and_extract_router_section_preserves_existing_prompts() {
        let existing = "<!-- mskills:start id=\"p1\" -->\nHello\n<!-- mskills:end id=\"p1\" -->\n";
        let block = "<!-- mskills:router:start -->\n| 100 | kw: release | - | `dutynext-release` | FORCE |\n<!-- mskills:router:end -->";
        let updated = upsert_router_section(existing, Some(block));
        assert!(updated.contains("<!-- mskills:start id=\"p1\" -->"));
        assert!(updated.contains("dutynext-release"));

        let (cleaned, extracted) = extract_router_section(&updated);
        assert!(extracted.is_some());
        assert!(cleaned.contains("Hello"));
        assert!(!cleaned.contains("dutynext-release"));
    }

    #[test]
    fn simulate_respects_priority_and_excludes() {
        let mut skills = HashMap::new();
        skills.insert(
            "local:dutynext-release".to_string(),
            sample_skill("local:dutynext-release", "dutynext-release", true, true),
        );
        skills.insert(
            "local:impeccable".to_string(),
            sample_skill("local:impeccable", "impeccable", true, true),
        );

        let routes = vec![
            SkillRoute {
                id: "r1".to_string(),
                name: "发版路由".to_string(),
                enabled: true,
                priority: 100,
                scope: "global".to_string(),
                project_id: None,
                target_skill_id: "local:dutynext-release".to_string(),
                mode: SkillRouteMode::Force,
                triggers: SkillRouteTriggers {
                    keywords: vec!["发版".to_string(), "changelog".to_string()],
                    ..Default::default()
                },
                excludes: SkillRouteExcludes {
                    keywords: vec!["仅 git commit".to_string()],
                    ..Default::default()
                },
                apps: vec!["*".to_string()],
                note: None,
                created_at: 1,
                updated_at: 1,
            },
            SkillRoute {
                id: "r2".to_string(),
                name: "前端美化".to_string(),
                enabled: true,
                priority: 80,
                scope: "global".to_string(),
                project_id: None,
                target_skill_id: "local:impeccable".to_string(),
                mode: SkillRouteMode::Prefer,
                triggers: SkillRouteTriggers {
                    file_globs: vec!["*.tsx".to_string()],
                    ..Default::default()
                },
                excludes: Default::default(),
                apps: vec!["claude".to_string()],
                note: None,
                created_at: 2,
                updated_at: 2,
            },
        ];

        // Trigger r1 cleanly
        let res1 = simulate_routes(
            &routes,
            &skills,
            &SkillRouteSimulationRequest {
                prompt: "帮我发版 2.1.0 并更新 changelog".to_string(),
                app: Some("claude".to_string()),
                files: vec![],
            },
        );
        assert_eq!(
            res1.winner.as_ref().map(|w| w.route_id.as_str()),
            Some("r1")
        );

        // Exclude r1 when exclude keyword matches
        let res2 = simulate_routes(
            &routes,
            &skills,
            &SkillRouteSimulationRequest {
                prompt: "帮我发版信息整理，仅 git commit".to_string(),
                app: Some("claude".to_string()),
                files: vec!["src/App.tsx".to_string()],
            },
        );
        assert_eq!(
            res2.winner.as_ref().map(|w| w.route_id.as_str()),
            Some("r2")
        );
        assert_eq!(res2.candidates[0].status, "excluded");
    }

    #[test]
    fn diagnose_detects_conflict_and_disabled_app() {
        let mut skills = HashMap::new();
        skills.insert(
            "local:skill-a".to_string(),
            sample_skill("local:skill-a", "skill-a", true, false),
        );
        skills.insert(
            "local:skill-b".to_string(),
            sample_skill("local:skill-b", "skill-b", true, true),
        );
        let routes = vec![
            SkillRoute {
                id: "r1".to_string(),
                name: "Rule A".to_string(),
                enabled: true,
                priority: 100,
                scope: "global".to_string(),
                project_id: None,
                target_skill_id: "local:skill-a".to_string(),
                mode: SkillRouteMode::Prefer,
                triggers: SkillRouteTriggers {
                    keywords: vec!["deploy".to_string()],
                    ..Default::default()
                },
                excludes: Default::default(),
                apps: vec!["codex".to_string()],
                note: None,
                created_at: 1,
                updated_at: 1,
            },
            SkillRoute {
                id: "r2".to_string(),
                name: "Rule B".to_string(),
                enabled: true,
                priority: 90,
                scope: "global".to_string(),
                project_id: None,
                target_skill_id: "local:skill-b".to_string(),
                mode: SkillRouteMode::Prefer,
                triggers: SkillRouteTriggers {
                    keywords: vec!["deploy".to_string()],
                    ..Default::default()
                },
                excludes: Default::default(),
                apps: vec!["*".to_string()],
                note: None,
                created_at: 2,
                updated_at: 2,
            },
        ];

        let diags = diagnose_routes(&routes, &skills);
        assert!(diags.iter().any(|d| d.code == "skill_disabled_in_app"));
        assert!(diags.iter().any(|d| d.code == "trigger_conflict"));
    }
}
