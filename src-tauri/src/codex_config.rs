use std::fs;
use std::path::{Path, PathBuf};

use crate::config::{atomic_write, delete_file, get_home_dir, write_json_file, write_text_file};
use crate::error::AppError;
use serde_json::Value;
use toml_edit::DocumentMut;

/// 获取 Codex 配置目录路径（支持设置覆盖）
pub fn get_codex_config_dir() -> PathBuf {
    if let Some(custom) = crate::settings::get_codex_override_dir() {
        return custom;
    }

    get_home_dir().join(".codex")
}

/// 获取 Codex auth.json 路径
pub fn get_codex_auth_path() -> PathBuf {
    get_codex_config_dir().join("auth.json")
}

/// 获取 Codex config.toml 路径
pub fn get_codex_config_path() -> PathBuf {
    get_codex_config_dir().join("config.toml")
}

/// 原子写 Codex 的 `auth.json` 与 `config.toml`，在第二步失败时回滚第一步
pub fn write_codex_live_atomic(
    auth: &Value,
    config_text_opt: Option<&str>,
) -> Result<(), AppError> {
    let auth_path = get_codex_auth_path();
    let config_path = get_codex_config_path();

    if let Some(parent) = auth_path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| AppError::io(parent, e))?;
    }

    // 读取旧内容用于回滚
    let old_auth = if auth_path.exists() {
        Some(fs::read(&auth_path).map_err(|e| AppError::io(&auth_path, e))?)
    } else {
        None
    };

    // 准备写入内容
    let cfg_text = match config_text_opt {
        Some(s) => s.to_string(),
        None => String::new(),
    };
    if !cfg_text.trim().is_empty() {
        toml::from_str::<toml::Table>(&cfg_text).map_err(|e| AppError::toml(&config_path, e))?;
    }

    // 第一步：写 auth.json
    write_json_file(&auth_path, auth)?;

    // 第二步：写 config.toml（失败则回滚 auth.json）
    if let Err(e) = write_text_file(&config_path, &cfg_text) {
        if let Some(bytes) = old_auth {
            let _ = atomic_write(&auth_path, &bytes);
        } else {
            let _ = delete_file(&auth_path);
        }
        return Err(e);
    }

    Ok(())
}

/// 读取 `~/.codex/config.toml`，若不存在返回空字符串
pub fn read_codex_config_text() -> Result<String, AppError> {
    let path = get_codex_config_path();
    if path.exists() {
        std::fs::read_to_string(&path).map_err(|e| AppError::io(&path, e))
    } else {
        Ok(String::new())
    }
}

/// Codex 插件启用状态：`[plugins."name@marketplace"].enabled`，没有该表的插件视为未安装
pub fn list_codex_plugin_states_in(
    path: &Path,
) -> Result<std::collections::BTreeMap<String, bool>, AppError> {
    if !path.exists() {
        return Ok(Default::default());
    }
    let text = std::fs::read_to_string(path).map_err(|e| AppError::io(path, e))?;
    let doc = text
        .parse::<DocumentMut>()
        .map_err(|e| AppError::Config(format!("config.toml 解析失败: {e}")))?;
    Ok(doc
        .get("plugins")
        .and_then(|item| item.as_table_like())
        .map(|plugins| {
            plugins
                .iter()
                .map(|(id, item)| {
                    let enabled = item
                        .get("enabled")
                        .and_then(|value| value.as_bool())
                        .unwrap_or(false);
                    (id.to_string(), enabled)
                })
                .collect()
        })
        .unwrap_or_default())
}

/// 只改一个插件的 `enabled`，保留其余内容与注释；解析失败时报错而不是覆盖
pub fn set_codex_plugin_enabled_in(path: &Path, id: &str, enabled: bool) -> Result<(), AppError> {
    let text = if path.exists() {
        std::fs::read_to_string(path).map_err(|e| AppError::io(path, e))?
    } else {
        String::new()
    };
    let mut doc = text
        .parse::<DocumentMut>()
        .map_err(|e| AppError::Config(format!("config.toml 解析失败: {e}")))?;
    let plugins = doc
        .entry("plugins")
        .or_insert_with(|| {
            let mut table = toml_edit::Table::new();
            table.set_implicit(true);
            toml_edit::Item::Table(table)
        })
        .as_table_like_mut()
        .ok_or_else(|| AppError::Config("config.toml 的 plugins 必须是表".into()))?;
    let plugin = plugins
        .entry(id)
        .or_insert_with(|| toml_edit::Item::Table(toml_edit::Table::new()))
        .as_table_like_mut()
        .ok_or_else(|| AppError::Config(format!("config.toml 的 plugins.\"{id}\" 必须是表")))?;
    plugin.insert("enabled", toml_edit::value(enabled));
    crate::config::write_text_file(path, &doc.to_string())
}

pub fn list_codex_plugin_states() -> Result<std::collections::BTreeMap<String, bool>, AppError> {
    list_codex_plugin_states_in(&get_codex_config_path())
}

pub fn set_codex_plugin_enabled(id: &str, enabled: bool) -> Result<(), AppError> {
    set_codex_plugin_enabled_in(&get_codex_config_path(), id, enabled)
}

/// 对非空的 TOML 文本进行语法校验
pub fn validate_config_toml(text: &str) -> Result<(), AppError> {
    if text.trim().is_empty() {
        return Ok(());
    }
    toml::from_str::<toml::Table>(text)
        .map(|_| ())
        .map_err(|e| AppError::toml(Path::new("config.toml"), e))
}

/// 读取并校验 `~/.codex/config.toml`，返回文本（可能为空）
pub fn read_and_validate_codex_config_text() -> Result<String, AppError> {
    let s = read_codex_config_text()?;
    validate_config_toml(&s)?;
    Ok(s)
}

#[cfg(test)]
mod codex_plugin_state_tests {
    use super::*;

    #[test]
    fn lists_and_toggles_one_plugin_keeping_the_rest() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("config.toml");
        std::fs::write(
            &path,
            "model = \"x\" # keep me\n\n[plugins.\"a@m\"]\nenabled = true\n\n[plugins.\"b@m\"]\nenabled = false\n",
        )
        .unwrap();
        let states = list_codex_plugin_states_in(&path).unwrap();
        assert_eq!(states.get("a@m"), Some(&true));
        assert_eq!(states.get("b@m"), Some(&false));

        set_codex_plugin_enabled_in(&path, "a@m", false).unwrap();
        let saved = std::fs::read_to_string(&path).unwrap();
        assert!(saved.contains("model = \"x\" # keep me"));
        assert_eq!(
            list_codex_plugin_states_in(&path).unwrap().get("a@m"),
            Some(&false)
        );

        std::fs::write(&path, "[broken").unwrap();
        assert!(set_codex_plugin_enabled_in(&path, "a@m", true).is_err());
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "[broken");
    }
}
