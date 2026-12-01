//! Skill 折叠路由（mskills-router）数据访问对象

use std::collections::HashMap;
use std::str::FromStr;

use chrono::Utc;
use rusqlite::params;

use crate::app_config::{AppType, SkillApps};
use crate::database::{lock_conn, Database};
use crate::error::AppError;

pub const SKILL_DELIVERY_MODE_SETTING_KEY: &str = "skill_delivery_mode";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum SkillDeliveryMode {
    #[default]
    Main,
    Router,
    Hybrid,
}

impl SkillDeliveryMode {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Main => "main",
            Self::Router => "router",
            Self::Hybrid => "hybrid",
        }
    }

    pub fn is_router_managed(self) -> bool {
        matches!(self, Self::Router | Self::Hybrid)
    }
}

impl FromStr for SkillDeliveryMode {
    type Err = AppError;

    fn from_str(s: &str) -> Result<Self, Self::Err> {
        match s.trim().to_ascii_lowercase().as_str() {
            "" | "main" | "flat" => Ok(Self::Main),
            "router" | "fold" => Ok(Self::Router),
            "hybrid" | "mix" => Ok(Self::Hybrid),
            other => Err(AppError::InvalidInput(format!(
                "不支持的 Skill 分发模式: {other}"
            ))),
        }
    }
}

impl Database {
    /// 获取当前 Skill 分发模式（默认 `"main"`：主列表生效；`"router"`：技能路由折叠模式生效）
    pub fn get_skill_delivery_mode(&self) -> Result<SkillDeliveryMode, AppError> {
        match self.get_setting(SKILL_DELIVERY_MODE_SETTING_KEY)? {
            Some(raw) => raw.parse(),
            None => Ok(SkillDeliveryMode::Main),
        }
    }

    /// 设置当前 Skill 分发模式
    pub fn set_skill_delivery_mode(&self, mode: SkillDeliveryMode) -> Result<(), AppError> {
        self.set_setting(SKILL_DELIVERY_MODE_SETTING_KEY, mode.as_str())
    }

    /// 读取全部 Skill 在折叠路由模式下的每 Agent 启用状态
    pub fn list_skill_router_fold_apps(&self) -> Result<HashMap<String, SkillApps>, AppError> {
        let conn = lock_conn!(self.conn);
        let mut stmt = conn
            .prepare("SELECT skill_id, app FROM skill_router_fold_apps")
            .map_err(|e| AppError::Database(e.to_string()))?;
        let mut rows = stmt
            .query([])
            .map_err(|e| AppError::Database(e.to_string()))?;

        let mut map: HashMap<String, SkillApps> = HashMap::new();
        while let Some(row) = rows.next().map_err(|e| AppError::Database(e.to_string()))? {
            let skill_id: String = row.get(0).map_err(|e| AppError::Database(e.to_string()))?;
            let app_str: String = row.get(1).map_err(|e| AppError::Database(e.to_string()))?;
            if let Ok(app) = AppType::from_str(&app_str) {
                let entry = map.entry(skill_id).or_default();
                entry.set_enabled_for(&app, true);
            }
        }
        Ok(map)
    }

    /// 设置单个 Skill 在折叠模式下指定 Agent 的启用状态
    pub fn set_skill_router_fold_app(
        &self,
        skill_id: &str,
        app: &AppType,
        enabled: bool,
    ) -> Result<(), AppError> {
        let conn = lock_conn!(self.conn);
        let now = Utc::now().timestamp();
        if enabled {
            conn.execute(
                "INSERT OR REPLACE INTO skill_router_fold_apps (skill_id, app, updated_at)
                 VALUES (?1, ?2, ?3)",
                params![skill_id, app.as_str(), now],
            )
            .map_err(|e| AppError::Database(e.to_string()))?;
        } else {
            conn.execute(
                "DELETE FROM skill_router_fold_apps WHERE skill_id = ?1 AND app = ?2",
                params![skill_id, app.as_str()],
            )
            .map_err(|e| AppError::Database(e.to_string()))?;
        }
        Ok(())
    }

    /// 统计折叠模式下已启用的 (skill_id, app) 总数
    pub fn count_skill_router_fold_entries(&self) -> Result<usize, AppError> {
        let conn = lock_conn!(self.conn);
        let count: i64 = conn
            .query_row("SELECT COUNT(*) FROM skill_router_fold_apps", [], |row| {
                row.get(0)
            })
            .map_err(|e| AppError::Database(e.to_string()))?;
        Ok(count.max(0) as usize)
    }

    /// 将主列表（`skills` 表）的勾选状态同步覆盖到折叠路由配置（`skill_router_fold_apps`）
    pub fn replace_all_skill_router_fold_from_main(&self) -> Result<(), AppError> {
        let skills = self.get_all_installed_skills()?;
        let now = Utc::now().timestamp();
        let mut conn = lock_conn!(self.conn);
        let tx = conn
            .transaction()
            .map_err(|e| AppError::Database(e.to_string()))?;
        tx.execute("DELETE FROM skill_router_fold_apps", [])
            .map_err(|e| AppError::Database(e.to_string()))?;
        for skill in skills.values() {
            for app in AppType::all() {
                if matches!(
                    app,
                    AppType::ClaudeDesktop | AppType::OpenClaw | AppType::Pi
                ) {
                    continue;
                }
                if skill.apps.is_enabled_for(&app) {
                    tx.execute(
                        "INSERT INTO skill_router_fold_apps (skill_id, app, updated_at)
                         VALUES (?1, ?2, ?3)",
                        params![skill.id, app.as_str(), now],
                    )
                    .map_err(|e| AppError::Database(e.to_string()))?;
                }
            }
        }
        tx.commit().map_err(|e| AppError::Database(e.to_string()))?;
        Ok(())
    }

    /// 将折叠路由配置（`skill_router_fold_apps`）同步覆盖到主列表（`skills` 表）
    pub fn replace_all_main_from_skill_router_fold(&self) -> Result<(), AppError> {
        let skills = self.get_all_installed_skills()?;
        let fold_map = self.list_skill_router_fold_apps()?;
        let mut conn = lock_conn!(self.conn);
        let tx = conn
            .transaction()
            .map_err(|e| AppError::Database(e.to_string()))?;
        for skill in skills.values() {
            let fold_apps = fold_map.get(&skill.id).cloned().unwrap_or_default();
            let mut next_apps = skill.apps.clone();
            for app in AppType::all() {
                if matches!(
                    app,
                    AppType::ClaudeDesktop | AppType::OpenClaw | AppType::Pi
                ) {
                    continue;
                }
                next_apps.set_enabled_for(&app, fold_apps.is_enabled_for(&app));
            }
            Self::update_skill_apps_on_conn(&tx, &skill.id, &next_apps)?;
        }
        tx.commit().map_err(|e| AppError::Database(e.to_string()))?;
        Ok(())
    }

    /// 读取混合模式下置顶平铺的 Skill ID 列表
    pub fn list_skill_router_hybrid_pins(&self) -> Result<Vec<String>, AppError> {
        let conn = lock_conn!(self.conn);
        let mut stmt = conn
            .prepare("SELECT skill_id FROM skill_router_hybrid_pins ORDER BY skill_id ASC")
            .map_err(|e| AppError::Database(e.to_string()))?;
        let mut rows = stmt
            .query([])
            .map_err(|e| AppError::Database(e.to_string()))?;
        let mut pins = Vec::new();
        while let Some(row) = rows.next().map_err(|e| AppError::Database(e.to_string()))? {
            let skill_id: String = row.get(0).map_err(|e| AppError::Database(e.to_string()))?;
            pins.push(skill_id);
        }
        Ok(pins)
    }

    /// 设置单个 Skill 在混合模式下的置顶平铺（Pin）状态
    pub fn set_skill_router_hybrid_pin(
        &self,
        skill_id: &str,
        pinned: bool,
    ) -> Result<(), AppError> {
        let conn = lock_conn!(self.conn);
        let now = Utc::now().timestamp();
        if pinned {
            conn.execute(
                "INSERT OR REPLACE INTO skill_router_hybrid_pins (skill_id, updated_at)
                 VALUES (?1, ?2)",
                params![skill_id, now],
            )
            .map_err(|e| AppError::Database(e.to_string()))?;
        } else {
            conn.execute(
                "DELETE FROM skill_router_hybrid_pins WHERE skill_id = ?1",
                params![skill_id],
            )
            .map_err(|e| AppError::Database(e.to_string()))?;
        }
        Ok(())
    }

    /// 卸载 Skill 时清理对应的折叠路由与混合置顶记录
    pub fn delete_skill_router_fold_for_skill(&self, skill_id: &str) -> Result<(), AppError> {
        let conn = lock_conn!(self.conn);
        conn.execute(
            "DELETE FROM skill_router_fold_apps WHERE skill_id = ?1",
            params![skill_id],
        )
        .map_err(|e| AppError::Database(e.to_string()))?;
        conn.execute(
            "DELETE FROM skill_router_hybrid_pins WHERE skill_id = ?1",
            params![skill_id],
        )
        .map_err(|e| AppError::Database(e.to_string()))?;
        Ok(())
    }
}
