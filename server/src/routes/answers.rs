//! The candidate's answer bank: the reusable answers application forms ask
//! for. Every answer is written by the candidate.

use axum::{
    extract::{Path, State},
    http::StatusCode,
    Json,
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::{
    auth::AuthUser,
    error::{ApiResult, AppError, Validator},
    AppState,
};

pub struct Standard {
    pub key: &'static str,
    pub question: &'static str,
    pub hint: &'static str,
    /// Forms almost always ask for it; the pack is not ready without it.
    pub required: bool,
}

pub const STANDARD: &[Standard] = &[
    Standard {
        key: "notice_period",
        question: "Notice period",
        hint: "For example: 30 days, 2 months, or Immediate.",
        required: true,
    },
    Standard {
        key: "current_ctc_lpa",
        question: "Current CTC (LPA)",
        hint: "Your current annual salary in lakhs per annum, or Fresher.",
        required: true,
    },
    Standard {
        key: "work_authorization",
        question: "Work authorisation",
        hint: "For example: Indian citizen, authorised to work in India.",
        required: true,
    },
    Standard {
        key: "willing_to_relocate",
        question: "Willing to relocate?",
        hint: "Yes, No, or Yes - within Gujarat.",
        required: true,
    },
    Standard {
        key: "linkedin_url",
        question: "LinkedIn profile URL",
        hint: "Optional.",
        required: false,
    },
    Standard {
        key: "github_url",
        question: "GitHub profile URL",
        hint: "Optional.",
        required: false,
    },
    Standard {
        key: "leetcode_url",
        question: "LeetCode or coding profile URL",
        hint: "Optional.",
        required: false,
    },
    Standard {
        key: "portfolio_url",
        question: "Portfolio or website URL",
        hint: "Optional.",
        required: false,
    },
    // Asked by many Indian application forms (every Keka form requires
    // gender). Optional, and only ever filled from what the candidate wrote.
    Standard {
        key: "gender",
        question: "Gender",
        hint: "Optional. Female, Male, Non-binary, or Prefer not to say. Used only where a form requires it.",
        required: false,
    },
    Standard {
        key: "highest_qualification",
        question: "Highest qualification",
        hint: "Optional. For example: B.E. Computer Engineering, 2022.",
        required: false,
    },
    Standard {
        key: "native_place",
        question: "Native place (hometown)",
        hint: "Optional. For example: Rajkot, Gujarat.",
        required: false,
    },
    Standard {
        key: "address",
        question: "Full address",
        hint: "Optional. Some forms require a postal address.",
        required: false,
    },
    Standard {
        key: "pin_code",
        question: "PIN code",
        hint: "Optional. Six digits, for example 380015.",
        required: false,
    },
    // Many forms can't be sent without ticking "I agree to the privacy
    // policy". MATRIX ticks it only when this says Yes.
    Standard {
        key: "application_consent",
        question: "Agree to employers' privacy policy and terms when you apply?",
        hint: "Optional. Yes lets MATRIX tick a form's required privacy or data consent for applications you approve; you see each one before it's sent. Never bonds, fees, background checks or marketing. Anything else: MATRIX asks you each time.",
        required: false,
    },
];

pub fn standard(key: &str) -> Option<&'static Standard> {
    STANDARD.iter().find(|s| s.key == key)
}

const MAX_ANSWER: usize = 1000;
const MAX_QUESTION: usize = 300;
pub(crate) const MAX_CUSTOM: i64 = 50;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StandardAnswer {
    key: &'static str,
    question: &'static str,
    hint: &'static str,
    required: bool,
    answer: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomAnswer {
    key: String,
    question: String,
    answer: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AnswerBank {
    standard: Vec<StandardAnswer>,
    custom: Vec<CustomAnswer>,
}

/// All answers as (key, question, answer), oldest edits first.
pub async fn load_rows(
    state: &AppState,
    user_id: uuid::Uuid,
) -> ApiResult<Vec<(String, String, String)>> {
    Ok(sqlx::query_as(
        "SELECT key, question, answer FROM answer_bank WHERE user_id = $1 ORDER BY updated_at, key",
    )
    .bind(user_id)
    .fetch_all(&state.db)
    .await?)
}

pub async fn load(state: &AppState, user_id: uuid::Uuid) -> ApiResult<AnswerBank> {
    let rows = load_rows(state, user_id).await?;
    let standard_answers = STANDARD
        .iter()
        .map(|s| StandardAnswer {
            key: s.key,
            question: s.question,
            hint: s.hint,
            required: s.required,
            answer: rows.iter().find(|r| r.0 == s.key).map(|r| r.2.clone()),
        })
        .collect();
    let custom = rows
        .into_iter()
        .filter(|r| standard(&r.0).is_none())
        .map(|(key, question, answer)| CustomAnswer {
            key,
            question,
            answer,
        })
        .collect();
    Ok(AnswerBank {
        standard: standard_answers,
        custom,
    })
}

pub async fn list(State(state): State<AppState>, user: AuthUser) -> ApiResult<Json<AnswerBank>> {
    Ok(Json(load(&state, user.id).await?))
}

#[derive(Deserialize)]
pub struct PutBody {
    answer: String,
}

/// Sets (or, with an empty answer, clears) an existing standard or custom answer.
pub async fn put(
    State(state): State<AppState>,
    user: AuthUser,
    Path(key): Path<String>,
    Json(body): Json<PutBody>,
) -> ApiResult<Json<AnswerBank>> {
    let answer = body.answer.trim().to_string();
    Validator::default()
        .check(
            answer.chars().count() <= MAX_ANSWER,
            "answer",
            "Keep answers under 1000 characters.",
        )
        .finish()?;

    if let Some(s) = standard(&key) {
        if answer.is_empty() {
            delete_row(&state, user.id, &key).await?;
        } else {
            upsert(&state, user.id, &key, s.question, &answer).await?;
        }
    } else {
        let question: Option<String> =
            sqlx::query_scalar("SELECT question FROM answer_bank WHERE user_id = $1 AND key = $2")
                .bind(user.id)
                .bind(&key)
                .fetch_optional(&state.db)
                .await?;
        let question = question.ok_or_else(|| AppError::NotFound("Answer not found".into()))?;
        Validator::default()
            .check(!answer.is_empty(), "answer", "Write an answer, or remove the question.")
            .finish()?;
        upsert(&state, user.id, &key, &question, &answer).await?;
    }
    Ok(Json(load(&state, user.id).await?))
}

#[derive(Deserialize)]
pub struct CreateBody {
    question: String,
    answer: String,
}

/// Adds one of the candidate's own questions (idempotent per question text).
pub async fn create(
    State(state): State<AppState>,
    user: AuthUser,
    Json(body): Json<CreateBody>,
) -> ApiResult<(StatusCode, Json<AnswerBank>)> {
    let question = body.question.trim().to_string();
    let answer = body.answer.trim().to_string();
    let existing: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM answer_bank WHERE user_id = $1 AND key LIKE 'c\\_%'",
    )
    .bind(user.id)
    .fetch_one(&state.db)
    .await?;
    Validator::default()
        .check(!question.is_empty(), "question", "Write the question.")
        .check(
            question.chars().count() <= MAX_QUESTION,
            "question",
            "Keep questions under 300 characters.",
        )
        .check(!answer.is_empty(), "answer", "Write your answer.")
        .check(
            answer.chars().count() <= MAX_ANSWER,
            "answer",
            "Keep answers under 1000 characters.",
        )
        .check(
            existing < MAX_CUSTOM,
            "question",
            "You can keep up to 50 custom questions.",
        )
        .finish()?;

    let key = custom_key(&question);
    upsert(&state, user.id, &key, &question, &answer).await?;
    Ok((StatusCode::CREATED, Json(load(&state, user.id).await?)))
}

pub async fn remove(
    State(state): State<AppState>,
    user: AuthUser,
    Path(key): Path<String>,
) -> ApiResult<Json<AnswerBank>> {
    delete_row(&state, user.id, &key).await?;
    Ok(Json(load(&state, user.id).await?))
}

/// Stable key for a custom question: case and spacing do not matter.
pub(crate) fn custom_key(question: &str) -> String {
    let normalized = question
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .to_lowercase();
    let digest = hex::encode(Sha256::digest(normalized.as_bytes()));
    format!("c_{}", &digest[..16])
}

pub(crate) async fn upsert(
    state: &AppState,
    user_id: uuid::Uuid,
    key: &str,
    question: &str,
    answer: &str,
) -> ApiResult<()> {
    sqlx::query(
        "INSERT INTO answer_bank (user_id, key, question, answer) VALUES ($1, $2, $3, $4) \
         ON CONFLICT (user_id, key) DO UPDATE \
           SET question = EXCLUDED.question, answer = EXCLUDED.answer, updated_at = now()",
    )
    .bind(user_id)
    .bind(key)
    .bind(question)
    .bind(answer)
    .execute(&state.db)
    .await?;
    Ok(())
}

async fn delete_row(state: &AppState, user_id: uuid::Uuid, key: &str) -> ApiResult<()> {
    sqlx::query("DELETE FROM answer_bank WHERE user_id = $1 AND key = $2")
        .bind(user_id)
        .bind(key)
        .execute(&state.db)
        .await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::custom_key;

    #[test]
    fn custom_key_ignores_case_and_spacing() {
        assert_eq!(
            custom_key("Why do you want  to join us?"),
            custom_key(" why do you want to join us? ")
        );
        assert!(custom_key("x").starts_with("c_"));
    }
}
