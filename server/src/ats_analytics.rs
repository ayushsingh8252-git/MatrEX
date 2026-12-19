//! ATS-wise analytics: how far applications get on each applicant-tracking
//! system, from what the browser worker measured on each run (the `metrics`
//! it reports, kept on the run by routes/worker.rs) and the submissions table.
//!
//! Every rate carries its numerator, denominator and sample size, and the
//! stages are never folded into one "success rate": a detected job, a
//! filled form and a confirmed application are different things. Runs on
//! demo jobs are left out, so test data can't pass for real results.

use serde_json::{json, Map, Value};
use std::collections::BTreeMap;

/// Below this many, a rate is shown but marked as a small sample.
pub const SMALL_SAMPLE: u64 = 5;

/// One run, as far as the analytics need it.
#[derive(Debug, Default, Clone)]
pub struct RunFacts {
    pub ats: String,
    /// The job's apply page, to count distinct live forms.
    pub url: String,
    /// The worker's metrics for the fill task, if the browser ran it.
    pub fill: Option<Value>,
    /// … and for the submit task.
    pub submit: Option<Value>,
    /// The candidate approved the filled form.
    pub approved: bool,
    /// The submission's status, when Submit was reached.
    pub submission: Option<String>,
    pub stop: Option<String>,
    /// Seconds from the run's start to its end, for finished runs.
    pub total_secs: Option<f64>,
}

/// A rate as numerator / denominator; no percentage without a denominator.
pub fn rate(numerator: u64, denominator: u64) -> Value {
    let interval = if denominator == 0 {
        json!({ "low": null, "high": null })
    } else {
        let z = 1.96_f64;
        let n = denominator as f64;
        let p = numerator.min(denominator) as f64 / n;
        let d = 1.0 + z * z / n;
        let center = (p + z * z / (2.0 * n)) / d;
        let margin = z * ((p * (1.0 - p) / n + z * z / (4.0 * n * n)).sqrt()) / d;
        json!({
            "low": (((center - margin).max(0.0) * 1000.0).round() / 10.0),
            "high": (((center + margin).min(1.0) * 1000.0).round() / 10.0),
        })
    };
    json!({
        "numerator": numerator,
        "denominator": denominator,
        "sampleSize": denominator,
        "percent": if denominator == 0 { Value::Null } else { json!(((numerator as f64) * 1000.0 / denominator as f64).round() / 10.0) },
        "smallSample": denominator < SMALL_SAMPLE,
        "wilson95": interval,
    })
}

fn passed(m: &Value, state: &str) -> bool {
    m["states"].as_array().is_some_and(|a| a.iter().any(|s| s["state"] == state))
}
fn n(m: &Value, k: &str) -> u64 {
    m[k].as_f64().unwrap_or(0.0).max(0.0) as u64
}

/// The thirteen measures for one ATS.
pub fn summarize(runs: &[&RunFacts], jobs_discovered: u64) -> Value {
    let fills: Vec<&Value> = runs.iter().filter_map(|r| r.fill.as_ref()).collect();
    let reached: Vec<&&Value> = fills.iter().filter(|m| passed(m, "FORM_REACHED")).collect();
    let understood: Vec<&&Value> = reached.iter().copied().filter(|m| passed(m, "FORM_UNDERSTOOD") && n(m, "understood") > 0).collect();
    let filled: Vec<&&Value> = understood.iter().copied().filter(|m| passed(m, "FILLED")).collect();
    let validated = filled.iter().filter(|m| passed(m, "VALIDATED")).count() as u64;
    let required_done = filled.iter().filter(|m| n(m, "requiredLeft") == 0).count() as u64;
    // fields filled out of fields filled or left empty (all steps)
    let filled_sum: u64 = filled.iter().map(|m| n(m, "filled")).sum();
    let field_sum: u64 = filled.iter().map(|m| n(m, "filled") + n(m, "left")).sum();
    let resume_asked = fills.iter().filter(|m| m["resumeAsked"] == true).count() as u64;
    let resume_ok = fills.iter().filter(|m| m["resumeAsked"] == true && m["resumeVerified"] == true).count() as u64;
    let multi: Vec<&&Value> = fills.iter().filter(|m| m["multiStep"] == true).collect();
    let multi_done = multi.iter().filter(|m| passed(m, "FILLED")).count() as u64;
    let at_approval: Vec<&&RunFacts> = runs.iter().filter(|r| r.fill.as_ref().is_some_and(|m| passed(m, "APPROVAL_REQUIRED"))).collect();
    let approved = at_approval.iter().filter(|r| r.approved).count() as u64;
    let attempts: Vec<&&RunFacts> = runs.iter().filter(|r| r.submission.is_some()).collect();
    let confirmed = attempts.iter().filter(|r| r.submission.as_deref() == Some("submitted_verified")).count() as u64;
    let unconfirmed = attempts.iter().filter(|r| r.submission.as_deref() == Some("submitted_unverified")).count() as u64;
    let failed = attempts.iter().filter(|r| matches!(r.submission.as_deref(), Some("failed" | "bounced"))).count() as u64;

    // At submit the approved form is filled again; it must still pass the readiness check.
    let submits: Vec<&Value> = runs.iter().filter_map(|r| r.submit.as_ref()).collect();
    let revalidated = submits.iter().filter(|m| passed(m, "VALIDATED")).count() as u64;
    let mut reasons: BTreeMap<String, u64> = BTreeMap::new();
    for r in runs {
        if let Some(s) = &r.stop {
            *reasons.entry(s.clone()).or_default() += 1;
        }
    }
    let fill_ms: Vec<f64> = fills.iter().filter(|m| passed(m, "APPROVAL_REQUIRED")).filter_map(|m| m["ms"].as_f64()).collect();
    let totals: Vec<f64> = runs.iter().filter(|r| r.submission.is_some()).filter_map(|r| r.total_secs).collect();
    let mean = |v: &[f64]| if v.is_empty() { Value::Null } else { json!((v.iter().sum::<f64>() / v.len() as f64 * 10.0).round() / 10.0) };

    json!({
        "jobsDiscovered": jobs_discovered,
        "runs": runs.len(),
        "browserRuns": fills.len(),
        "pagesReached": rate(reached.len() as u64, fills.len() as u64),
        "formsUnderstood": rate(understood.len() as u64, reached.len() as u64),
        "formsFilled": rate(filled.len() as u64, understood.len() as u64),
        "requiredCompleted": rate(required_done, filled.len() as u64),
        "formsValidated": rate(validated, filled.len() as u64),
        "fieldCompletion": rate(filled_sum, field_sum),
        "knownFieldCorrectness": {
            "numerator": Value::Null, "denominator": Value::Null, "sampleSize": 0, "percent": Value::Null,
            "note": "Not observable in production: nothing records whether a filled value was right. Measured only against the fixtures (docs/v2/ATS-TEST-RESULTS.md)."
        },
        "resumeUploadVerified": rate(resume_ok, resume_asked),
        "multiStepCompleted": rate(multi_done, multi.len() as u64),
        "candidateApproval": rate(approved, at_approval.len() as u64),
        "approvedFormStillReady": rate(revalidated, submits.len() as u64),
        "submissionAttempts": rate(attempts.len() as u64, approved),
        "confirmedSubmissions": rate(confirmed, attempts.len() as u64),
        "unconfirmedSubmissions": rate(unconfirmed, attempts.len() as u64),
        "failedSubmissions": rate(failed, attempts.len() as u64),
        "failureReasons": reasons,
        "averageFillSeconds": { "seconds": mean(&fill_ms.iter().map(|ms| ms / 1000.0).collect::<Vec<_>>()), "sampleSize": fill_ms.len() },
        "averageCompletionMinutes": { "minutes": mean(&totals.iter().map(|s| s / 60.0).collect::<Vec<_>>()), "sampleSize": totals.len() },
    })
}

/// Distinct live application forms needed before an ATS may be called production-supported.
pub const LIVE_FORMS_NEEDED: u64 = 5;

/// The ATS's support level (0–7) from live evidence only, and whether it
/// qualifies as production-supported. Levels: 1 detected, 2 form reached,
/// 3 form understood, 4 filled and validated, 5 resume upload verified,
/// 6 multi-step done (or no multi-step flow seen), 7 a real submission
/// confirmed by the employer's page. Fixture results never count here; the
/// checks outside the data (regression tests in CI, no open critical
/// security issue, documented login/CAPTCHA limits) are listed as manual.
pub fn qualify(s: &Value, live_forms: u64) -> Value {
    let num = |k: &str| s[k]["numerator"].as_u64().unwrap_or(0);
    let den = |k: &str| s[k]["denominator"].as_u64().unwrap_or(0);
    let steps = [
        ("detected", s["jobsDiscovered"].as_u64().unwrap_or(0) > 0 || s["runs"].as_u64().unwrap_or(0) > 0 || live_forms > 0, format!("{} open live jobs", s["jobsDiscovered"])),
        ("form reached", num("pagesReached") > 0 || live_forms > 0, format!("{} runs reached the form; {live_forms} distinct live forms opened", num("pagesReached"))),
        ("form understood", num("formsUnderstood") > 0, format!("{}/{} reached forms understood", num("formsUnderstood"), den("formsUnderstood"))),
        ("filled and validated", num("formsValidated") > 0, format!("{}/{} filled forms passed the readiness check", num("formsValidated"), den("formsValidated"))),
        ("resume upload verified", num("resumeUploadVerified") > 0, format!("{}/{} uploads verified", num("resumeUploadVerified"), den("resumeUploadVerified"))),
        ("multi-step done", num("multiStepCompleted") > 0 || den("multiStepCompleted") == 0, if den("multiStepCompleted") == 0 { "no multi-step flow seen".to_string() } else { format!("{}/{} multi-step flows completed", num("multiStepCompleted"), den("multiStepCompleted")) }),
        ("real submission confirmed", num("confirmedSubmissions") > 0, format!("{} submissions confirmed by the employer's page", num("confirmedSubmissions"))),
    ];
    let level = steps.iter().take_while(|(_, met, _)| *met).count();
    let forms_ok = live_forms >= LIVE_FORMS_NEEDED;
    let accuracy_measured = den("fieldCompletion") > 0;
    let missing: Vec<String> = [
        (!forms_ok).then(|| format!("{live_forms}/{LIVE_FORMS_NEEDED} distinct live forms tested")),
        (!accuracy_measured).then(|| "no field completion measured on live runs".to_string()),
        (level < 7).then(|| "no real submission confirmed by the employer's page".to_string()),
    ]
    .into_iter()
    .flatten()
    .collect();
    json!({
        "level": level,
        "levels": steps.iter().enumerate().map(|(i, (name, met, evidence))| json!({ "level": i + 1, "name": name, "met": met, "evidence": evidence })).collect::<Vec<_>>(),
        "liveForms": live_forms,
        "productionSupported": level == 7 && forms_ok && accuracy_measured,
        "missing": missing,
        "manualChecks": ["regression tests pass in CI", "no unresolved critical security issue", "login and CAPTCHA limits documented"],
    })
}

/// Per ATS, without nightly-check evidence (tests).
#[cfg(test)]
pub fn by_ats(runs: &[RunFacts], jobs: &BTreeMap<String, u64>) -> Value {
    by_ats_with_forms(runs, jobs, &BTreeMap::new())
}

/// Per ATS, by the name ats.rs gives (Keka, Lever, Company site, …).
/// `live_forms`: distinct live form addresses opened per ATS by the nightly
/// check; runs that reached a form add theirs.
pub fn by_ats_with_forms(runs: &[RunFacts], jobs: &BTreeMap<String, u64>, live_forms: &BTreeMap<String, std::collections::BTreeSet<String>>) -> Value {
    let mut names: Vec<String> = jobs.keys().cloned().collect();
    names.extend(live_forms.keys().cloned());
    names.extend(runs.iter().map(|r| r.ats.clone()));
    names.sort();
    names.dedup();
    let mut out = Map::new();
    for name in names {
        let mine: Vec<&RunFacts> = runs.iter().filter(|r| r.ats == name).collect();
        let mut forms = live_forms.get(&name).cloned().unwrap_or_default();
        forms.extend(mine.iter().filter(|r| r.fill.as_ref().is_some_and(|m| passed(m, "FORM_REACHED"))).map(|r| r.url.clone()));
        let mut summary = summarize(&mine, jobs.get(&name).copied().unwrap_or(0));
        summary["qualification"] = qualify(&summary, forms.len() as u64);
        out.insert(name.clone(), summary);
    }
    Value::Object(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn metrics(states: &[&str], fields: u64, filled: u64, required_left: u64) -> Value {
        json!({
            "states": states.iter().map(|s| json!({ "state": s, "ms": 0 })).collect::<Vec<_>>(),
            "fields": fields, "understood": filled, "filled": filled, "left": fields - filled, "requiredLeft": required_left,
            "resumeAsked": true, "resumeVerified": filled > 0, "multiStep": false, "ms": 30000,
        })
    }
    const FULL: [&str; 8] = ["MATCHED", "FORM_REACHED", "FORM_UNDERSTOOD", "FILLING", "FILLED", "VALIDATED", "APPROVAL_REQUIRED", "APPROVED"];

    #[test]
    fn rates_carry_their_counts() {
        let r = rate(3, 4);
        assert_eq!(r["numerator"], 3);
        assert_eq!(r["denominator"], 4);
        assert_eq!(r["percent"], 75.0);
        assert_eq!(r["smallSample"], true);
        assert_eq!(r["wilson95"]["low"], 30.1);
        assert_eq!(r["wilson95"]["high"], 95.4);
        assert_eq!(rate(0, 0)["percent"], Value::Null, "no rate without a denominator");
        assert_eq!(rate(0, 0)["wilson95"]["low"], Value::Null);
    }

    #[test]
    fn stages_stay_apart() {
        let done = RunFacts { ats: "Keka".into(), fill: Some(metrics(&FULL[..7], 10, 10, 0)), approved: true, submission: Some("submitted_unverified".into()), total_secs: Some(600.0), ..Default::default() };
        let login = RunFacts { ats: "Keka".into(), fill: Some(metrics(&["MATCHED", "LOGIN_REQUIRED"], 0, 0, 0)), stop: Some("auth_required".into()), ..Default::default() };
        let answers = RunFacts { ats: "Keka".into(), fill: Some(metrics(&["MATCHED", "FORM_REACHED", "FORM_UNDERSTOOD", "FILLING", "FILLED", "ANSWER_REQUIRED"], 12, 9, 2)), stop: Some("required".into()), ..Default::default() };
        let jobs = BTreeMap::from([("Keka".to_string(), 40)]);
        let all = by_ats(&[done, login, answers], &jobs);
        let k = &all["Keka"];
        assert_eq!(k["jobsDiscovered"], 40);
        assert_eq!(k["pagesReached"]["numerator"], 2);
        assert_eq!(k["pagesReached"]["denominator"], 3);
        assert_eq!(k["formsFilled"]["numerator"], 2);
        assert_eq!(k["requiredCompleted"]["numerator"], 1);
        assert_eq!(k["requiredCompleted"]["denominator"], 2);
        assert_eq!(k["fieldCompletion"]["numerator"], 19);
        assert_eq!(k["fieldCompletion"]["denominator"], 22);
        assert_eq!(k["candidateApproval"]["numerator"], 1);
        assert_eq!(k["candidateApproval"]["denominator"], 1);
        // a pressed Submit without the employer's evidence is not confirmed
        assert_eq!(k["confirmedSubmissions"]["numerator"], 0);
        assert_eq!(k["unconfirmedSubmissions"]["numerator"], 1);
        assert_eq!(k["failureReasons"]["auth_required"], 1);
        assert_eq!(k["knownFieldCorrectness"]["percent"], Value::Null);
        // there is no combined success rate
        assert!(k.get("successRate").is_none());
        // filled and validated, upload verified, nothing confirmed: level 6, not production-supported
        assert_eq!(k["qualification"]["level"], 6);
        assert_eq!(k["qualification"]["productionSupported"], false);
    }

    #[test]
    fn level_7_needs_a_confirmed_submission_and_five_live_forms() {
        let run = |url: &str, sub: &str| RunFacts {
            ats: "Lever".into(),
            url: url.into(),
            fill: Some(metrics(&FULL[..7], 8, 8, 0)),
            approved: true,
            submission: Some(sub.into()),
            ..Default::default()
        };
        let jobs = BTreeMap::from([("Lever".to_string(), 9)]);
        let four: Vec<RunFacts> = (0..4).map(|i| run(&format!("https://jobs.lever.co/a/{i}"), "submitted_verified")).collect();
        let q = &by_ats(&four, &jobs)["Lever"]["qualification"];
        assert_eq!(q["level"], 7);
        assert_eq!(q["productionSupported"], false, "four live forms are not five");
        let mut five = four.clone();
        five.push(run("https://jobs.lever.co/a/4", "submitted_unverified"));
        assert_eq!(by_ats(&five, &jobs)["Lever"]["qualification"]["productionSupported"], true);
        // unconfirmed submissions never reach level 7
        let unconfirmed: Vec<RunFacts> = (0..6).map(|i| run(&format!("https://jobs.lever.co/b/{i}"), "submitted_unverified")).collect();
        assert_eq!(by_ats(&unconfirmed, &jobs)["Lever"]["qualification"]["level"], 6);
        // nightly checks count as live forms, fixtures don't exist here at all
        let forms = BTreeMap::from([("Keka".to_string(), (0..5).map(|i| format!("https://x{i}.keka.com/careers")).collect())]);
        let k = &by_ats_with_forms(&[], &BTreeMap::new(), &forms)["Keka"]["qualification"];
        assert_eq!(k["liveForms"], 5);
        assert_eq!(k["level"], 2);
    }
}
