//! Reads the text of an uploaded resume and finds the skills it mentions.
//! Only the skill names are stored; the resume text is discarded.

use std::{
    io::{Cursor, Read},
    time::Duration,
};

use crate::skills;

pub struct Parsed {
    /// parsed | unsupported | failed
    pub status: &'static str,
    pub skills: Vec<String>,
}

const MAX_XML: u64 = 8 * 1024 * 1024;

fn docx_text(bytes: &[u8]) -> anyhow::Result<String> {
    let mut zip = zip::ZipArchive::new(Cursor::new(bytes))?;
    let mut xml = String::new();
    zip.by_name("word/document.xml")?
        .take(MAX_XML) // guard against zip bombs
        .read_to_string(&mut xml)?;
    let xml = xml
        .replace("</w:p>", "\n")
        .replace("<w:tab/>", " ")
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
        "application/pdf" => Ok(Some(pdf_extract::extract_text_from_mem(bytes)?)),
        t if t.contains("wordprocessingml") => Ok(Some(docx_text(bytes)?)),
        // legacy .doc (binary) is stored but not parsed
        _ => Ok(None),
    }
}

/// Parses off the async runtime, with a time limit and panic isolation
/// (PDF parsers can panic on malformed files).
pub async fn parse(bytes: Vec<u8>, content_type: String) -> Parsed {
    let job = tokio::task::spawn_blocking(move || {
        std::panic::catch_unwind(|| extract_text(&bytes, &content_type))
    });
    let failed = Parsed {
        status: "failed",
        skills: Vec::new(),
    };
    match tokio::time::timeout(Duration::from_secs(15), job).await {
        Ok(Ok(Ok(Ok(Some(text))))) => {
            if text.trim().len() < 20 {
                // scanned image PDFs have no text layer
                return failed;
            }
            Parsed {
                status: "parsed",
                skills: skills::extract(&text),
            }
        }
        Ok(Ok(Ok(Ok(None)))) => Parsed {
            status: "unsupported",
            skills: Vec::new(),
        },
        other => {
            if let Ok(Ok(Ok(Err(e)))) = &other {
                tracing::info!("resume parse failed: {e:#}");
            }
            failed
        }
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
