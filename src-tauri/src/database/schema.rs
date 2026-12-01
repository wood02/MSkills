//! Schema 定义和迁移
//!
//! 负责数据库表结构的创建和版本迁移。

use super::{lock_conn, Database, SCHEMA_VERSION};
use crate::error::AppError;
use rusqlite::Connection;
use serde::Serialize;

#[derive(Serialize)]
struct LegacySkillMigrationRow {
    directory: String,
    app_type: String,
}

impl Database {
    /// 创建所有数据库表
    pub(crate) fn create_tables(&self) -> Result<(), AppError> {
        let conn = lock_conn!(self.conn);
        Self::create_tables_on_conn(&conn)
    }

    /// 在指定连接上创建表（供迁移和测试使用）
    pub(crate) fn create_tables_on_conn(conn: &Connection) -> Result<(), AppError> {
        // 1. MCP Servers 表
        conn.execute(
            "CREATE TABLE IF NOT EXISTS mcp_servers (
            id TEXT PRIMARY KEY, name TEXT NOT NULL, server_config TEXT NOT NULL,
            description TEXT, homepage TEXT, docs TEXT, tags TEXT NOT NULL DEFAULT '[]',
            enabled_claude BOOLEAN NOT NULL DEFAULT 0, enabled_codex BOOLEAN NOT NULL DEFAULT 0,
            enabled_gemini BOOLEAN NOT NULL DEFAULT 0, enabled_grokbuild BOOLEAN NOT NULL DEFAULT 0,
            enabled_opencode BOOLEAN NOT NULL DEFAULT 0,
            enabled_mcode BOOLEAN NOT NULL DEFAULT 0,
            enabled_dsh BOOLEAN NOT NULL DEFAULT 0,
            enabled_hermes BOOLEAN NOT NULL DEFAULT 0,
            enabled_antigravity BOOLEAN NOT NULL DEFAULT 0
        )",
            [],
        )
        .map_err(|e| AppError::Database(e.to_string()))?;

        // 2. Prompts 表
        conn.execute("CREATE TABLE IF NOT EXISTS prompts (
            id TEXT NOT NULL, app_type TEXT NOT NULL, name TEXT NOT NULL, content TEXT NOT NULL,
            description TEXT, enabled BOOLEAN NOT NULL DEFAULT 1, sort_order INTEGER NOT NULL DEFAULT 0,
            created_at INTEGER, updated_at INTEGER,
            PRIMARY KEY (id, app_type)
        )", []).map_err(|e| AppError::Database(e.to_string()))?;

        // 3. Skills 表（v3.10.0+ 统一结构，v28 增加 installation_id）
        conn.execute(
            "CREATE TABLE IF NOT EXISTS skills (
            id TEXT PRIMARY KEY,
            installation_id TEXT,
            name TEXT NOT NULL,
            description TEXT,
            directory TEXT NOT NULL,
            repo_owner TEXT,
            repo_name TEXT,
            repo_branch TEXT DEFAULT 'main',
            readme_url TEXT,
            enabled_claude BOOLEAN NOT NULL DEFAULT 0,
            enabled_codex BOOLEAN NOT NULL DEFAULT 0,
            enabled_gemini BOOLEAN NOT NULL DEFAULT 0,
            enabled_grokbuild BOOLEAN NOT NULL DEFAULT 0,
            enabled_opencode BOOLEAN NOT NULL DEFAULT 0,
            enabled_mcode BOOLEAN NOT NULL DEFAULT 0,
            enabled_dsh BOOLEAN NOT NULL DEFAULT 0,
            enabled_hermes BOOLEAN NOT NULL DEFAULT 0,
            enabled_antigravity BOOLEAN NOT NULL DEFAULT 0,
            installed_at INTEGER NOT NULL DEFAULT 0,
            content_hash TEXT,
            updated_at INTEGER NOT NULL DEFAULT 0
        )",
            [],
        )
        .map_err(|e| AppError::Database(e.to_string()))?;

        // 4. Skill Repos 表
        conn.execute(
            "CREATE TABLE IF NOT EXISTS skill_repos (
            owner TEXT NOT NULL, name TEXT NOT NULL, branch TEXT NOT NULL DEFAULT 'main',
            enabled BOOLEAN NOT NULL DEFAULT 1, PRIMARY KEY (owner, name)
        )",
            [],
        )
        .map_err(|e| AppError::Database(e.to_string()))?;

        // 5. Settings 表
        conn.execute(
            "CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT)",
            [],
        )
        .map_err(|e| AppError::Database(e.to_string()))?;

        // 6-7. Skill 使用统计表
        Self::create_skill_usage_tables(conn)?;

        // 8. 技能组表（Skills 页「技能组」：只记一组 Skill id，不绑定应用）
        conn.execute(
            "CREATE TABLE IF NOT EXISTS skill_groups (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                skills TEXT NOT NULL,
                sort_order INTEGER,
                created_at INTEGER,
                updated_at INTEGER
            )",
            [],
        )
        .map_err(|e| AppError::Database(e.to_string()))?;

        // 9-12. 项目级 Skills & Rules 工作区表（本机专属，不参与云同步）
        Self::create_project_workspace_tables(conn)?;
        // 13. Skill 路由规则表
        Self::create_skill_routes_table(conn)?;
        // 14. Skill 折叠路由（mskills-router）启用表
        Self::create_skill_router_fold_table(conn)?;
        // 15. Skill 混合模式置顶平铺表
        Self::create_skill_router_hybrid_pins_table(conn)?;
        if Self::has_column(conn, "skills", "installation_id")? {
            conn.execute(
                "CREATE UNIQUE INDEX IF NOT EXISTS idx_skills_installation_id
                 ON skills(installation_id)
                 WHERE installation_id IS NOT NULL AND installation_id != ''",
                [],
            )
            .map_err(|e| AppError::Database(e.to_string()))?;
        }

        Ok(())
    }

    fn create_project_workspace_tables(conn: &Connection) -> Result<(), AppError> {
        conn.execute(
            "CREATE TABLE IF NOT EXISTS projects (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                root_path TEXT NOT NULL UNIQUE,
                fs_identity TEXT,
                default_mode TEXT NOT NULL DEFAULT 'copy',
                enabled_targets TEXT NOT NULL DEFAULT '[\"agents\"]',
                auto_git_exclude INTEGER NOT NULL DEFAULT 0,
                archived_at INTEGER,
                created_at INTEGER NOT NULL,
                updated_at INTEGER NOT NULL
            )",
            [],
        )
        .map_err(|e| AppError::Database(e.to_string()))?;

        conn.execute(
            "CREATE TABLE IF NOT EXISTS project_skill_deployments (
                id TEXT PRIMARY KEY,
                project_id TEXT NOT NULL,
                target TEXT NOT NULL,
                directory TEXT NOT NULL,
                skill_id TEXT,
                skill_installation_id TEXT,
                mode TEXT NOT NULL,
                managed_link_target TEXT,
                deployed_hash TEXT,
                last_materialized_hash TEXT,
                baseline_source TEXT,
                git_exclude_ref TEXT,
                deployed_at INTEGER NOT NULL,
                updated_at INTEGER NOT NULL,
                detached_at INTEGER,
                UNIQUE(project_id, target, directory)
            )",
            [],
        )
        .map_err(|e| AppError::Database(e.to_string()))?;

        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_project_skill_deployments_project
             ON project_skill_deployments(project_id)",
            [],
        )
        .map_err(|e| AppError::Database(e.to_string()))?;
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_project_skill_deployments_skill
             ON project_skill_deployments(skill_id, skill_installation_id)",
            [],
        )
        .map_err(|e| AppError::Database(e.to_string()))?;
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_project_skill_deployments_git_exclude
             ON project_skill_deployments(git_exclude_ref)",
            [],
        )
        .map_err(|e| AppError::Database(e.to_string()))?;

        conn.execute(
            "CREATE TABLE IF NOT EXISTS project_rule_snapshots (
                id TEXT PRIMARY KEY,
                project_id TEXT NOT NULL,
                relative_path TEXT NOT NULL,
                file_existed INTEGER NOT NULL,
                content TEXT NOT NULL,
                content_hash TEXT,
                prompt_id TEXT,
                action TEXT NOT NULL,
                created_at INTEGER NOT NULL
            )",
            [],
        )
        .map_err(|e| AppError::Database(e.to_string()))?;
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_project_rule_snapshots_lookup
             ON project_rule_snapshots(project_id, relative_path, created_at DESC)",
            [],
        )
        .map_err(|e| AppError::Database(e.to_string()))?;

        conn.execute(
            "CREATE TABLE IF NOT EXISTS skill_operation_journal (
                op_id TEXT PRIMARY KEY,
                op_type TEXT NOT NULL,
                phase TEXT NOT NULL,
                skill_id TEXT,
                project_id TEXT,
                target TEXT,
                directory TEXT,
                staging_path TEXT,
                backup_path TEXT,
                dest_path TEXT,
                payload_json TEXT NOT NULL,
                created_at INTEGER NOT NULL,
                updated_at INTEGER NOT NULL
            )",
            [],
        )
        .map_err(|e| AppError::Database(e.to_string()))?;

        Ok(())
    }

    fn create_skill_routes_table(conn: &Connection) -> Result<(), AppError> {
        conn.execute(
            "CREATE TABLE IF NOT EXISTS skill_routes (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                enabled BOOLEAN NOT NULL DEFAULT 1,
                priority INTEGER NOT NULL DEFAULT 100,
                scope TEXT NOT NULL DEFAULT 'global',
                project_id TEXT,
                target_skill_id TEXT NOT NULL,
                mode TEXT NOT NULL DEFAULT 'prefer',
                triggers_json TEXT NOT NULL DEFAULT '{}',
                excludes_json TEXT NOT NULL DEFAULT '{}',
                apps_json TEXT NOT NULL DEFAULT '[\"*\"]',
                note TEXT,
                created_at INTEGER NOT NULL,
                updated_at INTEGER NOT NULL
            )",
            [],
        )
        .map_err(|e| AppError::Database(e.to_string()))?;
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_skill_routes_priority
             ON skill_routes(priority DESC, created_at ASC)",
            [],
        )
        .map_err(|e| AppError::Database(e.to_string()))?;
        Ok(())
    }

    fn create_skill_router_fold_table(conn: &Connection) -> Result<(), AppError> {
        conn.execute(
            "CREATE TABLE IF NOT EXISTS skill_router_fold_apps (
                skill_id TEXT NOT NULL,
                app TEXT NOT NULL,
                updated_at INTEGER NOT NULL DEFAULT 0,
                PRIMARY KEY (skill_id, app)
            )",
            [],
        )
        .map_err(|e| AppError::Database(e.to_string()))?;
        Ok(())
    }

    fn create_skill_router_hybrid_pins_table(conn: &Connection) -> Result<(), AppError> {
        conn.execute(
            "CREATE TABLE IF NOT EXISTS skill_router_hybrid_pins (
                skill_id TEXT PRIMARY KEY,
                updated_at INTEGER NOT NULL DEFAULT 0
            )",
            [],
        )
        .map_err(|e| AppError::Database(e.to_string()))?;
        Ok(())
    }

    /// 应用 Schema 迁移
    pub(crate) fn apply_schema_migrations(&self) -> Result<(), AppError> {
        let conn = lock_conn!(self.conn);
        Self::apply_schema_migrations_on_conn(&conn)
    }

    /// 在指定连接上应用 Schema 迁移
    pub(crate) fn apply_schema_migrations_on_conn(conn: &Connection) -> Result<(), AppError> {
        conn.execute("SAVEPOINT schema_migration;", [])
            .map_err(|e| AppError::Database(format!("开启迁移 savepoint 失败: {e}")))?;

        let mut version = Self::get_user_version(conn)?;

        if version > SCHEMA_VERSION {
            conn.execute("ROLLBACK TO schema_migration;", []).ok();
            conn.execute("RELEASE schema_migration;", []).ok();
            return Err(AppError::Database(format!(
                "数据库版本过新（{version}），当前应用仅支持 {SCHEMA_VERSION}，请升级应用后再尝试。"
            )));
        }

        let result = (|| {
            while version < SCHEMA_VERSION {
                match version {
                    0 => {
                        log::info!("检测到 user_version=0，迁移到 1（补齐缺失列并设置版本）");
                        Self::migrate_v0_to_v1(conn)?;
                        Self::set_user_version(conn, 1)?;
                    }
                    1 => {
                        log::info!(
                            "迁移数据库从 v1 到 v2（添加使用统计表和完整字段，重构 skills 表）"
                        );
                        Self::migrate_v1_to_v2(conn)?;
                        Self::set_user_version(conn, 2)?;
                    }
                    2 => {
                        log::info!("迁移数据库从 v2 到 v3（Skills 统一管理架构）");
                        Self::migrate_v2_to_v3(conn)?;
                        Self::set_user_version(conn, 3)?;
                    }
                    3 => {
                        log::info!("迁移数据库从 v3 到 v4（OpenCode 支持）");
                        Self::migrate_v3_to_v4(conn)?;
                        Self::set_user_version(conn, 4)?;
                    }
                    4 | 5 | 7 | 8 | 10 | 11 | 12 | 13 | 15 | 16 | 17 => {
                        Self::set_user_version(conn, version + 1)?;
                    }
                    6 => {
                        log::info!("迁移数据库从 v6 到 v7（Skills 更新检测支持）");
                        Self::migrate_v6_to_v7(conn)?;
                        Self::set_user_version(conn, 7)?;
                    }
                    9 => {
                        log::info!("迁移数据库从 v9 到 v10（添加 Hermes Agent 支持）");
                        Self::migrate_v9_to_v10(conn)?;
                        Self::set_user_version(conn, 10)?;
                    }
                    14 => {
                        log::info!("迁移数据库从 v14 到 v15（Skills/MCP 添加 Grok Build 支持）");
                        Self::migrate_v14_to_v15(conn)?;
                        Self::set_user_version(conn, 15)?;
                    }
                    18 => {
                        for table in ["mcp_servers", "skills"] {
                            if Self::table_exists(conn, table)? {
                                Self::add_column_if_missing(
                                    conn,
                                    table,
                                    "enabled_mcode",
                                    "BOOLEAN NOT NULL DEFAULT 0",
                                )?;
                            }
                        }
                        Self::set_user_version(conn, 19)?;
                    }
                    19 => {
                        Self::create_skill_usage_tables(conn)?;
                        Self::set_user_version(conn, 20)?;
                    }
                    20 => {
                        // Claude now counts once per skill per turn like Codex. Keep history whose
                        // logs may be gone, merge it per turn, and rescan to pick up missed reads.
                        conn.execute_batch(
                            "DELETE FROM skill_usage_sync;
                            DELETE FROM skill_usage_events WHERE app='claude' AND turn_id<>''
                                AND rowid NOT IN (SELECT rowid FROM (SELECT rowid, MIN(used_at)
                                    FROM skill_usage_events WHERE app='claude' AND turn_id<>''
                                    GROUP BY session_id, turn_id, skill_name));
                            UPDATE skill_usage_events
                                SET dedup_key=app||':'||session_id||':'||turn_id||':'||skill_name
                                WHERE app='claude' AND turn_id<>'';",
                        )
                        .map_err(|e| AppError::Database(format!("重置 Skill 使用统计失败: {e}")))?;
                        Self::set_user_version(conn, 21)?;
                    }
                    21 => {
                        // Skill names now keep their `plugin:` namespace. The UI shows at most
                        // 8 days, whose logs still exist, so a full rescan loses nothing visible.
                        conn.execute_batch(
                            "DELETE FROM skill_usage_sync; DELETE FROM skill_usage_events;",
                        )
                        .map_err(|e| AppError::Database(format!("重置 Skill 使用统计失败: {e}")))?;
                        Self::set_user_version(conn, 22)?;
                    }
                    22 => {
                        for table in ["mcp_servers", "skills"] {
                            if Self::table_exists(conn, table)? {
                                Self::add_column_if_missing(
                                    conn,
                                    table,
                                    "enabled_dsh",
                                    "BOOLEAN NOT NULL DEFAULT 0",
                                )?;
                            }
                        }
                        Self::set_user_version(conn, 23)?;
                    }
                    23 => {
                        // Rescan to pick up plugin hook loads; events replay idempotently.
                        if Self::table_exists(conn, "skill_usage_sync")? {
                            conn.execute_batch("DELETE FROM skill_usage_sync;")
                                .map_err(|e| {
                                    AppError::Database(format!("重置 Skill 使用统计失败: {e}"))
                                })?;
                        }
                        Self::set_user_version(conn, 24)?;
                    }
                    24 => {
                        for table in ["mcp_servers", "skills"] {
                            if Self::table_exists(conn, table)? {
                                Self::add_column_if_missing(
                                    conn,
                                    table,
                                    "enabled_antigravity",
                                    "BOOLEAN NOT NULL DEFAULT 0",
                                )?;
                            }
                        }
                        Self::set_user_version(conn, 25)?;
                    }
                    25 => {
                        log::info!("迁移数据库从 v25 到 v26（Skill 关联 Token 字段）");
                        if Self::table_exists(conn, "skill_usage_events")? {
                            Self::add_column_if_missing(
                                conn,
                                "skill_usage_events",
                                "input_tokens",
                                "INTEGER NOT NULL DEFAULT 0",
                            )?;
                            Self::add_column_if_missing(
                                conn,
                                "skill_usage_events",
                                "output_tokens",
                                "INTEGER NOT NULL DEFAULT 0",
                            )?;
                            Self::add_column_if_missing(
                                conn,
                                "skill_usage_events",
                                "cache_read_tokens",
                                "INTEGER NOT NULL DEFAULT 0",
                            )?;
                        }
                        if Self::table_exists(conn, "skill_usage_sync")? {
                            conn.execute_batch("DELETE FROM skill_usage_sync;")
                                .map_err(|e| {
                                    AppError::Database(format!("重置 Skill 使用同步游标失败: {e}"))
                                })?;
                        }
                        Self::set_user_version(conn, 26)?;
                    }
                    26 => {
                        log::info!("迁移数据库从 v26 到 v27（Prompts 排序字段 sort_order）");
                        if Self::table_exists(conn, "prompts")? {
                            Self::add_column_if_missing(
                                conn,
                                "prompts",
                                "sort_order",
                                "INTEGER NOT NULL DEFAULT 0",
                            )?;
                        }
                        Self::set_user_version(conn, 27)?;
                    }
                    27 => {
                        log::info!(
                            "迁移数据库从 v27 到 v28（Skill installation_id 与项目级工作区本机表）"
                        );
                        if Self::table_exists(conn, "skills")? {
                            Self::add_column_if_missing(conn, "skills", "installation_id", "TEXT")?;

                            let existing_rows = {
                                let mut stmt = conn
                                    .prepare(
                                        "SELECT id, installation_id FROM skills ORDER BY rowid ASC",
                                    )
                                    .map_err(|e| AppError::Database(e.to_string()))?;
                                let iter = stmt
                                    .query_map([], |row| {
                                        Ok((
                                            row.get::<_, String>(0)?,
                                            row.get::<_, Option<String>>(1)?,
                                        ))
                                    })
                                    .map_err(|e| AppError::Database(e.to_string()))?;
                                let mut rows = Vec::new();
                                for row in iter {
                                    rows.push(row.map_err(|e| AppError::Database(e.to_string()))?);
                                }
                                rows
                            };

                            let mut seen = std::collections::HashSet::new();
                            for (skill_id, current_inst_id) in existing_rows {
                                let valid_existing = current_inst_id
                                    .as_deref()
                                    .map(str::trim)
                                    .filter(|s| !s.is_empty() && uuid::Uuid::parse_str(s).is_ok())
                                    .map(str::to_string);
                                let final_id = match valid_existing {
                                    Some(existing) if seen.insert(existing.clone()) => existing,
                                    _ => loop {
                                        let candidate = uuid::Uuid::new_v4().to_string();
                                        if seen.insert(candidate.clone()) {
                                            break candidate;
                                        }
                                    },
                                };
                                if current_inst_id.as_deref() != Some(final_id.as_str()) {
                                    conn.execute(
                                        "UPDATE skills SET installation_id = ?1 WHERE id = ?2",
                                        rusqlite::params![final_id, skill_id],
                                    )
                                    .map_err(|e| AppError::Database(e.to_string()))?;
                                }
                            }

                            conn.execute(
                                "CREATE UNIQUE INDEX IF NOT EXISTS idx_skills_installation_id
                                 ON skills(installation_id)
                                 WHERE installation_id IS NOT NULL AND installation_id != ''",
                                [],
                            )
                            .map_err(|e| AppError::Database(e.to_string()))?;
                        }
                        Self::create_project_workspace_tables(conn)?;
                        Self::set_user_version(conn, 28)?;
                    }
                    28 => {
                        log::info!("迁移数据库从 v28 到 v29（Skill 路由规则表 skill_routes）");
                        Self::create_skill_routes_table(conn)?;
                        Self::set_user_version(conn, 29)?;
                    }
                    29 => {
                        log::info!("迁移数据库从 v29 到 v30（Skill 折叠路由启用表 skill_router_fold_apps）");
                        Self::create_skill_router_fold_table(conn)?;
                        Self::set_user_version(conn, 30)?;
                    }
                    30 => {
                        log::info!("迁移数据库从 v30 到 v31（Skill 混合模式置顶表 skill_router_hybrid_pins）");
                        Self::create_skill_router_hybrid_pins_table(conn)?;
                        Self::set_user_version(conn, 31)?;
                    }
                    _ => {
                        return Err(AppError::Database(format!(
                            "未知的数据库版本 {version}，无法迁移到 {SCHEMA_VERSION}"
                        )));
                    }
                }
                version = Self::get_user_version(conn)?;
            }
            Ok(())
        })();

        match result {
            Ok(_) => {
                conn.execute("RELEASE schema_migration;", [])
                    .map_err(|e| AppError::Database(format!("提交迁移 savepoint 失败: {e}")))?;
                Ok(())
            }
            Err(e) => {
                conn.execute("ROLLBACK TO schema_migration;", []).ok();
                conn.execute("RELEASE schema_migration;", []).ok();
                Err(e)
            }
        }
    }

    fn create_skill_usage_tables(conn: &Connection) -> Result<(), AppError> {
        conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS skill_usage_events (
                event_id TEXT PRIMARY KEY,
                dedup_key TEXT NOT NULL UNIQUE,
                skill_name TEXT NOT NULL,
                app TEXT NOT NULL,
                session_id TEXT NOT NULL,
                turn_id TEXT NOT NULL,
                used_at INTEGER NOT NULL,
                source TEXT NOT NULL,
                evidence TEXT NOT NULL,
                input_tokens INTEGER NOT NULL DEFAULT 0,
                output_tokens INTEGER NOT NULL DEFAULT 0,
                cache_read_tokens INTEGER NOT NULL DEFAULT 0
            );
            CREATE INDEX IF NOT EXISTS idx_skill_usage_time ON skill_usage_events(used_at);
            CREATE TABLE IF NOT EXISTS skill_usage_sync (
                file_path TEXT PRIMARY KEY,
                last_modified INTEGER NOT NULL,
                file_size INTEGER NOT NULL,
                last_byte_offset INTEGER NOT NULL,
                last_tail_fingerprint TEXT NOT NULL,
                context TEXT NOT NULL
            );",
        )
        .map_err(|e| AppError::Database(e.to_string()))
    }

    /// v0 -> v1 迁移：补齐所有缺失列
    fn migrate_v0_to_v1(conn: &Connection) -> Result<(), AppError> {
        // mcp_servers 表
        Self::add_column_if_missing(conn, "mcp_servers", "description", "TEXT")?;
        Self::add_column_if_missing(conn, "mcp_servers", "homepage", "TEXT")?;
        Self::add_column_if_missing(conn, "mcp_servers", "docs", "TEXT")?;
        Self::add_column_if_missing(conn, "mcp_servers", "tags", "TEXT NOT NULL DEFAULT '[]'")?;
        Self::add_column_if_missing(
            conn,
            "mcp_servers",
            "enabled_codex",
            "BOOLEAN NOT NULL DEFAULT 0",
        )?;
        Self::add_column_if_missing(
            conn,
            "mcp_servers",
            "enabled_gemini",
            "BOOLEAN NOT NULL DEFAULT 0",
        )?;

        // prompts 表
        Self::add_column_if_missing(conn, "prompts", "description", "TEXT")?;
        Self::add_column_if_missing(conn, "prompts", "enabled", "BOOLEAN NOT NULL DEFAULT 1")?;
        Self::add_column_if_missing(conn, "prompts", "sort_order", "INTEGER NOT NULL DEFAULT 0")?;
        Self::add_column_if_missing(conn, "prompts", "created_at", "INTEGER")?;
        Self::add_column_if_missing(conn, "prompts", "updated_at", "INTEGER")?;

        // skills 表
        Self::add_column_if_missing(conn, "skills", "installed_at", "INTEGER NOT NULL DEFAULT 0")?;

        // skill_repos 表
        Self::add_column_if_missing(
            conn,
            "skill_repos",
            "branch",
            "TEXT NOT NULL DEFAULT 'main'",
        )?;
        Self::add_column_if_missing(conn, "skill_repos", "enabled", "BOOLEAN NOT NULL DEFAULT 1")?;

        Ok(())
    }

    /// v1 -> v2 迁移：重构 skills 表
    fn migrate_v1_to_v2(conn: &Connection) -> Result<(), AppError> {
        Self::migrate_skills_table(conn)?;
        Ok(())
    }

    /// 迁移 skills 表：从单 key 主键改为 (directory, app_type) 复合主键
    fn migrate_skills_table(conn: &Connection) -> Result<(), AppError> {
        // v3 结构（统一管理架构）已经是更高版本的 skills 表：
        // - 主键为 id
        // - 包含 enabled_claude / enabled_codex / enabled_gemini 等列
        // 在这种情况下，不应再执行 v1 -> v2 的迁移逻辑，否则会因列不匹配而失败。
        if Self::has_column(conn, "skills", "enabled_claude")?
            || Self::has_column(conn, "skills", "id")?
        {
            log::info!("skills 表已经是 v3 结构，跳过 v1 -> v2 迁移");
            return Ok(());
        }

        // 检查是否已经是新表结构
        if Self::has_column(conn, "skills", "app_type")? {
            log::info!("skills 表已经包含 app_type 字段，跳过迁移");
            return Ok(());
        }

        log::info!("开始迁移 skills 表...");

        // 1. 重命名旧表
        conn.execute("ALTER TABLE skills RENAME TO skills_old", [])
            .map_err(|e| AppError::Database(format!("重命名旧 skills 表失败: {e}")))?;

        // 2. 创建新表
        conn.execute(
            "CREATE TABLE skills (
                directory TEXT NOT NULL,
                app_type TEXT NOT NULL,
                installed BOOLEAN NOT NULL DEFAULT 0,
                installed_at INTEGER NOT NULL DEFAULT 0,
                PRIMARY KEY (directory, app_type)
            )",
            [],
        )
        .map_err(|e| AppError::Database(format!("创建新 skills 表失败: {e}")))?;

        // 3. 迁移数据：解析 key 格式（如 "claude:my-skill" 或 "codex:foo"）
        //    旧数据如果没有前缀，默认为 claude
        let mut stmt = conn
            .prepare("SELECT key, installed, installed_at FROM skills_old")
            .map_err(|e| AppError::Database(format!("查询旧 skills 数据失败: {e}")))?;

        let old_skills: Vec<(String, bool, i64)> = stmt
            .query_map([], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, bool>(1)?,
                    row.get::<_, i64>(2)?,
                ))
            })
            .map_err(|e| AppError::Database(format!("读取旧 skills 数据失败: {e}")))?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| AppError::Database(format!("解析旧 skills 数据失败: {e}")))?;

        let count = old_skills.len();

        for (key, installed, installed_at) in old_skills {
            // 解析 key: "app:directory" 或 "directory"（默认 claude）
            let (app_type, directory) = if let Some(idx) = key.find(':') {
                let (app, dir) = key.split_at(idx);
                (app.to_string(), dir[1..].to_string()) // 跳过冒号
            } else {
                ("claude".to_string(), key.clone())
            };

            conn.execute(
                "INSERT INTO skills (directory, app_type, installed, installed_at) VALUES (?1, ?2, ?3, ?4)",
                rusqlite::params![directory, app_type, installed, installed_at],
            )
            .map_err(|e| {
                AppError::Database(format!("迁移 skill {key} 到新表失败: {e}"))
            })?;
        }

        // 4. 删除旧表
        conn.execute("DROP TABLE skills_old", [])
            .map_err(|e| AppError::Database(format!("删除旧 skills 表失败: {e}")))?;

        log::info!("skills 表迁移完成，共迁移 {count} 条记录");
        Ok(())
    }

    /// v2 -> v3 迁移：Skills 统一管理架构
    ///
    /// 将 skills 表从 (directory, app_type) 复合主键结构迁移到统一的 id 主键结构，
    /// 支持三应用启用标志（enabled_claude, enabled_codex, enabled_gemini）。
    ///
    /// 迁移策略：
    /// 1. 旧数据库只存储安装记录，真正的 skill 文件在文件系统
    /// 2. 直接重建新表结构，后续由 SkillService 在首次启动时扫描文件系统重建数据
    fn migrate_v2_to_v3(conn: &Connection) -> Result<(), AppError> {
        // 检查是否已经是新结构（通过检查是否有 enabled_claude 列）
        if Self::has_column(conn, "skills", "enabled_claude")? {
            log::info!("skills 表已经是 v3 结构，跳过迁移");
            return Ok(());
        }

        log::info!("开始迁移 skills 表到 v3 结构（统一管理架构）...");

        // 1. 备份旧数据（用于日志和后续启动迁移）
        let old_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM skills", [], |row| row.get(0))
            .unwrap_or(0);
        log::info!("旧 skills 表有 {old_count} 条记录");

        let mut stmt = conn
            .prepare(
                "SELECT directory, app_type FROM skills
                 WHERE installed = 1",
            )
            .map_err(|e| AppError::Database(format!("查询旧 skills 快照失败: {e}")))?;
        let snapshot_rows: Vec<LegacySkillMigrationRow> = stmt
            .query_map([], |row| {
                Ok(LegacySkillMigrationRow {
                    directory: row.get(0)?,
                    app_type: row.get(1)?,
                })
            })
            .map_err(|e| AppError::Database(format!("读取旧 skills 快照失败: {e}")))?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| AppError::Database(format!("解析旧 skills 快照失败: {e}")))?;
        let snapshot_json = serde_json::to_string(&snapshot_rows)
            .map_err(|e| AppError::Database(format!("序列化旧 skills 快照失败: {e}")))?;

        // 标记：需要在启动后从文件系统扫描并重建 Skills 数据
        // 说明：v3 结构将 Skills 的 SSOT 迁移到 ~/.mskills/skills/，
        // 旧表只存“安装记录”，无法直接无损迁移到新结构，因此改为启动后扫描 app 目录导入。
        let _ = conn.execute(
            "INSERT OR REPLACE INTO settings (key, value) VALUES ('skills_ssot_migration_pending', 'true')",
            [],
        );
        let _ = conn.execute(
            "INSERT OR REPLACE INTO settings (key, value) VALUES ('skills_ssot_migration_snapshot', ?1)",
            [snapshot_json],
        );

        // 2. 删除旧表
        conn.execute("DROP TABLE IF EXISTS skills", [])
            .map_err(|e| AppError::Database(format!("删除旧 skills 表失败: {e}")))?;

        // 3. 创建新表
        conn.execute(
            "CREATE TABLE skills (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                description TEXT,
                directory TEXT NOT NULL,
                repo_owner TEXT,
                repo_name TEXT,
                repo_branch TEXT DEFAULT 'main',
                readme_url TEXT,
                enabled_claude BOOLEAN NOT NULL DEFAULT 0,
                enabled_codex BOOLEAN NOT NULL DEFAULT 0,
                enabled_gemini BOOLEAN NOT NULL DEFAULT 0,
                installed_at INTEGER NOT NULL DEFAULT 0
            )",
            [],
        )
        .map_err(|e| AppError::Database(format!("创建新 skills 表失败: {e}")))?;

        log::info!(
            "skills 表已迁移到 v3 结构。\n\
             注意：旧的安装记录已清除，首次启动时将自动扫描文件系统重建数据。"
        );

        Ok(())
    }

    /// v3 -> v4 迁移：添加 OpenCode 支持
    ///
    /// 为 mcp_servers 和 skills 表添加 enabled_opencode 列。
    fn migrate_v3_to_v4(conn: &Connection) -> Result<(), AppError> {
        // 为 mcp_servers 表添加 enabled_opencode 列
        Self::add_column_if_missing(
            conn,
            "mcp_servers",
            "enabled_opencode",
            "BOOLEAN NOT NULL DEFAULT 0",
        )?;

        // 为 skills 表添加 enabled_opencode 列
        Self::add_column_if_missing(
            conn,
            "skills",
            "enabled_opencode",
            "BOOLEAN NOT NULL DEFAULT 0",
        )?;

        log::info!("v3 -> v4 迁移完成：已添加 OpenCode 支持");
        Ok(())
    }

    /// v6 -> v7: Skills 更新检测支持（content_hash + updated_at）
    fn migrate_v6_to_v7(conn: &Connection) -> Result<(), AppError> {
        if Self::table_exists(conn, "skills")? {
            Self::add_column_if_missing(conn, "skills", "content_hash", "TEXT")?;
            Self::add_column_if_missing(
                conn,
                "skills",
                "updated_at",
                "INTEGER NOT NULL DEFAULT 0",
            )?;
        }
        log::info!("v6 -> v7 迁移完成：已添加 content_hash 和 updated_at 列");
        Ok(())
    }

    /// v9 -> v10 迁移：添加 Hermes Agent 支持
    fn migrate_v9_to_v10(conn: &Connection) -> Result<(), AppError> {
        Self::add_column_if_missing(
            conn,
            "mcp_servers",
            "enabled_hermes",
            "BOOLEAN NOT NULL DEFAULT 0",
        )?;

        // skills table may not exist in databases migrated from very old versions
        if Self::table_exists(conn, "skills")? {
            Self::add_column_if_missing(
                conn,
                "skills",
                "enabled_hermes",
                "BOOLEAN NOT NULL DEFAULT 0",
            )?;
        }

        log::info!("v9 -> v10 迁移完成：已添加 Hermes Agent 支持");
        Ok(())
    }

    /// v14 -> v15: persist Grok Build enablement for unified Skills and MCP.
    fn migrate_v14_to_v15(conn: &Connection) -> Result<(), AppError> {
        if Self::table_exists(conn, "mcp_servers")? {
            Self::add_column_if_missing(
                conn,
                "mcp_servers",
                "enabled_grokbuild",
                "BOOLEAN NOT NULL DEFAULT 0",
            )?;
        }
        if Self::table_exists(conn, "skills")? {
            Self::add_column_if_missing(
                conn,
                "skills",
                "enabled_grokbuild",
                "BOOLEAN NOT NULL DEFAULT 0",
            )?;
        }
        Ok(())
    }

    // --- 辅助方法 ---

    pub(crate) fn get_user_version(conn: &Connection) -> Result<i32, AppError> {
        conn.query_row("PRAGMA user_version;", [], |row| row.get(0))
            .map_err(|e| AppError::Database(format!("读取 user_version 失败: {e}")))
    }

    pub(crate) fn set_user_version(conn: &Connection, version: i32) -> Result<(), AppError> {
        if version < 0 {
            return Err(AppError::Database("user_version 不能为负数".to_string()));
        }
        let sql = format!("PRAGMA user_version = {version};");
        conn.execute(&sql, [])
            .map_err(|e| AppError::Database(format!("写入 user_version 失败: {e}")))?;
        Ok(())
    }

    fn validate_identifier(s: &str, kind: &str) -> Result<(), AppError> {
        if s.is_empty() {
            return Err(AppError::Database(format!("{kind} 不能为空")));
        }
        if !s.chars().all(|c| c.is_ascii_alphanumeric() || c == '_') {
            return Err(AppError::Database(format!(
                "非法{kind}: {s}，仅允许字母、数字和下划线"
            )));
        }
        Ok(())
    }

    pub(crate) fn table_exists(conn: &Connection, table: &str) -> Result<bool, AppError> {
        Self::validate_identifier(table, "表名")?;

        let mut stmt = conn
            .prepare("SELECT name FROM sqlite_master WHERE type='table'")
            .map_err(|e| AppError::Database(format!("读取表名失败: {e}")))?;
        let mut rows = stmt
            .query([])
            .map_err(|e| AppError::Database(format!("查询表名失败: {e}")))?;
        while let Some(row) = rows.next().map_err(|e| AppError::Database(e.to_string()))? {
            let name: String = row
                .get(0)
                .map_err(|e| AppError::Database(format!("解析表名失败: {e}")))?;
            if name.eq_ignore_ascii_case(table) {
                return Ok(true);
            }
        }
        Ok(false)
    }

    pub(crate) fn has_column(
        conn: &Connection,
        table: &str,
        column: &str,
    ) -> Result<bool, AppError> {
        Self::validate_identifier(table, "表名")?;
        Self::validate_identifier(column, "列名")?;

        let sql = format!("PRAGMA table_info(\"{table}\");");
        let mut stmt = conn
            .prepare(&sql)
            .map_err(|e| AppError::Database(format!("读取表结构失败: {e}")))?;
        let mut rows = stmt
            .query([])
            .map_err(|e| AppError::Database(format!("查询表结构失败: {e}")))?;
        while let Some(row) = rows.next().map_err(|e| AppError::Database(e.to_string()))? {
            let name: String = row
                .get(1)
                .map_err(|e| AppError::Database(format!("读取列名失败: {e}")))?;
            if name.eq_ignore_ascii_case(column) {
                return Ok(true);
            }
        }
        Ok(false)
    }

    fn add_column_if_missing(
        conn: &Connection,
        table: &str,
        column: &str,
        definition: &str,
    ) -> Result<bool, AppError> {
        Self::validate_identifier(table, "表名")?;
        Self::validate_identifier(column, "列名")?;

        if !Self::table_exists(conn, table)? {
            return Err(AppError::Database(format!(
                "表 {table} 不存在，无法添加列 {column}"
            )));
        }
        if Self::has_column(conn, table, column)? {
            return Ok(false);
        }

        let sql = format!("ALTER TABLE \"{table}\" ADD COLUMN \"{column}\" {definition};");
        conn.execute(&sql, [])
            .map_err(|e| AppError::Database(format!("为表 {table} 添加列 {column} 失败: {e}")))?;
        log::info!("已为表 {table} 添加缺失列 {column}");
        Ok(true)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn dsh_migration_preserves_existing_flags_and_defaults_to_disabled() -> Result<(), AppError> {
        let conn = Connection::open_in_memory()?;
        conn.execute_batch("CREATE TABLE mcp_servers (id TEXT,enabled_claude BOOLEAN); CREATE TABLE skills (id TEXT,enabled_claude BOOLEAN); INSERT INTO mcp_servers VALUES ('existing',1); INSERT INTO skills VALUES ('existing',1);")?;
        Database::set_user_version(&conn, 22)?;
        Database::apply_schema_migrations_on_conn(&conn)?;
        for table in ["mcp_servers", "skills"] {
            let (old, dsh): (bool, bool) = conn.query_row(
                &format!("SELECT enabled_claude,enabled_dsh FROM {table}"),
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )?;
            assert!(old);
            assert!(!dsh);
        }
        assert_eq!(Database::get_user_version(&conn)?, SCHEMA_VERSION);
        Ok(())
    }

    #[test]
    fn migrate_v14_to_v15_adds_grokbuild_skill_and_mcp_flags() -> Result<(), AppError> {
        let conn = Connection::open_in_memory()?;
        conn.execute_batch(
            "CREATE TABLE mcp_servers (
                id TEXT PRIMARY KEY,
                enabled_codex BOOLEAN NOT NULL DEFAULT 0
            );
            CREATE TABLE skills (
                id TEXT PRIMARY KEY,
                enabled_codex BOOLEAN NOT NULL DEFAULT 0
            );",
        )?;
        conn.execute(
            "INSERT INTO mcp_servers (id, enabled_codex) VALUES ('mcp-1', 1)",
            [],
        )?;
        conn.execute(
            "INSERT INTO skills (id, enabled_codex) VALUES ('skill-1', 1)",
            [],
        )?;
        Database::set_user_version(&conn, 14)?;

        Database::apply_schema_migrations_on_conn(&conn)?;

        assert_eq!(Database::get_user_version(&conn)?, SCHEMA_VERSION);
        assert!(Database::has_column(
            &conn,
            "mcp_servers",
            "enabled_grokbuild"
        )?);
        assert!(Database::has_column(&conn, "skills", "enabled_grokbuild")?);
        let mcp_values: (i64, i64) = conn.query_row(
            "SELECT enabled_codex, enabled_grokbuild FROM mcp_servers WHERE id = 'mcp-1'",
            [],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )?;
        let skill_values: (i64, i64) = conn.query_row(
            "SELECT enabled_codex, enabled_grokbuild FROM skills WHERE id = 'skill-1'",
            [],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )?;
        assert_eq!(mcp_values, (1, 0));
        assert_eq!(skill_values, (1, 0));

        Ok(())
    }
}
