//! Reads a resume PDF's text with Poppler's `pdftotext`, keeping the layout,
//! and turns the printed lines back into the lines the candidate wrote:
//! wrapped lines are joined, list items start with "• ", and text set apart
//! on the right (dates, places) stays apart with a wide gap.

use std::{
    process::{Command, Stdio},
    time::{Duration, Instant},
};

use crate::resume_doc::{heading_kind, strip_bullet};

/// What separates a right-aligned part from the text before it.
pub const GAP: &str = "    ";

/// None when Poppler isn't installed or can't read the file.
pub fn read(bytes: &[u8]) -> Option<String> {
    let layout = pdftotext(bytes, true)?;
    if two_columns(&layout) {
        // Side-by-side columns would be read across: use reading order.
        return pdftotext(bytes, false).map(|t| logical_lines(&t));
    }
    Some(logical_lines(&layout))
}

/// OCR fallback for image-only PDFs. It is optional at runtime and bounded to
/// the first three pages so a missing tool or a large scan cannot stall upload.
pub fn read_ocr(bytes: &[u8]) -> Option<String> {
    use std::fs;
    let base = std::env::temp_dir().join(format!("matrix-ocr-{}", uuid::Uuid::new_v4()));
    let input = base.with_extension("pdf");
    let prefix = base.with_extension("page");
    let run = || -> Option<String> {
        fs::write(&input, bytes).ok()?;
        let started = Instant::now();
        let mut render = Command::new("pdftoppm")
            .args(["-f", "1", "-l", "3", "-r", "150", "-png"])
            .arg(&input).arg(&prefix).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).spawn().ok()?;
        loop {
            match render.try_wait().ok()? {
                Some(s) if s.success() => break,
                Some(_) => return None,
                None if started.elapsed() > Duration::from_secs(6) => { let _ = render.kill(); let _ = render.wait(); return None; }
                None => std::thread::sleep(Duration::from_millis(15)),
            }
        }
        let mut text = String::new();
        for page in 1..=3 {
            if started.elapsed() > Duration::from_secs(12) { break; }
            let image = std::path::PathBuf::from(format!("{}-{page}.png", prefix.display()));
            if !image.exists() { break; }
            let output_base = std::path::PathBuf::from(format!("{}-ocr-{page}", base.display()));
            let output_text = output_base.with_extension("txt");
            let mut ocr = Command::new("tesseract").arg(&image).arg(&output_base).args(["-l", "eng"])
                .stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).spawn().ok()?;
            loop {
                match ocr.try_wait().ok()? {
                    Some(s) if s.success() => break,
                    Some(_) => return None,
                    None if started.elapsed() > Duration::from_secs(12) => { let _ = ocr.kill(); let _ = ocr.wait(); return None; }
                    None => std::thread::sleep(Duration::from_millis(15)),
                }
            }
            text.push_str(&fs::read_to_string(&output_text).ok()?);
            text.push('\n');
        }
        (!text.trim().is_empty()).then_some(text)
    };
    let text = run();
    let _ = fs::remove_file(&input);
    for page in 1..=3 {
        let _ = fs::remove_file(format!("{}-{page}.png", prefix.display()));
        let _ = fs::remove_file(format!("{}-ocr-{page}.txt", base.display()));
    }
    text
}

fn pdftotext(bytes: &[u8], layout: bool) -> Option<String> {
    let base = std::env::temp_dir().join(format!("matrix-{}", uuid::Uuid::new_v4()));
    let (input, output) = (base.with_extension("pdf"), base.with_extension("txt"));
    let run = || -> Option<String> {
        std::fs::write(&input, bytes).ok()?;
        let mut cmd = Command::new("pdftotext");
        cmd.args(["-q", "-enc", "UTF-8", "-l", "10"]);
        if layout {
            cmd.arg("-layout");
        }
        let mut child = cmd.arg(&input).arg(&output).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).spawn().ok()?;
        let started = Instant::now();
        loop {
            match child.try_wait().ok()? {
                Some(status) if status.success() => break,
                Some(_) => return None,
                None if started.elapsed() > Duration::from_secs(8) => {
                    let _ = child.kill();
                    let _ = child.wait();
                    return None;
                }
                None => std::thread::sleep(Duration::from_millis(15)),
            }
        }
        let text = std::fs::read(&output).ok()?;
        Some(String::from_utf8_lossy(&text).into_owned())
    };
    let text = run();
    let _ = std::fs::remove_file(&input);
    let _ = std::fs::remove_file(&output);
    text.filter(|t| !t.trim().is_empty())
}

fn width(s: &str) -> usize {
    s.chars().count()
}

/// The text before and after the widest gap (3+ spaces) inside a line.
pub fn split_gap(line: &str) -> (&str, Option<&str>) {
    let t = line.trim();
    match t.rfind("   ") {
        Some(i) => (t[..i].trim_end(), Some(t[i..].trim_start())),
        None => (t, None),
    }
}

fn two_columns(text: &str) -> bool {
    let lines: Vec<&str> = text.lines().filter(|l| !l.trim().is_empty()).collect();
    let both = lines.iter().filter(|l| matches!(split_gap(l), (a, Some(b)) if width(a) >= 18 && width(b) >= 28)).count();
    lines.len() >= 10 && both * 10 >= lines.len() * 3
}

fn page_number(line: &str) -> bool {
    let l = line.trim().to_lowercase();
    let l = l.strip_prefix("page").unwrap_or(&l).trim();
    !l.is_empty() && l.len() <= 8 && l.split("of").all(|p| !p.trim().is_empty() && p.trim().chars().all(|c| c.is_ascii_digit())) && l.len() <= 2 + 6 * usize::from(l.contains("of"))
}

struct Printed<'a> {
    indent: usize,
    text: &'a str,
}

/// Printed lines → written lines.
fn logical_lines(text: &str) -> String {
    let clean = text.replace('\u{c}', "\n").replace('\u{a0}', " ").replace('\u{ad}', "");
    let lines: Vec<Option<Printed>> = clean
        .lines()
        .map(|l| {
            let t = l.trim();
            (!t.is_empty() && !page_number(t)).then(|| Printed { indent: width(l) - width(l.trim_start()), text: t })
        })
        .collect();
    // How far running text reaches: a line that stops near it was wrapped.
    let full = lines.iter().flatten().filter(|l| split_gap(l.text).1.is_none()).map(|l| l.indent + width(l.text)).max().unwrap_or(0);

    // The left edge of each section (some templates indent everything).
    let mut edge = vec![0usize; lines.len()];
    let mut start = 0;
    for i in 0..=lines.len() {
        let heading = lines.get(i).is_some_and(|l| l.as_ref().is_some_and(|l| heading_kind(l.text).is_some()));
        if i == lines.len() || heading {
            let left = lines[start..i].iter().flatten().filter(|l| heading_kind(l.text).is_none()).map(|l| l.indent).min().unwrap_or(0);
            edge[start..i].fill(left);
            start = i;
        }
    }

    let mut out: Vec<String> = Vec::new();
    let mut in_sections = false;
    // The previous printed line: where it ended, its indent, whether it was a
    // list item, and the column the item's text starts at.
    let mut prev: Option<(usize, usize, bool, usize)> = None;
    let mut blank = false;
    for (i, line) in lines.iter().enumerate() {
        let Some(line) = line else {
            blank = true;
            continue;
        };
        let end = line.indent + width(line.text);
        if heading_kind(line.text).is_some() {
            in_sections = true;
            out.push(line.text.to_string());
            (prev, blank) = (None, false);
            continue;
        }
        if !in_sections {
            out.push(line.text.to_string());
            blank = false;
            continue;
        }
        let no_gap = split_gap(line.text).1.is_none();
        if let Some(item) = strip_bullet(line.text) {
            let text_at = end - width(&item);
            out.push(format!("• {item}"));
            prev = Some((end, line.indent, true, text_at));
            blank = false;
            continue;
        }
        let first_word = line.text.split_whitespace().next().map_or(0, width);
        let joined = !blank
            && no_gap
            && prev.is_some_and(|(prev_end, prev_indent, item, text_at)| {
                let wrapped = (prev_end + 1 + first_word) * 100 > full * 93;
                let hanging = item && text_at > prev_indent && line.indent + 1 >= text_at;
                let lower = line.text.starts_with(|c: char| c.is_lowercase());
                hanging || ((wrapped || lower) && line.indent.abs_diff(text_at) <= 1)
            });
        if joined {
            let last = out.last_mut().expect("a line before it");
            // "micro-" + "services" keeps its hyphen: both readings are safe.
            if !last.ends_with('-') {
                last.push(' ');
            }
            last.push_str(line.text);
            if let Some(p) = &mut prev {
                p.0 = end;
            }
            continue;
        }
        // Set in from the section's edge without a bullet: a list whose
        // bullets aren't text (browsers and some editors draw them).
        let item = no_gap && line.indent >= edge[i] + 2;
        let text = match split_gap(line.text) {
            (left, Some(right)) => format!("{left}{GAP}{right}"),
            (left, None) => left.to_string(),
        };
        out.push(if item { format!("• {text}") } else { text });
        // A line with a right-aligned part is complete: nothing continues it.
        prev = no_gap.then_some((end, line.indent, item, line.indent));
        blank = false;
    }
    out.join("\n")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn joins_wrapped_lines_without_bullet_glyphs() {
        let t = [
            "          Rohan Mehta",
            "WORK EXPERIENCE",
            "Software Engineer, Acme Technologies                                        Jan 2022 – Present",
            "Ahmedabad, Gujarat",
            "   Built REST APIs in Java and Spring Boot serving 2 million requests a day for clients, using",
            "   PostgreSQL for storage and Redis for caching hot data.",
            "   Reduced p95 latency by 40% by rewriting slow queries and adding replicas, with the Platform",
            "   team",
            "   Set up CI pipelines",
        ]
        .join("\n");
        assert_eq!(
            logical_lines(&t),
            "Rohan Mehta\nWORK EXPERIENCE\nSoftware Engineer, Acme Technologies    Jan 2022 – Present\nAhmedabad, Gujarat\n\
• Built REST APIs in Java and Spring Boot serving 2 million requests a day for clients, using PostgreSQL for storage and Redis for caching hot data.\n\
• Reduced p95 latency by 40% by rewriting slow queries and adding replicas, with the Platform team\n• Set up CI pipelines"
        );
    }

    #[test]
    fn joins_hanging_lines_under_bullets_and_drops_page_numbers() {
        let t = "EXPERIENCE\nEngineer\n    •   Built APIs for\n        Acme and others\n    •   Wrote tests\n                 Page 1 of 2\n\u{c}PROJECTS\nJobBoard\n";
        assert_eq!(logical_lines(t), "EXPERIENCE\nEngineer\n• Built APIs for Acme and others\n• Wrote tests\nPROJECTS\nJobBoard");
        assert!(page_number("2") && page_number("1 of 2") && !page_number("2021") && !page_number("offer"));
    }

    #[test]
    fn sees_two_columns() {
        let two = "Software Engineer at Acme              Languages: Java, Python, JavaScript\n".repeat(12);
        assert!(two_columns(&two));
        let one = format!("{}{}", "Software Engineer, Acme      Jan 2022 – Present\n", "Built REST APIs in Java for many clients\n".repeat(12));
        assert!(!two_columns(&one));
    }
}
