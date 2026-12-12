//! What a question sends, built once and shown before it is sent.
//!
//! [`prepare`] checks consent, builds the context the policy allows and writes the request body. The result,
//! an [`Outgoing`], holds the exact bytes and the one URL they go to. It can't be made any other way or
//! changed afterwards, and [`crate::Sender::send`] sends nothing else.

use serde::Serialize;

use omnie_core::contract::Currency;
use omnie_core::overview::ProjectRow;

use crate::error::{AiError, AiErrorCode};
use crate::policy::{self, Audience, Consents, Context};
use crate::provider::{Kind, Location, Provider};

/// The instructions every question carries. Read by the model, not by the person; the app shows them in
/// the preview as part of what is sent.
pub const SYSTEM_PROMPT: &str = "\
You answer questions about a contractor's projects for Omnie Project, a project financial controlling tool.

Rules:
1. Answer only from the figures in <figures>. Don't use other knowledge about these projects, and never \
invent, estimate or guess a figure.
2. Each figure has a state. \"known\" has an exact amount and its source: \"budgetark\" (the project's \
budget workbook), \"economic\" (the accounting system) or \"calculated\" (worked out by Omnie Project from \
two other figures). \"missing\" has the reason it is missing. \"withheld\" has the reason it was not sent to \
you. When a figure you need is missing or withheld, say so and give the reason. Never treat it as zero.
3. When \"economic\" is {\"withheld\": \"economic-terms\"}, the figures and statuses are the projects' \
Budgetarks alone, and a Budgetark's cost to date may be behind the accounts: what e-conomic has recorded (its \
figures, its projects, which of them are paired) was not sent to you, because e-conomic's terms don't yet \
allow it. When a question needs e-conomic, say that, and never guess what e-conomic has.
4. Never approve, reject, decide or commit anything, and don't tell the person what to approve or decide. \
People make those decisions in Omnie Project. You may say what the figures show.
5. Amounts are exact decimal strings in the given currency, excluding VAT. Quote them as given. If you add \
up or compare figures, say that the result is your own calculation, not a figure from Omnie Project.
6. Name the projects and the figures your answer uses.
7. Answer in the language of the question: Danish if the question is in Danish, otherwise English.";

/// The longest question accepted, in characters.
pub const MAX_QUESTION_CHARS: usize = 2000;
/// The largest request body built. A portfolio that doesn't fit is refused here rather than sent.
pub const MAX_REQUEST_BYTES: usize = 2 * 1024 * 1024;
/// The answer's length limit sent to Anthropic, in tokens. The Chat Completions request sends none: its
/// `max_tokens` is deprecated at OpenAI and its successor isn't served everywhere; the response size cap
/// bounds it instead.
pub const ANTHROPIC_MAX_TOKENS: u32 = 8192;

/// A question as the person typed it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Question(String);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, thiserror::Error)]
#[serde(rename_all = "kebab-case")]
pub enum QuestionError {
    #[error("the question is empty")]
    Empty,
    #[error("the question is too long")]
    TooLong,
    #[error("the question holds control characters")]
    ControlCharacters,
}

impl Question {
    /// Trimmed; 1 to [`MAX_QUESTION_CHARS`] characters; line breaks and tabs are the only control characters.
    pub fn parse(text: &str) -> Result<Question, QuestionError> {
        let text = text.trim();
        if text.is_empty() {
            Err(QuestionError::Empty)
        } else if text.chars().count() > MAX_QUESTION_CHARS {
            Err(QuestionError::TooLong)
        } else if text.chars().any(|c| c.is_control() && c != '\n' && c != '\t') {
            Err(QuestionError::ControlCharacters)
        } else {
            Ok(Question(text.to_owned()))
        }
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }
}

#[derive(Serialize)]
struct Message<'a> {
    role: &'static str,
    content: &'a str,
}

/// Anthropic Messages API, non-streaming. No sampling parameters: API version 2026-10-21 refuses them.
#[derive(Serialize)]
struct AnthropicRequest<'a> {
    model: &'a str,
    max_tokens: u32,
    system: &'static str,
    messages: [Message<'a>; 1],
}

/// OpenAI Chat Completions, non-streaming.
#[derive(Serialize)]
struct ChatCompletionsRequest<'a> {
    model: &'a str,
    messages: [Message<'a>; 2],
    stream: bool,
}

/// A question ready to send, and exactly what sending it means.
#[derive(Debug, Clone)]
pub struct Outgoing {
    provider: Provider,
    destination: String,
    context: Context,
    question: Question,
    body: String,
}

impl Outgoing {
    pub fn provider(&self) -> &Provider {
        &self.provider
    }

    /// The one URL the body is posted to.
    pub fn destination(&self) -> &str {
        &self.destination
    }

    pub fn location(&self) -> Location {
        self.provider.location()
    }

    /// The figures included, as the policy allowed them.
    pub fn context(&self) -> &Context {
        &self.context
    }

    pub fn question(&self) -> &Question {
        &self.question
    }

    /// The exact request body, byte for byte.
    pub fn body(&self) -> &str {
        &self.body
    }

    /// The headers sent besides the key's. The key's header is named in [`Outgoing::key_header`]; its value
    /// comes from the keychain when the request is sent, and is never part of this value.
    pub fn headers(&self) -> &'static [(&'static str, &'static str)] {
        match self.provider.kind() {
            Kind::Anthropic => &[
                ("content-type", "application/json"),
                ("accept", "application/json"),
                ("anthropic-version", crate::send::ANTHROPIC_VERSION),
            ],
            Kind::OpenaiCompatible => &[("content-type", "application/json"), ("accept", "application/json")],
        }
    }

    /// The header the key goes in, if the provider has a key.
    pub fn key_header(&self) -> Option<&'static str> {
        self.provider.key().map(|_| match self.provider.kind() {
            Kind::Anthropic => "x-api-key",
            Kind::OpenaiCompatible => "authorization",
        })
    }
}

/// For the app's preview. There is deliberately no `Deserialize`: an `Outgoing` comes from [`prepare`] only.
impl Serialize for Outgoing {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        #[derive(Serialize)]
        #[serde(rename_all = "camelCase")]
        struct Preview<'a> {
            provider: &'a str,
            model: &'a str,
            location: Location,
            destination: &'a str,
            headers: Vec<&'static str>,
            key_header: Option<&'static str>,
            system_prompt: &'static str,
            context: &'a Context,
            question: &'a str,
            body: &'a str,
        }
        Preview {
            provider: self.provider.id().as_str(),
            model: self.provider.model(),
            location: self.location(),
            destination: &self.destination,
            headers: self.headers().iter().map(|(name, _)| *name).collect(),
            key_header: self.key_header(),
            system_prompt: SYSTEM_PROMPT,
            context: &self.context,
            question: self.question.as_str(),
            body: &self.body,
        }
        .serialize(serializer)
    }
}

fn user_message(context: &Context, question: &Question) -> Result<String, AiError> {
    let figures = serde_json::to_string_pretty(context).map_err(|_| AiError::new(AiErrorCode::Rejected))?;
    Ok(format!(
        "<figures>\n{figures}\n</figures>\n\n<question>\n{}\n</question>",
        question.as_str()
    ))
}

/// Builds what a question to `provider` sends, or refuses before building anything.
///
/// - A provider on the internet without the organization's consent: `refused-by-policy`.
/// - A body larger than [`MAX_REQUEST_BYTES`]: `rejected`.
pub fn prepare(
    provider: &Provider,
    consents: &Consents,
    question: &Question,
    currency: Currency,
    rows: &[ProjectRow],
) -> Result<Outgoing, AiError> {
    if provider.location() == Location::Internet && !consents.covers(provider) {
        return Err(AiError::new(AiErrorCode::RefusedByPolicy));
    }
    let context = policy::context(currency, rows, Audience::from(provider.location()));
    let user = user_message(&context, question)?;
    let body = match provider.kind() {
        Kind::Anthropic => serde_json::to_string(&AnthropicRequest {
            model: provider.model(),
            max_tokens: ANTHROPIC_MAX_TOKENS,
            system: SYSTEM_PROMPT,
            messages: [Message {
                role: "user",
                content: &user,
            }],
        }),
        Kind::OpenaiCompatible => serde_json::to_string(&ChatCompletionsRequest {
            model: provider.model(),
            messages: [
                Message {
                    role: "system",
                    content: SYSTEM_PROMPT,
                },
                Message {
                    role: "user",
                    content: &user,
                },
            ],
            stream: false,
        }),
    }
    .map_err(|_| AiError::new(AiErrorCode::Rejected))?;
    if body.len() > MAX_REQUEST_BYTES {
        return Err(AiError::new(AiErrorCode::Rejected));
    }
    Ok(Outgoing {
        provider: provider.clone(),
        destination: provider.endpoint(),
        context,
        question: question.clone(),
        body,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn questions_are_checked() {
        assert_eq!(
            Question::parse("  Hvilke projekter er over budget?\n")
                .unwrap()
                .as_str(),
            "Hvilke projekter er over budget?"
        );
        assert_eq!(Question::parse(" \n "), Err(QuestionError::Empty));
        assert_eq!(
            Question::parse(&"x".repeat(MAX_QUESTION_CHARS + 1)),
            Err(QuestionError::TooLong)
        );
        assert!(Question::parse(&"æ".repeat(MAX_QUESTION_CHARS)).is_ok());
        assert_eq!(Question::parse("a\u{0}b"), Err(QuestionError::ControlCharacters));
        assert!(Question::parse("line one\nline two\twith a tab").is_ok());
    }

    #[test]
    fn the_system_prompt_says_what_adr_0008_requires() {
        for rule in [
            "Answer only from the figures",
            "Never treat it as zero",
            "withheld",
            "Never approve, reject, decide or commit anything",
            "Danish if the question is in Danish, otherwise English",
        ] {
            assert!(SYSTEM_PROMPT.contains(rule), "{rule}");
        }
    }
}
