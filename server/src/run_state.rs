//! The states an application run can be in, and which follow which.
//!
//! `agent_runs.status` is what the database keeps. The public state (what
//! the candidate and the reports see) is worked out from it, the browser's
//! task, why the run stopped, and what is known about the submission, so it
//! can't disagree with them.
//!
//! Two rules hold everywhere:
//! - the filled form reaches the candidate for approval only after the
//!   readiness check passed (routes/worker.rs, `result`);
//! - nothing is submitted without a stored approval (submissions.rs, `begin`).

/// Whether a run may move from one stored status to another.
pub fn allowed(from: &str, to: &str) -> bool {
    matches!(
        (from, to),
        ("running", "needs_input" | "awaiting_approval" | "failed" | "cancelled")
            | ("needs_input", "running" | "cancelled")
            | ("awaiting_approval", "handoff" | "browser" | "cancelled")
            // → running: the form needs a sign-in, and an email is written instead
            | ("browser", "awaiting_submit" | "handoff" | "done" | "running" | "cancelled")
            | ("awaiting_submit", "browser" | "handoff" | "cancelled")
            | ("handoff", "browser" | "done" | "cancelled")
    )
}

/// What a run's public state is worked out from.
#[derive(Default, Clone, Copy)]
pub struct Facts<'a> {
    pub status: &'a str,
    pub channel: &'a str,
    /// The browser's task: fill, submit or submitting.
    pub task: Option<&'a str>,
    /// The browser has picked the task up.
    pub claimed: bool,
    /// The candidate is asked to act in the live view right now.
    pub live: bool,
    pub stop: Option<&'a str>,
    /// Status of the run's submission, if one was opened.
    pub submission: Option<&'a str>,
    /// What is known about its result: confirmed, unconfirmed, unknown or
    /// failed (submissions.outcome).
    pub outcome: Option<&'a str>,
}

/// Stops the candidate can clear by answering questions.
fn wants_answers(stop: &str) -> bool {
    matches!(stop, "required" | "consent")
}

/// QUEUED, PREPARING, NEEDS_INPUT, AUTH_REQUIRED, NEEDS_USER,
/// AWAITING_APPROVAL, READY, SUBMITTING, SUBMITTED, FAILED, BLOCKED or
/// CANCELLED.
pub fn state(f: Facts<'_>) -> &'static str {
    match f.status {
        "running" => "PREPARING",
        "needs_input" => "NEEDS_INPUT",
        "awaiting_approval" | "awaiting_submit" => "AWAITING_APPROVAL",
        "browser" => match f.task {
            Some("submitting") => "SUBMITTING",
            _ if f.live => "NEEDS_USER",
            _ if !f.claimed => "QUEUED",
            // approved and verified ready; it is filled again before Submit
            Some("submit") => "READY",
            _ => "PREPARING",
        },
        "handoff" => match f.stop {
            Some("auth_required") => "AUTH_REQUIRED",
            Some(s) if wants_answers(s) => "NEEDS_INPUT",
            Some("unconfirmed" | "not_received" | "captcha_timeout") => "NEEDS_USER",
            Some("rejected") => "FAILED",
            Some(_) => "BLOCKED",
            // an approved email, ready to send
            None if f.channel == "email" => "READY",
            None => "NEEDS_USER",
        },
        "done" => "SUBMITTED",
        "cancelled" => "CANCELLED",
        _ => "FAILED",
    }
}

/// How far the application itself is: FILLED, READY, APPROVED, SUBMITTING,
/// SUBMITTED_UNVERIFIED, OUTCOME_UNKNOWN, SUBMITTED_VERIFIED, FAILED or
/// BLOCKED; None before there is anything to send.
pub fn submission_state(f: Facts<'_>) -> Option<&'static str> {
    match f.submission {
        Some("submitting") => return Some("SUBMITTING"),
        Some("submitted_unverified") if f.outcome == Some("unknown") => return Some("OUTCOME_UNKNOWN"),
        Some("submitted_unverified") => return Some("SUBMITTED_UNVERIFIED"),
        Some("submitted_verified") => return Some("SUBMITTED_VERIFIED"),
        Some(_) => return Some("FAILED"),
        None => {}
    }
    match (f.status, f.task, f.stop) {
        ("awaiting_submit", ..) => Some("READY"),
        ("browser", Some("submit"), _) => Some("APPROVED"),
        ("handoff", _, None) => Some("APPROVED"),
        // filled, but not everything the form needs
        ("handoff", _, Some(s)) if wants_answers(s) => Some("FILLED"),
        ("handoff", _, Some(_)) => Some("BLOCKED"),
        _ => None,
    }
}

/// The application's place in the ATS state machine (worker/adapters.mjs,
/// docs/v2/ATS-ADAPTER-ARCHITECTURE.md): MATCHED, FILLING,
/// APPROVAL_REQUIRED, APPROVED, CAPTCHA_REQUIRED, SUBMITTING,
/// SUBMITTED_UNCONFIRMED, SUBMISSION_UNKNOWN (pressed or sent, and nobody
/// can tell whether it arrived), SUBMITTED_CONFIRMED, or where it stopped:
/// LOGIN_REQUIRED, ANSWER_REQUIRED, VALIDATION_FAILED, UPLOAD_FAILED,
/// SUBMISSION_FAILED, FORM_NOT_FOUND, CANDIDATE_ASSISTED; CANCELLED and
/// FAILED end a run that never submitted.
///
/// Confirmed only with the employer's own evidence (submitted_verified); a
/// pressed button, an accepted email or the candidate's own "done" is
/// SUBMITTED_UNCONFIRMED.
pub fn pipeline_state(f: Facts<'_>) -> &'static str {
    match f.submission {
        Some("submitted_verified") => return "SUBMITTED_CONFIRMED",
        Some("submitted_unverified") if f.outcome == Some("unknown") => return "SUBMISSION_UNKNOWN",
        Some("submitted_unverified") => return "SUBMITTED_UNCONFIRMED",
        Some("submitting") => return "SUBMITTING",
        Some("failed" | "bounced") => return "SUBMISSION_FAILED",
        _ => {}
    }
    match f.status {
        "running" => "MATCHED",
        "needs_input" => "ANSWER_REQUIRED",
        "awaiting_approval" | "awaiting_submit" => "APPROVAL_REQUIRED",
        "browser" => match f.task {
            Some("submitting") => "SUBMITTING",
            Some("submit") if f.live => "CAPTCHA_REQUIRED",
            Some("submit") => "APPROVED",
            _ if f.claimed => "FILLING",
            _ => "MATCHED",
        },
        "handoff" => match f.stop {
            Some("auth_required" | "email_only") => "LOGIN_REQUIRED",
            Some(s) if s.starts_with("captcha") => "CAPTCHA_REQUIRED",
            Some("required" | "consent" | "consent_refused") => "ANSWER_REQUIRED",
            Some("resume_refused" | "resume_missing" | "resume_unverified" | "upload_failed") => "UPLOAD_FAILED",
            Some("rejected") => "SUBMISSION_FAILED",
            // pressed, and nothing known about what happened
            Some("unconfirmed" | "not_received") => "SUBMITTED_UNCONFIRMED",
            Some("no_form") => "FORM_NOT_FOUND",
            Some("assisted_ats" | "step_saves_data" | "browser_failed" | "bot_blocked" | "consent_gate") => "CANDIDATE_ASSISTED",
            Some(_) => "VALIDATION_FAILED",
            None if f.channel == "email" => "APPROVED",
            None => "CANDIDATE_ASSISTED",
        },
        // the candidate said they sent it; no employer evidence
        "done" => "SUBMITTED_UNCONFIRMED",
        "cancelled" => "CANCELLED",
        _ => "FAILED",
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pipeline_states() {
        let f = Facts { channel: "page", ..Default::default() };
        let at = |status, task, claimed, stop| pipeline_state(Facts { status, task, claimed, stop, ..f });
        assert_eq!(at("running", None, false, None), "MATCHED");
        assert_eq!(at("browser", Some("fill"), false, None), "MATCHED");
        assert_eq!(at("browser", Some("fill"), true, None), "FILLING");
        assert_eq!(at("awaiting_submit", None, false, None), "APPROVAL_REQUIRED");
        assert_eq!(at("browser", Some("submit"), true, None), "APPROVED");
        assert_eq!(pipeline_state(Facts { status: "browser", task: Some("submit"), live: true, ..f }), "CAPTCHA_REQUIRED");
        assert_eq!(at("handoff", None, false, Some("auth_required")), "LOGIN_REQUIRED");
        assert_eq!(at("handoff", None, false, Some("captcha_timeout")), "CAPTCHA_REQUIRED");
        assert_eq!(at("handoff", None, false, Some("consent")), "ANSWER_REQUIRED");
        assert_eq!(at("handoff", None, false, Some("upload_failed")), "UPLOAD_FAILED");
        assert_eq!(at("handoff", None, false, Some("invalid_fields")), "VALIDATION_FAILED");
        assert_eq!(at("handoff", None, false, Some("step_saves_data")), "CANDIDATE_ASSISTED");
        assert_eq!(at("handoff", None, false, Some("no_form")), "FORM_NOT_FOUND");
        assert_eq!(at("handoff", None, false, Some("bot_blocked")), "CANDIDATE_ASSISTED");
        // a consent step before the form is the candidate's, not "no form"
        assert_eq!(at("handoff", None, false, Some("consent_gate")), "CANDIDATE_ASSISTED");
        // confirmation needs the employer's evidence
        assert_eq!(at("done", None, false, None), "SUBMITTED_UNCONFIRMED");
        assert_eq!(pipeline_state(Facts { status: "done", submission: Some("submitted_verified"), ..f }), "SUBMITTED_CONFIRMED");
        assert_eq!(pipeline_state(Facts { status: "handoff", stop: Some("unconfirmed"), submission: Some("submitted_unverified"), ..f }), "SUBMITTED_UNCONFIRMED");
        assert_eq!(pipeline_state(Facts { status: "handoff", submission: Some("bounced"), ..f }), "SUBMISSION_FAILED");
        // the four outcomes stay apart
        let lost = Facts { status: "handoff", stop: Some("unconfirmed"), submission: Some("submitted_unverified"), outcome: Some("unknown"), ..f };
        assert_eq!(pipeline_state(lost), "SUBMISSION_UNKNOWN");
        assert_eq!(submission_state(lost), Some("OUTCOME_UNKNOWN"));
        let quiet = Facts { outcome: Some("unconfirmed"), ..lost };
        assert_eq!(pipeline_state(quiet), "SUBMITTED_UNCONFIRMED");
        assert_eq!(submission_state(quiet), Some("SUBMITTED_UNVERIFIED"));
        // an accepted email is not a confirmation
        assert_eq!(pipeline_state(Facts { channel: "email", status: "done", submission: Some("submitted_unverified"), ..f }), "SUBMITTED_UNCONFIRMED");
    }

    const ALL: [&str; 9] = ["running", "needs_input", "awaiting_approval", "browser", "awaiting_submit", "handoff", "done", "cancelled", "failed"];

    #[test]
    fn finished_runs_never_move() {
        for from in ["done", "cancelled", "failed"] {
            for to in ALL {
                assert!(!allowed(from, to), "{from} → {to}");
            }
        }
    }

    #[test]
    fn no_way_around_approval() {
        // Submitting needs the browser or the hand-off, and both come only
        // after the candidate approved something.
        for from in ["running", "needs_input", "awaiting_approval", "awaiting_submit"] {
            assert!(!allowed(from, "done"), "{from} can't be sent directly");
        }
        for from in ["running", "needs_input"] {
            assert!(!allowed(from, "browser") && !allowed(from, "handoff") && !allowed(from, "awaiting_submit"), "{from}");
        }
        // a filled form comes only from the browser
        for from in ALL {
            assert_eq!(allowed(from, "awaiting_submit"), from == "browser", "{from}");
        }
        for s in ALL {
            assert!(!allowed(s, s), "{s} to itself");
        }
    }

    #[test]
    fn public_states() {
        let f = Facts { channel: "page", ..Default::default() };
        let at = |status, task, claimed, stop| state(Facts { status, task, claimed, stop, ..f });
        assert_eq!(at("running", None, false, None), "PREPARING");
        assert_eq!(at("browser", Some("fill"), false, None), "QUEUED");
        assert_eq!(at("browser", Some("fill"), true, None), "PREPARING");
        assert_eq!(at("browser", Some("submit"), true, None), "READY");
        assert_eq!(at("browser", Some("submitting"), true, None), "SUBMITTING");
        assert_eq!(state(Facts { status: "browser", task: Some("submit"), claimed: true, live: true, ..f }), "NEEDS_USER", "the robot check");
        assert_eq!(at("awaiting_submit", None, false, None), "AWAITING_APPROVAL");
        assert_eq!(at("handoff", None, false, Some("auth_required")), "AUTH_REQUIRED");
        assert_eq!(at("handoff", None, false, Some("consent")), "NEEDS_INPUT");
        assert_eq!(at("handoff", None, false, Some("unconfirmed")), "NEEDS_USER");
        assert_eq!(at("handoff", None, false, Some("upload_failed")), "BLOCKED");
        assert_eq!(at("handoff", None, false, Some("rejected")), "FAILED");
        assert_eq!(state(Facts { status: "handoff", channel: "email", ..f }), "READY");
        assert_eq!(at("done", None, false, None), "SUBMITTED");
    }

    #[test]
    fn a_click_is_not_an_application() {
        let f = Facts { channel: "page", status: "handoff", stop: Some("unconfirmed"), submission: Some("submitted_unverified"), ..Default::default() };
        assert_eq!(submission_state(f), Some("SUBMITTED_UNVERIFIED"));
        assert_eq!(submission_state(Facts { submission: None, stop: Some("required"), ..f }), Some("FILLED"));
        assert_eq!(submission_state(Facts { submission: None, stop: Some("submit_disabled"), ..f }), Some("BLOCKED"));
        assert_eq!(submission_state(Facts { submission: None, stop: None, status: "awaiting_submit", ..f }), Some("READY"));
        assert_eq!(submission_state(Facts { submission: None, stop: None, status: "browser", task: Some("submit"), ..f }), Some("APPROVED"));
        assert_eq!(submission_state(Facts { submission: None, stop: None, status: "running", ..f }), None);
    }
}
