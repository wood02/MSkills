#![allow(non_snake_case)]

use tauri::{AppHandle, Emitter};
use tauri_plugin_updater::UpdaterExt;

/// 应用更新下载进度（通过 `update-download-progress` 事件发给前端）。
#[derive(Clone, serde::Serialize)]
struct UpdateDownloadProgress {
    downloaded: u64,
    total: Option<u64>,
}

fn merge_settings_for_save(
    mut incoming: crate::settings::AppSettings,
    existing: &crate::settings::AppSettings,
) -> crate::settings::AppSettings {
    match (&mut incoming.webdav_sync, &existing.webdav_sync) {
        // incoming 没有 webdav → 保留现有
        (None, _) => {
            incoming.webdav_sync = existing.webdav_sync.clone();
        }
        // incoming 有 webdav 但密码为空，且现有有密码 → 填回现有密码
        // （get_settings_for_frontend 总是清空密码，所以通过 save_settings
        //   传入的空密码意味着"保持现有"而非"用户主动清空"）
        (Some(incoming_sync), Some(existing_sync))
            if incoming_sync.password.is_empty() && !existing_sync.password.is_empty() =>
        {
            incoming_sync.password = existing_sync.password.clone();
        }
        _ => {}
    }
    match (&mut incoming.s3_sync, &existing.s3_sync) {
        // incoming 没有 s3 → 保留现有
        (None, _) => {
            incoming.s3_sync = existing.s3_sync.clone();
        }
        // incoming 有 s3 但密钥为空，且现有有密钥 → 填回现有密钥
        (Some(incoming_sync), Some(existing_sync))
            if incoming_sync.secret_access_key.is_empty()
                && !existing_sync.secret_access_key.is_empty() =>
        {
            incoming_sync.secret_access_key = existing_sync.secret_access_key.clone();
        }
        _ => {}
    }
    // local_migrations 是纯后端状态（迁移完成标记），前端没有合法的修改场景，
    // 无条件取现有值。若按 incoming 透传：后端清掉 marker（如关闭统一会话
    // 开关）后、前端 query 缓存刷新前的一次全量保存会把旧 marker 重放回来，
    // 重新开启时被"复活"的标记挡住而漏迁。
    incoming.local_migrations = existing.local_migrations.clone();
    incoming
}

/// 获取设置
#[tauri::command]
pub async fn get_settings() -> Result<crate::settings::AppSettings, String> {
    Ok(crate::settings::get_settings_for_frontend())
}

/// 保存设置
#[tauri::command]
pub async fn save_settings(
    state: tauri::State<'_, crate::store::AppState>,
    settings: crate::settings::AppSettings,
) -> Result<bool, String> {
    let existing = crate::settings::get_settings();
    let merged = merge_settings_for_save(settings, &existing);
    let dsh_profile_changed = crate::dsh_config::profile_name(merged.dsh_profile.as_deref())
        != crate::dsh_config::profile_name(existing.dsh_profile.as_deref());
    let antigravity_t3_sync_enabled =
        !existing.sync_antigravity_mcp_to_t3 && merged.sync_antigravity_mcp_to_t3;
    crate::settings::update_settings(merged).map_err(|e| e.to_string())?;

    // 新 profile 的 patch 尚无 MSkills 管理的 MCP，切换后立即投影；失败则回滚 profile。
    if dsh_profile_changed {
        if let Err(err) = crate::services::McpService::sync_enabled_for_app(
            state.inner(),
            &crate::app_config::AppType::Dsh,
        ) {
            log::warn!("切换 DSH profile 后同步 MCP 失败，回滚设置: {err}");
            if let Err(rollback_err) = crate::settings::update_settings(existing.clone()) {
                log::error!("回滚 DSH profile 设置失败: {rollback_err}");
            }
            return Err(format!("DSH profile 未生效（MCP 同步失败）: {err}"));
        }
    }

    if antigravity_t3_sync_enabled {
        if let Err(err) = crate::mcp::antigravity::sync_existing_to_t3() {
            log::warn!("开启 Antigravity MCP 同步到 T3 Code 后立即同步失败，回滚设置: {err}");
            if let Err(rollback_err) = crate::settings::update_settings(existing.clone()) {
                log::error!("回滚 Antigravity T3 同步设置失败: {rollback_err}");
            }
            return Err(format!("同步 Antigravity MCP 到 T3 Code 失败: {err}"));
        }
    }

    Ok(true)
}

/// 立即将 Antigravity MCP 配置同步到 T3 Code 隔离实例
#[tauri::command]
pub async fn sync_antigravity_mcp_to_t3() -> Result<usize, String> {
    crate::mcp::antigravity::sync_existing_to_t3().map_err(|e| e.to_string())
}

/// 重启应用程序（当 app_config_dir 变更后使用）
#[tauri::command]
pub async fn restart_app(app: AppHandle) -> Result<bool, String> {
    crate::save_window_state_before_exit(&app);

    // 在后台延迟重启，让函数有时间返回响应
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(tokio::time::Duration::from_millis(100)).await;
        // app.restart() 走 RESTART_EXIT_CODE 路径，ExitRequested 处理器会直接
        // 放行给 Tauri 默认 re-exec，不执行代理/Live 清理。但本命令用于
        // app_config_dir 变更后的重启：新实例会切到新数据库，拿不到旧库里的
        // Live 备份，无法恢复被接管的 Live 配置。因此必须趁旧实例的事件循环
        // 仍存活，在这里同步完成恢复（保留代理状态，新实例启动时自动重新接管）。
        crate::cleanup_before_exit(&app).await;
        app.restart();
    });
    Ok(true)
}

/// 下载并安装应用更新，然后由后端直接重启应用。
///
/// macOS 更新会原地替换 `.app` bundle。如果先返回前端、再让旧 WebView 调
/// `process.relaunch()`，旧进程可能已经处在 bundle 被替换后的不稳定窗口期。
/// 这里把退出清理、安装和重启串在同一个后端流程中，避免依赖旧前端继续执行。
#[tauri::command]
pub async fn install_update_and_restart(app: AppHandle) -> Result<bool, String> {
    if crate::commands::is_portable_mode().await? {
        return Err("便携版请从发布页面手动下载更新".into());
    }
    #[cfg(target_os = "linux")]
    if !matches!(
        tauri::utils::platform::bundle_type(),
        Some(tauri::utils::config::BundleType::AppImage)
    ) {
        return Err("此安装方式请通过软件包管理器或发布页面手动更新".into());
    }

    let updater = app
        .updater_builder()
        .build()
        .map_err(|e| format!("初始化更新器失败: {e}"))?;

    let Some(update) = updater
        .check()
        .await
        .map_err(|e| format!("检查更新失败: {e}"))?
    else {
        return Ok(false);
    };

    log::info!("开始下载应用更新: {}", update.version);
    let progress_handle = app.clone();
    let mut downloaded: u64 = 0;
    let bytes = update
        .download(
            move |chunk_len, content_len| {
                downloaded = downloaded.saturating_add(chunk_len as u64);
                let _ = progress_handle.emit(
                    "update-download-progress",
                    UpdateDownloadProgress {
                        downloaded,
                        total: content_len,
                    },
                );
            },
            || {},
        )
        .await
        .map_err(|e| format!("下载更新失败: {e}"))?;

    log::info!("开始安装应用更新: {}", update.version);

    #[cfg(target_os = "windows")]
    {
        // Windows updater 会在 install() 内启动安装器并直接退出当前进程
        // （插件内部 std::process::exit(0)，绕过 TrayIcon::drop、不发
        // NIM_DELETE，会残留死图标——与托盘"退出"路径相同的问题）。
        // 因此清理只能放在 install 前执行，且必须显式移除托盘图标。
        crate::save_window_state_before_exit(&app);
        crate::cleanup_before_exit(&app).await;
        crate::remove_tray_icon_before_exit(&app);
        crate::destroy_single_instance_lock(&app);
        tokio::time::sleep(tokio::time::Duration::from_millis(100)).await;
        update.install(bytes).map_err(|e| {
            format!(
                "Windows 更新安装失败: {e}。已执行退出前清理，代理或 Live 接管可能已暂停；请重启应用或重新开启代理后再试。"
            )
        })?;
        Ok(true)
    }

    #[cfg(not(target_os = "windows"))]
    {
        // macOS/Linux install() 会返回；先安装，避免安装失败时误停代理/撤回接管。
        update
            .install(bytes)
            .map_err(|e| format!("安装更新失败: {e}"))?;

        crate::save_window_state_before_exit(&app);
        crate::cleanup_before_exit(&app).await;

        log::info!("应用更新安装完成，正在重启应用");
        tokio::time::sleep(tokio::time::Duration::from_millis(100)).await;
        crate::restart_process(&app);
    }
}

/// 检查是否有可用的应用更新，返回可用的新版本号（无更新时返回 None）。
///
/// 数据库版本过新的恢复界面用它判断：升级应用能否解决问题。若返回 None，说明
/// 已是最新版本，但数据库仍不兼容（通常由第三方客户端或更高版本创建），应提示用户
/// 升级无法解决，而不是让其反复尝试。
#[tauri::command]
pub async fn check_app_update_available(app: AppHandle) -> Result<Option<String>, String> {
    let updater = app
        .updater_builder()
        .build()
        .map_err(|e| format!("初始化更新器失败: {e}"))?;
    let update = updater
        .check()
        .await
        .map_err(|e| format!("检查更新失败: {e}"))?;
    Ok(update.map(|u| u.version))
}

/// 获取 app_config_dir 覆盖配置 (从 Store)
#[tauri::command]
pub async fn get_app_config_dir_override(app: AppHandle) -> Result<Option<String>, String> {
    Ok(crate::app_store::refresh_app_config_dir_override(&app)
        .map(|p| p.to_string_lossy().to_string()))
}

/// 解析规范路径（即使末尾几级目录尚不存在，也会将已存在的祖先路径 canonicalize，用于准确检测嵌套关系）
fn normalize_path_for_comparison(path: &std::path::Path) -> std::path::PathBuf {
    let mut existing = path.to_path_buf();
    let mut tail = Vec::new();
    while !existing.exists() {
        let Some(name) = existing.file_name() else {
            break;
        };
        tail.push(name.to_os_string());
        let Some(parent) = existing.parent() else {
            break;
        };
        existing = parent.to_path_buf();
    }
    let mut normalized = existing.canonicalize().unwrap_or(existing);
    for component in tail.into_iter().rev() {
        normalized.push(component);
    }
    normalized
}

fn copy_tree_skip_existing(
    source: &std::path::Path,
    target: &std::path::Path,
) -> Result<(), crate::error::AppError> {
    std::fs::create_dir_all(target).map_err(|e| crate::error::AppError::io(target, e))?;
    for entry in std::fs::read_dir(source).map_err(|e| crate::error::AppError::io(source, e))? {
        let entry = entry.map_err(|e| crate::error::AppError::io(source, e))?;
        let from = entry.path();
        let to = target.join(entry.file_name());
        let metadata =
            std::fs::symlink_metadata(&from).map_err(|e| crate::error::AppError::io(&from, e))?;

        if metadata.is_symlink() {
            if to.exists() || std::fs::symlink_metadata(&to).is_ok() {
                continue;
            }
            let link =
                std::fs::read_link(&from).map_err(|e| crate::error::AppError::io(&from, e))?;
            #[cfg(unix)]
            std::os::unix::fs::symlink(link, &to)
                .map_err(|e| crate::error::AppError::io(&to, e))?;
            #[cfg(windows)]
            if from.is_dir() {
                std::os::windows::fs::symlink_dir(link, &to)
                    .map_err(|e| crate::error::AppError::io(&to, e))?;
            } else {
                std::os::windows::fs::symlink_file(link, &to)
                    .map_err(|e| crate::error::AppError::io(&to, e))?;
            }
        } else if metadata.is_dir() {
            copy_tree_skip_existing(&from, &to)?;
        } else if !to.exists() {
            std::fs::copy(&from, &to).map_err(|e| crate::error::AppError::io(&to, e))?;
        }
    }
    Ok(())
}

/// 将当前 MSkills 配置目录中的数据（数据库、Skills 目录、本地备份等）安全复制迁移到目标目录。
/// 原目录文件保留作为安全备份；不会覆盖目标目录中已有的 `mskills.db`。
fn migrate_app_config_dir_contents(
    db: &std::sync::Arc<crate::database::Database>,
    source_dir: &std::path::Path,
    target_dir: &std::path::Path,
) -> Result<(), crate::error::AppError> {
    let norm_source = normalize_path_for_comparison(source_dir);
    let norm_target = normalize_path_for_comparison(target_dir);

    if norm_source == norm_target {
        return Ok(());
    }

    if norm_target.starts_with(&norm_source) || norm_source.starts_with(&norm_target) {
        return Err(crate::error::AppError::localized(
            "settings.app_config_dir.nested_path",
            "目标目录不能与当前配置目录存在父子包含关系",
            "Target directory cannot be nested inside or contain the current config directory",
        ));
    }

    if target_dir.exists() && !target_dir.is_dir() {
        return Err(crate::error::AppError::localized(
            "settings.app_config_dir.not_a_directory",
            "目标路径不是一个有效目录",
            "Target path is not a directory",
        ));
    }

    let target_db_path = target_dir.join("mskills.db");
    if target_db_path.exists() {
        return Err(crate::error::AppError::localized(
            "settings.app_config_dir.target_db_exists",
            "目标目录已存在 mskills.db，为避免覆盖已有数据已中止迁移。如需直接切换到该目录，请取消勾选「同时迁移数据」。",
            "Target directory already contains mskills.db. Migration aborted to avoid overwriting existing data; uncheck 'Migrate data' to switch directly.",
        ));
    }

    std::fs::create_dir_all(target_dir).map_err(|e| crate::error::AppError::io(target_dir, e))?;

    // 1. 复制数据子目录（跳过 logs 等运行期占用目录）
    for subdir in ["skills", "backups", "skill-backups"] {
        let src = source_dir.join(subdir);
        if src.is_dir() {
            copy_tree_skip_existing(&src, &target_dir.join(subdir))?;
        }
    }

    // 2. 复制可能存在的旧配置文件（不覆盖目标已有文件）
    for file in ["config.json", "skills.json", "config.json.bak"] {
        let src = source_dir.join(file);
        let dst = target_dir.join(file);
        if src.is_file() && !dst.exists() {
            std::fs::copy(&src, &dst).map_err(|e| crate::error::AppError::io(&dst, e))?;
        }
    }

    // 3. 通过 SQLite 在线备份 API 一致性复制数据库（包含 WAL 已提交数据）
    db.backup_to_file(&target_db_path)?;

    // 4. 若当前使用 MSkills 目录存储 Skills，刷新指向旧目录的软链接
    if let Err(err) = crate::services::skill::SkillService::repoint_skill_links_after_dir_migration(
        db,
        &source_dir.join("skills"),
        &target_dir.join("skills"),
        Some(&target_db_path),
    ) {
        log::warn!("迁移配置目录后更新 Skills 软链接出现异常: {err}");
    }

    log::info!(
        "已将 MSkills 配置目录数据迁移到 {}（原目录 {} 已保留）",
        target_dir.display(),
        source_dir.display()
    );
    Ok(())
}

/// 设置 app_config_dir 覆盖配置 (到 Store)，可选迁移原目录数据
#[tauri::command]
pub async fn set_app_config_dir_override(
    app: AppHandle,
    state: tauri::State<'_, crate::AppState>,
    path: Option<String>,
    migrate: Option<bool>,
) -> Result<bool, String> {
    let trimmed = path
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToOwned::to_owned);

    let target_dir = match trimmed.as_deref() {
        Some(raw) => crate::app_store::resolve_path(raw),
        None => crate::config::get_home_dir().join(".mskills"),
    };

    if migrate.unwrap_or(false) {
        let _sync_guard = crate::services::sync_protocol::sync_mutex().lock().await;
        let db = state.db.clone();
        let source_dir = crate::config::get_app_config_dir();
        let target_for_task = target_dir.clone();
        tauri::async_runtime::spawn_blocking(move || {
            migrate_app_config_dir_contents(&db, &source_dir, &target_for_task)
        })
        .await
        .map_err(|e| format!("迁移配置目录任务失败: {e}"))?
        .map_err(|e| e.to_string())?;
    } else if trimmed.is_some() {
        if target_dir.exists() && !target_dir.is_dir() {
            return Err("目标路径不是一个有效目录".to_string());
        }
        std::fs::create_dir_all(&target_dir)
            .map_err(|e| format!("创建目标配置目录失败 ({}): {e}", target_dir.display()))?;
    }

    crate::app_store::set_app_config_dir_to_store(&app, trimmed.as_deref())?;
    Ok(true)
}

/// 设置开机自启
#[tauri::command]
pub async fn set_auto_launch(enabled: bool) -> Result<bool, String> {
    if enabled {
        crate::auto_launch::enable_auto_launch().map_err(|e| format!("启用开机自启失败: {e}"))?;
    } else {
        crate::auto_launch::disable_auto_launch().map_err(|e| format!("禁用开机自启失败: {e}"))?;
    }
    Ok(true)
}

fn binary_exists_on_path(binary: &str) -> bool {
    let Some(path_var) = std::env::var_os("PATH") else {
        return false;
    };
    for dir in std::env::split_paths(&path_var) {
        let candidate = dir.join(binary);
        if candidate.is_file() {
            return true;
        }
        #[cfg(target_os = "windows")]
        {
            let exe = dir.join(format!("{binary}.exe"));
            if exe.is_file() {
                return true;
            }
        }
    }
    false
}

#[cfg(target_os = "macos")]
fn macos_app_bundle_exists(bundle_name: &str) -> bool {
    let system_app = std::path::PathBuf::from("/Applications").join(bundle_name);
    if system_app.exists() {
        return true;
    }
    let system_util = std::path::PathBuf::from("/System/Applications/Utilities").join(bundle_name);
    if system_util.exists() {
        return true;
    }
    if let Some(home) = dirs::home_dir() {
        if home.join("Applications").join(bundle_name).exists() {
            return true;
        }
    }
    false
}

#[cfg(target_os = "macos")]
fn detect_installed_terminals_sync() -> Vec<String> {
    let checks: &[(&str, &[&str], &[&str])] = &[
        ("terminal", &["Terminal.app"], &[]),
        ("iterm2", &["iTerm.app"], &[]),
        ("alacritty", &["Alacritty.app"], &["alacritty"]),
        ("kitty", &["kitty.app", "Kitty.app"], &["kitty"]),
        ("ghostty", &["Ghostty.app"], &["ghostty"]),
        ("otty", &["Otty.app"], &["otty", "otty-cli"]),
        ("wezterm", &["WezTerm.app"], &["wezterm"]),
        ("kaku", &["Kaku.app"], &["kaku"]),
        ("warp", &["Warp.app"], &[]),
        ("netcatty", &["Netcatty.app"], &["netcatty"]),
    ];

    checks
        .iter()
        .filter(|(_, bundles, bins)| {
            bundles.iter().any(|b| macos_app_bundle_exists(b))
                || bins.iter().any(|bin| binary_exists_on_path(bin))
        })
        .map(|(id, _, _)| (*id).to_string())
        .collect()
}

#[cfg(target_os = "windows")]
fn detect_installed_terminals_sync() -> Vec<String> {
    let mut installed = vec!["cmd".to_string()];
    if binary_exists_on_path("powershell") || binary_exists_on_path("pwsh") {
        installed.push("powershell".to_string());
    }
    let wt_local_app = std::env::var_os("LOCALAPPDATA")
        .map(|base| std::path::PathBuf::from(base).join("Microsoft/WindowsApps/wt.exe"))
        .is_some_and(|p| p.exists());
    if binary_exists_on_path("wt") || wt_local_app {
        installed.push("wt".to_string());
    }
    let netcatty_local_app = std::env::var_os("LOCALAPPDATA")
        .map(|base| std::path::PathBuf::from(base).join("Programs/Netcatty/Netcatty.exe"))
        .is_some_and(|p| p.exists());
    if binary_exists_on_path("netcatty") || netcatty_local_app {
        installed.push("netcatty".to_string());
    }
    installed
}

#[cfg(all(not(target_os = "macos"), not(target_os = "windows")))]
fn detect_installed_terminals_sync() -> Vec<String> {
    let candidates = [
        "gnome-terminal",
        "konsole",
        "xfce4-terminal",
        "alacritty",
        "kitty",
        "ghostty",
        "netcatty",
    ];
    candidates
        .iter()
        .filter(|bin| binary_exists_on_path(bin))
        .map(|id| (*id).to_string())
        .collect()
}

/// 检测本机已安装的终端应用 ID 列表（用于设置页标记与排序）
#[tauri::command]
pub async fn detect_installed_terminals() -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(detect_installed_terminals_sync)
        .await
        .map_err(|e| format!("检测已安装终端失败: {e}"))
}

#[cfg(test)]
mod tests {
    use super::merge_settings_for_save;
    use crate::settings::{
        AppSettings, CodexOfficialHistoryUnifyMigration, CodexProviderTemplateMigration,
        CodexThirdPartyHistoryProviderBucketMigration, LocalMigrations, S3SyncSettings,
        WebDavSyncSettings,
    };

    #[test]
    fn save_settings_should_preserve_existing_webdav_when_payload_omits_it() {
        let existing = AppSettings {
            webdav_sync: Some(WebDavSyncSettings {
                base_url: "https://dav.example.com".to_string(),
                username: "alice".to_string(),
                password: "secret".to_string(),
                ..WebDavSyncSettings::default()
            }),
            ..AppSettings::default()
        };

        let incoming = AppSettings::default();
        let merged = merge_settings_for_save(incoming, &existing);

        assert!(merged.webdav_sync.is_some());
        assert_eq!(
            merged.webdav_sync.as_ref().map(|v| v.base_url.as_str()),
            Some("https://dav.example.com")
        );
    }

    #[test]
    fn save_settings_should_keep_incoming_webdav_when_present() {
        let existing = AppSettings {
            webdav_sync: Some(WebDavSyncSettings {
                base_url: "https://dav.old.example.com".to_string(),
                username: "old".to_string(),
                password: "old-pass".to_string(),
                ..WebDavSyncSettings::default()
            }),
            ..AppSettings::default()
        };

        let incoming = AppSettings {
            webdav_sync: Some(WebDavSyncSettings {
                base_url: "https://dav.new.example.com".to_string(),
                username: "new".to_string(),
                password: "new-pass".to_string(),
                ..WebDavSyncSettings::default()
            }),
            ..AppSettings::default()
        };

        let merged = merge_settings_for_save(incoming, &existing);

        assert_eq!(
            merged.webdav_sync.as_ref().map(|v| v.base_url.as_str()),
            Some("https://dav.new.example.com")
        );
    }

    /// Regression test: frontend always receives empty password from
    /// get_settings_for_frontend(). If a component accidentally spreads
    /// the full settings object into save_settings, the empty password
    /// must NOT overwrite the existing one.
    #[test]
    fn save_settings_should_preserve_password_when_incoming_has_empty_password() {
        let existing = AppSettings {
            webdav_sync: Some(WebDavSyncSettings {
                base_url: "https://dav.example.com".to_string(),
                username: "alice".to_string(),
                password: "secret".to_string(),
                ..WebDavSyncSettings::default()
            }),
            ..AppSettings::default()
        };

        // Simulate frontend sending settings with cleared password
        let incoming = AppSettings {
            webdav_sync: Some(WebDavSyncSettings {
                base_url: "https://dav.example.com".to_string(),
                username: "alice".to_string(),
                password: "".to_string(),
                ..WebDavSyncSettings::default()
            }),
            ..AppSettings::default()
        };

        let merged = merge_settings_for_save(incoming, &existing);

        assert_eq!(
            merged.webdav_sync.as_ref().map(|v| v.password.as_str()),
            Some("secret"),
            "empty password from frontend must not overwrite existing password"
        );
    }

    /// When both incoming and existing have no password, merge should
    /// work without panicking and keep the empty state.
    #[test]
    fn save_settings_should_handle_both_empty_passwords() {
        let existing = AppSettings {
            webdav_sync: Some(WebDavSyncSettings {
                base_url: "https://dav.example.com".to_string(),
                username: "alice".to_string(),
                password: "".to_string(),
                ..WebDavSyncSettings::default()
            }),
            ..AppSettings::default()
        };

        let incoming = AppSettings {
            webdav_sync: Some(WebDavSyncSettings {
                base_url: "https://dav.example.com".to_string(),
                username: "alice".to_string(),
                password: "".to_string(),
                ..WebDavSyncSettings::default()
            }),
            ..AppSettings::default()
        };

        let merged = merge_settings_for_save(incoming, &existing);

        assert_eq!(
            merged.webdav_sync.as_ref().map(|v| v.password.as_str()),
            Some("")
        );
    }

    #[test]
    fn save_settings_should_preserve_existing_s3_when_payload_omits_it() {
        let existing = AppSettings {
            s3_sync: Some(S3SyncSettings {
                bucket: "bucket".to_string(),
                access_key_id: "ak".to_string(),
                secret_access_key: "secret".to_string(),
                ..S3SyncSettings::default()
            }),
            ..AppSettings::default()
        };

        let incoming = AppSettings::default();
        let merged = merge_settings_for_save(incoming, &existing);

        assert!(merged.s3_sync.is_some());
        assert_eq!(
            merged
                .s3_sync
                .as_ref()
                .map(|v| v.secret_access_key.as_str()),
            Some("secret")
        );
    }

    #[test]
    fn save_settings_should_preserve_s3_secret_when_incoming_has_empty_secret() {
        let existing = AppSettings {
            s3_sync: Some(S3SyncSettings {
                bucket: "bucket".to_string(),
                access_key_id: "ak".to_string(),
                secret_access_key: "secret".to_string(),
                ..S3SyncSettings::default()
            }),
            ..AppSettings::default()
        };

        let incoming = AppSettings {
            s3_sync: Some(S3SyncSettings {
                bucket: "bucket".to_string(),
                access_key_id: "ak".to_string(),
                secret_access_key: "".to_string(),
                ..S3SyncSettings::default()
            }),
            ..AppSettings::default()
        };

        let merged = merge_settings_for_save(incoming, &existing);

        assert_eq!(
            merged
                .s3_sync
                .as_ref()
                .map(|v| v.secret_access_key.as_str()),
            Some("secret")
        );
    }

    #[test]
    fn save_settings_should_preserve_local_migrations_when_payload_omits_it() {
        let existing = AppSettings {
            local_migrations: Some(LocalMigrations {
                codex_third_party_history_provider_bucket_v1: Some(
                    CodexThirdPartyHistoryProviderBucketMigration {
                        completed_at: "2026-05-20T00:00:00Z".to_string(),
                        target_provider_id: "custom".to_string(),
                        source_provider_ids: vec!["rightcode".to_string()],
                        migrated_jsonl_files: 2,
                        migrated_state_rows: 3,
                        scanned_history_files: true,
                    },
                ),
                codex_provider_template_v1: Some(CodexProviderTemplateMigration {
                    completed_at: "2026-05-20T00:01:00Z".to_string(),
                    migrated_provider_ids: vec!["legacy".to_string()],
                }),
                codex_official_history_unify_v1: Some(CodexOfficialHistoryUnifyMigration {
                    completed_at: "2026-06-12T00:00:00Z".to_string(),
                    target_provider_id: "custom".to_string(),
                    migrated_jsonl_files: 5,
                    migrated_state_rows: 7,
                    codex_config_dir: None,
                }),
            }),
            ..AppSettings::default()
        };

        let incoming = AppSettings::default();
        let merged = merge_settings_for_save(incoming, &existing);

        let migration = merged
            .local_migrations
            .as_ref()
            .and_then(|migrations| {
                migrations
                    .codex_third_party_history_provider_bucket_v1
                    .as_ref()
            })
            .expect("local migration marker should be preserved");
        assert_eq!(migration.target_provider_id, "custom");
        assert_eq!(migration.migrated_jsonl_files, 2);
        assert_eq!(migration.migrated_state_rows, 3);

        let template_migration = merged
            .local_migrations
            .as_ref()
            .and_then(|migrations| migrations.codex_provider_template_v1.as_ref())
            .expect("template migration marker should be preserved");
        assert_eq!(
            template_migration.migrated_provider_ids,
            vec!["legacy".to_string()]
        );

        let unify_migration = merged
            .local_migrations
            .as_ref()
            .and_then(|migrations| migrations.codex_official_history_unify_v1.as_ref())
            .expect("official unify migration marker should be preserved");
        assert_eq!(unify_migration.migrated_jsonl_files, 5);
        assert_eq!(unify_migration.migrated_state_rows, 7);
    }

    /// incoming 带有 local_migrations（哪怕是空的）也不能覆盖后端维护的标记。
    #[test]
    fn save_settings_should_keep_backend_migration_markers_over_incoming() {
        let existing = AppSettings {
            local_migrations: Some(LocalMigrations {
                codex_third_party_history_provider_bucket_v1: None,
                codex_provider_template_v1: None,
                codex_official_history_unify_v1: Some(CodexOfficialHistoryUnifyMigration {
                    completed_at: "2026-06-12T00:00:00Z".to_string(),
                    target_provider_id: "custom".to_string(),
                    migrated_jsonl_files: 1,
                    migrated_state_rows: 2,
                    codex_config_dir: None,
                }),
            }),
            ..AppSettings::default()
        };

        let incoming = AppSettings {
            local_migrations: Some(LocalMigrations::default()),
            ..AppSettings::default()
        };
        let merged = merge_settings_for_save(incoming, &existing);

        assert!(merged
            .local_migrations
            .as_ref()
            .and_then(|migrations| migrations.codex_official_history_unify_v1.as_ref())
            .is_some());
    }

    /// 后端清掉 marker 后（如关闭统一会话开关）、前端缓存刷新前的全量保存
    /// 会携带旧 marker；merge 必须忽略它，否则被"复活"的标记会让重新开启
    /// 时误判已迁移而漏迁。
    #[test]
    fn save_settings_should_ignore_stale_incoming_migration_markers() {
        let existing = AppSettings::default();

        let incoming = AppSettings {
            local_migrations: Some(LocalMigrations {
                codex_official_history_unify_v1: Some(CodexOfficialHistoryUnifyMigration {
                    completed_at: "2026-06-12T00:00:00Z".to_string(),
                    target_provider_id: "custom".to_string(),
                    migrated_jsonl_files: 1,
                    migrated_state_rows: 2,
                    codex_config_dir: None,
                }),
                ..LocalMigrations::default()
            }),
            ..AppSettings::default()
        };
        let merged = merge_settings_for_save(incoming, &existing);

        assert!(merged.local_migrations.is_none());
    }

    #[test]
    fn migrate_app_config_dir_copies_db_skills_and_backups_and_preserves_source() {
        let root = tempfile::tempdir().unwrap();
        let source = root.path().join("source");
        let target = root.path().join("target");
        std::fs::create_dir_all(source.join("skills/demo-skill")).unwrap();
        std::fs::create_dir_all(source.join("backups")).unwrap();
        std::fs::create_dir_all(source.join("logs")).unwrap();
        std::fs::write(source.join("skills/demo-skill/SKILL.md"), "# Demo").unwrap();
        std::fs::write(source.join("backups/old.db"), b"backup").unwrap();
        std::fs::write(source.join("logs/mskills.log"), b"log").unwrap();

        let db = std::sync::Arc::new(crate::database::Database::memory().unwrap());
        db.set_setting("migration_marker", "ok").unwrap();

        super::migrate_app_config_dir_contents(&db, &source, &target).unwrap();

        assert!(target.join("mskills.db").is_file());
        assert_eq!(
            std::fs::read_to_string(target.join("skills/demo-skill/SKILL.md")).unwrap(),
            "# Demo"
        );
        assert_eq!(
            std::fs::read(target.join("backups/old.db")).unwrap(),
            b"backup"
        );
        assert!(!target.join("logs").exists());
        // Source remains untouched as safety copy
        assert!(source.join("skills/demo-skill/SKILL.md").is_file());

        let migrated_conn = rusqlite::Connection::open(target.join("mskills.db")).unwrap();
        let marker: String = migrated_conn
            .query_row(
                "SELECT value FROM settings WHERE key = 'migration_marker'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(marker, "ok");
    }

    #[test]
    fn migrate_app_config_dir_rejects_existing_target_db() {
        let root = tempfile::tempdir().unwrap();
        let source = root.path().join("source");
        let target = root.path().join("target");
        std::fs::create_dir_all(&source).unwrap();
        std::fs::create_dir_all(&target).unwrap();
        std::fs::write(target.join("mskills.db"), b"existing").unwrap();

        let db = std::sync::Arc::new(crate::database::Database::memory().unwrap());
        let err = super::migrate_app_config_dir_contents(&db, &source, &target).unwrap_err();
        assert!(err.to_string().contains("mskills.db"));
        assert_eq!(
            std::fs::read(target.join("mskills.db")).unwrap(),
            b"existing"
        );
    }

    #[test]
    fn migrate_app_config_dir_rejects_nested_paths() {
        let root = tempfile::tempdir().unwrap();
        let source = root.path().join("source");
        std::fs::create_dir_all(&source).unwrap();
        let nested_target = source.join("child/sub");

        let db = std::sync::Arc::new(crate::database::Database::memory().unwrap());
        assert!(super::migrate_app_config_dir_contents(&db, &source, &nested_target).is_err());
        assert!(super::migrate_app_config_dir_contents(&db, &source, root.path()).is_err());
    }

    #[test]
    fn detect_installed_terminals_returns_unique_ids() {
        let detected = super::detect_installed_terminals_sync();
        let unique: std::collections::HashSet<&String> = detected.iter().collect();
        assert_eq!(unique.len(), detected.len());
        #[cfg(target_os = "macos")]
        assert!(detected.iter().any(|id| id == "terminal"));
    }
}

/// 获取开机自启状态
#[tauri::command]
pub async fn get_auto_launch_status() -> Result<bool, String> {
    crate::auto_launch::is_auto_launch_enabled().map_err(|e| format!("获取开机自启状态失败: {e}"))
}

/// 获取日志配置
#[tauri::command]
pub async fn get_log_config(
    state: tauri::State<'_, crate::AppState>,
) -> Result<crate::settings::LogConfig, String> {
    state.db.get_log_config().map_err(|e| e.to_string())
}

/// 设置日志配置
#[tauri::command]
pub async fn set_log_config(
    state: tauri::State<'_, crate::AppState>,
    config: crate::settings::LogConfig,
) -> Result<bool, String> {
    state
        .db
        .set_log_config(&config)
        .map_err(|e| e.to_string())?;
    log::set_max_level(config.to_level_filter());
    log::info!(
        "日志配置已更新: enabled={}, level={}",
        config.enabled,
        config.level
    );
    Ok(true)
}
