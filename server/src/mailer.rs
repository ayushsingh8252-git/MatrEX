//! Sends an approved application email from MATRIX (SMTP_URL, SMTP_FROM),
//! so the candidate doesn't have to copy it into their own mail app.
//!
//! The message goes from "<candidate> via MATRIX" <SMTP_FROM>, with the
//! candidate in Reply-To and Cc: the company answers the candidate directly,
//! and the candidate keeps a copy of exactly what was sent.

use anyhow::Context;
use lettre::message::{header::ContentType, Attachment, Mailbox, MultiPart, SinglePart};
use lettre::{AsyncSmtpTransport, AsyncTransport, Message, Tokio1Executor};

pub struct Mailer {
    transport: AsyncSmtpTransport<Tokio1Executor>,
    /// The same server without the login, to tell "can't be reached" from
    /// "doesn't accept our login".
    anonymous: AsyncSmtpTransport<Tokio1Executor>,
    has_login: bool,
    /// User name and password, removed from every message shown or logged.
    secrets: Vec<String>,
    from: lettre::Address,
}

/// Why an email didn't go out.
#[derive(Debug, PartialEq)]
pub enum NotSent {
    /// It certainly wasn't sent: the server couldn't be reached, refused the
    /// login or refused the message.
    Refused(String),
    /// The connection broke while sending. It may have gone out.
    Unknown(String),
}

impl std::fmt::Display for NotSent {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            NotSent::Refused(m) => write!(f, "not sent: {m}"),
            NotSent::Unknown(m) => write!(f, "may have been sent: {m}"),
        }
    }
}

/// What a check of the mail server found. Each part is checked on its own:
/// settings being there doesn't mean the server can be reached, and that
/// doesn't mean it accepts the login.
#[derive(Debug, Default, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Diagnosis {
    pub configured: bool,
    /// The server answered, with encryption where the settings ask for it.
    pub connection_valid: bool,
    /// The server accepted the login. None: the settings have none.
    pub authenticated: Option<bool>,
    /// What failed, without credentials.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub problem: Option<String>,
}

/// One application email, as the candidate approved it.
pub struct Outgoing<'a> {
    pub candidate_name: &'a str,
    pub candidate_email: &'a str,
    pub to: &'a str,
    pub subject: &'a str,
    pub body: &'a str,
    /// The resume: file name, content type, bytes.
    pub attachment: Option<(String, String, Vec<u8>)>,
}

impl Mailer {
    /// `url`: smtp://user:pass@host:587?tls=required, smtps://… or, for a
    /// local test sink, smtp://host:port.
    pub fn new(url: &str, from: &str) -> anyhow::Result<Self> {
        let transport = AsyncSmtpTransport::<Tokio1Executor>::from_url(url).context("SMTP_URL")?.build();
        let from = from.trim().parse().context("SMTP_FROM must be an email address")?;
        let mut plain = url::Url::parse(url).map_err(|_| anyhow::anyhow!("SMTP_URL isn't a URL"))?;
        let has_login = !plain.username().is_empty();
        let decoded = |v: &str| url::form_urlencoded::parse(format!("v={}", v.replace('+', "%2B")).as_bytes()).next().map(|(_, v)| v.into_owned());
        let secrets = [Some(plain.username()), plain.password()]
            .into_iter()
            .flatten()
            .flat_map(|v| [Some(v.to_string()), decoded(v)])
            .flatten()
            .filter(|v| v.len() >= 3)
            .collect();
        let _ = plain.set_username("");
        let _ = plain.set_password(None);
        let anonymous = AsyncSmtpTransport::<Tokio1Executor>::from_url(plain.as_str()).context("SMTP_URL")?.build();
        Ok(Self { transport, anonymous, has_login, secrets, from })
    }

    /// An error's causes in one line, without the login.
    fn safe(&self, e: &(dyn std::error::Error + 'static)) -> String {
        let mut parts = vec![e.to_string()];
        let mut cause = e.source();
        while let Some(c) = cause {
            let text = c.to_string();
            if !parts.iter().any(|p| p.contains(&text)) {
                parts.push(text);
            }
            cause = c.source();
        }
        let mut out = parts.join(": ");
        for s in &self.secrets {
            out = out.replace(s.as_str(), "***");
        }
        out.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(300).collect()
    }

    /// Connects, then logs in; sends nothing.
    pub async fn diagnose(&self) -> Diagnosis {
        let mut d = Diagnosis { configured: true, ..Default::default() };
        match within(self.anonymous.test_connection()).await {
            Ok(Ok(true)) => d.connection_valid = true,
            Ok(Ok(false)) => d.problem = Some("The mail server closed the connection.".into()),
            Ok(Err(e)) => d.problem = Some(format!("Connection: {}", self.safe(&e))),
            Err(_) => d.problem = Some("Connection: no answer in 20 seconds.".into()),
        }
        if !d.connection_valid || !self.has_login {
            return d;
        }
        match within(self.transport.test_connection()).await {
            Ok(Ok(ok)) => {
                d.authenticated = Some(ok);
                if !ok {
                    d.problem = Some("The mail server closed the connection after the login.".into());
                }
            }
            Ok(Err(e)) => (d.authenticated, d.problem) = (Some(false), Some(format!("Login: {}", self.safe(&e)))),
            Err(_) => (d.authenticated, d.problem) = (Some(false), Some("Login: no answer in 20 seconds.".into())),
        }
        d
    }

    /// A new Message-ID on the sender's domain, as `<id@domain>`. Kept with the
    /// submission so bounce and delivery reports can be matched to it.
    pub fn new_message_id(&self) -> String {
        format!("<{}@{}>", uuid::Uuid::new_v4(), self.from.domain())
    }

    pub fn build(&self, m: &Outgoing<'_>) -> anyhow::Result<Message> {
        self.build_with_id(m, None)
    }

    pub fn build_with_id(&self, m: &Outgoing<'_>, message_id: Option<&str>) -> anyhow::Result<Message> {
        let candidate: lettre::Address = m.candidate_email.trim().parse().context("the candidate's email")?;
        let to: lettre::Address = m.to.trim().parse().context("the company's email")?;
        let sender = Mailbox::new(Some(display_name(m.candidate_name)), self.from.clone());
        let builder = Message::builder()
            .from(sender)
            .reply_to(Mailbox::new(Some(clean(m.candidate_name)), candidate.clone()))
            .cc(Mailbox::new(Some(clean(m.candidate_name)), candidate))
            .to(Mailbox::new(None, to))
            .subject(clean(m.subject))
            .message_id(message_id.map(str::to_string));
        let text = SinglePart::builder().header(ContentType::TEXT_PLAIN).body(m.body.to_string());
        let message = match &m.attachment {
            Some((name, kind, bytes)) => {
                let kind = ContentType::parse(kind).unwrap_or_else(|_| ContentType::parse("application/octet-stream").unwrap());
                builder.multipart(MultiPart::mixed().singlepart(text).singlepart(Attachment::new(clean(name)).body(bytes.clone(), kind)))?
            }
            None => builder.singlepart(text)?,
        };
        Ok(message)
    }

    /// Sends it once; the reply of the server that took it. The server taking
    /// the message doesn't prove that it arrived.
    pub async fn send(&self, m: &Outgoing<'_>) -> Result<String, NotSent> {
        self.send_with_id(m, None).await
    }

    /// `send`, with the Message-ID given (see `new_message_id`).
    pub async fn send_with_id(&self, m: &Outgoing<'_>, message_id: Option<&str>) -> Result<String, NotSent> {
        let message = self.build_with_id(m, message_id).map_err(|e| NotSent::Refused(format!("{e:#}")))?;
        // Connect and log in first: if that fails, nothing was sent for sure.
        match within(self.transport.test_connection()).await {
            Ok(Ok(true)) => {}
            Ok(Ok(false)) => return Err(NotSent::Refused("the mail server closed the connection".into())),
            Ok(Err(e)) => return Err(NotSent::Refused(self.safe(&e))),
            Err(_) => return Err(NotSent::Refused("the mail server didn't answer".into())),
        }
        match tokio::time::timeout(std::time::Duration::from_secs(90), self.transport.send(message)).await {
            Ok(Ok(r)) => Ok(format!("{} {}", r.code(), r.first_line().unwrap_or_default()).trim().chars().take(200).collect()),
            // the server answered with a refusal
            Ok(Err(e)) if e.is_permanent() || e.is_transient() => Err(NotSent::Refused(self.safe(&e))),
            Ok(Err(e)) => Err(NotSent::Unknown(self.safe(&e))),
            Err(_) => Err(NotSent::Unknown("the mail server didn't answer in 90 seconds".into())),
        }
    }

    /// The operator's test email, with a small attachment like an application.
    /// `code` is what they confirm with once it is in the inbox.
    pub async fn send_test(&self, to: &str, code: &str) -> Result<String, NotSent> {
        let body = format!(
            "This is a test of MATRIX's application email.\n\nIf it reached your inbox (not spam) with test.txt attached, confirm it with this code: {code}\n"
        );
        self.send(&Outgoing {
            candidate_name: "Test",
            candidate_email: to,
            to,
            subject: &format!("MATRIX email test {code}"),
            body: &body,
            attachment: Some(("test.txt".into(), "text/plain".into(), format!("MATRIX email test {code}\n").into_bytes())),
        })
        .await
    }
}

async fn within<T>(f: impl std::future::Future<Output = T>) -> Result<T, tokio::time::error::Elapsed> {
    tokio::time::timeout(std::time::Duration::from_secs(20), f).await
}

/// One line, no control characters, at most 120 characters.
fn clean(s: &str) -> String {
    s.chars().map(|c| if c.is_control() { ' ' } else { c }).collect::<String>().split_whitespace().collect::<Vec<_>>().join(" ").chars().take(120).collect()
}

/// "Asha Patel via MATRIX": the company sees who applied and who sent it.
fn display_name(name: &str) -> String {
    let name = clean(name);
    if name.is_empty() { "A candidate via MATRIX".to_string() } else { format!("{name} via MATRIX") }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn builds_the_application_email() {
        let mailer = Mailer::new("smtp://127.0.0.1:2525", "apply@matrix.example").unwrap();
        let m = Outgoing {
            candidate_name: "Asha\r\nBcc: evil@example.com Patel",
            candidate_email: "asha@example.com",
            to: "careers@company.example",
            subject: "Application\nBcc: x@y.z",
            body: "Hello",
            attachment: Some(("Asha_CV.pdf".into(), "application/pdf".into(), b"%PDF-1.4".to_vec())),
        };
        let raw = String::from_utf8(mailer.build(&m).unwrap().formatted()).unwrap();
        let headers = raw.split("\r\n\r\n").next().unwrap();
        assert!(headers.contains("apply@matrix.example"), "{headers}");
        assert!(headers.contains("Reply-To:") && headers.contains("Cc:") && headers.contains("asha@example.com"), "{headers}");
        assert!(headers.contains("To: careers@company.example"), "{headers}");
        assert!(!headers.lines().any(|l| l.starts_with("Bcc:")), "no injected header: {headers}");
        assert!(raw.contains("Asha_CV.pdf"));
        let id = mailer.new_message_id();
        assert!(id.starts_with('<') && id.ends_with("@matrix.example>"), "{id}");
        let raw = String::from_utf8(mailer.build_with_id(&m, Some(&id)).unwrap().formatted()).unwrap();
        assert!(raw.contains(&format!("Message-ID: {id}")), "the Message-ID we keep is the one sent");
        assert!(Mailer::new("smtp://127.0.0.1:2525", "not an address").is_err());
    }

    /// A mail server for one connection after another: greets, takes or
    /// refuses the login, and answers the message with `data`.
    async fn server(login_ok: bool, data: &'static str) -> u16 {
        use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
        let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = l.local_addr().unwrap().port();
        tokio::spawn(async move {
            while let Ok((s, _)) = l.accept().await {
                tokio::spawn(async move {
                    let (r, mut w) = s.into_split();
                    let mut lines = BufReader::new(r).lines();
                    let _ = w.write_all(b"220 test\r\n").await;
                    let mut in_data = false;
                    while let Ok(Some(line)) = lines.next_line().await {
                        let reply = if in_data {
                            if line != "." {
                                continue;
                            }
                            in_data = false;
                            if data.is_empty() {
                                return; // hangs up without answering
                            }
                            data
                        } else if line.starts_with("EHLO") {
                            "250-test\r\n250 AUTH PLAIN LOGIN"
                        } else if line.starts_with("AUTH") {
                            if login_ok { "235 ok" } else { "535 5.7.8 Wrong login for apply-user" }
                        } else if line == "DATA" {
                            in_data = true;
                            "354 go on"
                        } else if line.starts_with("QUIT") {
                            let _ = w.write_all(b"221 bye\r\n").await;
                            return;
                        } else {
                            "250 ok"
                        };
                        let _ = w.write_all(format!("{reply}\r\n").as_bytes()).await;
                    }
                });
            }
        });
        port
    }

    const URL: &str = "smtp://apply-user:s3cret-pass@127.0.0.1";

    #[tokio::test]
    async fn each_check_is_its_own() {
        let m = |port: u16, login: bool| {
            Mailer::new(&if login { format!("{URL}:{port}") } else { format!("smtp://127.0.0.1:{port}") }, "apply@matrix.example").unwrap()
        };
        let d = m(server(true, "250 queued").await, true).diagnose().await;
        assert!(d.configured && d.connection_valid && d.authenticated == Some(true) && d.problem.is_none(), "{d:?}");
        let d = m(server(false, "250 queued").await, true).diagnose().await;
        assert!(d.connection_valid && d.authenticated == Some(false), "{d:?}");
        let said = serde_json::to_string(&d).unwrap();
        assert!(said.contains("535") && !said.contains("s3cret-pass") && !said.contains("apply-user"), "{said}");
        let d = m(server(true, "250 queued").await, false).diagnose().await;
        assert!(d.connection_valid && d.authenticated.is_none(), "no login in the settings: {d:?}");
        // nothing listens here: configured, and still not working
        let d = m(1, true).diagnose().await;
        assert!(d.configured && !d.connection_valid && d.authenticated.is_none() && d.problem.is_some(), "{d:?}");
    }

    #[tokio::test]
    async fn refused_is_not_the_same_as_unknown() {
        let out = Outgoing { candidate_name: "Asha", candidate_email: "asha@example.com", to: "careers@company.example", subject: "S", body: "B", attachment: None };
        let m = |port: u16| Mailer::new(&format!("{URL}:{port}"), "apply@matrix.example").unwrap();
        assert!(m(server(true, "250 queued as 7").await).send(&out).await.unwrap().starts_with("250"));
        assert!(matches!(m(server(true, "550 no such user").await).send(&out).await, Err(NotSent::Refused(_))));
        assert!(matches!(m(server(false, "250 ok").await).send(&out).await, Err(NotSent::Refused(_))), "a refused login sends nothing");
        assert!(matches!(m(1).send(&out).await, Err(NotSent::Refused(_))));
        assert!(matches!(m(server(true, "").await).send(&out).await, Err(NotSent::Unknown(_))), "cut off after the message: it may have gone out");
    }
}
