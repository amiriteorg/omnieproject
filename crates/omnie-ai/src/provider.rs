//! A model provider as the person configures it: which API it speaks, where it is, which model to ask and
//! where its key is kept. Every setting is checked before anything is built for it, and a provider says
//! whether it runs on this machine or on the internet, which decides what a question may send to it
//! (`crate::policy`).

use reqwest::Url;
use serde::{Deserialize, Serialize};

use crate::keys::KeyRef;

/// The API a provider speaks.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Kind {
    /// Anthropic's Messages API: `POST {base}/v1/messages`. The base is `https://api.anthropic.com`.
    Anthropic,
    /// The Chat Completions API that OpenAI publishes and others serve: `POST {base}/chat/completions`.
    /// The base includes the API version, as each service documents it: `https://api.openai.com/v1`,
    /// `https://api.mistral.ai/v1`, `https://openrouter.ai/api/v1`, `http://localhost:11434/v1` (Ollama),
    /// `http://localhost:1234/v1` (LM Studio).
    OpenaiCompatible,
}

/// Where a provider runs, judged from its host only.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Location {
    /// `127.0.0.1`, `::1` or `localhost`. Connections to `localhost` are pinned to those two addresses,
    /// and never go through a proxy.
    ThisMachine,
    /// Anything else, including other addresses on the local network: they are another machine.
    Internet,
}

/// A provider's name in the app's settings and in the organization's consent: 1 to 64 of `a–z 0–9 -`,
/// starting with a letter or digit.
#[derive(Clone, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(try_from = "String", into = "String")]
pub struct ProviderId(String);

impl ProviderId {
    pub fn parse(text: &str) -> Result<ProviderId, ConfigError> {
        let mut bytes = text.bytes();
        let first_ok = matches!(bytes.next(), Some(b) if b.is_ascii_lowercase() || b.is_ascii_digit());
        if first_ok && text.len() <= 64 && bytes.all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-') {
            Ok(ProviderId(text.to_owned()))
        } else {
            Err(ConfigError::Id)
        }
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }
}

impl std::fmt::Debug for ProviderId {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "ProviderId({})", self.0)
    }
}

impl TryFrom<String> for ProviderId {
    type Error = ConfigError;
    fn try_from(text: String) -> Result<Self, ConfigError> {
        ProviderId::parse(&text)
    }
}

impl From<ProviderId> for String {
    fn from(id: ProviderId) -> String {
        id.0
    }
}

/// Which setting is wrong. Never its value.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, thiserror::Error)]
#[serde(rename_all = "kebab-case")]
pub enum ConfigError {
    #[error("the provider ID must be 1 to 64 of a-z, 0-9 and -")]
    Id,
    #[error("the base URL must be http or https, with a host and no user, query or fragment")]
    BaseUrl,
    /// Plain http goes to this machine only: anything sent to the internet is encrypted.
    #[error("plain http is allowed to this machine only")]
    InsecureUrl,
    #[error("the model must be 1 to 200 characters without control characters")]
    Model,
    /// A provider's key reference names its own entry and no other provider's: a key never goes to another
    /// provider's URL.
    #[error("the key reference must be the provider's own")]
    Key,
}

/// The settings as the app stores them.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderConfig {
    pub id: String,
    pub kind: Kind,
    pub base_url: String,
    pub model: String,
    /// Where the key is kept, if the provider takes one: always `KeyRef::for_provider(id)`. A local Ollama or
    /// LM Studio usually takes none.
    pub key: Option<KeyRef>,
}

/// A provider whose settings have been checked. Only this is ever asked anything.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Provider {
    id: ProviderId,
    kind: Kind,
    base_url: String,
    model: String,
    key: Option<KeyRef>,
    location: Location,
}

/// Checks a base URL and returns it normalized, without a trailing slash, and where it is.
pub(crate) fn base_url(text: &str) -> Result<(String, Location), ConfigError> {
    let url = Url::parse(text.trim()).map_err(|_| ConfigError::BaseUrl)?;
    let https = match url.scheme() {
        "https" => true,
        "http" => false,
        _ => return Err(ConfigError::BaseUrl),
    };
    if !url.username().is_empty() || url.password().is_some() || url.query().is_some() || url.fragment().is_some() {
        return Err(ConfigError::BaseUrl);
    }
    let location = match url.host_str() {
        None | Some("") => return Err(ConfigError::BaseUrl),
        Some("127.0.0.1" | "[::1]" | "localhost") => Location::ThisMachine,
        Some(_) => Location::Internet,
    };
    if !https && location == Location::Internet {
        return Err(ConfigError::InsecureUrl);
    }
    Ok((url.as_str().trim_end_matches('/').to_owned(), location))
}

impl Provider {
    pub fn new(config: ProviderConfig) -> Result<Provider, ConfigError> {
        let id = ProviderId::parse(&config.id)?;
        let (base_url, location) = base_url(&config.base_url)?;
        let model_ok = (1..=200).contains(&config.model.chars().count()) && !config.model.chars().any(char::is_control);
        if !model_ok {
            return Err(ConfigError::Model);
        }
        if config.key.as_ref().is_some_and(|key| *key != KeyRef::for_provider(&id)) {
            return Err(ConfigError::Key);
        }
        Ok(Provider {
            id,
            kind: config.kind,
            base_url,
            model: config.model,
            key: config.key,
            location,
        })
    }

    pub fn id(&self) -> &ProviderId {
        &self.id
    }

    pub fn kind(&self) -> Kind {
        self.kind
    }

    /// Normalized: no trailing slash, lower-case host. The organization's consent names this exact value.
    pub fn base_url(&self) -> &str {
        &self.base_url
    }

    pub fn model(&self) -> &str {
        &self.model
    }

    pub fn key(&self) -> Option<&KeyRef> {
        self.key.as_ref()
    }

    pub fn location(&self) -> Location {
        self.location
    }

    /// The one URL a question to this provider is sent to.
    pub fn endpoint(&self) -> String {
        match self.kind {
            Kind::Anthropic => format!("{}/v1/messages", self.base_url),
            Kind::OpenaiCompatible => format!("{}/chat/completions", self.base_url),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn this_machine_is_the_loopback_host_and_nothing_else() {
        for local in [
            "http://127.0.0.1:11434/v1",
            "http://localhost:1234/v1",
            "http://LOCALHOST:1234/v1/",
            "http://[::1]:8080",
            "https://localhost",
        ] {
            assert_eq!(base_url(local).map(|(_, l)| l), Ok(Location::ThisMachine), "{local}");
        }
        for internet in [
            "https://api.anthropic.com",
            "https://api.openai.com/v1",
            "https://192.168.1.20/v1",
            "https://localhost.example.com",
            "https://127.0.0.1.nip.io",
            "https://localhost./v1",
            "https://127.0.0.2",
        ] {
            assert_eq!(base_url(internet).map(|(_, l)| l), Ok(Location::Internet), "{internet}");
        }
    }

    #[test]
    fn only_https_goes_to_the_internet() {
        assert_eq!(base_url("http://api.openai.com/v1"), Err(ConfigError::InsecureUrl));
        assert_eq!(base_url("http://192.168.1.20:11434/v1"), Err(ConfigError::InsecureUrl));
        assert_eq!(base_url("http://127.0.0.2:11434"), Err(ConfigError::InsecureUrl));
        assert_eq!(base_url("http://localhost./v1"), Err(ConfigError::InsecureUrl));
    }

    #[test]
    fn a_base_url_has_no_user_query_fragment_or_other_scheme() {
        for bad in [
            "https://user:pw@api.anthropic.com",
            "https://user@api.anthropic.com",
            "https://api.anthropic.com?x=1",
            "https://api.anthropic.com#x",
            "ftp://api.anthropic.com",
            "file:///etc/passwd",
            "api.anthropic.com",
            "",
            "https://",
        ] {
            assert_eq!(base_url(bad).err(), Some(ConfigError::BaseUrl), "{bad}");
        }
    }

    #[test]
    fn base_urls_are_normalized_so_consent_compares_like_with_like() {
        assert_eq!(
            base_url("https://API.Anthropic.com:443/").unwrap().0,
            "https://api.anthropic.com"
        );
        assert_eq!(
            base_url("  http://localhost:11434/v1/ ").unwrap().0,
            "http://localhost:11434/v1"
        );
    }

    #[test]
    fn the_endpoint_follows_the_kind() {
        let make = |kind, base: &str| {
            Provider::new(ProviderConfig {
                id: "p".into(),
                kind,
                base_url: base.into(),
                model: "m".into(),
                key: None,
            })
            .unwrap()
        };
        assert_eq!(
            make(Kind::Anthropic, "https://api.anthropic.com/").endpoint(),
            "https://api.anthropic.com/v1/messages"
        );
        assert_eq!(
            make(Kind::OpenaiCompatible, "http://localhost:11434/v1").endpoint(),
            "http://localhost:11434/v1/chat/completions"
        );
    }

    #[test]
    fn ids_and_models_are_checked() {
        assert!(ProviderId::parse("ollama-local").is_ok());
        for bad in ["", "-x", "Ollama", "a b", "mcp/x", &"a".repeat(65)] {
            assert_eq!(ProviderId::parse(bad), Err(ConfigError::Id), "{bad}");
        }
        let config = |model: &str| ProviderConfig {
            id: "p".into(),
            kind: Kind::OpenaiCompatible,
            base_url: "http://localhost:11434/v1".into(),
            model: model.into(),
            key: None,
        };
        assert!(Provider::new(config("llama3.2:latest")).is_ok());
        assert_eq!(Provider::new(config("")).err(), Some(ConfigError::Model));
        assert_eq!(Provider::new(config("a\nb")).err(), Some(ConfigError::Model));
        assert_eq!(Provider::new(config(&"m".repeat(201))).err(), Some(ConfigError::Model));
    }

    #[test]
    fn a_provider_can_use_its_own_key_only() {
        let config = |id: &str, key_of: &str| ProviderConfig {
            id: id.into(),
            kind: Kind::Anthropic,
            base_url: "https://api.example.com".into(),
            model: "m".into(),
            key: Some(KeyRef::for_provider(&ProviderId::parse(key_of).unwrap())),
        };
        assert!(Provider::new(config("example", "example")).is_ok());
        assert_eq!(
            Provider::new(config("example", "anthropic")).err(),
            Some(ConfigError::Key)
        );
    }
}
