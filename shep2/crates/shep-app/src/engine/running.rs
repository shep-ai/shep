//! A running agent, read on each tick: parked at a usage limit, stopped on an error, finished
//! with its turn (an interactive agent stays open after it), or still at work.

use shep_domain::{AgentJob, AgentStatus, EventKind, ResetAt, Run, RunStep, SessionId, Task};

use super::{Engine, Flow, StepError, StepResult};
use crate::paths::TaskPaths;
use crate::ports::AgentProvider;
use crate::time;

/// What the holder says of a running session.
pub(super) struct Running {
    pub status: Option<AgentStatus>,
    pub screen: String,
    pub titles: Vec<String>,
}

impl Engine {
    pub(super) fn running(
        &self,
        task: &Task,
        run: &mut Run,
        job: AgentJob,
        session: &SessionId,
        seen: &Running,
        provider: &dyn AgentProvider,
    ) -> StepResult {
        let Running {
            status,
            screen,
            titles,
        } = seen;
        if let Some(resets) = usage_limit(status.clone(), screen, provider) {
            let _ = self.ports.sessions.kill(session);
            self.park(task, run, job, resets);
            return Ok(Flow::Wait);
        }
        if failed(status.as_ref(), screen, provider) {
            // Stopped on an error at its prompt, as a terminal UI does instead of exiting.
            let _ = self.ports.sessions.kill(session);
            return self.exited(task, run, job, None, status.as_ref(), screen, provider);
        }
        // The turn is over when the agent says so over OSC 7501, in its title, or with the
        // turn-done file.
        let over = *status == Some(AgentStatus::Done)
            || provider.turn_over(titles)
            || self.turn_done(task)?;
        if !over {
            self.waits_at_terminal(task, run, status.clone(), screen, provider);
            return Ok(Flow::Wait);
        }
        // The agent stays open for a person to type to; its turn is over, so stop it and go
        // on as if it had exited cleanly.
        self.ports
            .sessions
            .kill(session)
            .map_err(|e| StepError::new("stop the finished agent", e))?;
        self.exited(task, run, job, Some(0), status.as_ref(), screen, provider)
    }

    /// Whether the running agent marked its turn over, taking the mark so it counts once.
    fn turn_done(&self, task: &Task) -> Result<bool, StepError> {
        let mark = TaskPaths::new(self.task_dir(task)?).turn_done();
        let done = self.ports.files.read(&mark).is_some();
        if done {
            self.ports.files.remove(&mark);
        }
        Ok(done)
    }

    /// Stops until the usage limit lifts; the same job then picks up where it stopped.
    pub(super) fn park(&self, task: &Task, run: &mut Run, job: AgentJob, resets: ResetAt) {
        let offset = self.ports.clock.utc_offset();
        let until = time::reset_at(resets, self.now(), offset, self.config.park_fallback_secs);
        let (_, clock) = time::local(until, offset);
        self.event(
            task.id,
            EventKind::Parked,
            &format!("usage limit; parked until {clock}"),
        );
        run.not_before = Some(until);
        run.step = RunStep::Agent {
            job,
            session: None,
            interrupted: true,
        };
    }
}

/// A usage limit reported over OSC 7501, said in the words of an error or a block the agent
/// reported (the protocol has no state of its own for it), or on the screen.
pub(super) fn usage_limit(
    status: Option<AgentStatus>,
    screen: &str,
    provider: &dyn AgentProvider,
) -> Option<ResetAt> {
    let words = match &status {
        Some(AgentStatus::Error { message } | AgentStatus::Blocked { message, .. }) => {
            message.as_deref().and_then(|m| provider.read_screen(m))
        }
        _ => None,
    };
    let status = status
        .filter(AgentStatus::is_usage_limit)
        .or_else(|| words.filter(AgentStatus::is_usage_limit))
        .or_else(|| provider.read_screen(screen));
    match status {
        Some(AgentStatus::UsageLimit { resets }) => Some(resets),
        _ => None,
    }
}

/// The agent reported an error, or its screen shows one.
fn failed(status: Option<&AgentStatus>, screen: &str, provider: &dyn AgentProvider) -> bool {
    let is_error = |s: &AgentStatus| matches!(s, AgentStatus::Error { .. });
    status.is_some_and(is_error) || provider.read_screen(screen).is_some_and(|s| is_error(&s))
}

/// The last `n` lines of a screen that have something on them.
pub(super) fn last_lines(screen: &str, n: usize) -> String {
    let lines: Vec<&str> = screen.lines().filter(|l| !l.trim().is_empty()).collect();
    lines[lines.len().saturating_sub(n)..].join("\n")
}
