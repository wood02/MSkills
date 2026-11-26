use std::sync::Arc;

use base64::prelude::*;
use mskills_lib::{
    import_mcp_from_deeplink, import_prompt_from_deeplink, parse_supported_deeplink_url, AppState,
    Database,
};

#[path = "support.rs"]
mod support;
use support::{ensure_test_home, reset_test_fs, test_mutex};

#[test]
fn deeplink_rejects_removed_provider_resource() {
    let url = "mskills://v1/import?resource=provider&app=claude&name=DeepLink%20Claude&homepage=https%3A%2F%2Fexample.com&endpoint=https%3A%2F%2Fapi.example.com%2Fv1&apiKey=sk-test-claude-key";
    let err = parse_supported_deeplink_url(url).expect_err("provider deeplink must be rejected");
    assert!(
        err.to_string().contains("not supported"),
        "unexpected error: {err}"
    );
}

#[test]
fn deeplink_import_prompt_and_mcp_persist_to_db() {
    let _guard = test_mutex().lock().expect("acquire test mutex");
    reset_test_fs();
    let _home = ensure_test_home();

    let db = Arc::new(Database::memory().expect("create memory db"));
    let state = AppState::new(db.clone());

    let encoded_prompt = BASE64_STANDARD.encode("# Hello Prompt\n");
    let prompt_url = format!(
        "mskills://v1/import?resource=prompt&app=claude&name=Test%20Prompt&content={encoded_prompt}"
    );
    let prompt_req = parse_supported_deeplink_url(&prompt_url).expect("parse prompt deeplink");
    let prompt_id =
        import_prompt_from_deeplink(&state, prompt_req).expect("import prompt from deeplink");
    let prompts = db.get_prompts("claude").expect("load prompts");
    assert!(prompts.contains_key(&prompt_id));

    let mcp_cfg = BASE64_STANDARD.encode(r#"{"mcpServers":{"demo":{"command":"echo"}}}"#);
    let mcp_url = format!(
        "mskills://v1/import?resource=mcp&apps=claude,antigravity,mcode,dsh&config={mcp_cfg}&configFormat=json"
    );
    let mcp_req = parse_supported_deeplink_url(&mcp_url).expect("parse mcp deeplink");
    let mcp_res = import_mcp_from_deeplink(&state, mcp_req).expect("import mcp from deeplink");
    assert_eq!(mcp_res.imported_count, 1);
    let servers = db.get_all_mcp_servers().expect("load mcp servers");
    let demo = servers.get("demo").expect("demo server saved");
    assert!(demo.apps.claude);
    assert!(demo.apps.antigravity);
    assert!(demo.apps.mcode);
    assert!(demo.apps.dsh);

    let agy_prompt_url = format!(
        "mskills://v1/import?resource=prompt&app=antigravity&name=Agy%20Prompt&content={encoded_prompt}"
    );
    let agy_req = parse_supported_deeplink_url(&agy_prompt_url).expect("parse agy prompt deeplink");
    let agy_prompt_id =
        import_prompt_from_deeplink(&state, agy_req).expect("import agy prompt from deeplink");
    let agy_prompts = db.get_prompts("antigravity").expect("load agy prompts");
    assert!(agy_prompts.contains_key(&agy_prompt_id));
}
