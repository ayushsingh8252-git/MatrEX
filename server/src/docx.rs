//! Writes a resume as a clean Word document that applicant-tracking systems
//! read well: one column, no tables, text boxes or pictures, real headings,
//! real lists, and dates on the right with a tab stop.

use std::io::{Cursor, Write};

use crate::resume_doc::{split_dates, web_address, Section};

pub const CONTENT_TYPE: &str = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

/// Text width on the page, in twentieths of a point: the right tab stop.
const RIGHT_EDGE: u32 = 11906 - 2 * MARGIN;
const MARGIN: u32 = 1000;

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

/// Body text being written, and the web addresses it links to.
#[derive(Default)]
struct Doc {
    body: String,
    links: Vec<String>,
}

fn run(text: &str, props: &str) -> String {
    format!("<w:r><w:rPr>{props}</w:rPr><w:t xml:space=\"preserve\">{}</w:t></w:r>", esc(text))
}

const TAB: &str = "<w:r><w:tab/></w:r>";

impl Doc {
    fn para(&mut self, style: &str, runs: &str) {
        self.body.push_str(&format!("<w:p><w:pPr><w:pStyle w:val=\"{style}\"/></w:pPr>{runs}</w:p>"));
    }

    /// A clickable address, shown without https://.
    fn link(&mut self, address: &str) -> String {
        let Some(full) = web_address(address) else { return run(address, "") };
        let shown = full.trim_start_matches("https://").trim_start_matches("http://").trim_start_matches("www.").to_string();
        self.links.push(full);
        format!("<w:hyperlink r:id=\"rLink{}\">{}</w:hyperlink>", self.links.len(), run(&shown, "<w:rStyle w:val=\"Hyperlink\"/>"))
    }

    fn top(&mut self, name: &str, contact: &str, links: &[String]) {
        self.para("Title", &run(name, ""));
        let mut runs = run(contact, "");
        for (i, l) in links.iter().enumerate() {
            if i > 0 || !contact.is_empty() {
                runs.push_str(&run("  |  ", ""));
            }
            runs.push_str(&self.link(l));
        }
        if !contact.is_empty() || !links.is_empty() {
            self.para("Contact", &runs);
        }
    }

    /// "Engineer, Acme · Jan 2022 – Present · Ahmedabad": the first part bold
    /// with the dates on the right, the rest on its own line.
    fn entry(&mut self, heading: &str, link: Option<&str>) {
        let mut parts: Vec<&str> = heading.split(" · ").map(str::trim).filter(|p| !p.is_empty()).collect();
        let dates = parts.iter().position(|p| matches!(split_dates(p), (rest, Some(_)) if rest.is_empty())).map(|i| parts.remove(i));
        let mut runs = run(parts.first().copied().unwrap_or_default(), "<w:b/>");
        if let Some(l) = link {
            runs.push_str(&run("  |  ", ""));
            runs.push_str(&self.link(l));
        }
        if let Some(d) = dates {
            runs.push_str(TAB);
            runs.push_str(&run(d, ""));
        }
        self.para("Entry", &runs);
        if parts.len() > 1 {
            self.para("EntryDetail", &run(&parts[1..].join("  ·  "), ""));
        }
    }
}

/// A letter: name and contact line, then one paragraph per block of text.
pub fn letter(name: &str, contact: &str, text: &str) -> anyhow::Result<Vec<u8>> {
    let mut d = Doc::default();
    d.top(name, contact, &[]);
    for block in text.split("\n\n") {
        let lines: Vec<String> = block.lines().map(|l| run(l, "")).collect();
        d.para("Letter", &lines.join("<w:r><w:br/></w:r>"));
    }
    package(&d)
}

/// The document: name, a contact line with links, an optional headline, then
/// the sections.
pub fn build(name: &str, contact: &str, links: &[String], headline: &str, sections: &[Section]) -> anyhow::Result<Vec<u8>> {
    let mut d = Doc::default();
    d.top(name, contact, links);
    if !headline.is_empty() {
        d.para("Headline", &run(headline, ""));
    }
    for s in sections {
        d.para("Heading1", &run(&s.title, ""));
        for e in &s.entries {
            if !e.heading.is_empty() || e.link.is_some() {
                d.entry(&e.heading, e.link.as_deref());
            }
            for b in &e.bullets {
                match s.kind.as_str() {
                    "summary" => d.para("Text", &run(&b.text, "")),
                    "skills" => {
                        // "Languages: Java, SQL" with the group in bold.
                        let runs = match b.text.split_once(':') {
                            Some((label, rest)) if label.chars().count() <= 40 => run(&format!("{label}:"), "<w:b/>") + &run(rest, ""),
                            _ => run(&b.text, ""),
                        };
                        d.para("Text", &runs);
                    }
                    _ => d.para("ListBullet", &run(&b.text, "")),
                }
            }
        }
    }
    package(&d)
}

fn style(id: &str, name: &str, para: &str, text: &str) -> String {
    format!(
        "<w:style w:type=\"paragraph\" w:styleId=\"{id}\"><w:name w:val=\"{name}\"/><w:basedOn w:val=\"Normal\"/><w:qFormat/>\
         <w:pPr>{para}</w:pPr><w:rPr>{text}</w:rPr></w:style>"
    )
}

fn styles() -> String {
    let spacing = |before: u32, after: u32| format!("<w:spacing w:before=\"{before}\" w:after=\"{after}\"/>");
    let size = |n: u32| format!("<w:sz w:val=\"{n}\"/><w:szCs w:val=\"{n}\"/>");
    let mut s = String::from(
        "<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii=\"Calibri\" w:hAnsi=\"Calibri\" w:eastAsia=\"Calibri\" w:cs=\"Calibri\"/>\
         <w:sz w:val=\"21\"/><w:szCs w:val=\"21\"/><w:lang w:val=\"en-IN\"/></w:rPr></w:rPrDefault>\
         <w:pPrDefault><w:pPr><w:spacing w:before=\"0\" w:after=\"0\" w:line=\"252\" w:lineRule=\"auto\"/></w:pPr></w:pPrDefault></w:docDefaults>\
         <w:style w:type=\"paragraph\" w:default=\"1\" w:styleId=\"Normal\"><w:name w:val=\"Normal\"/><w:qFormat/></w:style>\
         <w:style w:type=\"character\" w:styleId=\"Hyperlink\"><w:name w:val=\"Hyperlink\"/><w:rPr><w:color w:val=\"1F4E9E\"/></w:rPr></w:style>",
    );
    s.push_str(&style("Title", "Title", &format!("{}<w:jc w:val=\"center\"/>", spacing(0, 20)), &format!("<w:b/>{}", size(40))));
    s.push_str(&style("Contact", "Contact", &format!("{}<w:jc w:val=\"center\"/>", spacing(0, 20)), &size(20)));
    s.push_str(&style("Headline", "Headline", &format!("{}<w:jc w:val=\"center\"/>", spacing(20, 0)), &format!("<w:color w:val=\"404040\"/>{}", size(22))));
    s.push_str(&style(
        "Heading1",
        "heading 1",
        &format!("<w:keepNext/><w:pBdr><w:bottom w:val=\"single\" w:sz=\"6\" w:space=\"1\" w:color=\"7F7F7F\"/></w:pBdr>{}<w:outlineLvl w:val=\"0\"/>", spacing(200, 60)),
        &format!("<w:b/><w:caps/><w:color w:val=\"1F2A44\"/><w:spacing w:val=\"10\"/>{}", size(23)),
    ));
    s.push_str(&style(
        "Entry",
        "Entry",
        &format!("<w:keepNext/><w:tabs><w:tab w:val=\"right\" w:pos=\"{RIGHT_EDGE}\"/></w:tabs>{}", spacing(80, 0)),
        "",
    ));
    s.push_str(&style("EntryDetail", "Entry Detail", &format!("<w:keepNext/>{}", spacing(0, 10)), "<w:i/><w:color w:val=\"404040\"/>"));
    s.push_str(&style("Text", "Text", &spacing(0, 30), ""));
    s.push_str(&style("Letter", "Letter", &spacing(200, 0), &size(22)));
    s.push_str(&style(
        "ListBullet",
        "List Bullet",
        &format!("<w:numPr><w:ilvl w:val=\"0\"/><w:numId w:val=\"1\"/></w:numPr>{}<w:ind w:left=\"340\" w:hanging=\"227\"/>", spacing(0, 30)),
        "",
    ));
    s
}

const HEAD: &str = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>";
const W: &str = "xmlns:w=\"http://schemas.openxmlformats.org/wordprocessingml/2006/main\" xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\"";
const REL: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

/// Wraps the text into a .docx file.
fn package(d: &Doc) -> anyhow::Result<Vec<u8>> {
    let document = format!(
        "{HEAD}<w:document {W}><w:body>{}\
         <w:sectPr><w:pgSz w:w=\"11906\" w:h=\"16838\"/><w:pgMar w:top=\"800\" w:right=\"{MARGIN}\" w:bottom=\"800\" w:left=\"{MARGIN}\" w:header=\"0\" w:footer=\"0\" w:gutter=\"0\"/></w:sectPr>\
         </w:body></w:document>",
        d.body
    );
    let styles = format!("{HEAD}<w:styles {W}>{}</w:styles>", styles());
    let numbering = format!(
        "{HEAD}<w:numbering {W}><w:abstractNum w:abstractNumId=\"0\"><w:multiLevelType w:val=\"singleLevel\"/>\
         <w:lvl w:ilvl=\"0\"><w:start w:val=\"1\"/><w:numFmt w:val=\"bullet\"/><w:lvlText w:val=\"•\"/><w:lvlJc w:val=\"left\"/>\
         <w:pPr><w:ind w:left=\"340\" w:hanging=\"227\"/></w:pPr></w:lvl></w:abstractNum>\
         <w:num w:numId=\"1\"><w:abstractNumId w:val=\"0\"/></w:num></w:numbering>"
    );
    let links: String = d
        .links
        .iter()
        .enumerate()
        .map(|(i, l)| format!("<Relationship Id=\"rLink{}\" Type=\"{REL}/hyperlink\" Target=\"{}\" TargetMode=\"External\"/>", i + 1, esc(l)))
        .collect();
    let document_rels = format!(
        "{HEAD}<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">\
         <Relationship Id=\"rStyles\" Type=\"{REL}/styles\" Target=\"styles.xml\"/>\
         <Relationship Id=\"rNumbering\" Type=\"{REL}/numbering\" Target=\"numbering.xml\"/>{links}</Relationships>"
    );
    let part = |name: &str, kind: &str| format!("<Override PartName=\"/word/{name}.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.wordprocessingml.{kind}+xml\"/>");
    let content_types = format!(
        "{HEAD}<Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\">\
         <Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/>\
         <Default Extension=\"xml\" ContentType=\"application/xml\"/>{}{}{}</Types>",
        part("document", "document.main"),
        part("styles", "styles"),
        part("numbering", "numbering")
    );
    let rels = format!(
        "{HEAD}<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">\
         <Relationship Id=\"rId1\" Type=\"{REL}/officeDocument\" Target=\"word/document.xml\"/></Relationships>"
    );

    let mut buf = Cursor::new(Vec::new());
    let mut z = zip::ZipWriter::new(&mut buf);
    let opts = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
    for (path, text) in [
        ("[Content_Types].xml", &content_types),
        ("_rels/.rels", &rels),
        ("word/document.xml", &document),
        ("word/styles.xml", &styles),
        ("word/numbering.xml", &numbering),
        ("word/_rels/document.xml.rels", &document_rels),
    ] {
        z.start_file(path, opts)?;
        z.write_all(text.as_bytes())?;
    }
    z.finish()?;
    Ok(buf.into_inner())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::resume_doc::structure;

    #[test]
    fn round_trips_through_our_own_reader() {
        let text = "Experience\nEngineer, A&B <Labs>    Jan 2022 – Present\nAhmedabad, Gujarat\n• Built Rust APIs\n• Wrote tests\n\
Projects\nJobBoard | React    github.com/asha/jobboard\n• Search and filters\nChat\n• Sockets\n\
Education\nB.E. Computer, GTU    2017 – 2021\nCGPA: 8.4/10\nSkills\nLanguages: Rust, SQL\nTools: Docker\nCertifications\n• AWS Developer (2023)\n";
        let sections = structure(text);
        let bytes = build("Asha Patel", "asha@example.com | Ahmedabad", &["github.com/asha".into()], "Backend developer", &sections).unwrap();
        let xml = crate::resume_parse::docx_xml(&bytes).unwrap();
        assert!(xml.contains("A&amp;B &lt;Labs&gt;") && xml.contains("w:hyperlink"));
        assert!(!xml.contains("<w:tbl") && !xml.contains("<w:drawing"), "ATS-friendly: no tables or pictures");
        let read = crate::resume_parse::docx_text(&bytes).unwrap();
        assert_eq!(structure(&read), sections, "what MATRIX writes, MATRIX reads back the same:\n{read}");
    }
}
