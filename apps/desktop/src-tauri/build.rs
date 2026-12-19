// A build script reports its failure on stderr: that is where Cargo shows it.
#![allow(clippy::print_stderr)]

// The app's own commands are listed here so each needs a permission (capabilities/default.json): the
// webview can call nothing it isn't granted.
fn main() {
    tauri_build::try_build(
        tauri_build::Attributes::new().app_manifest(tauri_build::AppManifest::new().commands(&[
            "portfolio",
            "pair",
            "unpair",
            "settings",
            "choose_budget_folder",
            "view_workbook",
            "ai_settings",
            "ai_save_provider",
            "ai_remove_provider",
            "ai_set_key",
            "ai_set_consent",
            "ai_prepare",
            "ai_send",
            "connect_economic",
            "connect_setup",
            "connect_setup_check",
            "connect_economic_status",
            "save_export",
            "save_workbook",
            "crew",
            "crew_save",
            "budget_edits",
            "budget_edit_set",
            "budget_edit_remove",
            "phases",
            "phase_set",
            "phase_remove",
            "commitments",
            "commitments_save",
            "closes",
            "closes_save",
            "closes_key_id",
            "closes_fingerprint",
            "economic_project",
            "update_check",
            "update_install",
            "restart",
        ])),
    )
    .unwrap_or_else(|error| {
        eprintln!("{error:#}");
        std::process::exit(1);
    });
}
