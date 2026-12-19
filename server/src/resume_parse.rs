//! Reads the text of an uploaded resume and finds the skills it mentions.
//! Only the skill names are stored; the text itself is kept only when the
//! candidate turns on "keep my resume text" (see `resume_doc`).

use std::{
    io::{Cursor, Read},
    time::Duration,
};

use crate::skills;

pub struct Parsed {
    /// parsed | unsupported | failed
    pub status: &'static str,
    pub skills: Vec<String>,
    /// Kept in memory for profile extraction; never persisted here.
    pub text: Option<String>,
}

const MAX_XML: u64 = 8 * 1024 * 1024;

/// The raw `word/document.xml` of a DOCX (for layout checks).
pub fn docx_xml(bytes: &[u8]) -> anyhow::Result<String> {
    let mut zip = zip::ZipArchive::new(Cursor::new(bytes))?;
    let mut xml = String::new();
    zip.by_name("word/document.xml")?
        .take(MAX_XML) // guard against zip bombs
        .read_to_string(&mut xml)?;
    Ok(xml)
}

pub(crate) fn docx_text(bytes: &[u8]) -> anyhow::Result<String> {
    let xml = docx_xml(bytes)?;
    // List items have no bullet character in the file: give them one.
    let xml = xml
        .split("</w:p>")
        .map(|p| {
            let item = p.contains("<w:numPr>") || p.contains("w:val=\"ListBullet") || p.contains("w:val=\"ListParagraph");
            format!("{}{p}\n", if item { "• " } else { "" })
        })
        .collect::<String>()
        .replace("<w:tab/>", crate::pdf_text::GAP)
        .replace("<w:br/>", "\n");
    let mut out = String::with_capacity(xml.len() / 3);
    let mut in_tag = false;
    for c in xml.chars() {
        match c {
            '<' => in_tag = true,
            '>' => in_tag = false,
            _ if !in_tag => out.push(c),
            _ => {}
        }
    }
    Ok(out
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&apos;", "'"))
}

fn extract_text(bytes: &[u8], content_type: &str) -> anyhow::Result<Option<String>> {
    match content_type {
        // Poppler reads far more resumes correctly; the crate is the fallback.
        "application/pdf" => match crate::pdf_text::read(bytes) {
            Some(t) if t.trim().len() >= 20 => Ok(Some(t)),
            Some(_) | None => match pdf_extract::extract_text_from_mem(bytes) {
                Ok(t) if t.trim().len() >= 20 => Ok(Some(t)),
                _ => Ok(crate::pdf_text::read_ocr(bytes)),
            },
        },
        t if t.contains("wordprocessingml") => Ok(Some(docx_text(bytes)?)),
        // legacy .doc (binary) is stored but not parsed
        _ => Ok(None),
    }
}

/// What reading a file's text gave.
pub enum Text {
    Read(String),
    /// A format MATRIX doesn't read (legacy .doc).
    Unsupported,
    /// Unreadable, or no text layer (a scanned PDF).
    Failed,
}

/// Reads the text off the async runtime, with a time limit and panic
/// isolation (PDF parsers can panic on malformed files).
pub async fn read_text(bytes: Vec<u8>, content_type: String) -> Text {
    let job = tokio::task::spawn_blocking(move || {
        std::panic::catch_unwind(|| extract_text(&bytes, &content_type))
    });
    match tokio::time::timeout(Duration::from_secs(15), job).await {
        // scanned image PDFs have no text layer
        Ok(Ok(Ok(Ok(Some(text))))) if text.trim().len() >= 20 => Text::Read(text),
        Ok(Ok(Ok(Ok(None)))) => Text::Unsupported,
        other => {
            if let Ok(Ok(Ok(Err(e)))) = &other {
                tracing::info!("resume parse failed: {e:#}");
            }
            Text::Failed
        }
    }
}

pub async fn parse(bytes: Vec<u8>, content_type: String) -> Parsed {
    match read_text(bytes, content_type).await {
        Text::Read(text) => Parsed { status: "parsed", skills: skills::extract(&text), text: Some(text) },
        Text::Unsupported => Parsed { status: "unsupported", skills: Vec::new(), text: None },
        Text::Failed => Parsed { status: "failed", skills: Vec::new(), text: None },
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    #[test]
    fn reads_docx() {
        let mut buf = Cursor::new(Vec::new());
        {
            let mut z = zip::ZipWriter::new(&mut buf);
            z.start_file(
                "word/document.xml",
                zip::write::SimpleFileOptions::default(),
            )
            .unwrap();
            z.write_all(
                br#"<w:document><w:body><w:p><w:r><w:t>Skills: React, Node.js &amp; PostgreSQL</w:t></w:r></w:p></w:body></w:document>"#,
            )
            .unwrap();
            z.finish().unwrap();
        }
        let text = docx_text(buf.get_ref()).unwrap();
        assert!(text.contains("React, Node.js & PostgreSQL"));
        let s = skills::extract(&text);
        assert_eq!(s, vec!["React", "Node.js", "PostgreSQL"]);
    }
}
