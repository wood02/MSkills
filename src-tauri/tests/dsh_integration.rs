use mskills_lib::{
    AppType, McpApps, McpServer, McpService, Prompt, PromptService, SkillGroupService, SkillService,
};
use serde_json::json;
use std::fs;
#[path = "support.rs"]
mod support;
use support::{create_test_state, ensure_test_home, reset_test_fs, test_mutex};

#[tokio::test]
async fn dsh_directory_override_routes_native_features_and_can_be_reset() {
    let _guard = test_mutex().lock().unwrap();
    reset_test_fs();
    let state = create_test_state().unwrap();
    let default_dir = mskills_lib::get_config_dir("dsh".into(), Some(true))
        .await
        .unwrap();
    let custom = tempfile::tempdir().unwrap();
    let mut settings = mskills_lib::get_settings().await.unwrap();
    settings.dsh_config_dir = Some(format!("  {}  ", custom.path().display()));
    mskills_lib::update_settings(settings).unwrap();

    assert_eq!(
        mskills_lib::get_config_dir("dsh".into(), None)
            .await
            .unwrap(),
        custom.path().to_string_lossy()
    );
    assert_eq!(
        mskills_lib::get_config_dir("dsh".into(), Some(true))
            .await
            .unwrap(),
        default_dir
    );

    McpService::upsert_server(
        &state,
        McpServer {
            id: "echo".into(),
            name: "Echo".into(),
            server: json!({"command":"echo"}),
            apps: McpApps {
                dsh: true,
                ..Default::default()
            },
            description: None,
            homepage: None,
            docs: None,
            tags: vec![],
        },
    )
    .unwrap();
    assert!(
        fs::read_to_string(custom.path().join("profiles/web/cordis.patch.yml"))
            .unwrap()
            .contains("serverName: echo")
    );

    let prompt: Prompt = serde_json::from_value(
        json!({"id":"custom","name":"Custom","content":"Custom root instructions","enabled":false}),
    )
    .unwrap();
    PromptService::upsert_prompt(&state, AppType::Dsh, "custom", prompt).unwrap();
    PromptService::enable_prompt(&state, AppType::Dsh, "custom").unwrap();
    assert_eq!(
        fs::read_to_string(custom.path().join("AGENTS.md")).unwrap(),
        "<!-- mskills:start id=\"custom\" -->\nCustom root instructions\n<!-- mskills:end id=\"custom\" -->"
    );
    let skill =
        SkillService::create_local_skill(&state.db, "custom-dsh-skill", "Custom root").unwrap();
    SkillService::toggle_app(&state.db, &skill.id, &AppType::Dsh, true).unwrap();
    assert!(custom
        .path()
        .join("skills/custom-dsh-skill/SKILL.md")
        .is_file());

    let mut settings = mskills_lib::get_settings().await.unwrap();
    settings.dsh_config_dir = Some("relative/dsh".into());
    assert!(mskills_lib::update_settings(settings).is_err());
    assert_eq!(
        SkillService::get_app_skills_dir(&AppType::Dsh).unwrap(),
        custom.path().join("skills")
    );

    let mut settings = mskills_lib::get_settings().await.unwrap();
    settings.dsh_config_dir = Some("  ".into());
    mskills_lib::update_settings(settings).unwrap();
    assert_eq!(
        mskills_lib::get_config_dir("dsh".into(), None)
            .await
            .unwrap(),
        default_dir
    );
    assert!(custom
        .path()
        .join("skills/custom-dsh-skill/SKILL.md")
        .is_file());
}

#[test]
fn dsh_mcp_prompt_and_skill_group_lifecycle() {
    let _guard = test_mutex().lock().unwrap();
    reset_test_fs();
    let state = create_test_state().unwrap();
    let home = ensure_test_home().join(".dsh");
    let profile = home.join("profiles/web");
    fs::create_dir_all(&profile).unwrap();
    let path = profile.join("cordis.patch.yml");
    let server = McpServer {
        id: "echo".into(),
        name: "Echo".into(),
        server: json!({"command":"node","args":["server.js"]}),
        apps: McpApps {
            dsh: true,
            ..Default::default()
        },
        description: None,
        homepage: None,
        docs: None,
        tags: vec![],
    };
    fs::write(
        profile.join("package.json.lock"),
        format!("{}\n", std::process::id()),
    )
    .unwrap();
    assert!(McpService::upsert_server(&state, server.clone()).is_err());
    assert!(state.db.get_all_mcp_servers().unwrap().is_empty());
    fs::remove_file(profile.join("package.json.lock")).unwrap();
    McpService::upsert_server(&state, server.clone()).unwrap();
    assert!(state.db.get_all_mcp_servers().unwrap()["echo"].apps.dsh);
    McpService::toggle_app(&state, "echo", AppType::Dsh, false).unwrap();
    let patch = fs::read_to_string(&path).unwrap();
    assert!(patch.contains("serverName: echo") && patch.contains("disabled: true"));
    // Simulate a row left enabled by another profile's state, then reproject.
    fs::write(&path, patch.replace("disabled: true", "disabled: false")).unwrap();
    McpService::sync_enabled_for_app(&state, &AppType::Dsh).unwrap();
    assert!(fs::read_to_string(&path)
        .unwrap()
        .contains("disabled: true"));
    McpService::delete_server(&state, "echo").unwrap();
    assert!(!fs::read_to_string(&path)
        .unwrap()
        .contains("serverName: echo"));
    McpService::upsert_server(&state, server).unwrap();
    McpService::toggle_app(&state, "echo", AppType::Dsh, true).unwrap();
    McpService::delete_server(&state, "echo").unwrap();
    assert!(!fs::read_to_string(&path)
        .unwrap()
        .contains("serverName: echo"));
    let instructions = home.join("AGENTS.md");
    fs::write(&instructions, "Original instructions").unwrap();
    let draft: Prompt = serde_json::from_value(
        json!({"id":"draft","name":"Draft","content":"Managed instructions","enabled":false}),
    )
    .unwrap();
    PromptService::upsert_prompt(&state, AppType::Dsh, "draft", draft).unwrap();
    assert_eq!(
        fs::read_to_string(&instructions).unwrap(),
        "Original instructions"
    );
    PromptService::enable_prompt(&state, AppType::Dsh, "draft").unwrap();
    assert_eq!(
        fs::read_to_string(&instructions).unwrap(),
        "Original instructions\n\n<!-- mskills:start id=\"draft\" -->\nManaged instructions\n<!-- mskills:end id=\"draft\" -->"
    );
    let skill = SkillService::create_local_skill(&state.db, "dsh-example", "Test DSH").unwrap();
    SkillService::toggle_app(&state.db, &skill.id, &AppType::Dsh, true).unwrap();
    assert!(home.join("skills/dsh-example/SKILL.md").exists());
    assert!(
        state
            .db
            .get_installed_skill(&skill.id)
            .unwrap()
            .unwrap()
            .apps
            .dsh
    );
    let group = SkillGroupService::create(&state, "DSH group", &AppType::Dsh).unwrap();
    state.db.set_current_skill_group_id("dsh", None).unwrap();
    SkillService::toggle_app(&state.db, &skill.id, &AppType::Dsh, false).unwrap();
    assert!(!home.join("skills/dsh-example").exists());
    assert!(SkillGroupService::apply(&state, &group.id, &AppType::Dsh)
        .unwrap()
        .is_empty());
    assert!(home.join("skills/dsh-example/SKILL.md").exists());
}
