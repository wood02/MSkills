//! Prompt import from deep link
//!
//! Handles importing prompt configurations via mskills:// URLs.

use super::utils::decode_base64_param;
use super::DeepLinkImportRequest;
use crate::error::AppError;
use crate::prompt::Prompt;
use crate::services::PromptService;
use crate::store::AppState;
use crate::AppType;
use std::str::FromStr;

/// Import a prompt from deep link request
pub fn import_prompt_from_deeplink(
    state: &AppState,
    request: DeepLinkImportRequest,
) -> Result<String, AppError> {
    // Verify this is a prompt request
    if request.resource != "prompt" {
        return Err(AppError::InvalidInput(format!(
            "Expected prompt resource, got '{}'",
            request.resource
        )));
    }

    // Extract required fields
    let app_str = request
        .app
        .as_ref()
        .ok_or_else(|| AppError::InvalidInput("Missing 'app' field for prompt".to_string()))?;

    let name = request
        .name
        .ok_or_else(|| AppError::InvalidInput("Missing 'name' field for prompt".to_string()))?;

    // Parse app type
    let app_type = AppType::from_str(app_str)
        .map_err(|_| AppError::InvalidInput(format!("Invalid app type: {app_str}")))?;

    // Decode content
    let content_b64 = request
        .content
        .as_ref()
        .ok_or_else(|| AppError::InvalidInput("Missing 'content' field for prompt".to_string()))?;

    let content = decode_base64_param("content", content_b64)?;
    let content = String::from_utf8(content)
        .map_err(|e| AppError::InvalidInput(format!("Invalid UTF-8 in content: {e}")))?;

    let should_enable = request.enabled.unwrap_or(false);
    import_single_prompt(
        state,
        app_type,
        name,
        content,
        request.description,
        should_enable,
    )
}

pub(crate) fn import_single_prompt(
    state: &AppState,
    app_type: AppType,
    name: String,
    content: String,
    description: Option<String>,
    should_enable: bool,
) -> Result<String, AppError> {
    let timestamp = chrono::Utc::now().timestamp_millis();
    let sanitized_name = name
        .chars()
        .filter(|c| c.is_alphanumeric() || *c == '-' || *c == '_')
        .collect::<String>()
        .to_lowercase();
    let id = format!("{sanitized_name}-{timestamp}");

    let prompt = Prompt {
        id: id.clone(),
        name: name.clone(),
        content,
        description,
        enabled: false, // Always start as disabled, will be enabled later if needed
        sort_order: None,
        created_at: Some(timestamp),
        updated_at: Some(timestamp),
    };

    PromptService::upsert_prompt(state, app_type.clone(), &id, prompt)?;

    if should_enable {
        PromptService::enable_prompt(state, app_type.clone(), &id)?;
        log::info!(
            "Successfully imported and enabled prompt '{name}' for {}",
            app_type.as_str()
        );
    } else {
        log::info!(
            "Successfully imported prompt '{name}' for {} (disabled)",
            app_type.as_str()
        );
    }

    Ok(id)
}
