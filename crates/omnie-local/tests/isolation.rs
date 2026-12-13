//! The budget edits, phases, the crew plan, the commitments and the monthly closes never reach an AI provider, the MCP server, e-conomic or Omnie Connect
//! (the owner's decisions of 2026-12-07 and the desktop's DESK-067 and DESK-076; ADR-0009 decision 3). The desktop's
//! tests in budget_edits.rs, phases.rs, crew.rs, commitments.rs and closes.rs hold that no source names them but their own modules and the wiring.
//! This holds the other half, structurally: from the workspace's real dependency graph (`cargo metadata`), not from
//! reading manifests, nothing that can send anything depends on the crate that carries their rules, directly or through
//! another crate.
//!
//! A change that adds a dependent, or names the crate in another module, is a change to this test and needs the
//! owner's say.

use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

use serde_json::Value;

/// The workspace packages that may depend on omnie-local, directly or not: the desktop app, which keeps the files, and
/// the WebAssembly core.
const DEPENDENTS: [&str; 2] = ["omnie-desktop", "omnie-wasm"];
/// The packages that send or can send: nothing of theirs may depend on omnie-local, directly or through another package.
const SENDERS: [&str; 5] = [
    "omnie-ai",
    "omnie-connect",
    "omnie-workspace",
    "omnie-files",
    "omnie-core",
];
/// Each desktop module that keeps a record, and the one module of omnie-local it may name. No other desktop module names
/// omnie_local, and none of these names another record's.
const DESKTOP_MODULES: [(&str, &str); 5] = [
    ("budget_edits.rs", "budget_edits"),
    ("phases.rs", "phases"),
    ("crew.rs", "crew"),
    ("commitments.rs", "commitments"),
    ("closes.rs", "closes"),
];

fn root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../..")
}

fn sources(dir: &Path, found: &mut Vec<PathBuf>) {
    // A folder that can't be read finds nothing; the tests' premises (how many were found) catch that.
    let Ok(entries) = fs::read_dir(dir) else { return };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            sources(&path, found);
        } else if path.extension().is_some_and(|e| e == "rs") {
            found.push(path);
        }
    }
}

/// Each workspace package and the workspace packages it depends on (normal, build and dev), from `cargo metadata`. A failure
/// to read the graph is an empty graph, which the tests' premises refuse.
fn graph() -> BTreeMap<String, BTreeSet<String>> {
    let cargo = std::env::var("CARGO").unwrap_or_else(|_| "cargo".to_owned());
    let Ok(out) = Command::new(cargo)
        .args([
            "metadata",
            "--format-version",
            "1",
            "--no-deps",
            "--offline",
            "--manifest-path",
        ])
        .arg(root().join("Cargo.toml"))
        .output()
    else {
        return BTreeMap::new();
    };
    let Ok(metadata) = serde_json::from_slice::<Value>(&out.stdout) else {
        return BTreeMap::new();
    };
    let packages: Vec<&Value> = metadata
        .get("packages")
        .and_then(Value::as_array)
        .map(|a| a.iter().collect())
        .unwrap_or_default();
    let members: BTreeSet<&str> = packages
        .iter()
        .filter_map(|p| p.get("name").and_then(Value::as_str))
        .collect();
    packages
        .iter()
        .filter_map(|p| {
            let name = p.get("name").and_then(Value::as_str)?;
            let deps = p
                .get("dependencies")
                .and_then(Value::as_array)?
                .iter()
                .filter_map(|d| d.get("name").and_then(Value::as_str))
                .filter(|dep| members.contains(dep))
                .map(str::to_owned)
                .collect();
            Some((name.to_owned(), deps))
        })
        .collect()
}

/// Every package that depends on `target`, directly or through others.
fn dependents_of(graph: &BTreeMap<String, BTreeSet<String>>, target: &str) -> BTreeSet<String> {
    let mut found = BTreeSet::new();
    let mut frontier = vec![target.to_owned()];
    while let Some(next) = frontier.pop() {
        for (package, deps) in graph {
            if deps.contains(&next) && found.insert(package.clone()) {
                frontier.push(package.clone());
            }
        }
    }
    found
}

#[test]
fn only_the_desktop_and_the_wasm_core_depend_on_it_directly_or_not() {
    let graph = graph();
    assert!(
        graph.len() >= 8,
        "the premise: the workspace was read ({} packages)",
        graph.len()
    );
    assert!(
        graph.contains_key("omnie-local"),
        "the premise: omnie-local is a package"
    );
    let found = dependents_of(&graph, "omnie-local");
    let expected: BTreeSet<String> = DEPENDENTS.iter().map(|d| (*d).to_owned()).collect();
    assert_eq!(found, expected, "what depends on omnie-local, through any path");
    for sender in SENDERS {
        assert!(graph.contains_key(sender), "the premise: {sender} is a package");
        assert!(!found.contains(sender), "{sender} depends on omnie-local");
    }
    // The method sees a chain: the same walk finds what depends on omnie-core, which is nearly everything.
    assert!(
        dependents_of(&graph, "omnie-core").contains("omnie-ai")
            && dependents_of(&graph, "omnie-core").contains("omnie-files")
    );
}

#[test]
fn each_desktop_module_that_keeps_a_record_names_only_its_own_and_no_other_module_names_the_crate() {
    let src = root().join("apps/desktop/src-tauri/src");
    let mut found = Vec::new();
    sources(&src, &mut found);
    let name_of = |p: &PathBuf| {
        p.file_name()
            .map(|f| f.to_string_lossy().into_owned())
            .unwrap_or_default()
    };
    let record_files: Vec<&str> = DESKTOP_MODULES.iter().map(|(f, _)| *f).collect();
    let others: Vec<&PathBuf> = found
        .iter()
        .filter(|p| !record_files.contains(&name_of(p).as_str()))
        .collect();
    assert!(
        others.len() >= 10,
        "the premise: the modules were found ({})",
        others.len()
    );
    assert!(others.iter().any(|p| p.ends_with("ai.rs")), "the AI module is held");
    assert!(others.iter().any(|p| p.ends_with("mcp.rs")), "the MCP server is held");
    for path in others {
        let text = fs::read_to_string(path).unwrap();
        assert!(!text.contains("omnie_local"), "{} names omnie_local", path.display());
    }
    for (file, own) in DESKTOP_MODULES {
        let text = fs::read_to_string(src.join(file)).unwrap();
        assert!(
            text.contains(&format!("omnie_local::{own}::")),
            "{file} names its own record"
        );
        for (_, other) in DESKTOP_MODULES.iter().filter(|(_, o)| *o != own) {
            assert!(
                !text.contains(&format!("omnie_local::{other}")),
                "{file} names {other}'s record"
            );
        }
        // Not through the crate's root either: a glob or a braced import of several modules would name them all.
        assert!(
            !text.contains("omnie_local::*") && !text.contains("omnie_local::{"),
            "{file} imports from the crate's root"
        );
    }
}
