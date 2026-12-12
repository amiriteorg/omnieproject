//! Provider keys, kept in the operating system's keychain (ADR-0008 decision 6), through the keyring project's
//! core API (`keyring-core`) and one store per platform:
//! - macOS: the Keychain;
//! - Windows: the Credential Manager;
//! - Linux: the kernel's keyutils. It is in memory only: after a reboot the key is gone ([`KeyError::NotFound`])
//!   and the app asks for it again. The Secret Service store (GNOME Keyring, KWallet) needs zbus 5, whose
//!   crates are unmaintained (RUSTSEC-2026-0370 to -0372); it can replace keyutils once a store on zbus 6
//!   exists.
//!
//! One entry per provider, under the service [`KEYCHAIN_SERVICE`].
//!
//! A key never appears in `Debug` output, in an error or in a log: [`ApiKey`] prints as `[hidden]`, and
//! the keychain's own errors are reduced to a [`KeyError`] code at once, because some of them carry the
//! stored bytes.

use std::collections::HashMap;
use std::fmt;
use std::sync::{Arc, Mutex};

use keyring_core::api::CredentialStore;

use serde::{Deserialize, Serialize};

use crate::provider::ProviderId;

/// The keychain service every Omnie Project entry is stored under.
pub const KEYCHAIN_SERVICE: &str = "dk.omnie.project";

/// The longest key accepted. Real keys are under 200 characters.
const MAX_KEY_BYTES: usize = 4096;

/// Where a key is kept: the keychain entry's account name under [`KEYCHAIN_SERVICE`]. It names the entry,
/// never holds the key.
#[derive(Debug, Clone, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(try_from = "String", into = "String")]
pub struct KeyRef(String);

const PROVIDER_PREFIX: &str = "ai-provider:";

impl KeyRef {
    /// The entry for a provider's key: `ai-provider:<provider id>`. The prefix keeps provider entries apart
    /// from the app's other entries under the same service, such as the Connect token.
    pub fn for_provider(id: &ProviderId) -> KeyRef {
        KeyRef(format!("{PROVIDER_PREFIX}{}", id.as_str()))
    }

    pub fn account(&self) -> &str {
        &self.0
    }
}

impl TryFrom<String> for KeyRef {
    type Error = KeyError;
    fn try_from(text: String) -> Result<KeyRef, KeyError> {
        match text.strip_prefix(PROVIDER_PREFIX).map(ProviderId::parse) {
            Some(Ok(id)) => Ok(KeyRef::for_provider(&id)),
            _ => Err(KeyError::Invalid),
        }
    }
}

impl From<KeyRef> for String {
    fn from(key: KeyRef) -> String {
        key.0
    }
}

/// A provider's key. It can be sent in a header and nowhere else: it has no `Display`, no `Serialize`,
/// and its `Debug` output is `[hidden]`.
#[derive(Clone, PartialEq, Eq)]
pub struct ApiKey(String);

impl ApiKey {
    /// A key as the person pasted it, without surrounding whitespace. Refused if empty, longer than 4 KB or
    /// not printable ASCII without spaces: anything else can't be a key, and couldn't go in a header.
    pub fn new(text: &str) -> Result<ApiKey, KeyError> {
        let text = text.trim();
        if text.is_empty() || text.len() > MAX_KEY_BYTES || !text.bytes().all(|b| b.is_ascii_graphic()) {
            return Err(KeyError::Invalid);
        }
        Ok(ApiKey(text.to_owned()))
    }

    /// For building the request header only.
    pub(crate) fn expose(&self) -> &str {
        &self.0
    }
}

impl fmt::Debug for ApiKey {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("ApiKey([hidden])")
    }
}

/// Why a key couldn't be read, stored or removed.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, thiserror::Error)]
#[serde(rename_all = "kebab-case")]
pub enum KeyError {
    /// No key is stored for that provider.
    #[error("no key is stored")]
    NotFound,
    /// The keychain is locked, or the person refused access.
    #[error("the keychain refused access")]
    NoAccess,
    /// No keychain is available on this system, or it failed.
    #[error("the keychain is unavailable")]
    Unavailable,
    /// The key, or what the keychain holds for it, isn't a usable key.
    #[error("not a usable key")]
    Invalid,
}

/// Where provider keys are kept. [`Keychain`] in the app; [`MemoryKeyStore`] in tests.
pub trait KeyStore: Send + Sync {
    fn get(&self, key: &KeyRef) -> Result<ApiKey, KeyError>;
    fn set(&self, key: &KeyRef, value: &ApiKey) -> Result<(), KeyError>;
    /// Removing a key that isn't there succeeds.
    fn delete(&self, key: &KeyRef) -> Result<(), KeyError>;
}

/// The operating system's keychain. Its calls block, and on macOS one may wait for the person to allow
/// access: call it off the async runtime's worker threads (the sender does).
pub struct Keychain {
    store: Arc<CredentialStore>,
}

impl fmt::Debug for Keychain {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Keychain").finish_non_exhaustive()
    }
}

#[cfg(target_os = "macos")]
fn platform_store() -> keyring_core::Result<Arc<CredentialStore>> {
    Ok(apple_native_keyring_store::keychain::Store::new()?)
}

#[cfg(target_os = "windows")]
fn platform_store() -> keyring_core::Result<Arc<CredentialStore>> {
    Ok(windows_native_keyring_store::Store::new()?)
}

#[cfg(target_os = "linux")]
fn platform_store() -> keyring_core::Result<Arc<CredentialStore>> {
    Ok(linux_keyutils_keyring_store::Store::new()?)
}

#[cfg(not(any(target_os = "macos", target_os = "windows", target_os = "linux")))]
fn platform_store() -> keyring_core::Result<Arc<CredentialStore>> {
    Err(keyring_core::Error::NoDefaultStore)
}

impl Keychain {
    /// The operating system's keychain on this platform.
    pub fn new() -> Result<Keychain, KeyError> {
        platform_store().map(Keychain::in_store).map_err(|e| keychain_error(&e))
    }

    /// Any `keyring-core` store, such as its mock store in tests.
    pub fn in_store(store: Arc<CredentialStore>) -> Keychain {
        Keychain { store }
    }

    fn entry(&self, key: &KeyRef) -> Result<keyring_core::Entry, KeyError> {
        keyring_core::Entry::new_in_store(&self.store, KEYCHAIN_SERVICE, key.account()).map_err(|e| keychain_error(&e))
    }
}

/// Reduces a keychain error to a code at once. Some variants carry the stored bytes, so the error itself is
/// dropped here and never printed.
pub(crate) fn keychain_error(error: &keyring_core::Error) -> KeyError {
    use keyring_core::Error;
    match error {
        Error::NoEntry => KeyError::NotFound,
        Error::NoStorageAccess(_) => KeyError::NoAccess,
        Error::BadEncoding(_) | Error::BadDataFormat(..) | Error::TooLong(..) => KeyError::Invalid,
        _ => KeyError::Unavailable,
    }
}

impl KeyStore for Keychain {
    fn get(&self, key: &KeyRef) -> Result<ApiKey, KeyError> {
        let secret = self.entry(key)?.get_password().map_err(|e| keychain_error(&e))?;
        ApiKey::new(&secret)
    }

    fn set(&self, key: &KeyRef, value: &ApiKey) -> Result<(), KeyError> {
        self.entry(key)?
            .set_password(value.expose())
            .map_err(|e| keychain_error(&e))
    }

    fn delete(&self, key: &KeyRef) -> Result<(), KeyError> {
        match self.entry(key)?.delete_credential() {
            Ok(()) | Err(keyring_core::Error::NoEntry) => Ok(()),
            Err(e) => Err(keychain_error(&e)),
        }
    }
}

/// Keys held in memory only, for tests and for a session that must not touch the keychain.
#[derive(Debug, Default)]
pub struct MemoryKeyStore {
    keys: Mutex<HashMap<KeyRef, ApiKey>>,
}

impl MemoryKeyStore {
    pub fn new() -> MemoryKeyStore {
        MemoryKeyStore::default()
    }
}

impl KeyStore for MemoryKeyStore {
    fn get(&self, key: &KeyRef) -> Result<ApiKey, KeyError> {
        let keys = self.keys.lock().map_err(|_| KeyError::Unavailable)?;
        keys.get(key).cloned().ok_or(KeyError::NotFound)
    }

    fn set(&self, key: &KeyRef, value: &ApiKey) -> Result<(), KeyError> {
        let mut keys = self.keys.lock().map_err(|_| KeyError::Unavailable)?;
        keys.insert(key.clone(), value.clone());
        Ok(())
    }

    fn delete(&self, key: &KeyRef) -> Result<(), KeyError> {
        let mut keys = self.keys.lock().map_err(|_| KeyError::Unavailable)?;
        keys.remove(key);
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const SECRET: &str = "sk-test-0123456789abcdefghijklmnopqrstuvwxyz";

    fn provider_key(id: &str) -> KeyRef {
        KeyRef::for_provider(&ProviderId::parse(id).unwrap())
    }

    #[test]
    fn a_key_never_shows_in_debug_output() {
        let key = ApiKey::new(SECRET).unwrap();
        assert_eq!(format!("{key:?}"), "ApiKey([hidden])");
        let store = MemoryKeyStore::new();
        store.set(&provider_key("anthropic"), &key).unwrap();
        assert!(!format!("{store:?}").contains(SECRET));
        assert!(!format!("{:?}", store.get(&provider_key("anthropic"))).contains(SECRET));
    }

    #[test]
    fn keys_are_checked_before_they_are_stored() {
        assert_eq!(ApiKey::new(&format!("  {SECRET}\n")).unwrap().expose(), SECRET);
        for bad in [
            "",
            "   ",
            "two words",
            "line\nbreak",
            "tab\there",
            "nøgle",
            &"k".repeat(4097),
        ] {
            assert_eq!(ApiKey::new(bad), Err(KeyError::Invalid), "{bad:?}");
        }
    }

    #[test]
    fn one_entry_per_provider_under_its_own_prefix() {
        let key = provider_key("ollama-local");
        assert_eq!(key.account(), "ai-provider:ollama-local");
        assert_eq!(KeyRef::try_from("ai-provider:ollama-local".to_owned()), Ok(key));
        for bad in [
            "ollama-local",
            "connect-token",
            "ai-provider:",
            "ai-provider:Upper",
            "ai-provider:a/b",
        ] {
            assert_eq!(KeyRef::try_from(bad.to_owned()), Err(KeyError::Invalid), "{bad}");
        }
    }

    #[test]
    fn the_memory_store_sets_gets_and_deletes() {
        let store = MemoryKeyStore::new();
        let key = provider_key("openai");
        assert_eq!(store.get(&key), Err(KeyError::NotFound));
        store.set(&key, &ApiKey::new(SECRET).unwrap()).unwrap();
        assert_eq!(store.get(&key).unwrap().expose(), SECRET);
        store.delete(&key).unwrap();
        store.delete(&key).unwrap();
        assert_eq!(store.get(&key), Err(KeyError::NotFound));
    }

    #[test]
    fn keychain_errors_become_codes_and_drop_what_they_carry() {
        use keyring_core::Error;
        assert_eq!(keychain_error(&Error::NoEntry), KeyError::NotFound);
        assert_eq!(
            keychain_error(&Error::BadEncoding(SECRET.as_bytes().to_vec())),
            KeyError::Invalid
        );
        assert_eq!(keychain_error(&Error::NoDefaultStore), KeyError::Unavailable);
        assert_eq!(
            keychain_error(&Error::Invalid("service".into(), "empty".into())),
            KeyError::Unavailable
        );
    }

    /// The wrapper itself, on keyring-core's in-memory mock store: never the real keychain in a test.
    #[test]
    fn the_keychain_wrapper_sets_gets_and_deletes_under_our_service() {
        let keychain = Keychain::in_store(keyring_core::mock::Store::new().unwrap());
        let key = provider_key("anthropic");
        assert_eq!(keychain.get(&key), Err(KeyError::NotFound));
        keychain.set(&key, &ApiKey::new(SECRET).unwrap()).unwrap();
        assert_eq!(keychain.get(&key).unwrap().expose(), SECRET);
        assert_eq!(keychain.get(&provider_key("openai")), Err(KeyError::NotFound));
        assert!(!format!("{keychain:?}").contains(SECRET));
        keychain.delete(&key).unwrap();
        keychain.delete(&key).unwrap();
        assert_eq!(keychain.get(&key), Err(KeyError::NotFound));
    }
}
