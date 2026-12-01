//! Skill 路由规则数据访问对象

use crate::database::{lock_conn, Database};
use crate::error::AppError;
use rusqlite::params;

#[derive(Debug, Clone)]
pub struct SkillRouteRow {
    pub id: String,
    pub name: String,
    pub enabled: bool,
    pub priority: i64,
    pub scope: String,
    pub project_id: Option<String>,
    pub target_skill_id: String,
    pub mode: String,
    pub triggers_json: String,
    pub excludes_json: String,
    pub apps_json: String,
    pub note: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
}

fn map_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<SkillRouteRow> {
    Ok(SkillRouteRow {
        id: row.get(0)?,
        name: row.get(1)?,
        enabled: row.get(2)?,
        priority: row.get(3)?,
        scope: row.get(4)?,
        project_id: row.get(5)?,
        target_skill_id: row.get(6)?,
        mode: row.get(7)?,
        triggers_json: row.get(8)?,
        excludes_json: row.get(9)?,
        apps_json: row.get(10)?,
        note: row.get(11)?,
        created_at: row.get(12)?,
        updated_at: row.get(13)?,
    })
}

impl Database {
    /// 获取全部或按作用域筛选的 Skill 路由规则（按 priority DESC, created_at ASC 排序）
    pub fn list_skill_routes(
        &self,
        scope: Option<&str>,
        project_id: Option<&str>,
    ) -> Result<Vec<SkillRouteRow>, AppError> {
        let conn = lock_conn!(self.conn);
        let mut sql = String::from(
            "SELECT id, name, enabled, priority, scope, project_id, target_skill_id,
                    mode, triggers_json, excludes_json, apps_json, note, created_at, updated_at
             FROM skill_routes WHERE 1=1",
        );
        let mut owned_params: Vec<String> = Vec::new();
        if let Some(s) = scope.map(str::trim).filter(|s| !s.is_empty()) {
            sql.push_str(&format!(" AND scope = ?{}", owned_params.len() + 1));
            owned_params.push(s.to_string());
        }
        if let Some(pid) = project_id.map(str::trim).filter(|s| !s.is_empty()) {
            sql.push_str(&format!(" AND project_id = ?{}", owned_params.len() + 1));
            owned_params.push(pid.to_string());
        }
        sql.push_str(" ORDER BY priority DESC, created_at ASC, id ASC");

        let mut stmt = conn
            .prepare(&sql)
            .map_err(|e| AppError::Database(e.to_string()))?;
        let param_refs: Vec<&dyn rusqlite::ToSql> = owned_params
            .iter()
            .map(|value| value as &dyn rusqlite::ToSql)
            .collect();
        let rows = stmt
            .query_map(param_refs.as_slice(), map_row)
            .map_err(|e| AppError::Database(e.to_string()))?;
        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|e| AppError::Database(e.to_string()))
    }

    pub fn get_skill_route(&self, id: &str) -> Result<Option<SkillRouteRow>, AppError> {
        let conn = lock_conn!(self.conn);
        match conn.query_row(
            "SELECT id, name, enabled, priority, scope, project_id, target_skill_id,
                    mode, triggers_json, excludes_json, apps_json, note, created_at, updated_at
             FROM skill_routes WHERE id = ?1",
            params![id],
            map_row,
        ) {
            Ok(row) => Ok(Some(row)),
            Err(rusqlite::Error::QueryReturnedNoRows) => Ok(None),
            Err(e) => Err(AppError::Database(e.to_string())),
        }
    }

    pub fn save_skill_route(&self, route: &SkillRouteRow) -> Result<(), AppError> {
        let conn = lock_conn!(self.conn);
        conn.execute(
            "INSERT OR REPLACE INTO skill_routes (
                id, name, enabled, priority, scope, project_id, target_skill_id,
                mode, triggers_json, excludes_json, apps_json, note, created_at, updated_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)",
            params![
                route.id,
                route.name,
                route.enabled,
                route.priority,
                route.scope,
                route.project_id,
                route.target_skill_id,
                route.mode,
                route.triggers_json,
                route.excludes_json,
                route.apps_json,
                route.note,
                route.created_at,
                route.updated_at,
            ],
        )
        .map_err(|e| AppError::Database(e.to_string()))?;
        Ok(())
    }

    pub fn delete_skill_route(&self, id: &str) -> Result<bool, AppError> {
        let conn = lock_conn!(self.conn);
        let affected = conn
            .execute("DELETE FROM skill_routes WHERE id = ?1", params![id])
            .map_err(|e| AppError::Database(e.to_string()))?;
        Ok(affected > 0)
    }

    /// 按传入 ID 顺序重排优先级（高位在前）
    pub fn reorder_skill_routes(
        &self,
        ordered_ids: &[String],
        updated_at: i64,
    ) -> Result<(), AppError> {
        let mut conn = lock_conn!(self.conn);
        let tx = conn
            .transaction()
            .map_err(|e| AppError::Database(e.to_string()))?;
        let total = ordered_ids.len() as i64;
        for (idx, id) in ordered_ids.iter().enumerate() {
            let priority = (total - idx as i64) * 10;
            tx.execute(
                "UPDATE skill_routes SET priority = ?1, updated_at = ?2 WHERE id = ?3",
                params![priority, updated_at, id],
            )
            .map_err(|e| AppError::Database(e.to_string()))?;
        }
        tx.commit().map_err(|e| AppError::Database(e.to_string()))?;
        Ok(())
    }
}
