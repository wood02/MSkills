//! Deep link import functionality for MSkills
//!
//! This module implements the mskills:// protocol for importing configurations
//! via deep links. Supports importing:
//! - MCP server configurations
//! - Prompts
//! - Skills
//! - Multi-category share bundles

mod bundle;
mod mcp;
mod parser;
mod prompt;
mod skill;
mod utils;

#[cfg(test)]
mod tests;

use serde::{Deserialize, Serialize};
use std::collections::HashMap;

// Re-export public API
pub use bundle::import_bundle_from_deeplink;
pub use mcp::import_mcp_from_deeplink;
pub use parser::{is_deeplink_url, parse_deeplink_url};
pub use prompt::import_prompt_from_deeplink;
pub use skill::{import_skill_from_deeplink, import_skill_with_install};

/// 解析深链接并拒绝供应商导入（供应商切换已从产品中移除）。
pub fn parse_supported_deeplink_url(
    url_str: &str,
) -> Result<DeepLinkImportRequest, crate::error::AppError> {
    let request = parse_deeplink_url(url_str)?;
    if request.resource == "provider" {
        return Err(crate::error::AppError::InvalidInput(
            "Provider import is not supported".to_string(),
        ));
    }
    Ok(request)
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BundleSkillItem {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    pub repo: String,
    pub directory: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub branch: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BundlePromptItem {
    pub name: String,
    pub app: String,
    pub content: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub enabled: Option<bool>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BundleImportPayload {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub version: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
    #[serde(default)]
    pub skills: Vec<BundleSkillItem>,
    #[serde(default)]
    pub mcps: indexmap::IndexMap<String, serde_json::Value>,
    #[serde(default)]
    pub prompts: Vec<BundlePromptItem>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub apps: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub install_skills: Option<bool>,
}

/// Deep link import request model
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeepLinkImportRequest {
    /// Protocol version (e.g., "v1")
    pub version: String,
    /// Resource type to import: "prompt" | "mcp" | "skill" | "bundle"
    pub resource: String,

    // ============ Common fields ============
    /// Target application (claude/codex/gemini/...) - for prompt, skill
    #[serde(skip_serializing_if = "Option::is_none")]
    pub app: Option<String>,
    /// Resource name
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    /// Whether to enable after import (default: false)
    #[serde(skip_serializing_if = "Option::is_none")]
    pub enabled: Option<bool>,
    /// Optional sender guidance note shown in import confirmation
    #[serde(skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,

    // ============ Prompt-specific fields ============
    /// Base64 encoded Markdown content
    #[serde(skip_serializing_if = "Option::is_none")]
    pub content: Option<String>,
    /// Prompt description
    #[serde(skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,

    // ============ MCP / Skill target apps ============
    /// Target applications (comma-separated: "claude,codex,gemini")
    #[serde(skip_serializing_if = "Option::is_none")]
    pub apps: Option<String>,
    /// Per-server MCP conflict policy: "skip" | "merge" | "overwrite"
    #[serde(skip_serializing_if = "Option::is_none")]
    pub conflict_policies: Option<HashMap<String, String>>,

    // ============ Skill-specific fields ============
    /// GitHub repository (format: "owner/name")
    #[serde(skip_serializing_if = "Option::is_none")]
    pub repo: Option<String>,
    /// Skill directory name
    #[serde(skip_serializing_if = "Option::is_none")]
    pub directory: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub branch: Option<String>,
    /// Whether to immediately download & install skill (when directory is present)
    #[serde(skip_serializing_if = "Option::is_none")]
    pub install: Option<bool>,

    // ============ Config file fields (MCP) ============
    /// Base64 encoded config content
    #[serde(skip_serializing_if = "Option::is_none")]
    pub config: Option<String>,
    /// Config format (json)
    #[serde(skip_serializing_if = "Option::is_none")]
    pub config_format: Option<String>,

    // ============ Bundle-specific fields ============
    #[serde(skip_serializing_if = "Option::is_none")]
    pub bundle: Option<BundleImportPayload>,
}
