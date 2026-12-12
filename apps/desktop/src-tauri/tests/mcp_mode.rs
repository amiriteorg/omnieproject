//! Omnie's MCP server as an agent host (T3 Code, Invincible, Claude Code) runs it: the app's own binary with
//! `--mcp`, spoken to in JSON-RPC over stdio, with the settings a person saved in the app.
#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic, clippy::indexing_slicing)]

use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use serde_json::{Value, json};

/// A home folder of its own, with the app's settings in it, where `dirs` looks for them.
fn home(consent: bool) -> PathBuf {
    let home = std::env::temp_dir().join(format!("omnie-mcp-test-{}-{consent}", std::process::id()));
    let _ = std::fs::remove_dir_all(&home);
    let config = if cfg!(target_os = "macos") {
        home.join("Library/Application Support")
    } else {
        home.join(".config")
    };
    let folder = home.join("Budgetark");
    std::fs::create_dir_all(&folder).unwrap();
    std::fs::create_dir_all(config.join("dk.omnie.project")).unwrap();
    let consents = if consent {
        json!([{ "recipient": "mcp" }])
    } else {
        json!([])
    };
    let settings = json!({
        "connectDir": home.join(".config/omnieproject"),
        "budgetFolder": folder,
        "ai": { "providers": [], "consents": consents }
    });
    std::fs::write(config.join("dk.omnie.project/settings.json"), settings.to_string()).unwrap();
    home
}

fn session(home: &Path, requests: &[Value]) -> Vec<Value> {
    let mut child = Command::new(env!("CARGO_BIN_EXE_omnie-desktop"))
        .arg("--mcp")
        .env("HOME", home)
        .env("XDG_CONFIG_HOME", home.join(".config"))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .unwrap();
    let mut stdin = child.stdin.take().unwrap();
    let mut out = BufReader::new(child.stdout.take().unwrap());
    let mut answers = Vec::new();
    for request in requests {
        writeln!(stdin, "{request}").unwrap();
        stdin.flush().unwrap();
        if request.get("id").is_some() {
            let mut line = String::new();
            out.read_line(&mut line).unwrap();
            answers.push(serde_json::from_str(&line).unwrap());
        }
    }
    drop(stdin);
    let _ = child.wait();
    answers
}

fn requests() -> Vec<Value> {
    vec![
        json!({"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"t3code-test","version":"0"}}}),
        json!({"jsonrpc":"2.0","method":"notifications/initialized"}),
        json!({"jsonrpc":"2.0","id":2,"method":"tools/list"}),
        json!({"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"list_projects","arguments":{}}}),
    ]
}

#[test]
fn an_agent_host_can_start_it_and_list_its_tools() {
    let home = home(true);
    let answers = session(&home, &requests());
    assert_eq!(answers[0]["id"], 1);
    assert!(answers[0]["result"]["serverInfo"].is_object(), "{}", answers[0]);
    let tools: Vec<&str> = answers[1]["result"]["tools"]
        .as_array()
        .unwrap()
        .iter()
        .map(|t| t["name"].as_str().unwrap())
        .collect();
    assert!(
        tools.contains(&"list_projects") && tools.contains(&"get_project"),
        "{tools:?}"
    );
    // With consent and an empty folder: an answer, and no project in it.
    let call = &answers[2]["result"];
    assert_ne!(call["isError"], true, "{call}");
    std::fs::remove_dir_all(&home).unwrap();
}

#[test]
fn without_the_organizations_consent_it_serves_nothing() {
    let home = home(false);
    let answers = session(&home, &requests());
    let call = answers[2].to_string();
    assert!(call.contains("refused-by-policy"), "{call}");
    std::fs::remove_dir_all(&home).unwrap();
}
