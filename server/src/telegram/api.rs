//! A small client for the Telegram Bot API (https://core.telegram.org/bots/api).
//!
//! The bot token is part of every request URL, so errors are always reported
//! without the URL and the token never reaches the logs.

use std::time::Duration;

use serde::{de::DeserializeOwned, Deserialize};
use serde_json::{json, Value};

pub struct Bot {
    http: reqwest::Client,
    /// `https://api.telegram.org/bot<token>/`; never logged.
    base: String,
    /// `https://api.telegram.org/file/bot<token>/`; never logged.
    file_base: String,
}

#[derive(Debug, thiserror::Error)]
pub enum TgError {
    /// The user blocked the bot or deleted their account (HTTP 403).
    #[error("the user blocked the bot")]
    Blocked,
    /// Flood control: wait this many seconds before calling again.
    #[error("rate limited for {0}s")]
    RetryAfter(u64),
    #[error("telegram error {code}: {description}")]
    Api { code: i64, description: String },
    #[error("network error: {0}")]
    Network(String),
}

#[derive(Deserialize)]
struct Envelope<T> {
    ok: bool,
    result: Option<T>,
    error_code: Option<i64>,
    description: Option<String>,
    parameters: Option<ResponseParameters>,
}

#[derive(Deserialize)]
struct ResponseParameters {
    retry_after: Option<u64>,
}

impl Bot {
    pub fn new(api_base: &str, token: &str) -> anyhow::Result<Self> {
        let http = reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(10))
            .timeout(Duration::from_secs(20))
            .build()?;
        Ok(Self {
            http,
            base: format!("{api_base}/bot{token}/"),
            file_base: format!("{api_base}/file/bot{token}/"),
        })
    }

    async fn call<T: DeserializeOwned>(
        &self,
        method: &str,
        body: &Value,
        timeout: Duration,
    ) -> Result<T, TgError> {
        let res = self
            .http
            .post(format!("{}{method}", self.base))
            .timeout(timeout)
            .json(body)
            .send()
            .await
            .map_err(|e| TgError::Network(e.without_url().to_string()))?;
        let status = res.status().as_u16();
        let env: Envelope<T> = res
            .json()
            .await
            .map_err(|e| TgError::Network(e.without_url().to_string()))?;
        if env.ok {
            if let Some(result) = env.result {
                return Ok(result);
            }
        }
        let code = env.error_code.unwrap_or(status as i64);
        if code == 403 {
            return Err(TgError::Blocked);
        }
        if let Some(secs) = env.parameters.and_then(|p| p.retry_after) {
            return Err(TgError::RetryAfter(secs));
        }
        Err(TgError::Api {
            code,
            description: env.description.unwrap_or_default(),
        })
    }

    fn default_timeout() -> Duration {
        Duration::from_secs(20)
    }

    /// Long-polls for new updates (waits up to `wait_secs` for one to arrive).
    pub async fn get_updates(&self, offset: i64, wait_secs: u64) -> Result<Vec<Update>, TgError> {
        self.call(
            "getUpdates",
            &json!({
                "offset": offset,
                "timeout": wait_secs,
                "allowed_updates": ["message", "callback_query", "my_chat_member"],
            }),
            Duration::from_secs(wait_secs + 15),
        )
        .await
    }

    /// getUpdates does not work while a webhook is set.
    pub async fn delete_webhook(&self) -> Result<bool, TgError> {
        self.call("deleteWebhook", &json!({}), Self::default_timeout())
            .await
    }

    pub async fn get_me(&self) -> Result<User, TgError> {
        self.call("getMe", &json!({}), Self::default_timeout()).await
    }

    /// Sends an HTML-formatted message, with optional inline buttons.
    pub async fn send_message(
        &self,
        chat_id: i64,
        html: &str,
        keyboard: Option<Value>,
    ) -> Result<Message, TgError> {
        let mut body = json!({
            "chat_id": chat_id,
            "text": html,
            "parse_mode": "HTML",
            "link_preview_options": { "is_disabled": true },
        });
        if let Some(k) = keyboard {
            body["reply_markup"] = json!({ "inline_keyboard": k });
        }
        self.call("sendMessage", &body, Self::default_timeout())
            .await
    }

    /// Sends an HTML-formatted message with any reply markup (inline
    /// buttons, a reply keyboard, or a keyboard removal).
    pub async fn send(&self, chat_id: i64, html: &str, markup: Value) -> Result<Message, TgError> {
        let body = json!({
            "chat_id": chat_id,
            "text": html,
            "parse_mode": "HTML",
            "link_preview_options": { "is_disabled": true },
            "reply_markup": markup,
        });
        self.call("sendMessage", &body, Self::default_timeout())
            .await
    }

    /// Sends a file (e.g. the candidate's resume) with an optional caption.
    pub async fn send_document(
        &self,
        chat_id: i64,
        file_name: &str,
        bytes: Vec<u8>,
        caption: &str,
    ) -> Result<Message, TgError> {
        let form = reqwest::multipart::Form::new()
            .text("chat_id", chat_id.to_string())
            .text("caption", caption.to_string())
            .text("parse_mode", "HTML")
            .part(
                "document",
                reqwest::multipart::Part::bytes(bytes).file_name(file_name.to_string()),
            );
        self.upload("sendDocument", form).await
    }

    /// Sends a JPEG picture with an HTML caption and optional inline buttons.
    pub async fn send_photo(
        &self,
        chat_id: i64,
        bytes: Vec<u8>,
        caption: &str,
        keyboard: Option<Value>,
    ) -> Result<Message, TgError> {
        let mut form = reqwest::multipart::Form::new()
            .text("chat_id", chat_id.to_string())
            .text("caption", caption.to_string())
            .text("parse_mode", "HTML")
            .part(
                "photo",
                reqwest::multipart::Part::bytes(bytes).file_name("page.jpg").mime_str("image/jpeg").expect("valid mime"),
            );
        if let Some(k) = keyboard {
            form = form.text("reply_markup", json!({ "inline_keyboard": k }).to_string());
        }
        self.upload("sendPhoto", form).await
    }

    async fn upload(&self, method: &str, form: reqwest::multipart::Form) -> Result<Message, TgError> {
        let res = self
            .http
            .post(format!("{}{method}", self.base))
            .timeout(Duration::from_secs(60))
            .multipart(form)
            .send()
            .await
            .map_err(|e| TgError::Network(e.without_url().to_string()))?;
        let status = res.status().as_u16();
        let env: Envelope<Message> = res
            .json()
            .await
            .map_err(|e| TgError::Network(e.without_url().to_string()))?;
        match env.result {
            Some(m) if env.ok => Ok(m),
            _ if env.error_code.unwrap_or(status as i64) == 403 => Err(TgError::Blocked),
            _ => Err(TgError::Api {
                code: env.error_code.unwrap_or(status as i64),
                description: env.description.unwrap_or_default(),
            }),
        }
    }

    /// Shows "typing…" (or similar) in the chat for a few seconds.
    pub async fn chat_action(&self, chat_id: i64, action: &str) {
        let _ = self
            .call::<bool>(
                "sendChatAction",
                &json!({ "chat_id": chat_id, "action": action }),
                Self::default_timeout(),
            )
            .await;
    }

    /// Downloads a file the user sent, refusing anything over `max_bytes`.
    pub async fn download(&self, file_id: &str, max_bytes: usize) -> Result<Vec<u8>, TgError> {
        let file: File = self
            .call("getFile", &json!({ "file_id": file_id }), Self::default_timeout())
            .await?;
        if file.file_size.is_some_and(|s| s as usize > max_bytes) {
            return Err(TgError::Api {
                code: 413,
                description: "file too large".into(),
            });
        }
        let path = file.file_path.ok_or_else(|| TgError::Api {
            code: 400,
            description: "file is not available for download".into(),
        })?;
        let res = self
            .http
            .get(format!("{}{path}", self.file_base))
            .timeout(Duration::from_secs(60))
            .send()
            .await
            .and_then(|r| r.error_for_status())
            .map_err(|e| TgError::Network(e.without_url().to_string()))?;
        let bytes = res
            .bytes()
            .await
            .map_err(|e| TgError::Network(e.without_url().to_string()))?;
        if bytes.len() > max_bytes {
            return Err(TgError::Api {
                code: 413,
                description: "file too large".into(),
            });
        }
        Ok(bytes.to_vec())
    }

    /// Replaces the inline buttons under a message.
    pub async fn edit_buttons(
        &self,
        chat_id: i64,
        message_id: i64,
        keyboard: Value,
    ) -> Result<Value, TgError> {
        self.call(
            "editMessageReplyMarkup",
            &json!({
                "chat_id": chat_id,
                "message_id": message_id,
                "reply_markup": { "inline_keyboard": keyboard },
            }),
            Self::default_timeout(),
        )
        .await
    }

    /// Ends the loading state of a tapped button, optionally with a short toast.
    pub async fn answer_callback(&self, id: &str, text: Option<&str>) -> Result<bool, TgError> {
        let mut body = json!({ "callback_query_id": id });
        if let Some(t) = text {
            body["text"] = json!(t);
        }
        self.call("answerCallbackQuery", &body, Self::default_timeout())
            .await
    }
}

/* ------------------------------------------------- the fields MATRIX uses */

#[derive(Debug, Deserialize)]
pub struct Update {
    pub update_id: i64,
    pub message: Option<Message>,
    pub callback_query: Option<CallbackQuery>,
    pub my_chat_member: Option<ChatMemberUpdated>,
}

#[derive(Debug, Deserialize)]
pub struct Message {
    pub message_id: i64,
    pub chat: Chat,
    pub from: Option<User>,
    pub text: Option<String>,
    pub contact: Option<Contact>,
    pub document: Option<Document>,
}

#[derive(Debug, Deserialize)]
pub struct Contact {
    pub phone_number: String,
    pub first_name: String,
    pub last_name: Option<String>,
    /// Set when the contact is a Telegram user; equals the sender for their own number.
    pub user_id: Option<i64>,
}

#[derive(Debug, Deserialize)]
pub struct Document {
    pub file_id: String,
    pub file_name: Option<String>,
    pub file_size: Option<i64>,
}

#[derive(Debug, Deserialize)]
struct File {
    file_size: Option<i64>,
    file_path: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct Chat {
    pub id: i64,
    #[serde(rename = "type")]
    pub kind: String,
}

#[derive(Debug, Deserialize)]
pub struct User {
    pub id: i64,
    pub username: Option<String>,
    pub first_name: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct CallbackQuery {
    pub id: String,
    pub from: User,
    pub message: Option<Message>,
    pub data: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct ChatMemberUpdated {
    pub chat: Chat,
    pub new_chat_member: ChatMember,
}

#[derive(Debug, Deserialize)]
pub struct ChatMember {
    pub status: String,
}

/// Escapes text for Telegram's HTML parse mode.
pub fn escape(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
}
