//! Deep link module tests

use super::bundle::import_bundle_from_deeplink;
use super::mcp::{import_mcp_from_deeplink, parse_mcp_apps};
use super::parser::{is_deeplink_url, parse_deeplink_url};
use super::prompt::import_prompt_from_deeplink;
use super::skill::import_skill_from_deeplink;
use super::DeepLinkImportRequest;
use crate::services::skill::SkillService;
use crate::{store::AppState, Database};
use base64::prelude::*;
use flate2::{write::GzEncoder, Compression};
use std::{collections::HashMap, env, ffi::OsString, io::Write, sync::Arc};

struct TestHomeGuard {
    _dir: tempfile::TempDir,
    original_home: Option<OsString>,
    original_userprofile: Option<OsString>,
    original_test_home: Option<OsString>,
}

impl TestHomeGuard {
    fn new() -> Self {
        let dir = tempfile::tempdir().expect("create isolated test home");
        let original_home = env::var_os("HOME");
        let original_userprofile = env::var_os("USERPROFILE");
        let original_test_home = env::var_os("MSKILLS_TEST_HOME");

        env::set_var("HOME", dir.path());
        env::set_var("USERPROFILE", dir.path());
        env::set_var("MSKILLS_TEST_HOME", dir.path());

        Self {
            _dir: dir,
            original_home,
            original_userprofile,
            original_test_home,
        }
    }
}

impl Drop for TestHomeGuard {
    fn drop(&mut self) {
        match &self.original_test_home {
            Some(value) => env::set_var("MSKILLS_TEST_HOME", value),
            None => env::remove_var("MSKILLS_TEST_HOME"),
        }
        match &self.original_userprofile {
            Some(value) => env::set_var("USERPROFILE", value),
            None => env::remove_var("USERPROFILE"),
        }
        match &self.original_home {
            Some(value) => env::set_var("HOME", value),
            None => env::remove_var("HOME"),
        }
    }
}

#[test]
fn test_is_deeplink_url_accepts_mskills_only() {
    assert!(is_deeplink_url("mskills://v1/import"));
    assert!(!is_deeplink_url("ccswitch://v1/import"));
    assert!(!is_deeplink_url("https://example.com/mskills://v1/import"));
}

#[test]
fn test_parse_invalid_scheme() {
    for url in [
        "https://v1/import?resource=prompt&app=claude&name=Test",
        "ccswitch://v1/import?resource=prompt&app=claude&name=Test",
    ] {
        let result = parse_deeplink_url(url);
        assert!(result.is_err(), "expected invalid scheme error for {url}");
        assert!(result.unwrap_err().to_string().contains("Invalid scheme"));
    }
}

#[test]
fn test_parse_unsupported_version() {
    let url = "mskills://v2/import?resource=prompt&app=claude&name=Test";

    let result = parse_deeplink_url(url);
    assert!(result.is_err());
    assert!(result
        .unwrap_err()
        .to_string()
        .contains("Unsupported protocol version"));
}

#[test]
fn test_parse_rejects_provider_deeplink() {
    let url = "mskills://v1/import?resource=provider&app=claude&name=Test";

    let result = parse_deeplink_url(url);
    assert!(result.is_err());
    assert!(result
        .unwrap_err()
        .to_string()
        .contains("Provider import is not supported"));
}

#[test]
#[serial_test::serial]
fn test_import_prompt_allows_space_in_base64_content() {
    let _test_home = TestHomeGuard::new();
    let url = "mskills://v1/import?resource=prompt&app=codex&name=PromptPlus&content=Pj4+";
    let request = parse_deeplink_url(url).unwrap();

    assert_eq!(request.content.as_deref(), Some("Pj4 "));

    let db = Arc::new(Database::memory().expect("create memory db"));
    let state = AppState::new(db.clone());

    let prompt_id = import_prompt_from_deeplink(&state, request.clone()).expect("import prompt");

    let prompts = state.db.get_prompts("codex").expect("get prompts");
    let prompt = prompts.get(&prompt_id).expect("prompt saved");

    assert_eq!(prompt.content, ">>>");
    assert_eq!(prompt.name, request.name.unwrap());
}

#[test]
fn test_parse_mcp_apps() {
    let apps = parse_mcp_apps("claude,codex").unwrap();
    assert!(apps.claude);
    assert!(apps.codex);
    assert!(!apps.gemini);

    let apps = parse_mcp_apps("gemini").unwrap();
    assert!(!apps.claude);
    assert!(!apps.codex);
    assert!(apps.gemini);

    let apps = parse_mcp_apps("grokbuild,opencode,hermes,antigravity,mcode,dsh").unwrap();
    assert!(apps.grokbuild);
    assert!(apps.opencode);
    assert!(apps.hermes);
    assert!(apps.antigravity);
    assert!(apps.mcode);
    assert!(apps.dsh);

    let aliases = parse_mcp_apps("agy,grok,deepseek-harness").unwrap();
    assert!(aliases.antigravity);
    assert!(aliases.grokbuild);
    assert!(aliases.dsh);

    for unsupported in ["invalid", "pi", "claude-desktop"] {
        let err = parse_mcp_apps(unsupported).unwrap_err();
        assert!(
            err.to_string().contains("Invalid app"),
            "unexpected error for {unsupported}: {err}"
        );
    }

    assert!(parse_mcp_apps("openclaw").is_err());
}

#[test]
fn test_parse_newer_client_prompt_deeplinks() {
    let content_b64 = BASE64_STANDARD.encode("Global rules");
    for (input, expected) in [
        ("antigravity", "antigravity"),
        ("agy", "antigravity"),
        ("mcode", "mcode"),
        ("dsh", "dsh"),
        ("deepseek-harness", "dsh"),
        ("grok", "grokbuild"),
        ("pi", "pi"),
    ] {
        let url = format!(
            "mskills://v1/import?resource=prompt&app={input}&name=test&content={content_b64}"
        );
        let request =
            parse_deeplink_url(&url).unwrap_or_else(|e| panic!("failed for {input}: {e}"));
        assert_eq!(request.app.as_deref(), Some(expected));
    }

    let unsupported_url = format!(
        "mskills://v1/import?resource=prompt&app=claude-desktop&name=test&content={content_b64}"
    );
    assert!(parse_deeplink_url(&unsupported_url).is_err());
}

#[test]
fn test_parse_newer_client_mcp_deeplinks() {
    let config = r#"{"mcpServers":{"test":{"command":"echo"}}}"#;
    let config_b64 = BASE64_STANDARD.encode(config);
    let url = format!(
        "mskills://v1/import?resource=mcp&apps=antigravity,mcode,dsh&config={config_b64}&enabled=true"
    );
    let request = parse_deeplink_url(&url).expect("parse newer clients MCP deeplink");
    assert_eq!(request.apps.as_deref(), Some("antigravity,mcode,dsh"));

    let alias_url = format!(
        "mskills://v1/import?resource=mcp&apps=agy,grok,deepseek-harness,openclaw&config={config_b64}"
    );
    let alias_req = parse_deeplink_url(&alias_url).expect("parse aliased MCP deeplink");
    assert_eq!(alias_req.apps.as_deref(), Some("antigravity,grokbuild,dsh"));

    let pi_url = format!("mskills://v1/import?resource=mcp&apps=pi&config={config_b64}");
    assert!(parse_deeplink_url(&pi_url).is_err());
}

#[test]
fn test_parse_prompt_deeplink() {
    let content = "Hello World";
    let content_b64 = BASE64_STANDARD.encode(content);
    let url = format!(
        "mskills://v1/import?resource=prompt&app=claude&name=test&content={}&description=desc&enabled=true",
        content_b64
    );

    let request = parse_deeplink_url(&url).unwrap();
    assert_eq!(request.resource, "prompt");
    assert_eq!(request.app.unwrap(), "claude");
    assert_eq!(request.name.unwrap(), "test");
    assert_eq!(request.content.unwrap(), content_b64);
    assert_eq!(request.description.unwrap(), "desc");
    assert!(request.enabled.unwrap());
}

#[test]
fn test_parse_grokbuild_prompt_deeplink() {
    let content_b64 = BASE64_STANDARD.encode("Grok instructions");
    let url = format!(
        "mskills://v1/import?resource=prompt&app=grokbuild&name=test&content={content_b64}"
    );

    let request = parse_deeplink_url(&url).expect("parse Grok Build prompt deeplink");

    assert_eq!(request.app.as_deref(), Some("grokbuild"));
}

#[test]
fn test_parse_mcp_deeplink() {
    let config = r#"{"mcpServers":{"test":{"command":"echo"}}}"#;
    let config_b64 = BASE64_STANDARD.encode(config);
    let url = format!(
        "mskills://v1/import?resource=mcp&apps=claude,codex&config={}&enabled=true",
        config_b64
    );

    let request = parse_deeplink_url(&url).unwrap();
    assert_eq!(request.resource, "mcp");
    assert_eq!(request.apps.unwrap(), "claude,codex");
    assert_eq!(request.config.unwrap(), config_b64);
    assert!(request.enabled.unwrap());
}

#[test]
fn test_parse_grokbuild_mcp_deeplink() {
    let config = r#"{"mcpServers":{"test":{"command":"echo"}}}"#;
    let config_b64 = BASE64_STANDARD.encode(config);
    let url =
        format!("mskills://v1/import?resource=mcp&apps=grokbuild&config={config_b64}&enabled=true");

    let request = parse_deeplink_url(&url).expect("parse Grok Build MCP deeplink");

    assert_eq!(request.apps.as_deref(), Some("grokbuild"));
}

#[test]
fn test_parse_skill_deeplink() {
    let url = "mskills://v1/import?resource=skill&repo=owner/repo&directory=skills&branch=dev";
    let request = parse_deeplink_url(url).unwrap();

    assert_eq!(request.resource, "skill");
    assert_eq!(request.repo.unwrap(), "owner/repo");
    assert_eq!(request.directory.unwrap(), "skills");
    assert_eq!(request.branch.unwrap(), "dev");
}

#[test]
#[serial_test::serial]
fn test_import_skill_rejects_traversal_branch() {
    let _test_home = TestHomeGuard::new();
    let db = Arc::new(Database::memory().expect("create memory db"));
    let state = AppState::new(db);
    let request = DeepLinkImportRequest {
        version: "v1".to_string(),
        resource: "skill".to_string(),
        repo: Some("owner/repo".to_string()),
        branch: Some("../evil".to_string()),
        ..Default::default()
    };

    assert!(import_skill_from_deeplink(&state, request).is_err());
}

#[test]
fn test_parse_skill_deeplink_with_apps_install_and_note() {
    let url = "mskills://v1/import?resource=skill&repo=owner/repo&directory=skills/foo&branch=main&apps=claude,agy&install=true&note=Hello%20world";
    let request = parse_deeplink_url(url).unwrap();

    assert_eq!(request.resource, "skill");
    assert_eq!(request.apps.as_deref(), Some("claude,antigravity"));
    assert_eq!(request.install, Some(true));
    assert_eq!(request.note.as_deref(), Some("Hello world"));
}

#[test]
fn test_parse_gzipped_bundle_deeplink() {
    let bundle_json = serde_json::json!({
        "version": 1,
        "note": "Check token",
        "apps": "claude,codex",
        "skills": [
            { "name": "demo", "repo": "owner/skills", "directory": "skills/demo", "branch": "main" }
        ],
        "mcps": {
            "demo-mcp": { "type": "stdio", "command": "npx", "args": ["-y", "@acme/mcp"] }
        },
        "prompts": [
            { "name": "Rule", "app": "claude", "content": "Be concise" }
        ]
    })
    .to_string();

    let mut encoder = GzEncoder::new(Vec::new(), Compression::default());
    encoder.write_all(bundle_json.as_bytes()).unwrap();
    let gz_bytes = encoder.finish().unwrap();
    let encoded = BASE64_URL_SAFE_NO_PAD.encode(&gz_bytes);

    let url = format!("mskills://v1/import?resource=bundle&v=1&data={encoded}");
    let request = parse_deeplink_url(&url).expect("parse gzipped bundle deeplink");

    assert_eq!(request.resource, "bundle");
    assert_eq!(request.note.as_deref(), Some("Check token"));
    assert_eq!(request.apps.as_deref(), Some("claude,codex"));
    let bundle = request.bundle.expect("bundle payload");
    assert_eq!(bundle.skills.len(), 1);
    assert_eq!(bundle.mcps.len(), 1);
    assert_eq!(bundle.prompts.len(), 1);
}

#[test]
fn test_parse_bundle_rejects_invalid_skill_branch() {
    let bundle_json = serde_json::json!({
        "skills": [
            { "repo": "owner/skills", "directory": "demo", "branch": "../evil" }
        ]
    })
    .to_string();
    let encoded = BASE64_URL_SAFE_NO_PAD.encode(bundle_json.as_bytes());
    let url = format!("mskills://v1/import?resource=bundle&data={encoded}");
    assert!(parse_deeplink_url(&url).is_err());
}

#[test]
#[serial_test::serial]
fn test_mcp_conflict_policies_skip_merge_and_overwrite() {
    let _test_home = TestHomeGuard::new();
    let db = Arc::new(Database::memory().expect("create memory db"));
    let state = AppState::new(db);

    let initial_cfg = serde_json::json!({
        "mcpServers": {
            "s-skip": { "type": "stdio", "command": "old-skip" },
            "s-merge": { "type": "stdio", "command": "old-merge" },
            "s-overwrite": { "type": "stdio", "command": "old-overwrite" }
        }
    });
    let initial_req = DeepLinkImportRequest {
        version: "v1".to_string(),
        resource: "mcp".to_string(),
        apps: Some("claude".to_string()),
        config: Some(BASE64_STANDARD.encode(initial_cfg.to_string())),
        ..Default::default()
    };
    import_mcp_from_deeplink(&state, initial_req).expect("seed mcps");

    let next_cfg = serde_json::json!({
        "mcpServers": {
            "s-skip": { "type": "stdio", "command": "new-skip" },
            "s-merge": { "type": "stdio", "command": "new-merge" },
            "s-overwrite": { "type": "stdio", "command": "new-overwrite" }
        }
    });
    let mut policies = HashMap::new();
    policies.insert("s-skip".to_string(), "skip".to_string());
    policies.insert("s-merge".to_string(), "merge".to_string());
    policies.insert("s-overwrite".to_string(), "overwrite".to_string());

    let next_req = DeepLinkImportRequest {
        version: "v1".to_string(),
        resource: "mcp".to_string(),
        apps: Some("codex".to_string()),
        config: Some(BASE64_STANDARD.encode(next_cfg.to_string())),
        conflict_policies: Some(policies),
        ..Default::default()
    };
    let result = import_mcp_from_deeplink(&state, next_req).expect("apply conflict policies");
    assert_eq!(result.skipped_ids, vec!["s-skip".to_string()]);
    assert_eq!(result.imported_count, 2);

    let servers = state.db.get_all_mcp_servers().unwrap();
    let s_skip = servers.get("s-skip").unwrap();
    assert_eq!(s_skip.server["command"], "old-skip");
    assert!(!s_skip.apps.codex);

    let s_merge = servers.get("s-merge").unwrap();
    assert_eq!(s_merge.server["command"], "old-merge");
    assert!(s_merge.apps.claude && s_merge.apps.codex);

    let s_overwrite = servers.get("s-overwrite").unwrap();
    assert_eq!(s_overwrite.server["command"], "new-overwrite");
    assert!(s_overwrite.apps.claude && s_overwrite.apps.codex);
}

#[tokio::test]
#[serial_test::serial]
async fn test_import_bundle_imports_mcps_and_prompts_disabled_by_default() {
    let _test_home = TestHomeGuard::new();
    let db = Arc::new(Database::memory().expect("create memory db"));
    let state = AppState::new(db);
    let skill_service = SkillService::new();

    let bundle_json = serde_json::json!({
        "version": 1,
        "apps": "claude,codex",
        "mcps": {
            "bundle-mcp": { "type": "stdio", "command": "npx", "args": ["-y", "demo"] }
        },
        "prompts": [
            { "name": "Team Rule", "app": "claude", "content": "# Rule\nStay focused" }
        ]
    })
    .to_string();
    let encoded = BASE64_URL_SAFE_NO_PAD.encode(bundle_json.as_bytes());
    let url = format!("mskills://v1/import?resource=bundle&data={encoded}");
    let request = parse_deeplink_url(&url).unwrap();

    let result = import_bundle_from_deeplink(&state, &skill_service, request)
        .await
        .expect("import bundle");

    assert_eq!(result.mcp_imported, vec!["bundle-mcp".to_string()]);
    assert_eq!(result.prompts_imported.len(), 1);

    let prompts = state.db.get_prompts("claude").unwrap();
    let imported_prompt = prompts.values().next().unwrap();
    assert_eq!(imported_prompt.name, "Team Rule");
    assert!(!imported_prompt.enabled);
}

#[test]
fn test_parse_compact_v2_bundle_and_gzipped_prompt_mcp() {
    use base64::{engine::general_purpose::URL_SAFE_NO_PAD as BASE64_URL_SAFE_NO_PAD, Engine};
    use flate2::{write::GzEncoder, Compression};
    use std::io::Write;

    let compact_json = serde_json::json!({
        "v": 2,
        "n": "hello",
        "s": [
            ["owner/repo", "", ["alpha", ["nested/beta", "Beta Display"]]]
        ],
        "m": {
            "demo-mcp": { "type": "stdio", "command": "npx" }
        },
        "p": [
            { "n": "Team Rule", "a": "claude", "c": "# Rule" }
        ]
    })
    .to_string();

    let mut encoder = GzEncoder::new(Vec::new(), Compression::default());
    encoder.write_all(compact_json.as_bytes()).unwrap();
    let gz = encoder.finish().unwrap();
    let encoded = BASE64_URL_SAFE_NO_PAD.encode(&gz);
    let url = format!("mskills://v1/import?resource=bundle&v=2&data={encoded}");

    let request = parse_deeplink_url(&url).expect("parse compact v2 bundle");
    let bundle = request.bundle.expect("bundle payload");
    assert_eq!(bundle.version, Some(2));
    assert_eq!(bundle.note.as_deref(), Some("hello"));
    assert_eq!(bundle.apps.as_deref(), Some("claude"));
    assert_eq!(bundle.install_skills, Some(true));
    assert_eq!(bundle.skills.len(), 2);
    assert_eq!(bundle.skills[0].repo, "owner/repo");
    assert_eq!(bundle.skills[0].directory, "alpha");
    assert_eq!(bundle.skills[0].name, None);
    assert_eq!(bundle.skills[0].branch, None);
    assert_eq!(bundle.skills[1].directory, "nested/beta");
    assert_eq!(bundle.skills[1].name.as_deref(), Some("Beta Display"));
    assert_eq!(bundle.prompts.len(), 1);
    assert_eq!(bundle.prompts[0].name, "Team Rule");
    assert_eq!(bundle.prompts[0].enabled, Some(false));

    // Gzipped prompt content
    let mut p_enc = GzEncoder::new(Vec::new(), Compression::default());
    p_enc.write_all(b"# Prompt Body").unwrap();
    let p_b64 = BASE64_URL_SAFE_NO_PAD.encode(&p_enc.finish().unwrap());
    let p_url = format!("mskills://v1/import?resource=prompt&app=claude&name=P&content={p_b64}");
    let p_req = parse_deeplink_url(&p_url).expect("parse gzipped prompt");
    let p_bytes =
        super::utils::decode_base64_param("content", p_req.content.as_deref().unwrap()).unwrap();
    assert_eq!(String::from_utf8(p_bytes).unwrap(), "# Prompt Body");

    // Gzipped MCP config
    let mut m_enc = GzEncoder::new(Vec::new(), Compression::default());
    m_enc
        .write_all(br#"{"mcpServers":{"x":{"command":"npx"}}}"#)
        .unwrap();
    let m_b64 = BASE64_URL_SAFE_NO_PAD.encode(&m_enc.finish().unwrap());
    let m_url = format!("mskills://v1/import?resource=mcp&apps=claude&config={m_b64}");
    let m_req = parse_deeplink_url(&m_url).expect("parse gzipped mcp");
    let m_bytes =
        super::utils::decode_base64_param("config", m_req.config.as_deref().unwrap()).unwrap();
    assert_eq!(
        String::from_utf8(m_bytes).unwrap(),
        r#"{"mcpServers":{"x":{"command":"npx"}}}"#
    );
}
