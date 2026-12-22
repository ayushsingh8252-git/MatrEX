//! Market insights: salary ranges, demand and top skills per (role kind,
//! city), and each candidate's skill gap.
//!
//! The one rule: a figure needs at least MIN_SAMPLE listings behind it, and
//! always says how many. Smaller groups are stored without figures.

use std::collections::{HashMap, HashSet};

use chrono::{DateTime, Duration, Utc};
use serde_json::json;

use crate::{error::ApiResult, matching};

pub const MIN_SAMPLE: usize = 5;

/// One listing, as the stats see it.
#[derive(Debug, Clone, sqlx::FromRow)]
pub struct Listing {
    pub title: String,
    pub location: String,
    pub skills: Vec<String>,
    pub salary_min_lpa: Option<f64>,
    pub salary_max_lpa: Option<f64>,
    pub first_discovered_at: DateTime<Utc>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Stat {
    pub role_kind: String,
    pub city: String,
    pub jobs: usize,
    pub new_30d: usize,
    pub salary_n: usize,
    /// (p25, median, p75), only with salary_n >= MIN_SAMPLE.
    pub salary: Option<(f64, f64, f64)>,
    /// (skill, listings naming it), only with jobs >= MIN_SAMPLE.
    pub top_skills: Vec<(String, usize)>,
}

/// Linear-interpolation percentile (p in 0..=1) of sorted values.
pub fn percentile(sorted: &[f64], p: f64) -> f64 {
    if sorted.is_empty() {
        return 0.0;
    }
    let rank = p * (sorted.len() - 1) as f64;
    let (lo, hi) = (rank.floor() as usize, rank.ceil() as usize);
    let v = sorted[lo] + (sorted[hi] - sorted[lo]) * (rank - lo as f64);
    (v * 10.0).round() / 10.0
}

/// The city of a location ("Ahmedabad, Gujarat" → "Ahmedabad"); "" if none.
pub fn city(location: &str) -> String {
    let c = location.split([',', '/', '(']).next().unwrap_or("").trim();
    if c.is_empty() || ["remote", "india", "gujarat", "anywhere"].contains(&c.to_lowercase().as_str()) {
        String::new()
    } else {
        c.to_string()
    }
}

/// The listing's pay as one number: the middle of its range.
fn pay(l: &Listing) -> Option<f64> {
    match (l.salary_min_lpa, l.salary_max_lpa) {
        (Some(a), Some(b)) if a > 0.0 && b >= a => Some((a + b) / 2.0),
        (Some(a), None) | (None, Some(a)) if a > 0.0 => Some(a),
        _ => None,
    }
}

/// Stats per (role kind, city) and per (role kind, "") for all cities.
pub fn compute(listings: &[Listing], now: DateTime<Utc>) -> Vec<Stat> {
    let mut groups: HashMap<(String, String), Vec<&Listing>> = HashMap::new();
    for l in listings {
        let c = city(&l.location);
        for kind in matching::role_kinds(&l.title) {
            groups.entry((kind.clone(), String::new())).or_default().push(l);
            if !c.is_empty() {
                groups.entry((kind, c.clone())).or_default().push(l);
            }
        }
    }
    let month = now - Duration::days(30);
    let mut out: Vec<Stat> = groups
        .into_iter()
        .map(|((role_kind, city), ls)| {
            let mut pays: Vec<f64> = ls.iter().filter_map(|l| pay(l)).collect();
            pays.sort_by(|a, b| a.total_cmp(b));
            let salary = (pays.len() >= MIN_SAMPLE).then(|| (percentile(&pays, 0.25), percentile(&pays, 0.5), percentile(&pays, 0.75)));
            let top_skills = if ls.len() >= MIN_SAMPLE {
                let mut counts: HashMap<String, (String, usize)> = HashMap::new();
                for l in &ls {
                    let named: HashSet<String> = l.skills.iter().map(|s| crate::skills::key(s)).collect();
                    for k in named {
                        let shown = l.skills.iter().find(|s| crate::skills::key(s) == k).cloned().unwrap_or_else(|| k.clone());
                        counts.entry(k).or_insert((shown, 0)).1 += 1;
                    }
                }
                let mut v: Vec<(String, usize)> = counts.into_values().collect();
                v.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(&b.0)));
                v.truncate(8);
                v
            } else {
                Vec::new()
            };
            Stat {
                new_30d: ls.iter().filter(|l| l.first_discovered_at > month).count(),
                jobs: ls.len(),
                salary_n: pays.len(),
                salary,
                top_skills,
                role_kind,
                city,
            }
        })
        .collect();
    out.sort_by(|a, b| (&a.role_kind, &a.city).cmp(&(&b.role_kind, &b.city)));
    out
}

/// Listings the stats use: open ones and ones closed in the last 30 days;
/// real listings only, unless this server has nothing but the samples.
pub async fn listings(db: &sqlx::PgPool) -> ApiResult<Vec<Listing>> {
    let live: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM jobs WHERE verification = 'live')").fetch_one(db).await?;
    Ok(sqlx::query_as(
        "SELECT title, location, skills, salary_min_lpa, salary_max_lpa, first_discovered_at FROM jobs \
         WHERE (status = 'open' OR closed_at > now() - interval '30 days') AND owner_id IS NULL AND (NOT $1 OR verification = 'live')",
    )
    .bind(live)
    .fetch_all(db)
    .await?)
}

/// Recomputes market_stats (replacing the table's contents).
pub async fn refresh(db: &sqlx::PgPool) -> ApiResult<usize> {
    let stats = compute(&listings(db).await?, Utc::now());
    let mut tx = db.begin().await?;
    sqlx::query("DELETE FROM market_stats").execute(&mut *tx).await?;
    for s in &stats {
        let (p25, p50, p75) = match s.salary {
            Some((a, b, c)) => (Some(a), Some(b), Some(c)),
            None => (None, None, None),
        };
        sqlx::query(
            "INSERT INTO market_stats (role_kind, city, jobs, new_30d, salary_n, salary_p25, salary_p50, salary_p75, top_skills) \
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)",
        )
        .bind(&s.role_kind)
        .bind(&s.city)
        .bind(s.jobs as i32)
        .bind(s.new_30d as i32)
        .bind(s.salary_n as i32)
        .bind(p25)
        .bind(p50)
        .bind(p75)
        .bind(json!(s.top_skills.iter().map(|(k, n)| json!({ "skill": k, "listings": n })).collect::<Vec<_>>()))
        .execute(&mut *tx)
        .await?;
    }
    tx.commit().await?;
    Ok(stats.len())
}

/// Once at start (after a minute) and then every day.
pub fn spawn(db: sqlx::PgPool) {
    tokio::spawn(async move {
        tokio::time::sleep(std::time::Duration::from_secs(60)).await;
        loop {
            match refresh(&db).await {
                Ok(n) => tracing::info!("market stats: {n} groups"),
                Err(e) => tracing::warn!("market stats: {e:#}"),
            }
            tokio::time::sleep(std::time::Duration::from_secs(24 * 3600)).await;
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn job(title: &str, location: &str, pay: Option<(f64, f64)>, skills: &[&str], days_ago: i64) -> Listing {
        Listing {
            title: title.into(),
            location: location.into(),
            skills: skills.iter().map(|s| s.to_string()).collect(),
            salary_min_lpa: pay.map(|p| p.0),
            salary_max_lpa: pay.map(|p| p.1),
            first_discovered_at: Utc::now() - Duration::days(days_ago),
        }
    }

    #[test]
    fn percentiles_match_hand_calculation() {
        // 4, 6, 8, 10, 12: p25 = 6, median = 8, p75 = 10
        let v = [4.0, 6.0, 8.0, 10.0, 12.0];
        assert_eq!((percentile(&v, 0.25), percentile(&v, 0.5), percentile(&v, 0.75)), (6.0, 8.0, 10.0));
        // 3, 5, 9, 11: p25 = 3 + 0.75 × 2 = 4.5, median = 7, p75 = 9.5
        let v = [3.0, 5.0, 9.0, 11.0];
        assert_eq!((percentile(&v, 0.25), percentile(&v, 0.5), percentile(&v, 0.75)), (4.5, 7.0, 9.5));
    }

    #[test]
    fn small_samples_show_no_figures() {
        let four: Vec<Listing> = (0..4).map(|i| job("Java Developer", "Surat, Gujarat", Some((4.0, 6.0 + i as f64)), &["Java"], 3)).collect();
        let s = compute(&four, Utc::now());
        let java = s.iter().find(|s| s.role_kind == "java" && s.city.is_empty()).unwrap();
        assert_eq!(java.jobs, 4);
        assert_eq!(java.salary, None, "4 listings must not give a salary figure");
        assert!(java.top_skills.is_empty(), "4 listings must not give top skills");
    }

    #[test]
    fn enough_listings_give_figures_and_counts() {
        // Pays (middle of range): 5, 7, 9, 11, 13 → 7 / 9 / 11. One without pay.
        let mut ls: Vec<Listing> = [(4.0, 6.0), (6.0, 8.0), (8.0, 10.0), (10.0, 12.0), (12.0, 14.0)]
            .iter()
            .enumerate()
            .map(|(i, p)| job("Java Developer", "Ahmedabad, Gujarat", Some(*p), &["Java", "Spring Boot"], if i < 2 { 5 } else { 60 }))
            .collect();
        ls.push(job("Senior Java Engineer", "Ahmedabad", None, &["Java", "Kafka"], 10));
        ls.push(job("React Developer", "Vadodara, Gujarat", Some((5.0, 7.0)), &["React"], 2));
        let s = compute(&ls, Utc::now());
        let ahd = s.iter().find(|s| s.role_kind == "java" && s.city == "Ahmedabad").unwrap();
        assert_eq!((ahd.jobs, ahd.salary_n, ahd.new_30d), (6, 5, 3));
        assert_eq!(ahd.salary, Some((7.0, 9.0, 11.0)));
        assert_eq!(ahd.top_skills[0], ("Java".to_string(), 6));
        assert_eq!(ahd.top_skills[1], ("Spring Boot".to_string(), 5));
        let react = s.iter().find(|s| s.role_kind == "frontend" && s.city.is_empty()).unwrap();
        assert_eq!((react.jobs, react.salary), (1, None));
    }

    #[test]
    fn cities() {
        assert_eq!(city("Ahmedabad, Gujarat"), "Ahmedabad");
        assert_eq!(city("Remote"), "");
        assert_eq!(city("Gandhinagar (Hybrid)"), "Gandhinagar");
    }
}
