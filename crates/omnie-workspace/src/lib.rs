//! An organization's workspace in the desktop app (ADR-0008): the pairings of Budgetark projects with
//! e-conomic projects, reading e-conomic through Omnie Connect when a person asks, and pairing by number.
//! The same rules as `bun run live` (apps/api/src/workspace/live.ts), so both apps agree.

pub mod links;
pub mod sources;
