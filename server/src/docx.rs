//! Writes a resume as a plain, ATS-friendly Word document: one column, no
//! tables, text boxes or pictures, standard headings, real text bullets.

use std::io::{Cursor, Write};

use crate::resume_doc::Section;

pub const CONTENT_TYPE: &str = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

fn esc(s: &str) -> String {
    s.chars()
        .filter(|c| !c.is_control() || *c == '\t')
        .map(|c| match c {
            '&' => "&amp;".to_string(),
            '<' => "&lt;".to_string(),
            '>' => "&gt;".to_string(),
            '"' => "&quot;".to_string(),
            _ => c.to_string(),
        })
        .collect()
}

/// One paragraph. `size` in half-points; `indent` in twentieths of a point.
fn para(text: &str, bold: bool, size: u32, space_before: u32, indent: Option<(u32, u32)>) -> String {
    let ind = indent.map(|(left, hanging)| format!("<w:ind w:left=\"{left}\" w:hanging=\"{hanging}\"/>")).unwrap_or_default();
    let b = if bold { "<w:b/>" } else { "" };
    format!(
        "<w:p><w:pPr><w:spacing w:before=\"{space_before}\" w:after=\"40\"/>{ind}</w:pPr>\
         <w:r><w:rPr>{b}<w:rFonts w:ascii=\"Calibri\" w:hAnsi=\"Calibri\"/><w:sz w:val=\"{size}\"/></w:rPr>\
         <w:t xml:space=\"preserve\">{}</w:t></w:r></w:p>",
        esc(text)
    )
}

/// A letter: name and contact line, then one paragraph per block of text.
pub fn letter(name: &str, contact: &str, text: &str) -> anyhow::Result<Vec<u8>> {
    let mut body = String::new();
    body.push_str(&para(name, true, 28, 0, None));
    if !contact.is_empty() {
        body.push_str(&para(contact, false, 20, 0, None));
    }
    for (i, block) in text.split("\n\n").enumerate() {
        for (j, line) in block.lines().enumerate() {
            body.push_str(&para(line, false, 22, if j == 0 { if i == 0 { 360 } else { 200 } } else { 0 }, None));
        }
    }
    package(&body)
}

/// The document: name, a contact line, an optional headline, then sections.
pub fn build(name: &str, contact: &str, headline: &str, sections: &[Section]) -> anyhow::Result<Vec<u8>> {
    let mut body = String::new();
    body.push_str(&para(name, true, 32, 0, None));
    if !contact.is_empty() {
        body.push_str(&para(contact, false, 20, 0, None));
    }
    if !headline.is_empty() {
        body.push_str(&para(headline, false, 22, 60, None));
    }
    for s in sections {
        body.push_str(&para(&s.title.to_uppercase(), true, 22, 240, None));
        for e in &s.entries {
            if !e.heading.is_empty() {
                body.push_str(&para(&e.heading, true, 21, 100, None));
            }
            let plain = matches!(s.kind.as_str(), "summary" | "skills");
            for b in &e.bullets {
                if plain {
                    body.push_str(&para(&b.text, false, 21, 20, None));
                } else {
                    body.push_str(&para(&format!("•\t{}", b.text), false, 21, 20, Some((360, 360))));
                }
            }
        }
    }
    package(&body)
}

/// Wraps paragraphs into a .docx file.
fn package(body: &str) -> anyhow::Result<Vec<u8>> {
    let document = format!(
        "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\
         <w:document xmlns:w=\"http://schemas.openxmlformats.org/wordprocessingml/2006/main\"><w:body>{body}\
         <w:sectPr><w:pgSz w:w=\"11906\" w:h=\"16838\"/><w:pgMar w:top=\"1000\" w:right=\"1000\" w:bottom=\"1000\" w:left=\"1000\" w:header=\"0\" w:footer=\"0\" w:gutter=\"0\"/></w:sectPr>\
         </w:body></w:document>"
    );
    let content_types = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\
        <Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\">\
        <Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/>\
        <Default Extension=\"xml\" ContentType=\"application/xml\"/>\
        <Override PartName=\"/word/document.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml\"/>\
        </Types>";
    let rels = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\
        <Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">\
        <Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument\" Target=\"word/document.xml\"/>\
        </Relationships>";

    let mut buf = Cursor::new(Vec::new());
    {
        let mut z = zip::ZipWriter::new(&mut buf);
        let opts = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
        z.start_file("[Content_Types].xml", opts)?;
        z.write_all(content_types.as_bytes())?;
        z.start_file("_rels/.rels", opts)?;
        z.write_all(rels.as_bytes())?;
        z.start_file("word/document.xml", opts)?;
        z.write_all(document.as_bytes())?;
        z.finish()?;
    }
    Ok(buf.into_inner())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::resume_doc::{Bullet, Entry};

    #[test]
    fn round_trips_through_our_own_reader() {
        let sections = vec![Section {
            id: "s1".into(),
            kind: "experience".into(),
            title: "Experience".into(),
            entries: vec![Entry {
                id: "s1e1".into(),
                heading: "Engineer · A&B <Labs>".into(),
                bullets: vec![Bullet { id: "s1e1b1".into(), text: "Built Rust APIs".into() }],
            }],
        }];
        let bytes = build("Asha Patel", "asha@example.com · Ahmedabad", "Backend developer", &sections).unwrap();
        let xml = crate::resume_parse::docx_xml(&bytes).unwrap();
        assert!(xml.contains("A&amp;B &lt;Labs&gt;"));
        assert!(!xml.contains("<w:tbl") && !xml.contains("<w:drawing"), "ATS-friendly: no tables or pictures");
        let text = crate::resume_parse::docx_text(&bytes).unwrap();
        assert!(text.contains("Built Rust APIs") && text.contains("EXPERIENCE"));
    }
}
