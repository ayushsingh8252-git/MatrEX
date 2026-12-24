//! Emergency stops (migration 0039). The operator stops MATRIX's automation
//! or its AI from the admin API (`POST /api/admin/switches/{name}/stop`)
//! without a redeploy. A stop is kept in `ops_switches`, so a restart doesn't
//! undo it, and checked from memory on every request that would act.
//!
//! - `automation`: no run starts (any channel), the cloud browser is handed
//!   no work and presses no Submit, no email is sent for a student, the
//!   extension doesn't fill. Runs already open are handed back to the student
//!   at their next step; nothing already submitted is touched.
//! - `ai`: no request reaches an AI provider, text or vision. Every feature
//!   falls back to its template, rules or "ask the student", as it does when
//!   the provider is down.

use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc,
};

use crate::error::{ApiResult, AppError};

/// What a student is told while automation is stopped.
pub const AUTOMATION_STOPPED: &str = "The MATRIX team has paused applying for now: nothing is filled, submitted or sent for you until it's back. \
Everything else in MATRIX works, and your applications so far are unchanged.";

/// The switches that exist (the table's CHECK holds the same list).
pub const NAMES: [&str; 2] = ["automation", "ai"];

#[derive(Default)]
pub struct Switches {
    automation_off: AtomicBool,
    /// Shared with the AI clients, which refuse every call while it is set.
    pub ai_off: Arc<AtomicBool>,
}

impl Switches {
    /// The stops in force, from the database.
    pub async fn load(db: &sqlx::PgPool) -> anyhow::Result<Self> {
        let off: Vec<String> = sqlx::query_scalar("SELECT name FROM ops_switches").fetch_all(db).await?;
        let s = Self::default();
        for name in &off {
            s.set(name, true);
        }
        Ok(s)
    }

    pub fn set(&self, name: &str, off: bool) {
        match name {
            "automation" => self.automation_off.store(off, Ordering::SeqCst),
            "ai" => self.ai_off.store(off, Ordering::SeqCst),
            _ => {}
        }
    }

    pub fn is_off(&self, name: &str) -> bool {
        match name {
            "automation" => self.automation_off.load(Ordering::SeqCst),
            "ai" => self.ai_off.load(Ordering::SeqCst),
            _ => false,
        }
    }

    /// Ok while automation runs; the students' message while it is stopped.
    pub fn automation(&self) -> ApiResult<()> {
        if self.is_off("automation") {
            Err(AppError::Unavailable(AUTOMATION_STOPPED.into()))
        } else {
            Ok(())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_stop_blocks_only_its_own_part() {
        let s = Switches::default();
        assert!(s.automation().is_ok());
        s.set("ai", true);
        assert!(s.automation().is_ok(), "AI off doesn't stop applying");
        assert!(s.ai_off.load(Ordering::SeqCst));
        s.set("automation", true);
        let Err(AppError::Unavailable(m)) = s.automation() else { panic!("automation stopped") };
        assert!(m.contains("paused applying"));
        s.set("automation", false);
        assert!(s.automation().is_ok());
        s.set("nonsense", true);
        assert!(!s.is_off("nonsense"));
    }
}
