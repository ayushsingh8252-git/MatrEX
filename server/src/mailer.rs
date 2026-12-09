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
    from: lettre::Address,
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
        Ok(Self { transport, from })
    }

    pub fn build(&self, m: &Outgoing<'_>) -> anyhow::Result<Message> {
        let candidate: lettre::Address = m.candidate_email.trim().parse().context("the candidate's email")?;
        let to: lettre::Address = m.to.trim().parse().context("the company's email")?;
        let sender = Mailbox::new(Some(display_name(m.candidate_name)), self.from.clone());
        let builder = Message::builder()
            .from(sender)
            .reply_to(Mailbox::new(Some(clean(m.candidate_name)), candidate.clone()))
            .cc(Mailbox::new(Some(clean(m.candidate_name)), candidate))
            .to(Mailbox::new(None, to))
            .subject(clean(m.subject));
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

    pub async fn send(&self, m: &Outgoing<'_>) -> anyhow::Result<()> {
        let message = self.build(m)?;
        self.transport.send(message).await.context("the mail server refused the email")?;
        Ok(())
    }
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
        assert!(Mailer::new("smtp://127.0.0.1:2525", "not an address").is_err());
    }
}
