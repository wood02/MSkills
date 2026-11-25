//! 全局 HTTP 客户端模块
//!
//! 提供共享的 reqwest HTTP 客户端实例。

use reqwest::Client;
use std::sync::OnceLock;
use std::time::Duration;

static GLOBAL_CLIENT: OnceLock<Client> = OnceLock::new();

fn build_client() -> Client {
    Client::builder()
        .timeout(Duration::from_secs(600))
        .connect_timeout(Duration::from_secs(30))
        .pool_max_idle_per_host(10)
        .tcp_keepalive(Duration::from_secs(60))
        // 禁用 reqwest 自动解压，保持与原有客户端一致的响应处理
        .no_gzip()
        .no_brotli()
        .no_deflate()
        .no_zstd()
        .build()
        .unwrap_or_default()
}

/// 获取全局共享 HTTP 客户端（遵循系统环境配置）。
pub fn get() -> Client {
    GLOBAL_CLIENT.get_or_init(build_client).clone()
}
