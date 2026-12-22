//! Company contacts: discovery and re-verification.
//!
//! For each company, MATRIX reads its own website (home, contact, careers,
//! about and team pages, obeying robots.txt and the crawl delay), plus up to
//! three pages a web search finds on that same site when a search key is
//! set. It keeps what [`extract`] accepts, checks each email's domain takes
//! mail, and records where and when it saw each contact. A contact the site
//! stops showing for two checks in a row is retired. Companies are
//! re-checked weekly, oldest first.

pub mod extract;

use std::collections::HashMap;
use std::time::Duration;

use serde_json::Value;
use uuid::Uuid;

use crate::{crawler::fetch::Fetcher, AppState};
use extract::{contact_links, extract, site_domain, Found, Page};

/// Pages read per company at most.
const MAX_PAGES: usize = 8;
/// Companies per run (the run is polite, so it's slow).
const BATCH: i64 = 40;
/// Re-check a company after this many days.
const RECHECK_DAYS: i64 = 7;
/// Contacts not seen for this many days are not shown.
pub const FRESH_DAYS: i64 = 30;

const GUESSES: &[&str] = &["/contact", "/contact-us", "/careers", "/career", "/about", "/about-us", "/team"];

#[derive(Default, Debug, serde::Serialize)]
pub struct RunSummary {
    pub companies: i32,
    pub pages: i32,
    pub found: i32,
    pub new: i32,
    pub gone: i32,
    pub errors: i32,
}

/// Whether a domain accepts mail (has an MX record, or an address), by
/// DNS over HTTPS. None when the lookup itself failed.
pub async fn domain_takes_mail(client: &reqwest::Client, base: &str, domain: &str) -> Option<bool> {
    let ask = |t: &'static str| {
        let url = format!("{base}?name={domain}&type={t}");
        let c = client.clone();
        async move {
            let v: Value = c.get(url).header("accept", "application/dns-json").send().await.ok()?.json().await.ok()?;
            if v["Status"].as_i64() == Some(3) {
                return Some(false); // NXDOMAIN
            }
            Some(v["Answer"].as_array().is_some_and(|a| !a.is_empty()))
        }
    };
    match ask("MX").await {
        Some(true) => Some(true),
        Some(false) => ask("A").await,
        None => None,
    }
}

/// Optional web search (Brave Search API) for contact pages on the
/// company's own site. Results on other sites are ignored.
async fn search_pages(client: &reqwest::Client, key: &str, name: &str, site: &str) -> Vec<String> {
    let q = format!("\"{name}\" (careers OR hr OR recruitment OR contact) site:{site}");
    let mut url = url::Url::parse("https://api.search.brave.com/res/v1/web/search").expect("valid url");
    url.query_pairs_mut().append_pair("q", &q).append_pair("count", "5");
    let res = client
        .get(url)
        .header("x-subscription-token", key)
        .header("accept", "application/json")
        .send()
        .await;
    let Ok(res) = res else { return vec![] };
    let Ok(v) = res.json::<Value>().await else { return vec![] };
    v["web"]["results"]
        .as_array()
        .map(|a| {
            a.iter()
                .filter_map(|r| r["url"].as_str())
                .filter(|u| site_domain(u).is_some_and(|h| h == site || h.ends_with(&format!(".{site}"))))
                .take(3)
                .map(str::to_string)
                .collect()
        })
        .unwrap_or_default()
}

/// Reads one company's site and returns what it publishes, with the page
/// each contact was found on (pages read, contacts).
pub async fn discover(state: &AppState, http: &reqwest::Client, fetcher: &Fetcher, name: &str, website: &str, career_page: &str) -> (usize, Vec<(Found, String)>) {
    let Some(site) = site_domain(website) else { return (0, vec![]) };
    let root = format!("https://{}/", url::Url::parse(website).ok().and_then(|u| u.host_str().map(str::to_string)).unwrap_or_else(|| site.clone()));
    let mut queue: Vec<String> = vec![root.clone()];
    if site_domain(career_page).is_some_and(|h| h == site || h.ends_with(&format!(".{site}"))) {
        queue.push(career_page.to_string());
    }
    if let Some(key) = state.config.search_api_key.as_ref() {
        queue.extend(search_pages(http, key.expose(), name, &site).await);
    }
    let mut seen: Vec<String> = Vec::new();
    let mut found: Vec<(Found, String)> = Vec::new();
    let mut guessed = false;
    while let Some(url) = queue.first().cloned() {
        queue.remove(0);
        if seen.contains(&url) || seen.len() >= MAX_PAGES {
            if seen.len() >= MAX_PAGES {
                break;
            }
            continue;
        }
        seen.push(url.clone());
        let html = match fetcher.get_text(&url).await {
            Ok(h) => h,
            Err(e) => {
                tracing::debug!("contacts: {url}: {e:#}");
                // the home page had no links to follow: try the usual paths once
                if url == root && !guessed {
                    guessed = true;
                    queue.extend(GUESSES.iter().map(|g| format!("{}{}", root.trim_end_matches('/'), g)));
                }
                continue;
            }
        };
        for f in extract(&Page { url: &url, html: &html, site: &site }) {
            if !found.iter().any(|(x, _)| x.kind == f.kind && x.value == f.value) {
                found.push((f, url.clone()));
            } else if let Some((x, src)) = found.iter_mut().find(|(x, _)| x.kind == f.kind && x.value == f.value) {
                if x.role == "general" && f.role != "general" {
                    *x = f;
                    *src = url.clone();
                }
            }
        }
        if url == root {
            let links = contact_links(&url, &html, &site, MAX_PAGES);
            if links.is_empty() && !guessed {
                guessed = true;
                queue.extend(GUESSES.iter().map(|g| format!("{}{}", root.trim_end_matches('/'), g)));
            }
            queue.extend(links);
        }
    }
    (seen.len(), found)
}

/// Checks and stores one company's contacts; retires ones no longer shown.
/// Returns (found, new, gone).
pub async fn refresh_company(state: &AppState, http: &reqwest::Client, fetcher: &Fetcher, company_id: &str) -> anyhow::Result<(usize, usize, usize, usize)> {
    let (name, website, career): (String, String, String) =
        sqlx::query_as("SELECT name, website, career_page_url FROM companies WHERE id = $1").bind(company_id).fetch_one(&state.db).await?;
    let (pages, found) = discover(state, http, fetcher, &name, &website, &career).await;
    let suppressed: Vec<String> = sqlx::query_scalar("SELECT value FROM contact_suppressions").fetch_all(&state.db).await?;
    let mut mail_ok: HashMap<String, Option<bool>> = HashMap::new();
    let mut new = 0;
    let mut kept: Vec<(String, String)> = Vec::new();
    for (f, src) in &found {
        if suppressed.iter().any(|s| s.eq_ignore_ascii_case(&f.value)) {
            continue;
        }
        let domain_ok = if f.kind == extract::Kind::Email {
            let d = f.value.split('@').nth(1).unwrap_or("").to_string();
            let ok = match mail_ok.get(&d) {
                Some(v) => *v,
                None => {
                    let v = domain_takes_mail(http, &state.config.dns_over_https_url, &d).await;
                    mail_ok.insert(d.clone(), v);
                    v
                }
            };
            if ok == Some(false) {
                continue; // the domain can't receive mail: not a working contact
            }
            ok
        } else {
            None
        };
        let inserted: bool = sqlx::query_scalar(
            "INSERT INTO company_contacts (id, company_id, kind, value, role, person_name, person_title, source_url, evidence, domain_ok) \
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) \
             ON CONFLICT (company_id, kind, value) DO UPDATE SET role = EXCLUDED.role, person_name = EXCLUDED.person_name, \
               person_title = EXCLUDED.person_title, source_url = EXCLUDED.source_url, evidence = EXCLUDED.evidence, \
               domain_ok = EXCLUDED.domain_ok, misses = 0, last_verified_at = now(), \
               status = CASE WHEN company_contacts.status = 'gone' THEN 'active' ELSE company_contacts.status END \
             RETURNING (xmax = 0)",
        )
        .bind(Uuid::new_v4())
        .bind(company_id)
        .bind(f.kind.as_str())
        .bind(&f.value)
        .bind(f.role)
        .bind(&f.person_name)
        .bind(&f.person_title)
        .bind(src)
        .bind(&f.evidence)
        .bind(domain_ok)
        .fetch_one(&state.db)
        .await?;
        if inserted {
            new += 1;
        }
        kept.push((f.kind.as_str().to_string(), f.value.clone()));
    }
    // Not seen this time: one miss; two in a row and it's gone. If no page
    // could be read at all, count nothing (the site may just be down).
    let mut gone = 0;
    if pages > 0 {
        let kinds: Vec<String> = kept.iter().map(|k| k.0.clone()).collect();
        let values: Vec<String> = kept.iter().map(|k| k.1.clone()).collect();
        sqlx::query(
            "UPDATE company_contacts SET misses = misses + 1 WHERE company_id = $1 AND status = 'active' \
               AND (kind, value) NOT IN (SELECT * FROM unnest($2::text[], $3::text[]))",
        )
        .bind(company_id)
        .bind(&kinds)
        .bind(&values)
        .execute(&state.db)
        .await?;
        gone = sqlx::query("UPDATE company_contacts SET status = 'gone' WHERE company_id = $1 AND status = 'active' AND misses >= 2")
            .bind(company_id)
            .execute(&state.db)
            .await?
            .rows_affected() as usize;
    }
    sqlx::query("UPDATE companies SET contacts_checked_at = now() WHERE id = $1").bind(company_id).execute(&state.db).await?;
    Ok((pages, kept.len(), new, gone))
}

/// One run over the companies due a check (or just `only`).
pub async fn run(state: &AppState, only: Option<&str>) -> anyhow::Result<RunSummary> {
    let fetcher = Fetcher::new(&state.config.crawler_user_agent, Duration::from_millis(state.config.crawl_delay_ms))?;
    let http = reqwest::Client::builder().timeout(Duration::from_secs(15)).user_agent(&state.config.crawler_user_agent).build()?;
    let ids: Vec<String> = match only {
        Some(id) => vec![id.to_string()],
        None => {
            sqlx::query_scalar(
                "SELECT id FROM companies WHERE website <> '' AND owner_id IS NULL AND (contacts_checked_at IS NULL OR contacts_checked_at < now() - $1 * interval '1 day') \
                 ORDER BY contacts_checked_at NULLS FIRST, id LIMIT $2",
            )
            .bind(RECHECK_DAYS as f64)
            .bind(BATCH)
            .fetch_all(&state.db)
            .await?
        }
    };
    let run_id: i64 = sqlx::query_scalar("INSERT INTO contact_runs DEFAULT VALUES RETURNING id").fetch_one(&state.db).await?;
    let mut s = RunSummary::default();
    for id in &ids {
        s.companies += 1;
        match refresh_company(state, &http, &fetcher, id).await {
            Ok((pages, found, new, gone)) => {
                s.pages += pages as i32;
                s.found += found as i32;
                s.new += new as i32;
                s.gone += gone as i32;
            }
            Err(e) => {
                s.errors += 1;
                tracing::warn!("contacts: {id}: {e:#}");
            }
        }
    }
    sqlx::query("UPDATE contact_runs SET finished_at = now(), companies = $2, pages = $3, found = $4, new = $5, gone = $6, errors = $7 WHERE id = $1")
        .bind(run_id)
        .bind(s.companies)
        .bind(s.pages)
        .bind(s.found)
        .bind(s.new)
        .bind(s.gone)
        .bind(s.errors)
        .execute(&state.db)
        .await?;
    Ok(s)
}

/// Daily, when crawling is on.
pub fn spawn(state: AppState) {
    if !state.config.crawl_enabled {
        return;
    }
    tokio::spawn(async move {
        tokio::time::sleep(Duration::from_secs(state.config.crawl_initial_delay_secs + 120)).await;
        loop {
            match run(&state, None).await {
                Ok(s) => tracing::info!("contacts: {} companies, {} pages, {} found, {} new, {} gone", s.companies, s.pages, s.found, s.new, s.gone),
                Err(e) => tracing::warn!("contacts run failed: {e:#}"),
            }
            tokio::time::sleep(Duration::from_secs(24 * 3600)).await;
        }
    });
}
