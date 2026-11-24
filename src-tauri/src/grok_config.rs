use crate::config::get_home_dir;
use std::path::PathBuf;

/// 获取 Grok Build 配置目录路径（支持设置覆盖）
pub fn get_grok_config_dir() -> PathBuf {
    crate::settings::get_grok_override_dir().unwrap_or_else(|| get_home_dir().join(".grok"))
}

/// 获取 Grok Build `config.toml` 文件路径
pub fn get_grok_config_path() -> PathBuf {
    get_grok_config_dir().join("config.toml")
}
