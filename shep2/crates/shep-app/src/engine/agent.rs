//! The agent step: start the session, watch it, and act on how it ended.

use std::sync::Arc;

use shep_domain::{
    conversation_id, AgentJob, AgentStatus, EventKind, Run, RunStep, SessionId, Task, Worktree,
};

use super::prompts::{
    self, PromptContext, AGENT_ENV_PROOF_DIR, AGENT_ENV_QUESTION_FILE, AGENT_ENV_REVIEW_FILE,
    AGENT_ENV_TASK, AGENT_ENV_TURN_DONE_FILE,
};
use super::running::{last_lines, usage_limit, Running};
use super::{Engine, Flow, StepError, StepResult};
use crate::paths::TaskPaths;
use crate::ports::{AgentProvider, AgentRequest, SessionSpec, SessionState};

/// Lines of the agent's last screen quoted when it stops with an error.
const ERROR_TAIL_LINES: usize = 12;

impl Engine {
    pub(super) fn agent(
        &self,
        task: &Task,
        run: &mut Run,
        job: AgentJob,
        session: Option<SessionId>,
        interrupted: bool,
    ) -> StepResult {
        let provider = self.provider()?;
        let Some(session) = session else {
            return self.spawn(task, run, job, interrupted, provider.as_ref());
        };
        let state = self
            .ports
            .sessions
            .poll(&session)
            .map_err(|e| StepError::new("check on the agent", e))?;
        match state {
            SessionState::Running {
                status,
                screen,
                titles,
            } => self.running(
                task,
                run,
                job,
                &session,
                &Running {
                    status,
                    screen,
                    titles,
                },
                provider.as_ref(),
            ),
            SessionState::Lost => {
                self.event(
                    task.id,
                    EventKind::Interrupted,
                    "the agent's session was lost",
                );
                run.step = RunStep::Agent {
                    job,
                    session: None,
                    interrupted: true,
                };
                Ok(Flow::Next)
            }
            SessionState::Exited {
                code,
                status,
                screen,
            } => self.exited(
                task,
                run,
                job,
                code,
                status.as_ref(),
                &screen,
                provider.as_ref(),
            ),
        }
    }

    pub(super) fn provider(&self) -> Result<Arc<dyn AgentProvider>, StepError> {
        let settings = self
            .ports
            .settings
            .load_settings()
            .map_err(|e| StepError::new("read settings", e))?;
        let kind = settings
            .agent
            .ok_or_else(|| StepError::new("choose an agent", "no agent is set"))?;
        Ok(self.ports.agents.provider(kind))
    }

    fn spawn(
        &self,
        task: &Task,
        run: &mut Run,
        job: AgentJob,
        interrupted: bool,
        provider: &dyn AgentProvider,
    ) -> StepResult {
        let worktree = worktree(run)?;
        let paths = TaskPaths::new(self.task_dir(task)?);
        let files = &self.ports.files;
        files.remove(&paths.question());
        files.remove(&paths.turn_done());
        let in_repository = job != AgentJob::Review;
        let cwd = if in_repository {
            worktree.path.clone().into()
        } else {
            let diff = self
                .ports
                .git
                .diff(&worktree)
                .map_err(|e| StepError::new("read the diff", e))?;
            files.remove(&paths.review());
            files
                .write(&paths.diff(), &diff)
                .map_err(|e| StepError::new("save the diff", e))?;
            paths.review_dir()
        };
        let details = files.read(&paths.issue());
        let ci_log = match &job {
            AgentJob::FixCi { attempt, .. } => Some(paths.ci_log(*attempt)),
            _ => None,
        };
        let context = PromptContext {
            task,
            details: details.as_deref(),
            worktree: &worktree,
            question_file: &paths.question(),
            proof_dir: &paths.proof_dir(),
            review_file: &paths.review(),
            diff_file: &paths.diff(),
            asked: run.asked.as_deref(),
            ci_log: ci_log.as_deref(),
            repo_screenshots: self.screenshot_command(&worktree).is_some(),
        };
        let prompt = prompts::build(&job, interrupted, &context);
        let conversation = conversation_id(task, job.role());
        let command = provider.command(&AgentRequest {
            prompt: &prompt,
            conversation: &conversation,
            resume: (interrupted || job.continues_conversation()) && !run.new_conversation,
            in_repository,
        });
        let mut env = vec![
            (AGENT_ENV_TASK.to_owned(), task.id.to_string()),
            (AGENT_ENV_QUESTION_FILE.to_owned(), path(&paths.question())),
            (AGENT_ENV_PROOF_DIR.to_owned(), path(&paths.proof_dir())),
            (
                AGENT_ENV_TURN_DONE_FILE.to_owned(),
                path(&paths.turn_done()),
            ),
        ];
        if job == AgentJob::Review {
            env.push((AGENT_ENV_REVIEW_FILE.to_owned(), path(&paths.review())));
        }
        env.extend(
            self.ports
                .git
                .agent_env(&worktree)
                .map_err(|e| StepError::new("guard the agent's pushes", e))?,
        );
        let spec = SessionSpec {
            key: format!("{}-{}", task.id, run.agent_starts),
            program: command.program,
            args: command.args,
            cwd,
            env,
            clear_env: command.clear_env,
            log: paths.agent_log(self.now()),
        };
        let session = self
            .ports
            .sessions
            .spawn(&spec)
            .map_err(|e| StepError::new("start the agent", e))?;
        self.event(task.id, EventKind::AgentStarted, &describe(&job));
        run.agent_starts += 1;
        run.new_conversation = false;
        run.not_before = None;
        run.step = RunStep::Agent {
            job,
            session: Some(session),
            interrupted,
        };
        Ok(Flow::Wait)
    }

    #[allow(clippy::too_many_arguments)]
    pub(super) fn exited(
        &self,
        task: &Task,
        run: &mut Run,
        job: AgentJob,
        code: Option<i32>,
        status: Option<&AgentStatus>,
        screen: &str,
        provider: &dyn AgentProvider,
    ) -> StepResult {
        let paths = TaskPaths::new(self.task_dir(task)?);
        let question = self.ports.files.read(&paths.question());
        if let Some(question) = question.filter(|q| !q.trim().is_empty()) {
            self.ports.files.remove(&paths.question());
            return Ok(self.ask(task, run, question.trim()));
        }
        if let Some(resets) = usage_limit(status.cloned(), screen, provider) {
            self.park(task, run, job, resets);
            return Ok(Flow::Wait);
        }
        if code != Some(0) {
            run.failures = run.failures.saturating_add(1);
            run.new_conversation = provider.conversation_lost(screen);
            if run.failures > self.config.max_agent_restarts {
                let said = what_went_wrong(status, screen);
                return Ok(self.ask(
                    task,
                    run,
                    &format!("The agent stopped with an error and did not recover:\n{said}"),
                ));
            }
            self.event(
                task.id,
                EventKind::Interrupted,
                "the agent stopped with an error",
            );
            run.step = RunStep::Agent {
                job,
                session: None,
                interrupted: true,
            };
            return Ok(Flow::Next);
        }
        self.event(task.id, EventKind::AgentFinished, &describe(&job));
        if job == AgentJob::Review {
            return self.complete(task, run);
        }
        self.after_work(task, run)
    }
}

pub(super) fn worktree(run: &Run) -> Result<Worktree, StepError> {
    run.worktree
        .clone()
        .ok_or_else(|| StepError::new("find the worktree", "the task has none yet"))
}

/// The end of the agent's screen, and the error it reported if the screen does not show it
/// whole: an agent can report the error before it has finished drawing it.
fn what_went_wrong(status: Option<&AgentStatus>, screen: &str) -> String {
    let tail = last_lines(screen, ERROR_TAIL_LINES);
    match status {
        Some(AgentStatus::Error {
            message: Some(message),
        }) if !tail.contains(message.as_str()) => format!("{tail}\n{message}"),
        _ => tail,
    }
}

fn describe(job: &AgentJob) -> String {
    match job {
        AgentJob::Code => "coding".into(),
        AgentJob::Answer => "carrying on with the answer".into(),
        AgentJob::Revise => "making the requested changes".into(),
        AgentJob::FixCi { attempt, checks } => {
            format!("fix {attempt} for {}", checks.join(", "))
        }
        AgentJob::Review => "second opinion".into(),
        AgentJob::ResolveConflict { files } => {
            format!("merging the moved base branch: {}", files.join(", "))
        }
    }
}

fn path(p: &std::path::Path) -> String {
    p.display().to_string()
}
