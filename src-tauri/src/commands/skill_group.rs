//! 技能组管理命令（Skills 页「技能组」）

use std::collections::BTreeMap;
use std::str::FromStr;

use serde::Serialize;
use tauri::State;

use crate::app_config::AppType;
use crate::database::SkillGroup;
use crate::services::skill_group::{
    decode_payload, SkillGroupService, GLOBAL_SKILL_GROUP_SCOPE,
};
use crate::store::AppState;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillGroupDto {
    pub id: String,
    pub name: String,
    /// 所有 Agent 启用技能的去重并集（兼容项目部署与计数）
    pub skills: Vec<String>,
    /// 各 Agent 独立的技能启用列表
    pub app_skills: BTreeMap<String, Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub created_at: Option<i64>,
}

impl From<SkillGroup> for SkillGroupDto {
    fn from(group: SkillGroup) -> Self {
        // 单条损坏不拖垮整个列表：降级为空组并记日志
        let (skills, app_skills) = match decode_payload(&group.skills) {
            Ok(payload) => (payload.union_ids(), payload.to_app_map()),
            Err(e) => {
                log::warn!("解析技能组 '{}' 失败，按空组处理: {e}", group.id);
                (Vec::new(), BTreeMap::new())
            }
        };
        Self {
            id: group.id,
            name: group.name,
            skills,
            app_skills,
            created_at: group.created_at,
        }
    }
}

fn parse_app(app: &str) -> Result<AppType, String> {
    AppType::from_str(app).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn list_skill_groups(state: State<'_, AppState>) -> Result<Vec<SkillGroupDto>, String> {
    SkillGroupService::list(&state)
        .map(|groups| groups.into_iter().map(SkillGroupDto::from).collect())
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn get_current_skill_group(
    state: State<'_, AppState>,
    app: Option<String>,
) -> Result<Option<String>, String> {
    let scope = match app.as_deref() {
        None | Some("") | Some("all") | Some("global") => GLOBAL_SKILL_GROUP_SCOPE.to_string(),
        Some(other) => parse_app(other)?.as_str().to_string(),
    };
    state
        .db
        .get_current_skill_group_id(&scope)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn create_skill_group(
    state: State<'_, AppState>,
    name: String,
    app: Option<String>,
) -> Result<SkillGroupDto, String> {
    let group = match app.as_deref() {
        None | Some("") | Some("all") | Some("global") => {
            SkillGroupService::create_all(&state, &name)
        }
        Some(other) => {
            let parsed = parse_app(other)?;
            SkillGroupService::create(&state, &name, &parsed)
        }
    };
    group.map(SkillGroupDto::from).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn rename_skill_group(
    state: State<'_, AppState>,
    id: String,
    name: String,
) -> Result<SkillGroupDto, String> {
    SkillGroupService::rename(&state, &id, &name)
        .map(SkillGroupDto::from)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn update_skill_group_skills(
    state: State<'_, AppState>,
    id: String,
    app_skills: BTreeMap<String, Vec<String>>,
) -> Result<SkillGroupDto, String> {
    SkillGroupService::update_app_skills(&state, &id, app_skills)
        .map(SkillGroupDto::from)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn delete_skill_group(state: State<'_, AppState>, id: String) -> Result<(), String> {
    SkillGroupService::delete(&state, &id).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn apply_skill_group(
    state: State<'_, AppState>,
    id: String,
    app: Option<String>,
) -> Result<Vec<String>, String> {
    match app.as_deref() {
        None | Some("") | Some("all") | Some("global") => {
            SkillGroupService::apply_all(&state, &id).map_err(|e| e.to_string())
        }
        Some(other) => {
            let parsed = parse_app(other)?;
            SkillGroupService::apply(&state, &id, &parsed).map_err(|e| e.to_string())
        }
    }
}
