//! Omnie Project's own local records (ADR-0009 W2b): budget edits, phases, the crew plan, commitments and the monthly
//! closes.
//!
//! The rules (what is valid, how a change is set or removed, the numbers, the limits, the JSON shapes) live here once,
//! for the desktop app and for the web build's WebAssembly core. Neither the files nor the clock do: the desktop keeps
//! each as a file beside its settings (mode 0600, bounded read, written whole or not at all, a lock per file), the web
//! build keeps it in OPFS, and both pass the time in as seconds since 1970.
//!
//! This is its own crate, not part of `omnie-files`, because these are Omnie's own records, not source data read from
//! the person's files (ADR-0008 decision 5), and because the crates that reach an AI provider, e-conomic or Omnie
//! Connect must not be able to name them: none of them depends on this one (the desktop's privacy tests hold that).
//! `omnie-core` is the one dependency (the exact `Amount` of an edit). The crate builds for `wasm32-unknown-unknown`.

pub mod budget_edits;
pub mod closes;
pub mod commitments;
pub mod crew;
pub mod phases;
