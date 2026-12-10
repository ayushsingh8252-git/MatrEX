//! Offline quality check for the match score, run by `cargo test`.
//!
//! Scores the gold set in `eval/` (a snapshot of live jobs, each tagged by
//! hand with a role family and seniority) for sample candidates, and reports
//! how good each candidate's top 10 is. The test fails when quality drops
//! below `floor` in `eval/profiles.json`, so a change to the score can't
//! quietly make matches worse. See the report with:
//!
//! `cargo test match_quality -- --nocapture`

use serde::Deserialize;

use super::{score, CandidateFacts, JobFacts};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct GoldJob {
    id: String,
    company: String,
    category: String,
    title: String,
    location: String,
    work_mode: String,
    experience: Option<(f64, f64)>,
    skills: Vec<String>,
    gold: String,
}

#[derive(Deserialize)]
struct Profile {
    name: String,
    years: f64,
    skills: Vec<String>,
    roles: Vec<String>,
    locations: Vec<String>,
    good: Vec<String>,
    ok: Vec<String>,
}

#[derive(Deserialize)]
struct Suite {
    floor: f64,
    profiles: Vec<Profile>,
}

/// 0 fresher, 1 junior/mid, 2 senior, 3 lead (the gold tags' scale).
fn level(years: f64) -> i32 {
    match years {
        y if y < 1.0 => 0,
        y if y < 4.0 => 1,
        y if y < 8.0 => 2,
        _ => 3,
    }
}

/// 2 good, 1 ok, 0 bad: the lowest of family, seniority and city.
fn grade(p: &Profile, j: &GoldJob) -> i32 {
    let (family, lvl) = j.gold.split_once(':').expect("gold tag is family:level");
    let lvl: i32 = lvl.parse().expect("gold level is a number");
    let fam = if p.good.iter().any(|f| f == family) {
        2
    } else if p.ok.iter().any(|f| f == family) {
        1
    } else {
        0
    };
    let sen = match (level(p.years) - lvl).abs() {
        0 => 2,
        1 => 1,
        _ => 0,
    };
    let loc = j.location.to_lowercase();
    let city = if j.work_mode == "Remote" || p.locations.iter().any(|c| loc.contains(&c.to_lowercase())) {
        2
    } else if loc.contains("not stated") {
        1
    } else {
        0
    };
    fam.min(sen).min(city)
}

/// What the crawler now does before storing: drop skills and experience
/// that all of a company's pages share (the snapshot was taken before).
fn strip_shared(jobs: &mut [GoldJob]) {
    use crate::crawler::normalize::{self, Listing};
    let mut companies: Vec<String> = jobs.iter().map(|j| j.company.clone()).collect();
    companies.sort();
    companies.dedup();
    for company in companies {
        let idx: Vec<usize> = (0..jobs.len()).filter(|i| jobs[*i].company == company).collect();
        let mut listings: Vec<Listing> = idx
            .iter()
            .map(|i| Listing {
                title: jobs[*i].title.clone(),
                category: Box::leak(jobs[*i].category.clone().into_boxed_str()),
                skills: jobs[*i].skills.clone(),
                experience: jobs[*i].experience,
            })
            .collect();
        normalize::strip_shared(&mut listings);
        for (i, l) in idx.into_iter().zip(listings) {
            jobs[i].skills = l.skills;
            jobs[i].experience = l.experience;
        }
    }
}

fn facts(p: &Profile) -> CandidateFacts {
    CandidateFacts::new(&p.skills, p.years, &p.locations, &p.roles)
}

pub struct Report {
    /// Mean over profiles of top-10 quality relative to the best possible top 10.
    pub quality: f64,
    pub bad_in_top10: usize,
    /// After one round of feedback, jobs hidden but nothing learned.
    pub hide_only: f64,
    /// After the same feedback, with what the candidate did taken into account.
    pub hide_learn: f64,
}

/// Every job not in `skip`, scored for `c`, best first.
fn rank<'a>(c: &CandidateFacts, jobs: &'a [GoldJob], skip: &[&str]) -> Vec<(i32, &'a GoldJob)> {
    let mut ranked: Vec<(i32, &GoldJob)> = jobs
        .iter()
        .filter(|j| !skip.contains(&j.id.as_str()))
        .map(|j| {
            let m = score(
                c,
                &JobFacts {
                    title: &j.title,
                    location: &j.location,
                    work_mode: &j.work_mode,
                    skills: &j.skills,
                    experience: j.experience,
                    salary: None,
                    company_id: &j.company,
                },
            );
            (m.score, j)
        })
        .collect();
    ranked.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.1.id.cmp(&b.1.id)));
    ranked
}

/// Top-10 quality against the best top 10 the same jobs allow.
fn quality(p: &Profile, ranked: &[(i32, &GoldJob)]) -> f64 {
    let got: i32 = ranked.iter().take(10).map(|(_, j)| grade(p, j)).sum();
    let mut best: Vec<i32> = ranked.iter().map(|(_, j)| grade(p, j)).collect();
    best.sort_unstable_by(|a, b| b.cmp(a));
    let ideal: i32 = best.iter().take(10).sum();
    if ideal == 0 { 1.0 } else { got as f64 / ideal as f64 }
}

pub fn run(print: bool) -> (Report, f64) {
    let mut jobs: Vec<GoldJob> = serde_json::from_str(include_str!("../eval/jobs.json")).expect("eval/jobs.json");
    strip_shared(&mut jobs);
    let suite: Suite = serde_json::from_str(include_str!("../eval/profiles.json")).expect("eval/profiles.json");
    let mut total = 0.0;
    let mut bad_total = 0;
    // One round of feedback: the candidate hides up to 3 bad jobs in their
    // top 10 and saves their best good one. "Hide only" just drops those
    // jobs; "hide + learn" also uses what they did (with_history).
    let (mut hide_only, mut hide_learn) = (0.0, 0.0);
    // Jobs that would raise an alert (score >= 70), by grade: bad, ok, good.
    let mut alerting = [0usize; 3];
    for p in &suite.profiles {
        let c = facts(p);
        let ranked = rank(&c, &jobs, &[]);
        for (s, j) in &ranked {
            if *s >= 70 {
                alerting[grade(p, j) as usize] += 1;
            }
        }
        let q = quality(p, &ranked);
        let bad = ranked.iter().take(10).filter(|(_, j)| grade(p, j) == 0).count();
        total += q;
        bad_total += bad;

        let hidden: Vec<&GoldJob> = ranked.iter().take(10).map(|(_, j)| *j).filter(|j| grade(p, j) == 0).take(3).collect();
        let saved: Vec<&str> = ranked.iter().take(10).map(|(_, j)| j).find(|j| grade(p, j) == 2).map(|j| j.title.as_str()).into_iter().collect();
        let skip: Vec<&str> = hidden.iter().map(|j| j.id.as_str()).collect();
        let hidden_titles: Vec<&str> = hidden.iter().map(|j| j.title.as_str()).collect();
        let q_hide = quality(p, &rank(&c, &jobs, &skip));
        let learned = rank(&facts(p).with_history(&saved, &hidden_titles), &jobs, &skip);
        let q_learn = quality(p, &learned);
        hide_only += q_hide;
        hide_learn += q_learn;
        if print {
            println!(
                "{:>5.1}%  bad in top 10: {bad:>2}  after feedback: {:.1}% hide only, {:.1}% hide + learn  {}",
                q * 100.0,
                q_hide * 100.0,
                q_learn * 100.0,
                p.name
            );
            for (s, j) in ranked.iter().take(10) {
                println!("         {s:>3}  [{}] {} · {}", grade(p, j), j.title, j.location);
            }
        }
    }
    let n = suite.profiles.len() as f64;
    let quality = total / n;
    if print {
        println!("overall {:.1}% (floor {:.1}%), {bad_total} bad jobs in all top 10s", quality * 100.0, suite.floor * 100.0);
        println!(
            "after one round of feedback: {:.1}% hide only, {:.1}% hide + learn",
            hide_only / n * 100.0,
            hide_learn / n * 100.0
        );
        println!(
            "would alert (score >= 70): {} good, {} ok, {} bad",
            alerting[2], alerting[1], alerting[0]
        );
    }
    (Report { quality, bad_in_top10: bad_total, hide_only: hide_only / n, hide_learn: hide_learn / n }, suite.floor)
}

#[test]
fn match_quality() {
    let (r, floor) = run(true);
    assert!(
        r.quality + 1e-9 >= floor,
        "match quality {:.1}% fell below the floor {:.1}% ({} bad jobs in top 10s)",
        r.quality * 100.0,
        floor * 100.0,
        r.bad_in_top10
    );
    // Learning from feedback must never do worse than just hiding the jobs.
    assert!(
        r.hide_learn + 1e-9 >= r.hide_only,
        "learning from feedback ({:.1}%) did worse than only hiding jobs ({:.1}%)",
        r.hide_learn * 100.0,
        r.hide_only * 100.0
    );
}
