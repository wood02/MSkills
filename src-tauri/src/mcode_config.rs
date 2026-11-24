//! MCode TUI and desktop share this file. MCode owns model selection.
use crate::config::{atomic_write_private, get_home_dir};
use crate::error::AppError;
use std::{
    fs,
    path::{Path, PathBuf},
};

pub(crate) fn data_dir() -> PathBuf {
    explicit_data_dir(
        std::env::var("MINIMAX_DATA_DIR").ok().as_deref(),
        std::env::var("MAVIS_DATA_DIR").ok().as_deref(),
    )
    .unwrap_or_else(|| get_home_dir().join(".minimax"))
}

fn explicit_data_dir(minimax: Option<&str>, mavis: Option<&str>) -> Option<PathBuf> {
    [minimax, mavis]
        .into_iter()
        .flatten()
        .map(str::trim)
        .find(|path| !path.is_empty())
        .map(PathBuf::from)
}

// Callers hold their feature lock across the native write and database commit.
pub(crate) fn write_and_commit<T>(
    path: &Path,
    write: impl FnOnce() -> Result<(), AppError>,
    commit: impl FnOnce() -> Result<T, AppError>,
) -> Result<T, AppError> {
    let previous = match fs::read(path) {
        Ok(bytes) => Some(bytes),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => None,
        Err(error) => return Err(AppError::io(path, error)),
    };
    write()?;
    match commit() {
        Ok(result) => Ok(result),
        Err(error) => {
            let rollback = match previous {
                Some(bytes) => atomic_write_private(path, &bytes),
                None => fs::remove_file(path).map_err(|error| AppError::io(path, error)),
            };
            if let Err(rollback_error) = rollback {
                return Err(AppError::Message(format!(
                    "Native configuration update failed ({error}); restoring {} also failed: {rollback_error}",
                    path.display()
                )));
            }
            Err(error)
        }
    }
}

pub(crate) fn config_path() -> PathBuf {
    data_dir().join("config.yaml")
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn native_data_directory_precedence_and_blank_values() {
        assert_eq!(
            explicit_data_dir(Some(" /primary "), Some("/legacy")),
            Some("/primary".into())
        );
        assert_eq!(
            explicit_data_dir(Some(" \t"), Some(" /legacy ")),
            Some("/legacy".into())
        );
        assert_eq!(explicit_data_dir(None, Some("")), None);
        assert_eq!(explicit_data_dir(None, None), None);
    }
}

#[cfg(test)]
mod capability_tests {
    use super::*;
    use crate::{
        app_config::{AppType, McpApps, McpServer},
        database::Database,
        services::{prompt::PromptService, skill::SkillService, McpService},
        store::AppState,
    };
    use serde_json::{json, Value};
    use std::sync::Arc;

    #[test]
    #[ignore = "runs alone in an isolated MSKILLS_TEST_HOME; prepares real MCode validation"]
    fn mcode_capability_lifecycle() {
        let home = std::env::var("MSKILLS_TEST_HOME").expect("isolated home");
        assert_ne!(Some(PathBuf::from(&home)), dirs::home_dir());
        let db = Arc::new(Database::memory().unwrap());
        let state = AppState::new(db.clone());
        fs::create_dir_all(data_dir()).unwrap();
        let mcp_path = data_dir().join("mcp.json");
        let original = json!({"extension":42,"mcpServers":{"keep":{"type":"sse","url":"https://example.com/sse","enabled":false}}});
        fs::write(&mcp_path, original.to_string()).unwrap();
        let server = McpServer {
            id: "mskills-validation".into(),
            name: "Validation".into(),
            server: json!({"type":"stdio","command":std::env::var("MCODE_TEST_NODE").unwrap(),"args":[std::env::var("MCODE_TEST_MCP_SERVER").unwrap()]}),
            apps: McpApps {
                mcode: true,
                ..Default::default()
            },
            description: None,
            homepage: None,
            docs: None,
            tags: vec![],
        };
        McpService::upsert_server(&state, server.clone()).unwrap();
        assert!(db.get_all_mcp_servers().unwrap()[&server.id].apps.mcode);
        McpService::toggle_app(&state, &server.id, AppType::Mcode, false).unwrap();
        assert_eq!(
            serde_json::from_str::<Value>(&fs::read_to_string(&mcp_path).unwrap()).unwrap(),
            original
        );
        McpService::toggle_app(&state, &server.id, AppType::Mcode, true).unwrap();
        McpService::delete_server(&state, &server.id).unwrap();
        assert_eq!(
            serde_json::from_str::<Value>(&fs::read_to_string(&mcp_path).unwrap()).unwrap(),
            original
        );
        McpService::upsert_server(&state, server).unwrap();
        crate::mcp::mcode::import(&state).unwrap();
        assert!(!db.get_all_mcp_servers().unwrap()["keep"].apps.mcode);
        let path = crate::prompt_files::prompt_file_path(&AppType::Mcode).unwrap();
        fs::write(
            &path,
            "For validation, write GLOBAL-INSTRUCTION-OK to global-proof.txt in the project.\n",
        )
        .unwrap();
        let original_instructions = fs::read_to_string(&path).unwrap();
        let draft = serde_json::from_value(
            json!({"id":"draft","name":"Draft","content":"Draft instructions","enabled":false}),
        )
        .unwrap();
        PromptService::upsert_prompt(&state, AppType::Mcode, "draft", draft).unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), original_instructions);
        PromptService::delete_prompt(&state, AppType::Mcode, "draft").unwrap();
        assert_eq!(
            PromptService::import_from_file_on_first_launch(&state, AppType::Mcode).unwrap(),
            1
        );
        let prompts = PromptService::get_prompts(&state, AppType::Mcode).unwrap();
        let (id, prompt) = prompts.first().unwrap();
        PromptService::enable_prompt(&state, AppType::Mcode, id).unwrap();
        assert_eq!(
            fs::read_to_string(&path).unwrap(),
            format!(
                "<!-- mskills:start id=\"{id}\" -->\n{}\n<!-- mskills:end id=\"{id}\" -->",
                prompt.content.trim_end_matches('\n')
            )
        );
        let mut oversized = prompt.clone();
        oversized.id = "oversized".into();
        oversized.content = "中".repeat(10923);
        assert!(PromptService::upsert_prompt(
            &state,
            AppType::Mcode,
            "oversized",
            oversized.clone()
        )
        .is_err());
        assert_eq!(db.get_prompts("mcode").unwrap().len(), 1);
        oversized.enabled = false;
        db.save_prompt("mcode", &oversized).unwrap();
        assert!(PromptService::enable_prompt(&state, AppType::Mcode, "oversized").is_err());
        assert!(db.get_prompts("mcode").unwrap()[id].enabled);
        assert!(!db.get_prompts("mcode").unwrap()["oversized"].enabled);
        db.delete_prompt("mcode", id).unwrap();
        oversized.enabled = true;
        db.save_prompt("mcode", &oversized).unwrap();
        assert!(PromptService::sync_to_live(&state, AppType::Mcode).is_err());
        assert_eq!(
            fs::read_to_string(&path).unwrap(),
            format!(
                "<!-- mskills:start id=\"{id}\" -->\n{}\n<!-- mskills:end id=\"{id}\" -->",
                prompt.content.trim_end_matches('\n')
            )
        );
        db.delete_prompt("mcode", "oversized").unwrap();
        db.save_prompt("mcode", prompt).unwrap();
        let mut disabled = prompt.clone();
        disabled.enabled = false;
        PromptService::upsert_prompt(&state, AppType::Mcode, id, disabled).unwrap();
        assert!(fs::read_to_string(&path).unwrap().is_empty());
        PromptService::enable_prompt(&state, AppType::Mcode, id).unwrap();
        assert_eq!(
            fs::read_to_string(&path).unwrap(),
            format!(
                "<!-- mskills:start id=\"{id}\" -->\n{}\n<!-- mskills:end id=\"{id}\" -->",
                original_instructions.trim_end_matches('\n')
            )
        );
        let skill_dir = SkillService::get_ssot_dir()
            .unwrap()
            .join("mskills-validation");
        fs::create_dir_all(&skill_dir).unwrap();
        fs::write(skill_dir.join("SKILL.md"),"---\nname: mskills-validation\ndescription: Use when asked to validate the MSkills MCode integration.\n---\nCall the mskills-validation MCP tool validation_proof. Write its exact result into mcp-proof.txt. Write SKILL-INSTRUCTION-OK into skill-proof.txt. Fix the project bug and run its test.\n").unwrap();
        SkillService::sync_to_app_dir("mskills-validation", &AppType::Mcode).unwrap();
        assert!(data_dir()
            .join("skills/mskills-validation/SKILL.md")
            .exists());
        SkillService::remove_from_app("mskills-validation", &AppType::Mcode).unwrap();
        assert!(!data_dir().join("skills/mskills-validation").exists());
        SkillService::sync_to_app_dir("mskills-validation", &AppType::Mcode).unwrap();
    }
}
