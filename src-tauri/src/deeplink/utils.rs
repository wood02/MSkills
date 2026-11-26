//! Deep link utility functions
//!
//! Common helpers for URL validation, Base64 decoding, etc.

use crate::error::AppError;
use base64::prelude::*;
use flate2::read::GzDecoder;
use std::io::Read;

const MAX_BUNDLE_JSON_BYTES: u64 = 2 * 1024 * 1024;

/// Decode a Base64 parameter from deep link URL
///
/// This function handles common issues with Base64 in URLs:
/// - `+` being decoded as space
/// - Missing padding `=`
/// - Both standard and URL-safe Base64 variants
pub fn decode_base64_param(field: &str, raw: &str) -> Result<Vec<u8>, AppError> {
    let mut candidates: Vec<String> = Vec::new();
    // Keep spaces (to restore `+`), but remove newlines
    let trimmed = raw.trim_matches(|c| c == '\r' || c == '\n');

    // First try restoring spaces to "+"
    if trimmed.contains(' ') {
        let replaced = trimmed.replace(' ', "+");
        if !replaced.is_empty() && !candidates.contains(&replaced) {
            candidates.push(replaced);
        }
    }

    // Original value
    if !trimmed.is_empty() && !candidates.contains(&trimmed.to_string()) {
        candidates.push(trimmed.to_string());
    }

    // Add padding variants
    let existing = candidates.clone();
    for candidate in existing {
        let mut padded = candidate.clone();
        let remainder = padded.len() % 4;
        if remainder != 0 {
            padded.extend(std::iter::repeat_n('=', 4 - remainder));
        }
        if !candidates.contains(&padded) {
            candidates.push(padded);
        }
    }

    let mut last_error: Option<String> = None;
    for candidate in candidates {
        for engine in [
            &BASE64_STANDARD,
            &BASE64_STANDARD_NO_PAD,
            &BASE64_URL_SAFE,
            &BASE64_URL_SAFE_NO_PAD,
        ] {
            match engine.decode(&candidate) {
                Ok(bytes) => return Ok(bytes),
                Err(err) => last_error = Some(err.to_string()),
            }
        }
    }

    Err(AppError::InvalidInput(format!(
        "{field} 参数 Base64 解码失败：{}。请确认链接参数已用 Base64 编码并经过 URL 转义（尤其是将 '+' 编码为 %2B，或使用 URL-safe Base64）。",
        last_error.unwrap_or_else(|| "未知错误".to_string())
    )))
}

fn decode_maybe_gzip_bytes(field: &str, bytes: Vec<u8>) -> Result<String, AppError> {
    let decoded = if bytes.len() >= 2 && bytes[0] == 0x1f && bytes[1] == 0x8b {
        let decoder = GzDecoder::new(&bytes[..]);
        let mut limited = decoder.take(MAX_BUNDLE_JSON_BYTES + 1);
        let mut out = Vec::new();
        limited.read_to_end(&mut out).map_err(|e| {
            AppError::InvalidInput(format!("Failed to decompress {field} data: {e}"))
        })?;
        if out.len() as u64 > MAX_BUNDLE_JSON_BYTES {
            return Err(AppError::InvalidInput(format!(
                "{field} payload exceeds maximum allowed size (2 MB)"
            )));
        }
        out
    } else {
        if bytes.len() as u64 > MAX_BUNDLE_JSON_BYTES {
            return Err(AppError::InvalidInput(format!(
                "{field} payload exceeds maximum allowed size (2 MB)"
            )));
        }
        bytes
    };

    String::from_utf8(decoded)
        .map_err(|e| AppError::InvalidInput(format!("Invalid UTF-8 in {field} data: {e}")))
}

/// If `raw` is Base64-encoded gzip data, decompress it and re-encode as standard Base64.
/// Otherwise return `raw` unchanged so existing plain Base64 links and validation stay intact.
pub fn normalize_maybe_gzip_base64_param(field: &str, raw: &str) -> Result<String, AppError> {
    let Ok(bytes) = decode_base64_param(field, raw) else {
        return Ok(raw.to_string());
    };
    if bytes.len() >= 2 && bytes[0] == 0x1f && bytes[1] == 0x8b {
        let utf8 = decode_maybe_gzip_bytes(field, bytes)?;
        return Ok(BASE64_STANDARD.encode(utf8.as_bytes()));
    }
    Ok(raw.to_string())
}

/// Decode a bundle `data` parameter (supports gzip-compressed or plain UTF-8 JSON).
pub fn decode_bundle_json_param(raw: &str) -> Result<String, AppError> {
    let bytes = decode_base64_param("data", raw)?;
    decode_maybe_gzip_bytes("data", bytes)
}
