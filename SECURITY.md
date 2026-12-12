# Security

Omnie Project handles construction companies' financial figures, so security reports are welcome and taken
seriously.

## Reporting a vulnerability

Please report it privately through GitHub's **"Report a vulnerability"** button on this repository's
Security tab (private vulnerability reporting). Do not open a public issue for a security problem.

Say what you found, how to reproduce it, and what an attacker could do with it. We will acknowledge the
report, keep you informed while it is fixed, and credit you if you wish.

## Scope

- The desktop app (`apps/desktop`, its Rust core in `crates/` and `apps/desktop/src-tauri`).
- The web version (`apps/desktop` built for the web) and, as it lands, its sign-in.
- The update feed and installers (`scripts/installers.sh`, `scripts/publish-release.sh`).

Omnie Connect, which reads e-conomic, is a separate service with its own repository.

## How the code is kept safe

- Changes go through pull requests and must pass CI: the tests, `cargo deny` and `bun audit`. Secret,
  static-analysis and dependency scanning (gitleaks, semgrep, osv-scanner) run in the full local gate,
  `./.agents/bin/eng verify --profile full`, before a release.
- Client data never enters this repository. Tests and examples use invented data only.
- The macOS app is signed with a Developer ID and notarized. The Windows installer is not signed yet. Updates are
  signed with Omnie's updater key, which the app checks before anything is installed.
