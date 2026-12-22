//! Apply Anywhere: the candidate pastes the link of a job on any public
//! career page, and MATRIX reads it into an ordinary job they own, so the
//! existing engine (routes/agent.rs, the cloud browser, submissions.rs)
//! applies to it. There is no second application path.
//!
//! - The link is untrusted. Only http(s) on the usual ports, no user name
//!   or password, no private, reserved or internal address; every redirect
//!   and every connection is checked again (crawler/fetch.rs, which also
//!   caps time and size and honours robots.txt).
//! - Read without guessing: the job board's own public API when the link is
//!   on Greenhouse, Lever, Ashby, Workable, SmartRecruiters or Workday, and
//!   schema.org JobPosting data on any other page. When a page states too
//!   little, the candidate fills in the rest (`needs_details`); a title read
//!   from a page heading is offered to them, never stored as fact.
//! - Page text is untrusted data: it only becomes the job's summary, skills
//!   and bullet points through the crawler's normaliser. No AI reads it here.
//!
//! The routes and the database side are in routes/apply_anywhere.rs.

use std::{net::IpAddr, time::Duration};

use scraper::{Html, Selector};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use url::Url;
use uuid::Uuid;

use crate::crawler::{
    fetch::{public_ip, Fetcher},
    normalize as n,
    sources::{self, Posting, RawJob},
};

/// Why a link can't be used, for the candidate.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Refusal {
    /// invalid_url, unsafe_url, unreachable, http_error, not_found, not_html,
    /// too_large, robots, timeout, not_a_job, unreadable
    pub code: &'static str,
    pub message: String,
}

impl Refusal {
    fn new(code: &'static str, message: impl Into<String>) -> Self {
        Self { code, message: message.into() }
    }

    /// Failures where the job may still exist: the candidate can type its
    /// details instead (an unsafe or malformed link never gets that far).
    pub fn manual_ok(code: &str) -> bool {
        !matches!(code, "invalid_url" | "unsafe_url")
    }
}

/// Where a job link points.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Board {
    Greenhouse { board: String, id: String },
    Lever { host: String, site: String, id: String },
    Ashby { board: String, id: String },
    Workable { account: String, shortcode: String },
    SmartRecruiters { company: String, id: String },
    /// `path` is the job's part of the link, from `/job/` on.
    Workday { host: String, tenant: String, site: String, path: String },
    /// `{tenant}.keka.com/careers/jobdetails/{id}`
    Keka { tenant: String, id: String },
    /// `{company}.recruitee.com/o/{slug}`
    Recruitee { company: String, slug: String },
    /// Any other page: the company's own careers site, usually.
    Page,
}

impl Board {
    /// The crawler's source kind for the same board, to find a job MATRIX
    /// already lists.
    pub fn source_kind(&self) -> Option<&'static str> {
        match self {
            Board::Lever { .. } => Some("lever"),
            Board::Ashby { .. } => Some("ashby"),
            Board::Workable { .. } => Some("workable"),
            Board::Workday { .. } => Some("workday"),
            Board::Keka { .. } => Some("keka"),
            _ => None,
        }
    }
}

/// A pasted link, checked and tidied.
#[derive(Debug, Clone)]
pub struct Link {
    /// What is fetched: the link without tracking parameters or fragment.
    pub fetch: Url,
    /// What duplicates are found by: one form per job, whatever the
    /// tracking, scheme or `/apply` suffix the candidate's copy had.
    pub key: String,
    pub board: Board,
}

const MAX_LINK: usize = 2000;

/// Query parameters that only say where the click came from.
fn tracking(key: &str) -> bool {
    let k = key.to_ascii_lowercase();
    k.starts_with("utm_")
        || matches!(
            k.as_str(),
            "gh_src" | "source" | "src" | "ref" | "referer" | "referrer" | "trk" | "trackingid" | "fbclid" | "gclid" | "msclkid" | "mc_cid"
                | "mc_eid" | "_hsenc" | "_hsmi" | "lever-source" | "lever-source[]" | "lever-origin" | "lever-via" | "ashby_source" | "share"
        )
}

/// Names that never point at the public internet.
fn internal_name(host: &str) -> bool {
    const SUFFIXES: [&str; 8] = [".localhost", ".local", ".internal", ".intranet", ".lan", ".home", ".corp", ".localdomain"];
    host == "localhost" || !host.contains('.') || SUFFIXES.iter().any(|s| host.ends_with(s))
}

fn segment_ok(s: &str) -> bool {
    !s.is_empty() && s.len() <= 120 && s != "." && s != ".." && s.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
}

/// Checks and tidies a pasted link. `allow` names hosts let through despite
/// a private address (tests only; empty in real use).
pub fn parse_link(raw: &str, allow: &[String]) -> Result<Link, Refusal> {
    let raw = raw.trim();
    if raw.is_empty() {
        return Err(Refusal::new("invalid_url", "Paste the link of a job."));
    }
    if raw.len() > MAX_LINK {
        return Err(Refusal::new("invalid_url", "That link is too long to be a job's page."));
    }
    let with_scheme = if raw.contains("://") { raw.to_string() } else { format!("https://{raw}") };
    let mut url = Url::parse(&with_scheme).map_err(|_| Refusal::new("invalid_url", "That isn't a web link. Copy the address of the job's page and paste it here."))?;
    if !matches!(url.scheme(), "http" | "https") {
        return Err(Refusal::new("invalid_url", "Only web links (http or https) can be read."));
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err(Refusal::new("invalid_url", "Links with a user name or password in them aren't accepted."));
    }
    let host = url.host_str().unwrap_or_default().trim_end_matches('.').to_ascii_lowercase();
    let allowed = allow.iter().any(|a| a.eq_ignore_ascii_case(&host));
    if !allowed {
        if url.port().is_some_and(|p| p != 80 && p != 443) {
            return Err(Refusal::new("unsafe_url", "Only links on the usual web ports can be read."));
        }
        let unsafe_host = match url.host() {
            Some(url::Host::Ipv4(ip)) => !public_ip(IpAddr::V4(ip)),
            Some(url::Host::Ipv6(ip)) => !public_ip(IpAddr::V6(ip)),
            Some(url::Host::Domain(_)) => internal_name(&host),
            None => true,
        };
        if unsafe_host {
            return Err(Refusal::new("unsafe_url", "This link points at a private or internal address, which MATRIX never opens."));
        }
    }
    url.set_fragment(None);
    let kept: Vec<(String, String)> = url.query_pairs().filter(|(k, _)| !tracking(k)).map(|(k, v)| (k.into_owned(), v.into_owned())).collect();
    if kept.is_empty() {
        url.set_query(None);
    } else {
        let mut sorted = kept;
        sorted.sort();
        url.query_pairs_mut().clear().extend_pairs(sorted);
    }
    if url.path().len() > 1 && url.path().ends_with('/') {
        let p = url.path().trim_end_matches('/').to_string();
        url.set_path(&p);
    }
    let board = board_of(&url, &host);
    let key = match &board {
        Board::Greenhouse { board, id } => format!("https://job-boards.greenhouse.io/{}/jobs/{id}", board.to_ascii_lowercase()),
        Board::Lever { host, site, id } => format!("https://{host}/{}/{}", site.to_ascii_lowercase(), id.to_ascii_lowercase()),
        Board::Ashby { board, id } => format!("https://jobs.ashbyhq.com/{}/{}", board.to_ascii_lowercase(), id.to_ascii_lowercase()),
        Board::Workable { account, shortcode } => format!("https://apply.workable.com/{}/j/{}", account.to_ascii_lowercase(), shortcode.to_ascii_uppercase()),
        Board::SmartRecruiters { company, id } => format!("https://jobs.smartrecruiters.com/{}/{id}", company.to_ascii_lowercase()),
        Board::Workday { host, site, path, .. } => format!("https://{host}/{site}{path}"),
        Board::Keka { tenant, id } => format!("https://{}.keka.com/careers/jobdetails/{id}", tenant.to_ascii_lowercase()),
        Board::Recruitee { company, slug } => format!("https://{}.recruitee.com/o/{}", company.to_ascii_lowercase(), slug.to_ascii_lowercase()),
        Board::Page => {
            let mut k = url.clone();
            let _ = k.set_scheme("https");
            let www = k.host_str().and_then(|h| h.strip_prefix("www.")).map(str::to_string);
            if let Some(h) = www {
                let _ = k.set_host(Some(&h));
            }
            k.to_string()
        }
    };
    Ok(Link { fetch: url, key, board })
}

fn board_of(url: &Url, host: &str) -> Board {
    let segs: Vec<&str> = url.path_segments().map(|s| s.filter(|x| !x.is_empty()).collect()).unwrap_or_default();
    let query = |name: &str| url.query_pairs().find(|(k, _)| k == name).map(|(_, v)| v.into_owned());
    let digits = |s: &str| !s.is_empty() && s.len() <= 20 && s.chars().all(|c| c.is_ascii_digit());
    match host {
        "boards.greenhouse.io" | "job-boards.greenhouse.io" => {
            if segs.len() >= 3 && segs[1] == "jobs" && segment_ok(segs[0]) && digits(segs[2]) {
                return Board::Greenhouse { board: segs[0].to_string(), id: segs[2].to_string() };
            }
            if segs.first() == Some(&"embed") {
                if let (Some(b), Some(t)) = (query("for"), query("token")) {
                    if segment_ok(&b) && digits(&t) {
                        return Board::Greenhouse { board: b, id: t };
                    }
                }
            }
            Board::Page
        }
        "jobs.lever.co" | "jobs.eu.lever.co" if segs.len() >= 2 && segment_ok(segs[0]) && segment_ok(segs[1]) => {
            Board::Lever { host: host.to_string(), site: segs[0].to_string(), id: segs[1].to_string() }
        }
        "jobs.ashbyhq.com" if segs.len() >= 2 && segment_ok(segs[0]) && segment_ok(segs[1]) => {
            Board::Ashby { board: segs[0].to_string(), id: segs[1].to_string() }
        }
        "apply.workable.com" if segs.len() >= 3 && segs[1] == "j" && segment_ok(segs[0]) && segment_ok(segs[2]) => {
            Board::Workable { account: segs[0].to_string(), shortcode: segs[2].to_string() }
        }
        "jobs.smartrecruiters.com" if segs.len() >= 2 && segment_ok(segs[0]) => {
            let id: String = segs[1].chars().take_while(|c| c.is_ascii_digit()).collect();
            if digits(&id) {
                Board::SmartRecruiters { company: segs[0].to_string(), id }
            } else {
                Board::Page
            }
        }
        h if h.ends_with(".myworkdayjobs.com") => {
            let tenant = h.split('.').next().unwrap_or_default();
            // an optional locale ("en-US") comes before the site's name
            let locale = |s: &str| s.len() == 5 && s.as_bytes()[2] == b'-' || s.len() == 2 && s.chars().all(|c| c.is_ascii_lowercase());
            let i = usize::from(segs.len() > 2 && locale(segs[0]) && segs[1] != "job");
            let workday_ok = |s: &&str| !s.is_empty() && s.len() <= 200 && s.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.' | '%' | '(' | ')'));
            if segs.len() >= i + 3 && segs[i + 1] == "job" && segment_ok(segs[i]) && segment_ok(tenant) && segs[i + 1..].iter().all(workday_ok) {
                Board::Workday { host: h.to_string(), tenant: tenant.to_string(), site: segs[i].to_string(), path: format!("/{}", segs[i + 1..].join("/")) }
            } else {
                Board::Page
            }
        }
        h if h.ends_with(".keka.com") && segs.len() >= 3 && segs[0] == "careers" && segs[1] == "jobdetails" && digits(segs[2]) => {
            let tenant = h.trim_end_matches(".keka.com");
            if segment_ok(tenant) && !tenant.contains('.') {
                Board::Keka { tenant: tenant.to_string(), id: segs[2].to_string() }
            } else {
                Board::Page
            }
        }
        h if h.ends_with(".recruitee.com") && segs.len() >= 2 && segs[0] == "o" && segment_ok(segs[1]) => {
            let company = h.trim_end_matches(".recruitee.com");
            if segment_ok(company) && !company.contains('.') {
                Board::Recruitee { company: company.to_string(), slug: segs[1].to_string() }
            } else {
                Board::Page
            }
        }
        _ => Board::Page,
    }
}

/// A site's name as an employer's: "SAP Careers" → "SAP", "Careers at
/// Acme" → "Acme" (live, 22 Dec 2026: jobs.sap.com).
fn employer_of_site(site: &str) -> String {
    let mut s = site.trim().trim_matches(|c: char| c == '|' || c == '-' || c.is_whitespace()).to_string();
    for prefix in ["careers at ", "jobs at ", "work at ", "join "] {
        if s.get(..prefix.len()).is_some_and(|h| h.eq_ignore_ascii_case(prefix)) {
            s = s[prefix.len()..].to_string();
        }
    }
    for suffix in [" careers", " career site", " career", " jobs", " job board", " karriere"] {
        let cut = s.len().saturating_sub(suffix.len());
        if cut > 0 && s.get(cut..).is_some_and(|t| t.eq_ignore_ascii_case(suffix)) {
            s.truncate(cut);
        }
    }
    s.trim().to_string()
}

/// The employer a page's posting names, else the site's name. A posting can
/// name its careers site as the employer ("SAP Careers" in jobs.sap.com's
/// JSON-LD, live, 22 Dec 2026), so both are cut to the employer's name.
fn page_employer(named: Option<String>, site: Option<String>) -> Option<String> {
    named.map(|c| employer_of_site(&c)).filter(|c| !c.is_empty()).or(site)
}

/// An employer's own careers site that loads its jobs from Recruitee's
/// public API (`careers.bunq.com/o/…` does): the Recruitee company named in
/// the page, and the job's slug, the last part of the page's address.
fn recruitee_on_page(html: &str, at: &Url) -> Option<(String, String)> {
    static API: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    let api = API.get_or_init(|| regex::Regex::new(r"https://([a-z0-9-]{1,63})\.recruitee\.com/api/offers/").expect("valid regex"));
    let mut companies = api.captures_iter(html).map(|c| c[1].to_string());
    let company = companies.next()?;
    if companies.any(|c| c != company) {
        return None; // several companies: not one job's page
    }
    let slug = at.path_segments()?.filter(|s| !s.is_empty()).last()?.to_string();
    (segment_ok(&slug) && slug.contains('-')).then_some((company, slug))
}

/// Looks the link's name up in DNS: a name with no address can't be read,
/// and one with only private addresses is refused before anything is sent.
/// (The fetcher checks again at connect time, so a name that changes its
/// answer in between, DNS rebinding, is refused there.)
pub async fn check_resolves(link: &Link, allow: &[String]) -> Result<(), Refusal> {
    let Some(url::Host::Domain(host)) = link.fetch.host() else {
        return Ok(()); // an IP literal, checked already
    };
    if allow.iter().any(|a| a.eq_ignore_ascii_case(host)) {
        return Ok(());
    }
    let port = link.fetch.port_or_known_default().unwrap_or(443);
    let found = tokio::time::timeout(Duration::from_secs(10), tokio::net::lookup_host((host.to_string(), port))).await;
    let addrs: Vec<IpAddr> = match found {
        Ok(Ok(a)) => a.map(|a| a.ip()).collect(),
        _ => return Err(Refusal::new("unreachable", "That site's address couldn't be found. Check the link.")),
    };
    if addrs.is_empty() {
        return Err(Refusal::new("unreachable", "That site's address couldn't be found. Check the link."));
    }
    if !addrs.iter().any(|ip| public_ip(*ip)) {
        return Err(Refusal::new("unsafe_url", "This link points at a private or internal address, which MATRIX never opens."));
    }
    Ok(())
}

/// What was read from a link.
#[derive(Debug)]
pub struct Extracted {
    /// None: the page didn't state enough; the candidate fills it in.
    pub job: Option<RawJob>,
    pub company: Option<String>,
    /// Where the company's name came from: board, page or link (a guess
    /// from the address, shown to the candidate as one).
    pub company_from: &'static str,
    pub method: &'static str,
    pub confidence: &'static str,
    pub missing: Vec<&'static str>,
    /// Shown in the details form: {title, company, location}; `text` stays
    /// on the server, for the job's summary once they confirm.
    pub guess: Value,
}

/// "acme-corp" → "Acme Corp", for a company named only by its board's address.
pub fn name_from_slug(slug: &str) -> String {
    slug.split(['-', '_', '.'])
        .filter(|w| !w.is_empty())
        .map(|w| {
            let mut c = w.chars();
            c.next().map(|f| f.to_uppercase().collect::<String>() + c.as_str()).unwrap_or_default()
        })
        .collect::<Vec<_>>()
        .join(" ")
}

/// Reads the job behind a link.
pub async fn extract(f: &Fetcher, link: &Link) -> anyhow::Result<Result<Extracted, Refusal>> {
    if link.board == Board::Page {
        return page(f, link).await;
    }
    match from_board_api(f, link).await {
        // The board's API asks robots to stay out (SmartRecruiters' does),
        // but the job's own page may not: read that, under its own robots.txt.
        Err(e) if classify(&e).code == "robots" => page(f, link).await,
        other => other,
    }
}

/// A job board's own API for one posting. Never reads a page.
async fn from_board_api(f: &Fetcher, link: &Link) -> anyhow::Result<Result<Extracted, Refusal>> {
    let from_board = |mut p: Posting, method: &'static str, slug: &str| {
        if p.job.places.is_empty() {
            p.job.places.extend(p.region.take());
        }
        let (company, company_from) = match p.company {
            Some(c) => (Some(c), "board"),
            None => (Some(name_from_slug(slug)), "link"),
        };
        Ok(board_job(p.job, company, company_from, method))
    };
    match &link.board {
        Board::Greenhouse { board, id } => from_board(sources::greenhouse_posting(f, board, id).await?, "greenhouse_api", board),
        Board::Lever { host, site, id } => {
            let api = if host.contains(".eu.") { "api.eu.lever.co" } else { "api.lever.co" };
            from_board(sources::lever_posting(f, api, site, id).await?, "lever_api", site)
        }
        Board::Ashby { board, id } => match sources::ashby_posting(f, board, id).await? {
            Some(p) => from_board(p, "ashby_api", board),
            None => Ok(Err(Refusal::new("not_found", "This job isn't on the company's Ashby board any more. It may have closed."))),
        },
        Board::Workable { account, shortcode } => match sources::workable_posting(f, account, shortcode).await? {
            Some(p) => from_board(p, "workable_api", account),
            None => Ok(Err(Refusal::new("not_found", "This job isn't on the company's Workable page any more. It may have closed."))),
        },
        Board::SmartRecruiters { company, id } => from_board(sources::smartrecruiters_posting(f, company, id).await?, "smartrecruiters_api", company),
        Board::Workday { host, tenant, site, path } => from_board(sources::workday_posting(f, host, tenant, site, path).await?, "workday_api", tenant),
        Board::Keka { tenant, id } => match sources::keka_posting(f, tenant, id).await? {
            Some(p) => from_board(p, "keka_api", tenant),
            None => Ok(Err(Refusal::new("not_found", "This job isn't on the company's Keka page any more. It may have closed."))),
        },
        Board::Recruitee { company, slug } => from_board(sources::recruitee_posting(f, company, slug).await?, "recruitee_api", company),
        Board::Page => Ok(Err(Refusal::new("not_a_job", "I couldn't find a job on this page. Paste the link of the job's own page, or type its details yourself."))),
    }
}

fn board_job(job: RawJob, company: Option<String>, company_from: &'static str, method: &'static str) -> Result<Extracted, Refusal> {
    if job.title.trim().is_empty() {
        return Err(Refusal::new("not_a_job", "The job board answered, but without a job title."));
    }
    let mut missing = Vec::new();
    if job.text.trim().len() < 40 {
        missing.push("description");
    }
    if job.places.is_empty() {
        missing.push("location");
    }
    Ok(Extracted {
        guess: json!({ "title": job.title, "company": company, "companyFrom": company_from }),
        job: Some(job),
        company,
        company_from,
        method,
        confidence: "high",
        missing,
    })
}

/// A Greenhouse form embedded in a company's own page: `?gh_jid=` in the
/// link and the board named by Greenhouse's embed script.
fn greenhouse_embed(html: &str, url: &Url) -> Option<(String, String)> {
    let id = url.query_pairs().find(|(k, _)| k == "gh_jid").map(|(_, v)| v.into_owned())?;
    if id.is_empty() || !id.chars().all(|c| c.is_ascii_digit()) || id.len() > 20 {
        return None;
    }
    let at = html.find("greenhouse.io/embed/job_board")?;
    let rest = &html[at..html.len().min(at + 300)];
    let board: String = rest.split("for=").nth(1)?.chars().take_while(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_').collect();
    segment_ok(&board).then_some((board, id))
}

fn meta(doc: &Html, property: &str) -> Option<String> {
    let sel = Selector::parse(&format!(r#"meta[property="{property}"], meta[name="{property}"]"#)).ok()?;
    let v = doc.select(&sel).next()?.value().attr("content")?.trim().to_string();
    (!v.is_empty()).then(|| v.chars().take(200).collect())
}

fn first_text(doc: &Html, selector: &str) -> Option<String> {
    let sel = Selector::parse(selector).ok()?;
    let t = n::element_text(doc.select(&sel).next()?);
    let t = t.split_whitespace().collect::<Vec<_>>().join(" ");
    (!t.is_empty()).then(|| t.chars().take(200).collect())
}

/// Words a job's page almost always has somewhere.
fn looks_like_a_job(text: &str) -> bool {
    let t = text.to_lowercase();
    ["responsibilit", "requirement", "qualification", "experience", "apply", "job description", "skills", "role"].iter().filter(|w| t.contains(*w)).count() >= 2
}

/// The one posting the page is about: the only one, or the one at this link.
fn pick(postings: Vec<Posting>, url: &Url) -> Result<Option<Posting>, Refusal> {
    if postings.len() <= 1 {
        return Ok(postings.into_iter().next());
    }
    let here = url.path().trim_end_matches('/').to_string();
    let mut same: Vec<Posting> = postings
        .into_iter()
        .filter(|p| Url::parse(&p.job.source_url).or_else(|_| url.join(&p.job.source_url)).is_ok_and(|u| u.path().trim_end_matches('/') == here))
        .collect();
    if same.len() == 1 {
        return Ok(same.pop());
    }
    Err(Refusal::new("not_a_job", "This page lists several jobs. Open the one you want and paste its link."))
}

async fn page(f: &Fetcher, link: &Link) -> anyhow::Result<Result<Extracted, Refusal>> {
    let (html, at) = f.get_html_at(link.fetch.as_str()).await?;
    // A short link that redirects to a job board (apply.workable.com/j/…
    // does): read the posting the board's way. One hop, never back here.
    if at.as_str() != link.fetch.as_str() {
        if let Ok(moved) = parse_link(at.as_str(), f.allowed_hosts()) {
            if moved.board != Board::Page {
                return from_board_api(f, &moved).await;
            }
        }
    }
    if let Some((board, id)) = greenhouse_embed(&html, &link.fetch) {
        if let Ok(p) = sources::greenhouse_posting(f, &board, &id).await {
            let (company, from) = match p.company {
                Some(c) => (Some(c), "board"),
                None => (Some(name_from_slug(&board)), "link"),
            };
            let mut job = p.job;
            job.source_url = link.fetch.to_string(); // the form is on the company's page
            return Ok(board_job(job, company, from, "greenhouse_api"));
        }
    }
    if let Some((company, slug)) = recruitee_on_page(&html, &at) {
        if let Ok(p) = sources::recruitee_posting(f, &company, &slug).await {
            let (name, from) = match p.company.clone() {
                Some(c) => (Some(c), "board"),
                None => (Some(name_from_slug(&company)), "link"),
            };
            let mut job = p.job;
            if job.places.is_empty() {
                job.places.extend(p.region);
            }
            job.source_url = link.fetch.to_string(); // the form is on the company's page
            return Ok(board_job(job, name, from, "recruitee_api"));
        }
    }
    let doc = Html::parse_document(&html);
    let site_name = meta(&doc, "og:site_name").map(|s| employer_of_site(&s)).filter(|s| !s.is_empty());
    // schema.org data: JSON-LD, else microdata (SmartRecruiters' pages)
    let mut postings = sources::jsonld_postings(&html, link.fetch.as_str());
    let mut method = "jsonld";
    if postings.is_empty() {
        postings = sources::microdata_postings(&html, link.fetch.as_str());
        method = "microdata";
    }
    match pick(postings, &link.fetch) {
        Err(r) => Ok(Err(r)),
        Ok(Some(p)) => {
            let company = page_employer(p.company, site_name);
            let from = if company.is_some() { "page" } else { "none" };
            let mut job = p.job;
            if job.places.is_empty() {
                job.places.extend(p.region);
            }
            // The apply page is the one the candidate pasted; a posting's own
            // `url` may name a listing page or another site.
            job.source_url = link.fetch.to_string();
            if company.is_none() {
                return Ok(Ok(Extracted {
                    guess: json!({ "title": job.title, "company": null, "location": job.places.first(), "text": job.text.chars().take(20_000).collect::<String>() }),
                    job: None,
                    company: None,
                    company_from: "none",
                    method,
                    confidence: "medium",
                    missing: vec!["company"],
                }));
            }
            Ok(board_job(job, company, from, method).map(|mut ex| {
                ex.confidence = "medium";
                ex
            }))
        }
        Ok(None) => {
            let text = n::page_text(&doc);
            let title = meta(&doc, "og:title").or_else(|| first_text(&doc, "h1")).or_else(|| first_text(&doc, "title"));
            if title.is_none() || !looks_like_a_job(&text) {
                return Ok(Err(Refusal::new(
                    "not_a_job",
                    "I couldn't find a job on this page. Paste the link of the job's own page, or type its details yourself.",
                )));
            }
            let mut missing = vec!["title", "company"];
            if text.trim().len() < 200 {
                missing.push("description");
            }
            Ok(Ok(Extracted {
                guess: json!({ "title": title, "company": site_name, "location": null, "text": text.chars().take(20_000).collect::<String>() }),
                job: None,
                company: None,
                company_from: "none",
                method: "page",
                confidence: "low",
                missing,
            }))
        }
    }
}

/// A fetch error, told to the candidate plainly.
pub fn classify(e: &anyhow::Error) -> Refusal {
    let s = format!("{e:#}");
    let has = |w: &str| s.contains(w);
    if has("private address refused") || has("no public address") || has("non-web address") {
        Refusal::new("unsafe_url", "This link leads to a private or internal address, which MATRIX never opens.")
    } else if has("robots.txt does not allow") {
        Refusal::new("robots", "This site asks automated readers not to open the page, so MATRIX didn't. You can type the job's details yourself.")
    } else if has("not a web page") {
        Refusal::new("not_html", "The link doesn't open a web page (it's a file or data). Paste the link of the job's page.")
    } else if has("response too large") {
        Refusal::new("too_large", "The page is too large to read.")
    } else if has("too many redirects") {
        Refusal::new("unreachable", "The link redirects too many times.")
    } else if has("returned HTTP 404") || has("returned HTTP 410") {
        Refusal::new("not_found", "The page isn't there any more. The job may have closed.")
    } else if let Some(code) = s.split("returned HTTP ").nth(1).map(|r| r.chars().take(3).collect::<String>()) {
        Refusal::new("http_error", format!("The site answered with an error (HTTP {code}). Try again later, or type the job's details yourself."))
    } else if has("unexpected JSON") {
        Refusal::new("unreadable", "The job board's answer couldn't be read. You can type the job's details yourself.")
    } else if has("timed out") || has("deadline") {
        Refusal::new("timeout", "The site took too long to answer. Try again later, or type the job's details yourself.")
    } else {
        Refusal::new("unreachable", "The site couldn't be reached. Check the link, or try again later.")
    }
}

/// The candidate's own copy of a pasted job: one per candidate and link.
pub fn job_id(user_id: Uuid, key: &str) -> String {
    let h = hex::encode(Sha256::digest(format!("{user_id}|{key}").as_bytes()));
    format!("ext-{}", &h[..20])
}

/// An employer the candidate's link named, known only to them.
pub fn company_id(user_id: Uuid, name: &str) -> String {
    let h = hex::encode(Sha256::digest(format!("{user_id}|{}", name.trim().to_lowercase()).as_bytes()));
    format!("ext-{}", &h[..16])
}

/// Two letters for the company's tile.
/// Two spellings of one employer: case, punctuation and legal suffixes
/// ("Pvt. Ltd.", "Inc") aside.
pub fn same_employer(a: &str, b: &str) -> bool {
    fn core(s: &str) -> String {
        const SUFFIXES: [&str; 14] = ["the", "ltd", "limited", "pvt", "private", "inc", "llc", "llp", "co", "corp", "corporation", "company", "gmbh", "plc"];
        s.to_lowercase()
            .split(|c: char| !c.is_alphanumeric())
            .filter(|w| !w.is_empty() && !SUFFIXES.contains(w))
            .collect()
    }
    let a = core(a);
    !a.is_empty() && a == core(b)
}

pub fn initials(name: &str) -> String {
    let words: Vec<&str> = name.split_whitespace().filter(|w| w.chars().next().is_some_and(char::is_alphanumeric)).collect();
    let s: String = match words.as_slice() {
        [] => "?".into(),
        [one] => one.chars().filter(|c| c.is_alphanumeric()).take(2).collect(),
        [a, b, ..] => a.chars().take(1).chain(b.chars().take(1)).collect(),
    };
    s.to_uppercase()
}

/// A tint for the tile, the same for the same name.
pub fn tint(name: &str) -> &'static str {
    const TINTS: [&str; 8] = ["#1d4ed8", "#0f766e", "#7c3aed", "#b45309", "#be123c", "#0369a1", "#4d7c0f", "#475569"];
    let h = Sha256::digest(name.to_lowercase().as_bytes());
    TINTS[h[0] as usize % TINTS.len()]
}

/// The apply page to store: the posting's own page when it is a public web
/// address, else the link the candidate pasted. (A board's answer could
/// name any address; the cloud browser checks again before opening it.)
pub fn apply_page(posting_url: &str, link: &Link) -> String {
    match parse_link(posting_url, &[]) {
        Ok(l) => l.fetch.to_string(),
        Err(_) => link.fetch.to_string(),
    }
}

/// The site's host without "www.", for matching a company MATRIX knows.
pub fn site_host(url: &str) -> Option<String> {
    let u = Url::parse(url).ok()?;
    let h = u.host_str()?.to_ascii_lowercase();
    Some(h.strip_prefix("www.").unwrap_or(&h).to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn same_employer_ignores_case_punctuation_and_suffixes() {
        assert!(same_employer("Anywhere Labs", "anywhere labs pvt. ltd."));
        assert!(same_employer("The Acme Company, Inc.", "ACME"));
        assert!(!same_employer("Anywhere Labs", "E2E Embedded Ltd"));
        assert!(!same_employer("Ltd", "Pvt Ltd"));
        assert!(!same_employer("", ""));
    }

    fn link(s: &str) -> Link {
        parse_link(s, &[]).unwrap_or_else(|r| panic!("{s}: {r:?}"))
    }
    fn refused(s: &str) -> &'static str {
        parse_link(s, &[]).map(|l| panic!("{s} was accepted as {}", l.fetch)).unwrap_err().code
    }

    #[test]
    fn unsafe_and_malformed_links_are_refused() {
        for s in [
            "http://localhost:8080/api/health",
            "http://127.0.0.1/",
            "http://10.0.0.8/jobs",
            "http://169.254.169.254/latest/meta-data/",
            "http://[::1]/",
            "http://[fd00::1]/",
            "http://[::ffff:10.0.0.1]/",
            "http://db:5432/",
            "http://api/",
            "https://intranet.corp/jobs/1",
            "https://printer.local/",
            "https://metadata.google.internal/computeMetadata/v1/",
            "https://example.com:6379/",
            "http://0.0.0.0/",
            "http://100.64.0.1/",
        ] {
            assert_eq!(refused(s), "unsafe_url", "{s}");
        }
        for s in ["", "   ", "file:///etc/passwd", "ftp://example.com/job", "javascript:alert(1)", "https://user:pass@example.com/job", "gopher://example.com/"] {
            assert_eq!(refused(s), "invalid_url", "{s:?}");
        }
        assert_eq!(refused(&format!("https://example.com/{}", "a".repeat(2100))), "invalid_url");
    }

    #[test]
    fn the_test_allow_list_lets_only_named_hosts_through() {
        let allow = ["host.docker.internal".to_string()];
        assert!(parse_link("http://host.docker.internal:8096/careers/1", &allow).is_ok());
        assert_eq!(parse_link("http://127.0.0.1:8096/careers/1", &allow).unwrap_err().code, "unsafe_url");
        assert_eq!(parse_link("http://db:5432/", &allow).unwrap_err().code, "unsafe_url");
    }

    #[test]
    fn links_are_tidied_into_one_key_per_job() {
        let a = link("jobs.lever.co/Acme/7f3e2c1a-0000-4000-8000-000000000001/apply?lever-source=LinkedIn&utm_source=x#top");
        assert_eq!(a.board, Board::Lever { host: "jobs.lever.co".into(), site: "Acme".into(), id: "7f3e2c1a-0000-4000-8000-000000000001".into() });
        assert_eq!(a.key, "https://jobs.lever.co/acme/7f3e2c1a-0000-4000-8000-000000000001");
        assert_eq!(a.fetch.query(), None, "tracking removed");
        assert_eq!(a.fetch.fragment(), None);
        let b = link("https://jobs.lever.co/acme/7F3E2C1A-0000-4000-8000-000000000001");
        assert_eq!(a.key, b.key, "case and /apply don't make a second job");

        let p1 = link("https://careers.example.com/jobs/42/?utm_campaign=x&b=2&a=1");
        let p2 = link("http://www.careers.example.com/jobs/42?a=1&b=2&gclid=zz");
        assert_eq!(p1.fetch.as_str(), "https://careers.example.com/jobs/42?a=1&b=2");
        assert_eq!(p2.key.replace("www.", ""), p2.key);
        assert_eq!(p1.key, "https://careers.example.com/jobs/42?a=1&b=2");
        assert_eq!(p2.key, p1.key, "scheme, www, order and tracking don't make a second job");
        assert_eq!(link("https://careers.example.com/jobs?gh_jid=123").fetch.query(), Some("gh_jid=123"), "job ids in the query are kept");
    }

    #[test]
    fn job_boards_are_recognised() {
        assert_eq!(link("https://boards.greenhouse.io/acme/jobs/4012345").board, Board::Greenhouse { board: "acme".into(), id: "4012345".into() });
        assert_eq!(link("https://job-boards.greenhouse.io/acme/jobs/4012345?gh_src=abc").board, Board::Greenhouse { board: "acme".into(), id: "4012345".into() });
        assert_eq!(link("https://boards.greenhouse.io/embed/job_app?for=acme&token=4012345").board, Board::Greenhouse { board: "acme".into(), id: "4012345".into() });
        assert_eq!(link("https://jobs.eu.lever.co/acme/abc-123").board, Board::Lever { host: "jobs.eu.lever.co".into(), site: "acme".into(), id: "abc-123".into() });
        assert_eq!(link("https://jobs.ashbyhq.com/acme/0b1c-22/application").board, Board::Ashby { board: "acme".into(), id: "0b1c-22".into() });
        assert_eq!(link("https://apply.workable.com/acme/j/AB12CD34EF/").board, Board::Workable { account: "acme".into(), shortcode: "AB12CD34EF".into() });
        assert_eq!(link("https://jobs.smartrecruiters.com/Acme/744000012345678-frontend-developer").board, Board::SmartRecruiters { company: "Acme".into(), id: "744000012345678".into() });
        assert_eq!(
            link("https://acme.wd5.myworkdayjobs.com/en-US/External/job/Bengaluru/Frontend-Developer_JR-1234").board,
            Board::Workday { host: "acme.wd5.myworkdayjobs.com".into(), tenant: "acme".into(), site: "External".into(), path: "/job/Bengaluru/Frontend-Developer_JR-1234".into() }
        );
        assert_eq!(
            link("https://acme.wd1.myworkdayjobs.com/Careers/job/Pune/Analyst_R-1").board,
            Board::Workday { host: "acme.wd1.myworkdayjobs.com".into(), tenant: "acme".into(), site: "Careers".into(), path: "/job/Pune/Analyst_R-1".into() }
        );
        // a board's address shape we don't know is read as a page, never guessed
        assert_eq!(link("https://boards.greenhouse.io/acme").board, Board::Page);
        assert_eq!(link("https://jobs.lever.co/acme").board, Board::Page);
        assert_eq!(link("https://jobs.smartrecruiters.com/Acme/not-a-number").board, Board::Page);
        assert_eq!(link("https://careers.example.com/jobs/1").board, Board::Page);
        // ids can't carry path tricks into the board's API address
        assert_eq!(link("https://jobs.lever.co/acme/..%2F..%2Fadmin").board, Board::Page);
    }

    #[test]
    fn greenhouse_embeds_on_company_pages() {
        let url = Url::parse("https://careers.example.com/jobs?gh_jid=4012345").unwrap();
        let html = r#"<div id="grnhse_app"></div><script src="https://boards.greenhouse.io/embed/job_board/js?for=acme"></script>"#;
        assert_eq!(greenhouse_embed(html, &url), Some(("acme".into(), "4012345".into())));
        assert_eq!(greenhouse_embed("<p>no embed</p>", &url), None);
        assert_eq!(greenhouse_embed(html, &Url::parse("https://careers.example.com/jobs").unwrap()), None);
    }

    #[test]
    fn one_posting_per_page() {
        let html = |items: &str| format!(r#"<script type="application/ld+json">{items}</script>"#);
        let one = r#"{"@context":"https://schema.org","@type":"JobPosting","title":"Frontend Developer","hiringOrganization":{"@type":"Organization","name":"Acme Labs"},"jobLocation":{"address":{"addressLocality":"Vadodara"}},"description":"<p>Build React apps.</p>"}"#;
        let url = Url::parse("https://careers.example.com/jobs/1").unwrap();
        let p = pick(sources::jsonld_postings(&html(one), url.as_str()), &url).unwrap().unwrap();
        assert_eq!(p.job.title, "Frontend Developer");
        assert_eq!(p.company.as_deref(), Some("Acme Labs"));
        let many = format!(
            "[{}, {}]",
            r#"{"@type":"JobPosting","title":"A","url":"https://careers.example.com/jobs/2"}"#,
            r#"{"@type":"JobPosting","title":"B","url":"https://careers.example.com/jobs/3"}"#
        );
        assert_eq!(pick(sources::jsonld_postings(&html(&many), url.as_str()), &url).unwrap_err().code, "not_a_job");
        let here = Url::parse("https://careers.example.com/jobs/3").unwrap();
        assert_eq!(pick(sources::jsonld_postings(&html(&many), here.as_str()), &here).unwrap().unwrap().job.title, "B");
    }

    #[test]
    fn keka_and_recruitee_links_are_boards() {
        let l = parse_link("https://Aubergine.keka.com/careers/jobdetails/145382?source=x", &[]).unwrap();
        assert_eq!(l.board, Board::Keka { tenant: "aubergine".into(), id: "145382".into() });
        assert_eq!(l.key, "https://aubergine.keka.com/careers/jobdetails/145382");
        assert_eq!(parse_link("https://aubergine.keka.com/careers/", &[]).unwrap().board, Board::Page);
        assert_eq!(parse_link("https://a.b.keka.com/careers/jobdetails/1", &[]).unwrap().board, Board::Page);
        let l = parse_link("https://bunq.recruitee.com/o/branch-manager-france", &[]).unwrap();
        assert_eq!(l.board, Board::Recruitee { company: "bunq".into(), slug: "branch-manager-france".into() });
        assert_eq!(l.board.source_kind(), None);
    }

    #[test]
    fn a_site_name_becomes_the_employer() {
        assert_eq!(employer_of_site("SAP Careers"), "SAP");
        assert_eq!(employer_of_site("Careers at Acme"), "Acme");
        assert_eq!(employer_of_site("Hollis"), "Hollis");
        assert_eq!(page_employer(Some("SAP Careers".into()), None).as_deref(), Some("SAP"), "the posting's own name, cut");
        assert_eq!(page_employer(Some("Acme Labs".into()), Some("Acme".into())).as_deref(), Some("Acme Labs"));
        assert_eq!(page_employer(Some("  ".into()), Some("Acme".into())).as_deref(), Some("Acme"));
        assert_eq!(page_employer(None, None), None);
        assert_eq!(employer_of_site("Careers"), "Careers", "nothing left: kept");
    }

    #[test]
    fn a_careers_site_on_recruitee_is_read_through_its_api() {
        // live, 22 Dec 2026: careers.bunq.com is a Framer site that loads the job from Recruitee
        let html = r#"<script>fetch("https://bunq.recruitee.com/api/offers/" + encodeURIComponent(slug))</script>"#;
        let at = Url::parse("https://careers.bunq.com/positions/branch-manager-france").unwrap();
        assert_eq!(recruitee_on_page(html, &at), Some(("bunq".into(), "branch-manager-france".into())));
        assert_eq!(recruitee_on_page(html, &Url::parse("https://careers.bunq.com/").unwrap()), None, "no job in the address");
        let two = format!("{html} https://other.recruitee.com/api/offers/");
        assert_eq!(recruitee_on_page(&two, &at), None, "two companies: not one job");
        assert_eq!(recruitee_on_page("<p>no api</p>", &at), None);
    }

    #[test]
    fn fetch_errors_are_told_plainly() {
        let c = |m: &str| classify(&anyhow::anyhow!(m.to_string())).code;
        assert_eq!(c("private address refused: http://10.0.0.1/"), "unsafe_url");
        assert_eq!(c("request to https://x failed: error sending request: the name has no public address"), "unsafe_url");
        assert_eq!(c("robots.txt does not allow https://x/jobs/1"), "robots");
        assert_eq!(c("not a web page: https://x/cv.pdf is application/pdf"), "not_html");
        assert_eq!(c("response too large"), "too_large");
        assert_eq!(c("https://x/jobs/1 returned HTTP 404"), "not_found");
        assert_eq!(c("https://x/jobs/1 returned HTTP 503"), "http_error");
        assert!(classify(&anyhow::anyhow!("https://x returned HTTP 503")).message.contains("503"));
        assert_eq!(c("unexpected JSON from https://api.lever.co/v0/postings/a/b"), "unreadable");
        assert_eq!(c("request to https://x failed: operation timed out"), "timeout");
        assert!(!Refusal::manual_ok("unsafe_url") && !Refusal::manual_ok("invalid_url") && Refusal::manual_ok("robots"));
    }

    #[test]
    fn owned_ids_and_names() {
        let u1 = Uuid::new_v4();
        let u2 = Uuid::new_v4();
        assert_eq!(job_id(u1, "https://a/1"), job_id(u1, "https://a/1"));
        assert_ne!(job_id(u1, "https://a/1"), job_id(u2, "https://a/1"), "one candidate's copy never meets another's");
        assert!(job_id(u1, "k").starts_with("ext-"));
        assert_eq!(company_id(u1, "Acme Labs"), company_id(u1, " acme labs "));
        assert_eq!(name_from_slug("acme-corp_india"), "Acme Corp India");
        assert_eq!(initials("Acme Labs"), "AL");
        assert_eq!(initials("acme"), "AC");
        assert_eq!(initials(""), "?");
        assert_eq!(tint("Acme"), tint("ACME"));
        assert_eq!(site_host("https://www.Example.com/careers").as_deref(), Some("example.com"));
        assert!(looks_like_a_job("Requirements: 2 years of experience. Apply now."));
        assert!(!looks_like_a_job("Welcome to our bakery. Fresh bread daily."));
    }

    #[test]
    fn a_boards_page_address_is_kept_only_when_public() {
        let l = link("https://boards.greenhouse.io/acme/jobs/1");
        assert_eq!(apply_page("https://job-boards.greenhouse.io/acme/jobs/1", &l), "https://job-boards.greenhouse.io/acme/jobs/1");
        assert_eq!(apply_page("http://169.254.169.254/latest", &l), l.fetch.to_string());
        assert_eq!(apply_page("not a url", &l), l.fetch.to_string());
    }
}
