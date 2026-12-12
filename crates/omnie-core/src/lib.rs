//! Omnie Project's pure core (ADR-0008): exact money, the Omnie Connect API v1 types, and the read
//! model the screens and agents share. No I/O, no clock and no async runtime: whatever has side
//! effects is passed in by the caller.

pub mod amount;
pub mod contract;
pub mod overview;
pub mod pairing;
pub mod project_figures;
pub mod sheets;
pub mod strict;
pub mod time;

pub use amount::{Amount, AmountError};
