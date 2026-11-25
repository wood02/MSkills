//! 技能组服务（Skills 页「技能组」）
//!
//! 技能组保存一套完整的多 Agent Skill 启用配置快照（`Agent -> Skill ID[]`），
//! 切换时将所有支持 Skill 的 Agent 恢复到组内各自记录的启用状态，
//! 不动供应商 / MCP / Prompt，也与项目 Profile 互不相关。
//! 兼容旧版扁平 JSON 数组格式（`["id1", "id2"]`）。

use std::collections::{BTreeMap, BTreeSet, HashSet};

use crate::app_config::AppType;
use crate::database::SkillGroup;
use crate::error::AppError;
use crate::services::skill::{skill_state_write_guard, SkillService};
use crate::store::AppState;

/// 技能组管理的全部 Skill 支持应用（与前端 SKILLS_APP_IDS 一致；
/// ClaudeDesktop 与 Claude 共享目录，OpenClaw 不受 MSkills 托管）
pub const SKILL_GROUP_APPS: &[AppType] = &[
    AppType::Claude,
    AppType::Codex,
    AppType::Gemini,
    AppType::Antigravity,
    AppType::GrokBuild,
    AppType::OpenCode,
    AppType::Hermes,
    AppType::Pi,
    AppType::Mcode,
    AppType::Dsh,
];

/// 全局统一激活技能组的 settings 键后缀（对应 `current_skill_group_id_global`）
pub const GLOBAL_SKILL_GROUP_SCOPE: &str = "global";

/// 技能组内存储的技能配置（兼容旧版扁平数组与新版按 Agent 分组映射）
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SkillGroupPayload {
    /// 旧版格式：`["skill-a", "skill-b"]`
    Legacy(Vec<String>),
    /// 新版格式：`{"claude": ["skill-a"], "codex": ["skill-a", "skill-b"]}`
    PerApp(BTreeMap<String, Vec<String>>),
}

impl SkillGroupPayload {
    pub fn skills_for_app(&self, app: &AppType) -> Vec<String> {
        match self {
            SkillGroupPayload::Legacy(ids) => ids.clone(),
            SkillGroupPayload::PerApp(map) => map.get(app.as_str()).cloned().unwrap_or_default(),
        }
    }

    pub fn union_ids(&self) -> Vec<String> {
        let mut set = BTreeSet::new();
        match self {
            SkillGroupPayload::Legacy(ids) => {
                for id in ids {
                    if !id.trim().is_empty() {
                        set.insert(id.clone());
                    }
                }
            }
            SkillGroupPayload::PerApp(map) => {
                for ids in map.values() {
                    for id in ids {
                        if !id.trim().is_empty() {
                            set.insert(id.clone());
                        }
                    }
                }
            }
        }
        set.into_iter().collect()
    }

    pub fn to_app_map(&self) -> BTreeMap<String, Vec<String>> {
        match self {
            SkillGroupPayload::Legacy(ids) => {
                let normalized = normalize_ids(ids.iter().cloned());
                SKILL_GROUP_APPS
                    .iter()
                    .map(|app| (app.as_str().to_string(), normalized.clone()))
                    .collect()
            }
            SkillGroupPayload::PerApp(map) => {
                let mut result = BTreeMap::new();
                for app in SKILL_GROUP_APPS {
                    let key = app.as_str().to_string();
                    let list = map
                        .get(&key)
                        .map(|ids| normalize_ids(ids.iter().cloned()))
                        .unwrap_or_default();
                    result.insert(key, list);
                }
                for (k, v) in map {
                    result
                        .entry(k.clone())
                        .or_insert_with(|| normalize_ids(v.iter().cloned()));
                }
                result
            }
        }
    }
}

pub fn normalize_ids(ids: impl IntoIterator<Item = String>) -> Vec<String> {
    let set: BTreeSet<String> = ids
        .into_iter()
        .filter(|s| !s.trim().is_empty())
        .collect();
    set.into_iter().collect()
}

pub fn decode_payload(raw: &str) -> Result<SkillGroupPayload, AppError> {
    let value: serde_json::Value =
        serde_json::from_str(raw).map_err(|e| AppError::Config(format!("解析技能组失败: {e}")))?;
    match value {
        serde_json::Value::Array(_) => {
            let ids: Vec<String> = serde_json::from_value(value)
                .map_err(|e| AppError::Config(format!("解析技能组失败: {e}")))?;
            Ok(SkillGroupPayload::Legacy(normalize_ids(ids)))
        }
        serde_json::Value::Object(_) => {
            let raw_map: BTreeMap<String, Vec<String>> = serde_json::from_value(value)
                .map_err(|e| AppError::Config(format!("解析技能组失败: {e}")))?;
            let normalized = raw_map
                .into_iter()
                .map(|(k, v)| (k, normalize_ids(v)))
                .collect();
            Ok(SkillGroupPayload::PerApp(normalized))
        }
        _ => Err(AppError::Config(
            "解析技能组失败: 仅支持数组或按应用映射的对象格式".to_string(),
        )),
    }
}

pub fn decode_union_ids(raw: &str) -> Result<Vec<String>, AppError> {
    Ok(decode_payload(raw)?.union_ids())
}

#[cfg(test)]
pub fn decode_ids(raw: &str) -> Result<Vec<String>, AppError> {
    decode_union_ids(raw)
}

pub fn encode_per_app(map: &BTreeMap<String, Vec<String>>) -> Result<String, AppError> {
    let normalized: BTreeMap<String, Vec<String>> = map
        .iter()
        .map(|(k, v)| (k.clone(), normalize_ids(v.iter().cloned())))
        .collect();
    serde_json::to_string(&normalized)
        .map_err(|e| AppError::Config(format!("序列化技能组失败: {e}")))
}

fn encode_ids(ids: &[String]) -> Result<String, AppError> {
    serde_json::to_string(ids).map_err(|e| AppError::Config(format!("序列化技能组失败: {e}")))
}

pub struct SkillGroupService;

impl SkillGroupService {
    pub fn list(state: &AppState) -> Result<Vec<SkillGroup>, AppError> {
        state.db.get_all_skill_groups()
    }

    /// 用当前所有 Agent 各自的 Skill 启用配置拍成完整快照新建技能组
    pub fn create_all(state: &AppState, name: &str) -> Result<SkillGroup, AppError> {
        let _guard = skill_state_write_guard();
        let name = name.trim();
        if name.is_empty() {
            return Err(AppError::InvalidInput(
                "Skill group name is empty".to_string(),
            ));
        }
        let installed = SkillService::get_all_installed(&state.db)
            .map_err(|e| AppError::Config(e.to_string()))?;
        let mut per_app = BTreeMap::new();
        for app in SKILL_GROUP_APPS {
            let ids = normalize_ids(
                installed
                    .iter()
                    .filter(|s| s.apps.is_enabled_for(app))
                    .map(|s| s.id.clone()),
            );
            per_app.insert(app.as_str().to_string(), ids);
        }
        let now = chrono::Utc::now().timestamp();
        let group = SkillGroup {
            id: uuid::Uuid::new_v4().to_string(),
            name: name.to_string(),
            skills: encode_per_app(&per_app)?,
            sort_order: None,
            created_at: Some(now),
            updated_at: Some(now),
        };
        state.db.save_skill_group(&group)?;
        state
            .db
            .set_current_skill_group_id(GLOBAL_SKILL_GROUP_SCOPE, Some(&group.id))?;
        Ok(group)
    }

    /// 用单个 app 当前启用的 Skill 新建技能组（兼容已有调用与集成测试）
    pub fn create(state: &AppState, name: &str, app: &AppType) -> Result<SkillGroup, AppError> {
        let _guard = skill_state_write_guard();
        let name = name.trim();
        if name.is_empty() {
            return Err(AppError::InvalidInput(
                "Skill group name is empty".to_string(),
            ));
        }
        let mut ids: Vec<String> = SkillService::get_all_installed(&state.db)
            .map_err(|e| AppError::Config(e.to_string()))?
            .iter()
            .filter(|s| s.apps.is_enabled_for(app))
            .map(|s| s.id.clone())
            .collect();
        ids.sort();
        let now = chrono::Utc::now().timestamp();
        let group = SkillGroup {
            id: uuid::Uuid::new_v4().to_string(),
            name: name.to_string(),
            skills: encode_ids(&ids)?,
            sort_order: None,
            created_at: Some(now),
            updated_at: Some(now),
        };
        state.db.save_skill_group(&group)?;
        state
            .db
            .set_current_skill_group_id(app.as_str(), Some(&group.id))?;
        Ok(group)
    }

    pub fn rename(state: &AppState, id: &str, name: &str) -> Result<SkillGroup, AppError> {
        let _guard = skill_state_write_guard();
        let name = name.trim();
        if name.is_empty() {
            return Err(AppError::InvalidInput(
                "Skill group name is empty".to_string(),
            ));
        }
        let mut group = Self::get(state, id)?;
        group.name = name.to_string();
        group.updated_at = Some(chrono::Utc::now().timestamp());
        state.db.save_skill_group(&group)?;
        Ok(group)
    }

    /// 更新技能组内各 Agent 各自的 Skill 配置矩阵
    pub fn update_app_skills(
        state: &AppState,
        id: &str,
        app_skills: BTreeMap<String, Vec<String>>,
    ) -> Result<SkillGroup, AppError> {
        let _guard = skill_state_write_guard();
        let mut group = Self::get(state, id)?;
        let mut normalized = BTreeMap::new();
        for app in SKILL_GROUP_APPS {
            let key = app.as_str().to_string();
            let ids = app_skills
                .get(&key)
                .map(|v| normalize_ids(v.iter().cloned()))
                .unwrap_or_default();
            normalized.insert(key, ids);
        }
        group.skills = encode_per_app(&normalized)?;
        group.updated_at = Some(chrono::Utc::now().timestamp());
        state.db.save_skill_group(&group)?;
        Ok(group)
    }

    pub fn delete(state: &AppState, id: &str) -> Result<(), AppError> {
        let _guard = skill_state_write_guard();
        if !state.db.delete_skill_group(id)? {
            return Err(AppError::InvalidInput(format!(
                "Skill group not found: {id}"
            )));
        }
        Ok(())
    }

    /// 将技能组应用到全部 Agent，各自恢复组内保存的独立开关状态
    pub fn apply_all(state: &AppState, id: &str) -> Result<Vec<String>, AppError> {
        let _guard = skill_state_write_guard();
        let group = Self::get(state, id)?;
        let payload = decode_payload(&group.skills)?;
        let installed = SkillService::get_all_installed(&state.db)
            .map_err(|e| AppError::Config(e.to_string()))?;
        let existing: HashSet<&str> = installed.iter().map(|s| s.id.as_str()).collect();

        // 切换前先清空当前激活组，避免切换过程中的 toggle 覆盖掉刚离开的组
        state
            .db
            .set_current_skill_group_id(GLOBAL_SKILL_GROUP_SCOPE, None)?;
        for app in SKILL_GROUP_APPS {
            let _ = state.db.set_current_skill_group_id(app.as_str(), None);
        }

        let mut warnings = Vec::new();
        let mut seen_dangling = HashSet::new();
        let mut failed = false;

        for app in SKILL_GROUP_APPS {
            let app_str = app.as_str();
            let target_ids = payload.skills_for_app(app);
            let current: Vec<(String, bool)> = installed
                .iter()
                .map(|s| (s.id.clone(), s.apps.is_enabled_for(app)))
                .collect();
            let (toggles, dangling) = plan_toggles(&current, &target_ids);
            for missing_id in dangling {
                if seen_dangling.insert(missing_id.clone()) && !existing.contains(missing_id.as_str())
                {
                    warnings.push(format!("skill '{missing_id}' no longer exists, skipped"));
                }
            }
            for (skill_id, enabled) in toggles {
                if let Err(e) = SkillService::toggle_app_locked(&state.db, &skill_id, app, enabled)
                {
                    failed = true;
                    warnings.push(format!(
                        "[{app_str}] toggle skill '{skill_id}' -> {enabled} failed: {e}"
                    ));
                }
            }
        }

        if !failed {
            state
                .db
                .set_current_skill_group_id(GLOBAL_SKILL_GROUP_SCOPE, Some(id))?;
        }
        Ok(warnings)
    }

    /// 把单个 app 的 Skill 启用状态改成与技能组一致（兼容已有单应用调用与集成测试）
    pub fn apply(state: &AppState, id: &str, app: &AppType) -> Result<Vec<String>, AppError> {
        let _guard = skill_state_write_guard();
        let group = Self::get(state, id)?;
        let payload = decode_payload(&group.skills)?;
        let ids = payload.skills_for_app(app);
        let mut warnings = Vec::new();
        apply_skill_slot_locked(state, app, &ids, &mut warnings, Some(id))?;
        Ok(warnings)
    }

    fn get(state: &AppState, id: &str) -> Result<SkillGroup, AppError> {
        state
            .db
            .get_skill_group(id)?
            .ok_or_else(|| AppError::InvalidInput(format!("Skill group not found: {id}")))
    }
}

fn plan_toggles(
    current: &[(String, bool)],
    target_ids: &[String],
) -> (Vec<(String, bool)>, Vec<String>) {
    let existing: HashSet<&str> = current.iter().map(|(id, _)| id.as_str()).collect();
    let target: HashSet<&str> = target_ids.iter().map(|s| s.as_str()).collect();

    let toggles = current
        .iter()
        .filter(|(id, enabled)| target.contains(id.as_str()) != *enabled)
        .map(|(id, enabled)| (id.clone(), !enabled))
        .collect();

    let dangling = target_ids
        .iter()
        .filter(|id| !existing.contains(id.as_str()))
        .cloned()
        .collect();

    (toggles, dangling)
}

#[cfg(test)]
pub(crate) fn apply_skill_slot(
    state: &AppState,
    app: &AppType,
    target_ids: &[String],
    warnings: &mut Vec<String>,
) -> Result<(), AppError> {
    let _guard = skill_state_write_guard();
    apply_skill_slot_locked(state, app, target_ids, warnings, None)
}

pub(crate) fn apply_skill_slot_locked(
    state: &AppState,
    app: &AppType,
    target_ids: &[String],
    warnings: &mut Vec<String>,
    group_id: Option<&str>,
) -> Result<(), AppError> {
    let app_str = app.as_str();
    let skills =
        SkillService::get_all_installed(&state.db).map_err(|e| AppError::Config(e.to_string()))?;
    let current: Vec<(String, bool)> = skills
        .iter()
        .map(|s| (s.id.clone(), s.apps.is_enabled_for(app)))
        .collect();
    let (toggles, dangling) = plan_toggles(&current, target_ids);
    for id in dangling {
        warnings.push(format!(
            "[{app_str}] skill '{id}' no longer exists, skipped"
        ));
    }
    state.db.set_current_skill_group_id(app_str, None)?;
    let mut failed = false;
    for (id, enabled) in toggles {
        if let Err(e) = SkillService::toggle_app_locked(&state.db, &id, app, enabled) {
            failed = true;
            warnings.push(format!(
                "[{app_str}] toggle skill '{id}' -> {enabled} failed: {e}"
            ));
        }
    }
    if !failed {
        state.db.set_current_skill_group_id(app_str, group_id)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::database::Database;
    use std::sync::Arc;

    #[test]
    fn update_app_skills_preserves_independent_per_agent_configs() {
        let db = Arc::new(Database::memory().expect("in-memory db"));
        let state = AppState::new(db);
        let group = SkillGroupService::create_all(&state, "Workspace").unwrap();
        let mut matrix = BTreeMap::new();
        matrix.insert(
            "claude".to_string(),
            vec!["local:b".to_string(), "local:a".to_string()],
        );
        matrix.insert(
            "codex".to_string(),
            vec!["local:c".to_string(), "local:c".to_string()],
        );
        let updated = SkillGroupService::update_app_skills(&state, &group.id, matrix).unwrap();
        let payload = decode_payload(&updated.skills).unwrap();
        assert_eq!(
            payload.skills_for_app(&AppType::Claude),
            vec!["local:a".to_string(), "local:b".to_string()]
        );
        assert_eq!(
            payload.skills_for_app(&AppType::Codex),
            vec!["local:c".to_string()]
        );
        assert_eq!(payload.skills_for_app(&AppType::Dsh), Vec::<String>::new());
        assert_eq!(
            payload.union_ids(),
            vec![
                "local:a".to_string(),
                "local:b".to_string(),
                "local:c".to_string()
            ]
        );
    }

    #[test]
    fn decode_payload_remains_backward_compatible_with_legacy_arrays() {
        let payload = decode_payload(r#"["local:b","local:a"]"#).unwrap();
        assert_eq!(
            payload.skills_for_app(&AppType::Claude),
            vec!["local:a".to_string(), "local:b".to_string()]
        );
        assert_eq!(
            payload.skills_for_app(&AppType::Codex),
            vec!["local:a".to_string(), "local:b".to_string()]
        );
        assert_eq!(
            payload.union_ids(),
            vec!["local:a".to_string(), "local:b".to_string()]
        );
    }

    #[test]
    fn global_toggle_autosaves_only_the_toggled_agent_in_active_group() {
        let db = Arc::new(Database::memory().expect("in-memory db"));
        let state = AppState::new(db.clone());
        let skill_a = crate::app_config::InstalledSkill {
            id: "local:a".into(),
            name: "A".into(),
            description: None,
            directory: "a".into(),
            repo_owner: None,
            repo_name: None,
            repo_branch: None,
            readme_url: None,
            apps: crate::app_config::SkillApps {
                claude: true,
                codex: false,
                ..Default::default()
            },
            installed_at: 1,
            content_hash: None,
            updated_at: 1,
            installation_id: String::new(),
        };
        let skill_b = crate::app_config::InstalledSkill {
            id: "local:b".into(),
            name: "B".into(),
            description: None,
            directory: "b".into(),
            repo_owner: None,
            repo_name: None,
            repo_branch: None,
            readme_url: None,
            apps: crate::app_config::SkillApps {
                claude: false,
                codex: true,
                ..Default::default()
            },
            installed_at: 2,
            content_hash: None,
            updated_at: 2,
            installation_id: String::new(),
        };
        db.save_skill(&skill_a).unwrap();
        db.save_skill(&skill_b).unwrap();

        let group = SkillGroupService::create_all(&state, "Dev").unwrap();
        assert_eq!(
            db.get_current_skill_group_id(GLOBAL_SKILL_GROUP_SCOPE)
                .unwrap()
                .as_deref(),
            Some(group.id.as_str())
        );

        // Toggle skill_b ON for Claude: only Claude's list in the active group changes,
        // Codex keeps ["local:b"] intact and does NOT get skill_a.
        let mut updated_apps = skill_b.apps.clone();
        updated_apps.claude = true;
        db.update_skill_selection(&skill_b.id, &AppType::Claude, &updated_apps)
            .unwrap();

        let reloaded = db.get_skill_group(&group.id).unwrap().unwrap();
        let payload = decode_payload(&reloaded.skills).unwrap();
        assert_eq!(
            payload.skills_for_app(&AppType::Claude),
            vec!["local:a".to_string(), "local:b".to_string()]
        );
        assert_eq!(
            payload.skills_for_app(&AppType::Codex),
            vec!["local:b".to_string()]
        );
    }
}
