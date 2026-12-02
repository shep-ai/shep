//! An agent waiting at its terminal: a prompt on its screen (a folder to trust, a permission,
//! a question). The task needs you until the agent carries on, whether you answer in the split
//! view or on the board, whose answer is typed into the terminal.

use shep_domain::{AgentStatus, EventKind, Run, RunStep, Task};

use super::Engine;
use crate::ports::{AgentProvider, SessionState};
use crate::Board;

/// Lines of the screen quoted when the agent's prompt has no words of its own.
const PROMPT_LINES: usize = 8;
/// Typed after an answer from the board, to send it.
const ENTER: &[u8] = b"\r";

impl Engine {
    /// Asks the person when the running agent waits on them, or types the answer they gave on
    /// the board into it.
    pub(super) fn waits_at_terminal(
        &self,
        task: &Task,
        run: &mut Run,
        status: Option<AgentStatus>,
        screen: &str,
        provider: &dyn AgentProvider,
    ) {
        let Some(session) = run.session().cloned() else {
            return;
        };
        if run.at_terminal.take().is_some() {
            // Working again while the agent still waited: the person answered on the board.
            let answer = task.note.clone().unwrap_or_default();
            let typed = [answer.as_bytes(), ENTER].concat();
            let _ = self.ports.sessions.write(&session, &typed);
            return;
        }
        let Some(question) = waiting_on(status, screen, provider) else {
            return;
        };
        if self.shep.ask(task.id, &question).is_ok() {
            self.event(task.id, EventKind::Asked, &question);
        }
        run.at_terminal = Some(question);
    }

    /// Tasks waiting on an agent at its terminal go back to Working once it moves on.
    pub(super) fn watch_terminals(&self, board: &Board) {
        for task in &board.needs_you {
            let Ok(Some(mut run)) = self.ports.runs.load_run(task.id) else {
                continue;
            };
            let (Some(_), RunStep::Agent { .. }, Some(session)) =
                (&run.at_terminal, &run.step, run.session().cloned())
            else {
                continue;
            };
            let Ok(provider) = self.provider() else {
                continue;
            };
            let still_waiting = match self.ports.sessions.poll(&session) {
                Ok(SessionState::Running { status, screen, .. }) => {
                    waiting_on(status, &screen, provider.as_ref()).is_some()
                }
                _ => false,
            };
            if still_waiting {
                continue;
            }
            run.at_terminal = None;
            if self.ports.runs.save_run(&run).is_ok() {
                let _ = self.shep.carry_on(task.id);
            }
        }
    }
}

/// What the agent waits on, as a question for the person, if it waits.
fn waiting_on(
    status: Option<AgentStatus>,
    screen: &str,
    provider: &dyn AgentProvider,
) -> Option<String> {
    let blocked = status
        .filter(AgentStatus::is_blocked)
        .or_else(|| provider.read_screen(screen).filter(AgentStatus::is_blocked))?;
    let AgentStatus::Blocked { message, .. } = blocked else {
        return None;
    };
    // The agent's own words, then the screen, which shows the choices it offers.
    let prompt = [message.unwrap_or_default(), last_lines(screen)]
        .into_iter()
        .filter(|part| !part.trim().is_empty())
        .collect::<Vec<_>>()
        .join("\n\n");
    Some(format!(
        "The agent is waiting for you in its terminal:\n\n{prompt}\n\nAnswer it in the split \
         view (`2`, then `enter`). An answer given here is typed into it, followed by Enter."
    ))
}

fn last_lines(screen: &str) -> String {
    let lines: Vec<&str> = screen.lines().filter(|l| !l.trim().is_empty()).collect();
    lines[lines.len().saturating_sub(PROMPT_LINES)..].join("\n")
}
