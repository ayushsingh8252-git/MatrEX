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

/// Per ATS, by the name ats.rs gives (Keka, Lever, Company site, …).
pub fn by_ats(runs: &[RunFacts], jobs: &BTreeMap<String, u64>) -> Value {
    let mut names: Vec<String> = jobs.keys().cloned().collect();
    names.extend(runs.iter().map(|r| r.ats.clone()));
    names.sort();
    names.dedup();
    let mut out = Map::new();
    for name in names {
        let mine: Vec<&RunFacts> = runs.iter().filter(|r| r.ats == name).collect();
        out.insert(name.clone(), summarize(&mine, jobs.get(&name).copied().unwrap_or(0)));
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
    }
}
