//! One adapter per kind of official source. Each returns the openings the
//! source currently publishes for Gujarat (or with no location stated).

use anyhow::Context;
use chrono::{DateTime, Utc};
use regex::Regex;
use scraper::{Html, Selector};
use serde::Deserialize;
use serde_json::{json, Value};
use url::Url;

use super::{fetch::Fetcher, normalize as n};

/// A listing as read from its source, before normalisation.
#[derive(Debug, Default, Clone)]
pub struct RawJob {
    pub external_id: String,
    pub title: String,
    pub places: Vec<String>,
    pub text: String,
    pub source_url: String,
    pub posted_at: Option<DateTime<Utc>>,
    pub valid_through: Option<DateTime<Utc>>,
    pub job_type: Option<String>,
    pub work_mode: Option<String>,
    pub experience_text: Option<String>,
    pub department: Option<String>,
    pub skills: Vec<String>,
}

#[derive(Debug, Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum Source {
    Lever {
        site: String,
    },
    Workable {
        account: String,
    },
    /// Ashby's public job board (jobs.ashbyhq.com/{board}).
    Ashby {
        board: String,
    },
    Workday {
        host: String,
        tenant: String,
        site: String,
        search: String,
    },
    Keka {
        subdomain: String,
        embed: String,
    },
    Jsonld {
        url: String,
    },
    Links {
        url: String,
        pattern: String,
        #[serde(default)]
        follow: bool,
        /// Regex over a followed job page's text whose first group is the job's
        /// location, e.g. `Location (.+?) Work Experience`. When set, the page
        /// is never searched for a Gujarat city instead (menus often list one).
        #[serde(default)]
        location: Option<String>,
        /// Take a followed page's title from its `<title>` (minus the site
        /// name) instead of its first heading, for sites whose `<h1>` is a banner.
        #[serde(default, rename = "pageTitle")]
        page_title: bool,
    },
    Manual,
}

impl Source {
    pub fn from_row(kind: &str, config: &Value) -> anyhow::Result<Self> {
        let mut v = config.clone();
        if !v.is_object() {
            v = json!({});
        }
        v["kind"] = Value::String(kind.to_string());
        serde_json::from_value(v).with_context(|| format!("invalid {kind} source config"))
    }

    pub async fn fetch(&self, f: &Fetcher) -> anyhow::Result<Vec<RawJob>> {
        match self {
            Source::Lever { site } => lever(f, site).await,
            Source::Workable { account } => workable(f, account).await,
            Source::Ashby { board } => ashby(f, board).await,
            Source::Workday {
                host,
                tenant,
                site,
                search,
            } => workday(f, host, tenant, site, search).await,
            Source::Keka { subdomain, embed } => keka(f, subdomain, embed).await,
            Source::Jsonld { url } => {
                let html = f.get_text(url).await?;
                Ok(jsonld_jobs(&html, url)
                    .into_iter()
                    .filter(in_scope)
                    .collect())
            }
            Source::Links {
                url,
                pattern,
                follow,
                location,
                page_title,
            } => links(f, url, pattern, *follow, location.as_deref(), *page_title).await,
            Source::Manual => Ok(Vec::new()),
        }
    }
}

/// Gujarat openings, plus listings that state no location at all.
fn in_scope(j: &RawJob) -> bool {
    j.places.is_empty() || j.places.iter().any(|p| n::is_gujarat(p))
}

/* ----------------------------------------------------------------- Lever */

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct LeverPosting {
    id: String,
    text: String,
    #[serde(default)]
    categories: LeverCategories,
    created_at: Option<i64>,
    #[serde(default)]
    description_plain: String,
    #[serde(default)]
    lists: Vec<LeverList>,
    #[serde(default)]
    additional_plain: String,
    hosted_url: String,
    workplace_type: Option<String>,
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct LeverCategories {
    commitment: Option<String>,
    department: Option<String>,
    location: Option<String>,
    all_locations: Option<Vec<String>>,
}

#[derive(Deserialize)]
struct LeverList {
    text: String,
    content: String,
}

async fn lever(f: &Fetcher, site: &str) -> anyhow::Result<Vec<RawJob>> {
    let url = format!("https://api.lever.co/v0/postings/{site}?mode=json");
    let postings: Vec<LeverPosting> = f.get_json(&url).await?;
    Ok(postings.into_iter().map(lever_job).filter(in_scope).collect())
}

fn lever_job(p: LeverPosting) -> RawJob {
    let mut places = p.categories.all_locations.clone().unwrap_or_default();
    if let Some(l) = &p.categories.location {
        places.push(l.clone());
    }
    let mut text = p.description_plain.clone();
    for l in &p.lists {
        text.push_str(&format!("\n{}\n{}", l.text, n::fragment_text(&l.content)));
    }
    text.push('\n');
    text.push_str(&p.additional_plain);
    RawJob {
        external_id: p.id,
        title: n::clean_title(&p.text),
        places,
        text: n::tidy_lines(&text),
        source_url: p.hosted_url,
        posted_at: p.created_at.and_then(DateTime::from_timestamp_millis),
        job_type: p.categories.commitment,
        work_mode: p.workplace_type,
        department: p.categories.department,
        ..Default::default()
    }
}

/* -------------------------------------------------------------- Workable */

#[derive(Deserialize)]
struct WorkableAccount {
    /// The employer's name, as its Workable account states it.
    #[serde(default)]
    name: Option<String>,
    jobs: Vec<WorkableJob>,
}

#[derive(Deserialize)]
struct WorkableJob {
    title: String,
    shortcode: String,
    employment_type: Option<String>,
    #[serde(default)]
    telecommuting: bool,
    department: Option<String>,
    url: String,
    published_on: Option<String>,
    created_at: Option<String>,
    city: Option<String>,
    #[serde(default)]
    locations: Vec<WorkableLocation>,
    description: Option<String>,
    experience: Option<String>,
}

#[derive(Deserialize)]
struct WorkableLocation {
    city: Option<String>,
}

async fn workable(f: &Fetcher, account: &str) -> anyhow::Result<Vec<RawJob>> {
    let url = format!("https://apply.workable.com/api/v1/widget/accounts/{account}?details=true");
    let acc: WorkableAccount = f.get_json(&url).await?;
    Ok(acc.jobs.into_iter().map(workable_job).filter(in_scope).collect())
}

fn workable_job(j: WorkableJob) -> RawJob {
    let mut places: Vec<String> = j.locations.iter().filter_map(|l| l.city.clone()).collect();
    if let Some(c) = j.city {
        places.push(c);
    }
    RawJob {
        external_id: j.shortcode,
        title: n::clean_title(&j.title),
        places,
        text: j.description.as_deref().map(n::fragment_text).unwrap_or_default(),
        source_url: j.url,
        posted_at: j.published_on.or(j.created_at).as_deref().and_then(n::parse_date),
        job_type: j.employment_type,
        work_mode: j.telecommuting.then(|| "remote".to_string()),
        experience_text: j.experience,
        department: j.department,
        ..Default::default()
    }
}

/* ----------------------------------------------------------------- Ashby */

#[derive(Deserialize)]
struct AshbyBoard {
    jobs: Vec<AshbyJob>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct AshbyJob {
    id: String,
    title: String,
    department: Option<String>,
    employment_type: Option<String>,
    location: Option<String>,
    #[serde(default)]
    secondary_locations: Vec<AshbyPlace>,
    address: Option<AshbyAddress>,
    published_at: Option<String>,
    #[serde(default = "listed")]
    is_listed: bool,
    workplace_type: Option<String>,
    job_url: String,
    #[serde(default)]
    description_plain: String,
}

fn listed() -> bool {
    true
}

#[derive(Deserialize)]
struct AshbyPlace {
    location: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct AshbyAddress {
    postal_address: Option<AshbyPostal>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct AshbyPostal {
    address_locality: Option<String>,
    address_region: Option<String>,
}

async fn ashby(f: &Fetcher, board: &str) -> anyhow::Result<Vec<RawJob>> {
    let url = format!("https://api.ashbyhq.com/posting-api/job-board/{board}");
    let b: AshbyBoard = f.get_json(&url).await?;
    Ok(b.jobs.into_iter().filter(|j| j.is_listed).map(ashby_job).filter(in_scope).collect())
}

fn ashby_job(j: AshbyJob) -> RawJob {
    let mut places: Vec<String> = j.location.into_iter().collect();
    places.extend(j.secondary_locations.into_iter().filter_map(|p| p.location));
    if let Some(p) = j.address.and_then(|a| a.postal_address) {
        places.extend(p.address_locality.into_iter().chain(p.address_region));
    }
    RawJob {
        external_id: j.id,
        title: n::clean_title(&j.title),
        places,
        text: n::tidy_lines(&j.description_plain),
        source_url: j.job_url,
        posted_at: j.published_at.as_deref().and_then(n::parse_date),
        job_type: j.employment_type,
        work_mode: j.workplace_type.map(|w| w.to_lowercase()),
        department: j.department,
        ..Default::default()
    }
}

/* --------------------------------------------------------------- Workday */

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct WdList {
    #[serde(default)]
    total: usize,
    #[serde(default)]
    job_postings: Vec<WdPosting>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct WdPosting {
    external_path: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct WdDetail {
    job_posting_info: WdInfo,
    #[serde(default)]
    hiring_organization: Option<WdOrg>,
}

#[derive(Deserialize)]
struct WdOrg {
    name: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct WdInfo {
    id: Option<String>,
    title: String,
    #[serde(default)]
    job_description: String,
    location: Option<String>,
    #[serde(default)]
    additional_locations: Vec<String>,
    posted_on: Option<String>,
    start_date: Option<String>,
    end_date: Option<String>,
    time_type: Option<String>,
    remote_type: Option<String>,
    external_url: Option<String>,
    job_req_id: Option<String>,
}

async fn workday(
    f: &Fetcher,
    host: &str,
    tenant: &str,
    site: &str,
    search: &str,
) -> anyhow::Result<Vec<RawJob>> {
    let base = format!("https://{host}/wday/cxs/{tenant}/{site}");
    let mut paths = Vec::new();
    let mut offset = 0;
    loop {
        let body =
            json!({ "appliedFacets": {}, "limit": 20, "offset": offset, "searchText": search });
        let page: WdList = f.post_json(&format!("{base}/jobs"), &body).await?;
        let n_page = page.job_postings.len();
        paths.extend(
            page.job_postings
                .into_iter()
                .filter_map(|p| p.external_path),
        );
        offset += 20;
        if n_page < 20 || offset >= page.total.min(100) {
            break;
        }
    }
    let now = Utc::now();
    let mut out = Vec::new();
    // each detail is a separate request; cap per source to stay polite
    for path in paths.into_iter().take(30) {
        let d: WdDetail = match f.get_json(&format!("{base}{path}")).await {
            Ok(d) => d,
            Err(e) => {
                tracing::warn!("workday detail {path}: {e:#}");
                continue;
            }
        };
        let job = workday_job(d.job_posting_info, host, site, &path, now);
        // the search is full-text; keep only roles actually located in Gujarat
        if job.places.iter().any(|p| n::is_gujarat(p)) {
            out.push(job);
        }
    }
    Ok(out)
}

fn workday_job(i: WdInfo, host: &str, site: &str, path: &str, now: DateTime<Utc>) -> RawJob {
    let mut places = i.additional_locations.clone();
    if let Some(l) = &i.location {
        places.insert(0, l.clone());
    }
    RawJob {
        external_id: i.job_req_id.or(i.id).unwrap_or_else(|| path.to_string()),
        title: n::clean_title(&i.title),
        places,
        text: n::fragment_text(&i.job_description),
        source_url: i.external_url.unwrap_or_else(|| format!("https://{host}/{site}{path}")),
        posted_at: i
            .start_date
            .as_deref()
            .and_then(n::parse_date)
            .or_else(|| i.posted_on.as_deref().and_then(|p| n::parse_relative_posted(p, now))),
        valid_through: i.end_date.as_deref().and_then(n::parse_date),
        job_type: i.time_type,
        work_mode: i.remote_type,
        ..Default::default()
    }
}

/* ------------------------------------------------------------------ Keka */

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct KekaJob {
    id: i64,
    title: String,
    #[serde(default)]
    description: String,
    department_name: Option<String>,
    #[serde(default)]
    job_locations: Vec<KekaLocation>,
    experience: Option<String>,
    published_on: Option<String>,
    #[serde(default)]
    skill_names: Vec<Value>,
}

#[derive(Deserialize)]
struct KekaLocation {
    city: Option<String>,
    name: Option<String>,
}

async fn keka(f: &Fetcher, subdomain: &str, embed: &str) -> anyhow::Result<Vec<RawJob>> {
    let url = format!("https://{subdomain}.keka.com/careers/api/embedjobs/default/active/{embed}");
    let jobs: Vec<KekaJob> = f.get_json(&url).await?;
    Ok(jobs.into_iter().map(|j| keka_job(j, subdomain)).filter(in_scope).collect())
}

fn keka_job(j: KekaJob, subdomain: &str) -> RawJob {
    RawJob {
        external_id: j.id.to_string(),
        title: n::clean_title(&j.title),
        places: j
            .job_locations
            .iter()
            .filter_map(|l| l.city.clone().or_else(|| l.name.clone()))
            .filter(|c| !c.trim().is_empty())
            .collect(),
        text: n::fragment_text(&j.description),
        source_url: format!("https://{subdomain}.keka.com/careers/jobdetails/{}", j.id),
        posted_at: j.published_on.as_deref().and_then(n::parse_date),
        experience_text: j.experience,
        department: j.department_name,
        skills: j
            .skill_names
            .iter()
            .filter_map(|v| match v {
                Value::String(s) => Some(s.clone()),
                Value::Object(o) => o.get("name").and_then(Value::as_str).map(str::to_string),
                _ => None,
            })
            .collect(),
        ..Default::default()
    }
}

/* ------------------------------------ one posting, read for Apply Anywhere */

/// A single posting a candidate pasted the link of, read from its job
/// board's public API, with the employer's name when the board states it.
/// Unlike the crawl, no location filter applies.
#[derive(Debug)]
pub struct Posting {
    pub job: RawJob,
    pub company: Option<String>,
    /// Where the job is when no town is given: the country, or where
    /// applicants for a remote job must live. Never used by the crawl, whose
    /// location filter keeps jobs with no place.
    pub region: Option<String>,
}

pub async fn lever_posting(f: &Fetcher, api: &str, site: &str, id: &str) -> anyhow::Result<Posting> {
    let p: LeverPosting = f.get_json(&format!("https://{api}/v0/postings/{site}/{id}?mode=json")).await?;
    Ok(Posting { job: lever_job(p), company: None, region: None })
}

pub async fn ashby_posting(f: &Fetcher, board: &str, id: &str) -> anyhow::Result<Option<Posting>> {
    let b: AshbyBoard = f.get_json(&format!("https://api.ashbyhq.com/posting-api/job-board/{board}")).await?;
    Ok(ashby_find(b, id))
}

fn ashby_find(b: AshbyBoard, id: &str) -> Option<Posting> {
    b.jobs.into_iter().find(|j| j.id.eq_ignore_ascii_case(id)).map(|j| Posting { job: ashby_job(j), company: None, region: None })
}

pub async fn workable_posting(f: &Fetcher, account: &str, shortcode: &str) -> anyhow::Result<Option<Posting>> {
    let acc: WorkableAccount = f.get_json(&format!("https://apply.workable.com/api/v1/widget/accounts/{account}?details=true")).await?;
    Ok(workable_find(acc, shortcode))
}

fn workable_find(acc: WorkableAccount, shortcode: &str) -> Option<Posting> {
    let company = acc.name.filter(|n| !n.trim().is_empty());
    acc.jobs.into_iter().find(|j| j.shortcode.eq_ignore_ascii_case(shortcode)).map(|j| Posting { job: workable_job(j), company, region: None })
}

/// `path` is the job's part of the link, from `/job/` on.
pub async fn workday_posting(f: &Fetcher, host: &str, tenant: &str, site: &str, path: &str) -> anyhow::Result<Posting> {
    let d: WdDetail = f.get_json(&format!("https://{host}/wday/cxs/{tenant}/{site}{path}")).await?;
    let company = d.hiring_organization.and_then(|o| o.name).and_then(|o| workday_employer(&o, tenant));
    Ok(Posting { job: workday_job(d.job_posting_info, host, site, path, Utc::now()), company, region: None })
}

/// The employer from Workday's hiring organisation, which is a legal entity
/// and often starts with an internal code: "2100 NVIDIA USA", "IL00 Mellanox
/// Technologies Ltd" on NVIDIA's site. After a code, the tenant's own name is
/// kept when it is there; a subsidiary's name is dropped (None: the caller
/// names the employer from the site). Without a code the name is kept.
fn workday_employer(org: &str, tenant: &str) -> Option<String> {
    let words: Vec<&str> = org.split_whitespace().collect();
    let Some(first) = words.first() else {
        return None;
    };
    if !first.chars().any(|c| c.is_ascii_digit()) {
        return Some(words.join(" "));
    }
    words[1..]
        .iter()
        .map(|w| w.trim_matches(|c: char| !c.is_alphanumeric()))
        .find(|w| w.eq_ignore_ascii_case(tenant))
        .map(str::to_string)
}

#[derive(Deserialize)]
struct GhJob {
    id: i64,
    title: String,
    absolute_url: Option<String>,
    #[serde(default)]
    content: String,
    location: Option<GhName>,
    #[serde(default)]
    offices: Vec<GhName>,
    #[serde(default)]
    departments: Vec<GhName>,
    first_published: Option<String>,
    updated_at: Option<String>,
    company_name: Option<String>,
}

#[derive(Deserialize)]
struct GhName {
    name: Option<String>,
}

/// Greenhouse's job-board API sends the description HTML-escaped.
fn html_maybe_escaped(s: &str) -> String {
    if s.contains("&lt;") {
        n::fragment_text(&n::fragment_text(s))
    } else {
        n::fragment_text(s)
    }
}

/// "Hybrid", "Remote", "On-site": a location that only names a way of
/// working. Greenhouse boards often put that in the location and the town
/// in the job's offices.
fn work_mode_word(place: &str) -> Option<&'static str> {
    match place.trim().to_lowercase().as_str() {
        "hybrid" => Some("hybrid"),
        "remote" | "fully remote" | "100% remote" => Some("remote"),
        "on-site" | "onsite" | "on site" | "in office" | "in-office" | "office" => Some("on-site"),
        _ => None,
    }
}

fn greenhouse_job(j: GhJob, board: &str) -> Posting {
    let location = j.location.and_then(|l| l.name).filter(|l| !l.trim().is_empty());
    let mode = location.as_deref().and_then(work_mode_word);
    let offices: Vec<String> = j.offices.into_iter().filter_map(|o| o.name).filter(|o| !o.trim().is_empty()).collect();
    // "Remote" stays the place when no office is named: it is where the job is.
    let places = if mode.is_some() && !offices.is_empty() { offices } else { location.into_iter().collect() };
    RawJob {
        external_id: j.id.to_string(),
        title: n::clean_title(&j.title),
        places,
        work_mode: mode.map(str::to_string),
        text: html_maybe_escaped(&j.content),
        source_url: j.absolute_url.unwrap_or_else(|| format!("https://job-boards.greenhouse.io/{board}/jobs/{}", j.id)),
        posted_at: j.first_published.or(j.updated_at).as_deref().and_then(n::parse_date),
        department: j.departments.into_iter().find_map(|d| d.name),
        ..Default::default()
    }
    .into_posting(j.company_name)
}

pub async fn greenhouse_posting(f: &Fetcher, board: &str, id: &str) -> anyhow::Result<Posting> {
    let j: GhJob = f.get_json(&format!("https://boards-api.greenhouse.io/v1/boards/{board}/jobs/{id}")).await?;
    let mut p = greenhouse_job(j, board);
    if p.company.is_none() {
        // older answers leave the name out; the board itself has it
        let b: GhName = f.get_json(&format!("https://boards-api.greenhouse.io/v1/boards/{board}")).await?;
        p.company = b.name.filter(|n| !n.trim().is_empty());
    }
    Ok(p)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SrPosting {
    id: String,
    name: String,
    company: Option<GhName>,
    location: Option<SrLocation>,
    type_of_employment: Option<SrLabel>,
    experience_level: Option<SrLabel>,
    job_ad: Option<SrJobAd>,
    released_date: Option<String>,
    posting_url: Option<String>,
}

#[derive(Deserialize)]
struct SrLabel {
    label: Option<String>,
}

#[derive(Deserialize)]
struct SrLocation {
    city: Option<String>,
    region: Option<String>,
    country: Option<String>,
    #[serde(default)]
    remote: bool,
}

#[derive(Deserialize)]
struct SrJobAd {
    sections: Option<SrSections>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SrSections {
    job_description: Option<SrSection>,
    qualifications: Option<SrSection>,
    additional_information: Option<SrSection>,
}

#[derive(Deserialize)]
struct SrSection {
    title: Option<String>,
    text: Option<String>,
}

fn smartrecruiters_job(p: SrPosting, company_slug: &str) -> Posting {
    let mut text = String::new();
    if let Some(s) = p.job_ad.and_then(|a| a.sections) {
        for sec in [s.job_description, s.qualifications, s.additional_information].into_iter().flatten() {
            if let Some(t) = sec.title {
                text.push_str(&t);
                text.push('\n');
            }
            text.push_str(&n::fragment_text(sec.text.as_deref().unwrap_or_default()));
            text.push('\n');
        }
    }
    let places: Vec<String> = p.location.as_ref().map(|l| [&l.city, &l.region, &l.country].into_iter().flatten().take(1).cloned().collect()).unwrap_or_default();
    RawJob {
        source_url: p.posting_url.unwrap_or_else(|| format!("https://jobs.smartrecruiters.com/{company_slug}/{}", p.id)),
        external_id: p.id,
        title: n::clean_title(&p.name),
        places,
        text: n::tidy_lines(&text),
        posted_at: p.released_date.as_deref().and_then(n::parse_date),
        job_type: p.type_of_employment.and_then(|t| t.label),
        work_mode: p.location.filter(|l| l.remote).map(|_| "remote".to_string()),
        experience_text: p.experience_level.and_then(|e| e.label),
        ..Default::default()
    }
    .into_posting(p.company.and_then(|c| c.name))
}

pub async fn smartrecruiters_posting(f: &Fetcher, company: &str, id: &str) -> anyhow::Result<Posting> {
    let p: SrPosting = f.get_json(&format!("https://api.smartrecruiters.com/v1/companies/{company}/postings/{id}")).await?;
    Ok(smartrecruiters_job(p, company))
}

impl RawJob {
    fn into_posting(self, company: Option<String>) -> Posting {
        Posting { job: self, company: company.filter(|c| !c.trim().is_empty()), region: None }
    }
}

/// One Keka posting. Keka's job page is drawn by script, so the public list
/// its careers page loads is read instead; the list is keyed by the
/// tenant's id, which the careers page carries in its logo's path. Both
/// addresses are under /careers/, which Keka's robots.txt allows.
pub async fn keka_posting(f: &Fetcher, tenant: &str, id: &str) -> anyhow::Result<Option<Posting>> {
    static ORG: std::sync::OnceLock<Regex> = std::sync::OnceLock::new();
    let org = ORG.get_or_init(|| Regex::new(r"/ats/documents/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/").expect("valid regex"));
    let page = f.get_html(&format!("https://{tenant}.keka.com/careers/")).await?;
    let Some(org) = org.captures(&page).map(|c| c[1].to_string()) else {
        return Ok(None);
    };
    let jobs: Vec<KekaJob> = f.get_json(&format!("https://{tenant}.keka.com/careers/api/embedjobs/default/active/{org}")).await?;
    Ok(jobs.into_iter().find(|j| j.id.to_string() == id).map(|j| Posting { job: keka_job(j, tenant), company: None, region: None }))
}

#[derive(Deserialize)]
struct RecruiteeAnswer {
    offer: RecruiteeOffer,
}

#[derive(Deserialize)]
struct RecruiteeOffer {
    id: i64,
    title: String,
    #[serde(default)]
    description: String,
    #[serde(default)]
    requirements: String,
    city: Option<String>,
    location: Option<String>,
    country: Option<String>,
    remote: Option<bool>,
    hybrid: Option<bool>,
    employment_type_code: Option<String>,
    department: Option<String>,
    published_at: Option<String>,
    careers_url: Option<String>,
    company_name: Option<String>,
}

/// One Recruitee posting, from its public offers API. Employers on their
/// own domain (`careers.bunq.com/o/…`) use the same API.
pub async fn recruitee_posting(f: &Fetcher, company: &str, slug: &str) -> anyhow::Result<Posting> {
    let a: RecruiteeAnswer = f.get_json(&format!("https://{company}.recruitee.com/api/offers/{slug}")).await?;
    let o = a.offer;
    let filled = |s: Option<String>| s.filter(|s| !s.trim().is_empty());
    let text = format!("{}\n{}", n::fragment_text(&o.description), n::fragment_text(&o.requirements));
    let mode = if o.remote == Some(true) {
        Some("remote")
    } else if o.hybrid == Some(true) {
        Some("hybrid")
    } else {
        None
    };
    let place = filled(o.city).or_else(|| filled(o.location));
    let region = if place.is_none() { filled(o.country) } else { None };
    let job = RawJob {
        external_id: o.id.to_string(),
        title: n::clean_title(&o.title),
        places: place.into_iter().collect(),
        text: n::tidy_lines(&text),
        source_url: o.careers_url.unwrap_or_else(|| format!("https://{company}.recruitee.com/o/{slug}")),
        posted_at: o.published_at.as_deref().and_then(n::parse_date),
        job_type: o.employment_type_code.map(|c| c.replace('_', " ")),
        work_mode: mode.map(str::to_string),
        department: o.department,
        ..Default::default()
    };
    Ok(Posting { region, ..job.into_posting(o.company_name) })
}

/* ------------------------------------------------- schema.org JobPosting */

fn as_list(v: &Value) -> Vec<&Value> {
    match v {
        Value::Array(a) => a.iter().collect(),
        Value::Null => Vec::new(),
        other => vec![other],
    }
}

fn str_of(v: &Value) -> Option<String> {
    match v {
        Value::String(s) => Some(s.clone()),
        Value::Array(a) => a.first().and_then(str_of),
        Value::Object(o) => o.get("name").or_else(|| o.get("@id")).and_then(str_of),
        Value::Number(n) => Some(n.to_string()),
        _ => None,
    }
}

fn is_job_posting(v: &Value) -> bool {
    as_list(&v["@type"])
        .iter()
        .any(|t| t.as_str() == Some("JobPosting"))
}

fn collect_postings<'a>(v: &'a Value, out: &mut Vec<&'a Value>) {
    match v {
        Value::Array(a) => a.iter().for_each(|x| collect_postings(x, out)),
        Value::Object(o) => {
            if is_job_posting(v) {
                out.push(v);
            } else if let Some(g) = o.get("@graph") {
                collect_postings(g, out);
            }
        }
        _ => {}
    }
}

/// Every JobPosting in the page's JSON-LD blocks.
pub fn jsonld_jobs(html: &str, page_url: &str) -> Vec<RawJob> {
    jsonld_postings(html, page_url).into_iter().map(|p| p.job).collect()
}

/// The same, with the employer each posting names (`hiringOrganization`).
/// schema.org JobPosting written as microdata (`itemscope itemtype=…`), as
/// SmartRecruiters' job pages do, instead of JSON-LD.
pub fn microdata_postings(html: &str, page_url: &str) -> Vec<Posting> {
    let doc = Html::parse_document(html);
    let Ok(scopes) = Selector::parse("[itemscope][itemtype]") else {
        return Vec::new();
    };
    // A property's value: its `content`, else its text.
    fn value(e: scraper::ElementRef) -> Option<String> {
        let v = e.value().attr("content").map(str::to_string).unwrap_or_else(|| e.text().collect::<Vec<_>>().join(" "));
        let v = v.split_whitespace().collect::<Vec<_>>().join(" ");
        (!v.is_empty()).then_some(v)
    }
    fn prop<'a>(scope: scraper::ElementRef<'a>, name: &str) -> Vec<scraper::ElementRef<'a>> {
        Selector::parse(&format!(r#"[itemprop~="{name}"]"#)).map(|s| scope.select(&s).collect()).unwrap_or_default()
    }
    let mut out = Vec::new();
    for scope in doc.select(&scopes) {
        let kind = scope.value().attr("itemtype").unwrap_or_default().trim_end_matches('/');
        if !kind.ends_with("schema.org/JobPosting") {
            continue;
        }
        let Some(title) = prop(scope, "title").into_iter().find_map(value) else {
            continue;
        };
        let company = prop(scope, "hiringOrganization").into_iter().find_map(|o| prop(o, "name").into_iter().find_map(value).or_else(|| value(o)));
        let places: Vec<String> = prop(scope, "jobLocation")
            .into_iter()
            .filter_map(|l| prop(l, "addressLocality").into_iter().find_map(value).or_else(|| prop(l, "addressRegion").into_iter().find_map(value)))
            .collect();
        let text: Vec<String> = ["description", "responsibilities", "qualifications"]
            .iter()
            .flat_map(|k| prop(scope, k))
            .map(|e| n::fragment_text(&e.inner_html()))
            .filter(|t| !t.trim().is_empty())
            .collect();
        out.push(
            RawJob {
                external_id: page_url.to_string(),
                title: n::clean_title(&title),
                places,
                text: n::tidy_lines(&text.join("\n")),
                source_url: page_url.to_string(),
                posted_at: prop(scope, "datePosted").into_iter().find_map(value).as_deref().and_then(n::parse_date),
                job_type: prop(scope, "employmentType").into_iter().find_map(value),
                ..Default::default()
            }
            .into_posting(company),
        );
    }
    out
}

pub fn jsonld_postings(html: &str, page_url: &str) -> Vec<Posting> {
    let doc = Html::parse_document(html);
    let Ok(sel) = Selector::parse(r#"script[type="application/ld+json"]"#) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for script in doc.select(&sel) {
        let raw: String = script.text().collect();
        let Ok(v) = serde_json::from_str::<Value>(raw.trim()) else {
            continue;
        };
        let mut postings = Vec::new();
        collect_postings(&v, &mut postings);
        for p in postings {
            let Some(title) = str_of(&p["title"]) else {
                continue;
            };
            let url = str_of(&p["url"]).unwrap_or_else(|| page_url.to_string());
            let filled = |v: &Value| str_of(v).filter(|s| !s.trim().is_empty());
            let places: Vec<String> = as_list(&p["jobLocation"])
                .iter()
                .filter_map(|l| {
                    let a = &l["address"];
                    filled(&a["addressLocality"]).or_else(|| filled(&a["addressRegion"]))
                })
                .collect();
            let region = if places.is_empty() {
                as_list(&p["jobLocation"])
                    .iter()
                    .find_map(|l| filled(&l["address"]["addressCountry"]))
                    .or_else(|| as_list(&p["applicantLocationRequirements"]).iter().find_map(|r| filled(r)))
            } else {
                None
            };
            let exp = match &p["experienceRequirements"] {
                Value::Object(o) => o
                    .get("monthsOfExperience")
                    .and_then(Value::as_f64)
                    .map(|m| format!("{}+ years", (m / 12.0).round())),
                other => str_of(other),
            };
            let company = str_of(&p["hiringOrganization"]);
            let posting = RawJob {
                external_id: str_of(&p["identifier"])
                    .or_else(|| str_of(&p["@id"]))
                    .unwrap_or_else(|| url.clone()),
                title: n::clean_title(&title),
                places,
                text: str_of(&p["description"])
                    .map(|d| n::fragment_text(&d))
                    .unwrap_or_default(),
                source_url: url,
                posted_at: str_of(&p["datePosted"]).as_deref().and_then(n::parse_date),
                valid_through: str_of(&p["validThrough"])
                    .as_deref()
                    .and_then(n::parse_date),
                job_type: str_of(&p["employmentType"]),
                work_mode: str_of(&p["jobLocationType"]),
                experience_text: exp,
                department: str_of(&p["occupationalCategory"]),
                skills: as_list(&p["skills"])
                    .iter()
                    .filter_map(|s| str_of(s))
                    .collect(),
            }
            .into_posting(company);
            out.push(Posting { region, ..posting });
        }
    }
    out
}

/* ------------------------------------------------- linked job detail pages */

/// Text that is a call to action, not a job title.
fn generic_link_text(t: &str) -> bool {
    let l = t.trim().to_lowercase();
    l.len() < 3
        || [
            "apply",
            "apply now",
            "read more",
            "view details",
            "view job",
            "know more",
            "learn more",
            "details",
            "view",
        ]
        .contains(&l.as_str())
}

/// WordPress job plugins/themes expose taxonomy terms as post classes, e.g.
/// `job_location-vadodara job_type-on-site job_role-full-time`.
fn wp_terms(doc: &Html) -> (Vec<String>, Option<String>, Option<String>) {
    let sel =
        Selector::parse(r#"[class*="job_location-"], [class*="job_type-"], [class*="job_role-"]"#)
            .expect("valid selector");
    let (mut places, mut mode, mut role) = (Vec::new(), None, None);
    if let Some(el) = doc.select(&sel).next() {
        for c in el.value().classes() {
            if let Some(v) = c.strip_prefix("job_location-") {
                places.push(v.replace('-', " "));
            } else if let Some(v) = c.strip_prefix("job_type-") {
                mode = Some(v.replace('-', " "));
            } else if let Some(v) = c.strip_prefix("job_role-") {
                role = Some(v.replace('-', " "));
            }
        }
    }
    (places, mode, role)
}

struct Link {
    url: String,
    /// Best title candidate: the anchor's `title` attribute, a heading
    /// inside it, or its text.
    title: String,
    /// All text of the anchor (cards often show location and experience).
    text: String,
}

fn link_title(el: scraper::ElementRef) -> String {
    let heading = Selector::parse("h1, h2, h3, h4, h5, h6, strong").expect("valid selector");
    el.value()
        .attr("title")
        .map(str::to_string)
        .filter(|t| !generic_link_text(t))
        .or_else(|| {
            el.select(&heading)
                .map(n::element_text)
                .find(|t| !generic_link_text(t))
        })
        .unwrap_or_else(|| n::element_text(el))
}

async fn links(
    f: &Fetcher,
    url: &str,
    pattern: &str,
    follow: bool,
    location: Option<&str>,
    page_title: bool,
) -> anyhow::Result<Vec<RawJob>> {
    let re = Regex::new(pattern).context("bad link pattern")?;
    let location_re = location
        .map(|l| Regex::new(l).context("bad location pattern"))
        .transpose()?;
    let base = Url::parse(url)?;
    let html = f.get_text(url).await?;
    let found: Vec<Link> = {
        let doc = Html::parse_document(&html);
        let a = Selector::parse("a[href]").expect("valid selector");
        let mut v: Vec<Link> = Vec::new();
        for el in doc.select(&a) {
            let Some(href) = el.value().attr("href") else {
                continue;
            };
            let Ok(abs) = base.join(href) else { continue };
            let mut abs = abs.to_string();
            if let Some(i) = abs.find('#') {
                abs.truncate(i);
            }
            if abs == url || !re.is_match(&abs) {
                continue;
            }
            let link = Link {
                title: link_title(el),
                text: n::element_text(el),
                url: abs,
            };
            match v.iter_mut().find(|l| l.url == link.url) {
                // prefer a descriptive anchor over "Apply"/"Read more"
                Some(existing)
                    if generic_link_text(&existing.title) && !generic_link_text(&link.title) =>
                {
                    *existing = link
                }
                Some(_) => {}
                None => v.push(link),
            }
        }
        v
    };

    let mut out = Vec::new();
    for link in found.into_iter().take(60) {
        if !follow {
            // the job page may not be crawled: use what the listing shows
            if generic_link_text(&link.title) {
                continue;
            }
            out.push(RawJob {
                external_id: link.url.clone(),
                title: n::clean_title(&link.title),
                places: n::gujarat_city(&link.text)
                    .map(|c| vec![c.to_string()])
                    .unwrap_or_default(),
                experience_text: Some(link.text.clone()),
                source_url: link.url,
                ..Default::default()
            });
            continue;
        }
        let page = match f.get_text(&link.url).await {
            Ok(p) => p,
            Err(e) => {
                tracing::warn!("job page {}: {e:#}", link.url);
                continue;
            }
        };
        if let Some(mut j) = jsonld_jobs(&page, &link.url).into_iter().next() {
            j.source_url = link.url.clone();
            j.external_id = link.url;
            out.push(j);
            continue;
        }
        let doc = Html::parse_document(&page);
        let h1 = Selector::parse("h1").expect("valid selector");
        let og = Selector::parse(r#"meta[property="og:title"]"#).expect("valid selector");
        let from_head = page_title.then(|| head_title(&doc)).flatten();
        let title = from_head.or_else(|| {
                doc.select(&h1)
                .map(n::element_text)
                .find(|t| !t.is_empty() && !generic_link_text(t))
                .or_else(|| {
                    doc.select(&og)
                        .next()
                        .and_then(|m| m.value().attr("content"))
                        .map(str::to_string)
                })
                .or_else(|| (!generic_link_text(&link.title)).then(|| link.title.clone()))
        });
        let Some(title) = title else { continue };
        let text = n::page_text(&doc);
        let (mut places, mode, role) = wp_terms(&doc);
        if places.is_empty() {
            match &location_re {
                Some(re) => places.extend(stated_location(re, &flat_text(&doc))),
                None => places.extend(n::gujarat_city(&text).map(str::to_string)),
            }
        }
        out.push(RawJob {
            external_id: link.url.clone(),
            title: n::clean_title(&title),
            places,
            work_mode: mode,
            job_type: role,
            text: text.chars().take(6000).collect(),
            source_url: link.url,
            ..Default::default()
        });
    }
    Ok(out.into_iter().filter(in_scope).collect())
}

/// The document `<title>` without its trailing site name:
/// "Business Analyst - DRC Systems" → "Business Analyst".
fn head_title(doc: &Html) -> Option<String> {
    let sel = Selector::parse("title").expect("valid selector");
    let full = n::element_text(doc.select(&sel).next()?);
    let cut = [" | ", " - ", " – "]
        .iter()
        .filter_map(|sep| full.rfind(sep))
        .max()
        .map_or(full.as_str(), |i| &full[..i])
        .trim();
    (!cut.is_empty() && !generic_link_text(cut)).then(|| cut.to_string())
}

/// Every text node of the page (scripts and styles left out), on one line.
fn flat_text(doc: &Html) -> String {
    let mut out = String::new();
    for node in doc.root_element().descendants() {
        let Some(t) = node.value().as_text() else { continue };
        let in_code = node
            .parent()
            .and_then(|p| p.value().as_element())
            .is_some_and(|e| matches!(e.name(), "script" | "style" | "noscript"));
        if !in_code {
            out.push_str(t);
            out.push(' ');
        }
    }
    out.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// The location a job page states, read with the source's location pattern.
fn stated_location(re: &Regex, text: &str) -> Option<String> {
    let raw = re.captures(text)?.get(1)?.as_str().trim();
    (!raw.is_empty()).then(|| raw.chars().take(80).collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_one_greenhouse_posting() {
        // shape of boards-api.greenhouse.io/v1/boards/{board}/jobs/{id}
        let j: GhJob = serde_json::from_value(json!({
            "id": 4012345, "title": "Frontend Developer ", "absolute_url": "https://job-boards.greenhouse.io/acme/jobs/4012345",
            "location": { "name": "Ahmedabad, Gujarat" }, "updated_at": "2026-12-01T10:00:00-05:00",
            "content": "&lt;p&gt;Build &lt;strong&gt;React&lt;/strong&gt; apps.&lt;/p&gt;&lt;ul&gt;&lt;li&gt;2+ years of experience&lt;/li&gt;&lt;/ul&gt;",
            "departments": [{ "id": 1, "name": "Engineering" }], "company_name": "Acme Labs", "offices": []
        }))
        .unwrap();
        let p = greenhouse_job(j, "acme");
        assert_eq!(p.job.title, "Frontend Developer");
        assert_eq!(p.company.as_deref(), Some("Acme Labs"));
        assert_eq!(p.job.external_id, "4012345");
        assert_eq!(p.job.places, vec!["Ahmedabad, Gujarat".to_string()]);
        assert!(p.job.text.contains("Build React apps.") && !p.job.text.contains('<'), "{}", p.job.text);
        assert!(p.job.text.contains("2+ years of experience"));
        assert_eq!(p.job.department.as_deref(), Some("Engineering"));
        assert!(p.job.posted_at.is_some());
        // no company name in the answer: left for the board's own name
        let bare: GhJob = serde_json::from_value(json!({ "id": 1, "title": "QA" })).unwrap();
        let p = greenhouse_job(bare, "acme");
        assert!(p.company.is_none());
        assert_eq!(p.job.source_url, "https://job-boards.greenhouse.io/acme/jobs/1");
    }

    #[test]
    fn reads_one_smartrecruiters_posting() {
        // shape of api.smartrecruiters.com/v1/companies/{company}/postings/{id}
        let p: SrPosting = serde_json::from_value(json!({
            "id": "744000012345678", "name": "Data Analyst", "releasedDate": "2026-11-20T08:00:00.000Z",
            "company": { "identifier": "Acme", "name": "Acme Corp" },
            "location": { "city": "Vadodara", "region": "GJ", "country": "in", "remote": true },
            "typeOfEmployment": { "label": "Full-time" }, "experienceLevel": { "label": "Mid-Senior Level" },
            "postingUrl": "https://jobs.smartrecruiters.com/Acme/744000012345678-data-analyst",
            "jobAd": { "sections": {
                "companyDescription": { "title": "About us", "text": "<p>We make things.</p>" },
                "jobDescription": { "title": "Job Description", "text": "<p>Analyse <b>SQL</b> data.</p>" },
                "qualifications": { "title": "Qualifications", "text": "<ul><li>Excel</li></ul>" }
            } }
        }))
        .unwrap();
        let p = smartrecruiters_job(p, "Acme");
        assert_eq!(p.job.title, "Data Analyst");
        assert_eq!(p.company.as_deref(), Some("Acme Corp"));
        assert_eq!(p.job.places, vec!["Vadodara".to_string()]);
        assert_eq!(p.job.work_mode.as_deref(), Some("remote"));
        assert_eq!(p.job.job_type.as_deref(), Some("Full-time"));
        assert!(p.job.text.contains("Analyse SQL data.") && p.job.text.contains("Excel"));
        assert!(!p.job.text.contains("We make things."), "the company blurb isn't the job");
    }

    #[test]
    fn reads_one_workday_posting_with_its_employer() {
        let d: WdDetail = serde_json::from_value(json!({
            "jobPostingInfo": { "id": "abc", "title": "Analyst", "jobDescription": "<p>Do analysis.</p>", "location": "Pune",
              "jobReqId": "R-1", "timeType": "Full time", "externalUrl": "https://acme.wd1.myworkdayjobs.com/Careers/job/Pune/Analyst_R-1" },
            "hiringOrganization": { "name": "Acme Global" }
        }))
        .unwrap();
        assert_eq!(d.hiring_organization.as_ref().and_then(|o| o.name.as_deref()), Some("Acme Global"));
        let j = workday_job(d.job_posting_info, "acme.wd1.myworkdayjobs.com", "Careers", "/job/Pune/Analyst_R-1", Utc::now());
        assert_eq!(j.external_id, "R-1");
        assert_eq!(j.places, vec!["Pune".to_string()]);
        assert_eq!(j.text, "Do analysis.");
    }

    #[test]
    fn jsonld_names_the_employer() {
        let html = r#"<script type="application/ld+json">{"@type":"JobPosting","title":"Tester","hiringOrganization":{"@type":"Organization","name":"Acme Labs"}}</script>"#;
        let p = jsonld_postings(html, "https://careers.example.com/jobs/1");
        assert_eq!(p.len(), 1);
        assert_eq!(p[0].company.as_deref(), Some("Acme Labs"));
        assert_eq!(jsonld_jobs(html, "https://careers.example.com/jobs/1")[0].title, "Tester");
    }

    #[test]
    fn a_country_or_applicant_location_is_kept_aside() {
        // live, 22 Dec 2026: Enphase (Jobvite) gives only a country; SiteCare
        // (JazzHR) a remote job with empty address fields and an applicant country
        let page = |ld: &str| format!(r#"<html><script type="application/ld+json">{ld}</script></html>"#);
        let p = jsonld_postings(&page(r#"{"@type":"JobPosting","title":"Analyst","jobLocation":[{"@type":"Place","address":{"@type":"PostalAddress","addressCountry":"India"}}]}"#), "https://x/1");
        assert!(p[0].job.places.is_empty(), "the crawl's filter keeps jobs with no place");
        assert_eq!(p[0].region.as_deref(), Some("India"));
        let p = jsonld_postings(&page(r#"{"@type":"JobPosting","title":"WordPress Developer","jobLocationType":"TELECOMMUTE","jobLocation":{"@type":"Place","address":{"addressLocality":"","addressRegion":""}},"applicantLocationRequirements":{"@type":"Country","name":"US"}}"#), "https://x/2");
        assert!(p[0].job.places.is_empty(), "empty strings aren't places: {:?}", p[0].job.places);
        assert_eq!(p[0].region.as_deref(), Some("US"));
        let p = jsonld_postings(&page(r#"{"@type":"JobPosting","title":"Dev","jobLocation":{"address":{"addressLocality":"Pune","addressCountry":"India"}}}"#), "https://x/3");
        assert_eq!((p[0].job.places.clone(), p[0].region.clone()), (vec!["Pune".to_string()], None));
    }

    #[test]
    fn greenhouse_places_come_from_offices_when_the_location_is_a_work_mode() {
        let gh = |loc: &str, offices: serde_json::Value| -> GhJob {
            serde_json::from_value(json!({ "id": 1, "title": "AE", "location": { "name": loc }, "offices": offices })).unwrap()
        };
        let p = greenhouse_job(gh("Hybrid", json!([{ "name": "Amsterdam, Netherlands" }])), "cloudflare");
        assert_eq!((p.job.places, p.job.work_mode.as_deref()), (vec!["Amsterdam, Netherlands".to_string()], Some("hybrid")));
        let p = greenhouse_job(gh("Remote", json!([])), "gitlab");
        assert_eq!((p.job.places, p.job.work_mode.as_deref()), (vec!["Remote".to_string()], Some("remote")));
        let p = greenhouse_job(gh("San Francisco, CA", json!([{ "name": "SF" }])), "figma");
        assert_eq!((p.job.places, p.job.work_mode), (vec!["San Francisco, CA".to_string()], None));
    }

    #[test]
    fn workday_names_the_employer_not_its_legal_entity_code() {
        // live, 22 Dec 2026: NVIDIA's Workday jobs named "IL00 Mellanox…" and "2100 NVIDIA USA"
        assert_eq!(workday_employer("2100 NVIDIA USA", "nvidia").as_deref(), Some("NVIDIA"));
        assert_eq!(workday_employer("IL00 Mellanox Technologies Ltd", "nvidia"), None);
        assert_eq!(workday_employer("Mastercard", "mastercard").as_deref(), Some("Mastercard"));
        assert_eq!(workday_employer("Morgan Stanley", "ms").as_deref(), Some("Morgan Stanley"), "no code: kept as is");
        assert_eq!(workday_employer("  ", "x"), None);
    }

    #[test]
    fn reads_microdata_job_postings() {
        // the shape of a SmartRecruiters job page
        let html = r#"<html><body><header>Acme</header>
          <main itemscope itemtype="http://schema.org/JobPosting">
            <h1 itemprop="title"><bdi>Game Security Programmer</bdi></h1>
            <ul><li itemprop="jobLocation" itemscope itemtype="http://schema.org/Place">
              <span itemprop="address" itemscope itemtype="http://schema.org/PostalAddress">
                <meta itemprop="addressCountry" content="Germany"><meta itemprop="addressLocality" content="Düsseldorf"></span></li>
              <li itemprop="employmentType">Full-time</li></ul>
            <div itemprop="hiringOrganization" itemscope itemtype="http://schema.org/Organization"><meta itemprop="name" content="Ubisoft"></div>
            <meta itemprop="datePosted" content="2026-12-22T08:54:49.014Z">
            <section itemprop="description"><p>Protect our games from cheaters.</p></section>
            <section itemprop="qualifications"><ul><li>3 years of C++</li><li>Reverse engineering</li></ul></section>
          </main></body></html>"#;
        let p = microdata_postings(html, "https://jobs.smartrecruiters.com/Ubisoft2/744000168472824");
        assert_eq!(p.len(), 1);
        let p = &p[0];
        assert_eq!(p.job.title, "Game Security Programmer");
        assert_eq!(p.company.as_deref(), Some("Ubisoft"));
        assert_eq!(p.job.places, vec!["Düsseldorf".to_string()]);
        assert_eq!(p.job.job_type.as_deref(), Some("Full-time"));
        assert!(p.job.posted_at.is_some());
        assert!(p.job.text.contains("Protect our games") && p.job.text.contains("3 years of C++") && !p.job.text.contains('<'), "{}", p.job.text);
        assert!(microdata_postings("<div itemscope itemtype='https://schema.org/Organization'><span itemprop='name'>X</span></div>", "https://x.test/").is_empty());
    }

    #[test]
    fn reads_one_lever_posting() {
        let p: LeverPosting = serde_json::from_value(json!({
            "id": "5f1c-aa", "text": "Frontend Engineer", "createdAt": 1764547200000u64,
            "categories": { "commitment": "Full-time", "department": "Engineering", "location": "Bengaluru", "allLocations": ["Bengaluru", "Pune"] },
            "descriptionPlain": "We build hiring tools.",
            "lists": [{ "text": "Requirements", "content": "<li>3 years of React</li><li>TypeScript</li>" }],
            "additionalPlain": "Hybrid, 3 days in office.",
            "hostedUrl": "https://jobs.lever.co/acme/5f1c-aa", "workplaceType": "hybrid"
        }))
        .unwrap();
        let j = lever_job(p);
        assert_eq!(j.external_id, "5f1c-aa");
        assert_eq!(j.title, "Frontend Engineer");
        assert!(j.places.contains(&"Pune".to_string()) && j.places.contains(&"Bengaluru".to_string()));
        assert!(j.text.contains("Requirements") && j.text.contains("3 years of React") && !j.text.contains("<li>"), "{}", j.text);
        assert_eq!(j.source_url, "https://jobs.lever.co/acme/5f1c-aa");
        assert_eq!(j.job_type.as_deref(), Some("Full-time"));
        assert!(j.posted_at.is_some());
    }

    #[test]
    fn finds_one_workable_posting_with_its_employer() {
        let acc: WorkableAccount = serde_json::from_value(json!({
            "name": "Acme Software Pvt Ltd",
            "jobs": [
                { "title": "QA Engineer", "shortcode": "AAA111", "url": "https://apply.workable.com/j/AAA111", "city": "Vadodara" },
                { "title": "Data Analyst", "shortcode": "BBB222", "url": "https://apply.workable.com/j/BBB222", "telecommuting": true,
                  "locations": [{ "city": "Ahmedabad" }], "description": "<p>SQL and <b>Python</b>.</p>", "published_on": "2026-12-01", "experience": "Mid-Senior level" }
            ]
        }))
        .unwrap();
        let p = workable_find(acc, "bbb222").expect("shortcodes match without case");
        assert_eq!(p.company.as_deref(), Some("Acme Software Pvt Ltd"));
        assert_eq!(p.job.title, "Data Analyst");
        assert_eq!(p.job.places, vec!["Ahmedabad".to_string()]);
        assert_eq!(p.job.work_mode.as_deref(), Some("remote"));
        assert!(p.job.text.contains("SQL and Python") && !p.job.text.contains('<'), "{}", p.job.text);
        assert!(p.job.posted_at.is_some());
        let none: WorkableAccount = serde_json::from_value(json!({ "name": " ", "jobs": [] })).unwrap();
        assert!(workable_find(none, "AAA111").is_none(), "a closed job is not found");
    }

    #[test]
    fn finds_one_ashby_posting() {
        let b: AshbyBoard = serde_json::from_value(json!({ "jobs": [
            { "id": "a1", "title": "Designer", "location": "Pune", "jobUrl": "https://jobs.ashbyhq.com/acme/a1" },
            { "id": "B2", "title": "Engineer", "location": "Pune", "jobUrl": "https://jobs.ashbyhq.com/acme/B2", "isListed": false }
        ]}))
        .unwrap();
        assert_eq!(ashby_find(b, "b2").map(|p| p.job.title), Some("Engineer".to_string()), "an unlisted job opened by its own link is still read");
        let b: AshbyBoard = serde_json::from_value(json!({ "jobs": [] })).unwrap();
        assert!(ashby_find(b, "a1").is_none());
    }

    #[test]
    fn reads_ashby_boards() {
        let board: AshbyBoard = serde_json::from_value(json!({ "jobs": [
            { "id": "a1", "title": "Software Engineer 1 (Java Developer)", "department": "Engineering",
              "employmentType": "FullTime", "location": "Ahmedabad, Gujarat", "secondaryLocations": [{ "location": "India" }],
              "publishedAt": "2026-12-03T07:04:08.622+00:00", "isListed": true, "workplaceType": "Hybrid",
              "jobUrl": "https://jobs.ashbyhq.com/acme/a1", "descriptionPlain": "Build services in Java." },
            { "id": "a2", "title": "Account Executive", "location": "Canada", "jobUrl": "https://jobs.ashbyhq.com/acme/a2" },
            { "id": "a3", "title": "Hidden", "location": "Ahmedabad", "isListed": false, "jobUrl": "https://jobs.ashbyhq.com/acme/a3" }
        ]}))
        .unwrap();
        let jobs: Vec<RawJob> = board.jobs.into_iter().filter(|j| j.is_listed).map(ashby_job).filter(in_scope).collect();
        assert_eq!(jobs.len(), 1, "Canada is out of scope, unlisted jobs are skipped");
        let j = &jobs[0];
        assert_eq!(j.external_id, "a1");
        assert_eq!(j.source_url, "https://jobs.ashbyhq.com/acme/a1");
        assert_eq!(j.work_mode.as_deref(), Some("hybrid"));
        assert!(j.posted_at.is_some());
        assert!(j.places.iter().any(|p| p.contains("Ahmedabad")));
        assert!(Source::from_row("ashby", &json!({ "board": "acme" })).is_ok());
    }

    #[test]
    fn reads_head_titles() {
        let doc = Html::parse_document("<title>Business Analyst - DRC Systems</title><h1>Apply to DRC Systems</h1>");
        assert_eq!(head_title(&doc).as_deref(), Some("Business Analyst"));
        let doc = Html::parse_document("<title>Sr. Consultant D365 F&amp;O- Finance | Acme</title>");
        assert_eq!(head_title(&doc).as_deref(), Some("Sr. Consultant D365 F&O- Finance"));
    }

    #[test]
    fn reads_stated_locations() {
        let re = Regex::new(r"Job Location : ([A-Z][A-Za-z]+(?: [A-Z][A-Za-z]+)?)").unwrap();
        let text = "Apexon Locations Ahmedabad Austin … Job Location : Bengaluru, Karnataka, India If you feel …";
        let place = stated_location(&re, text).unwrap();
        assert_eq!(place, "Bengaluru");
        assert!(!n::is_gujarat(&place));
        assert_eq!(stated_location(&re, "no location here"), None);

        let doc = Html::parse_document(
            "<body><nav>Ahmedabad</nav><script>var x=1;</script><dl><dt>Location</dt>
<dd>Pune</dd><dt>Work Experience</dt></dl></body>",
        );
        let re = Regex::new(r"Location (.+?) Work Experience").unwrap();
        assert_eq!(stated_location(&re, &flat_text(&doc)).as_deref(), Some("Pune"));
    }

    #[test]
    fn reads_jsonld_postings() {
        let html = r#"<script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"Organization"},
          {"@type":"JobPosting","title":"Senior Business Analyst - L3","url":"https://x.keka.com/careers/jobdetails/1",
           "datePosted":"2026-11-18","jobLocation":{"@type":"Place","address":{"addressLocality":"Vadodara"}}}]}</script>"#;
        let jobs = jsonld_jobs(html, "https://example.com/careers/");
        assert_eq!(jobs.len(), 1);
        assert_eq!(jobs[0].title, "Senior Business Analyst - L3");
        assert_eq!(jobs[0].places, vec!["Vadodara".to_string()]);
        assert!(jobs[0].posted_at.is_some());
    }

    #[test]
    fn reads_wordpress_job_terms() {
        let doc = Html::parse_document(
            r#"<div class="post-1 currentopenings hentry job_type-on-site job_role-full-time job_location-abu-dhabi"><h1>X</h1></div>"#,
        );
        let (places, mode, role) = wp_terms(&doc);
        assert_eq!(places, vec!["abu dhabi".to_string()]);
        assert_eq!(mode.as_deref(), Some("on site"));
        assert_eq!(role.as_deref(), Some("full time"));
    }

    #[test]
    fn card_title_prefers_title_attribute() {
        let doc = Html::parse_fragment(
            r#"<a href="/x" title="QA Analyst"><div><h3>QA Analyst</h3><p>Vadodara &bull; 3 - 4 Years &bull; 1 Vacancy</p></div></a>"#,
        );
        let a = Selector::parse("a").unwrap();
        let el = doc.select(&a).next().unwrap();
        assert_eq!(link_title(el), "QA Analyst");
        assert_eq!(n::gujarat_city(&n::element_text(el)), Some("Vadodara"));
        assert_eq!(n::experience(&n::element_text(el)), Some((3.0, 4.0)));
    }

    #[test]
    fn source_config_parses() {
        let s = Source::from_row("keka", &json!({"subdomain":"a","embed":"b"})).unwrap();
        assert!(matches!(s, Source::Keka { .. }));
        assert!(matches!(
            Source::from_row("manual", &Value::Null).unwrap(),
            Source::Manual
        ));
    }
}
