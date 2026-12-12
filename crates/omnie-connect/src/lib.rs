//! Omnie Project's client for the Omnie Connect API v1 (ADR-0008), and the settings it reads.

mod client;
pub mod config;

pub use client::{
    ClientConfigError, Clock, ConnectClient, ConnectError, ConnectErrorCode, ConnectOptions, ConnectResult,
};
