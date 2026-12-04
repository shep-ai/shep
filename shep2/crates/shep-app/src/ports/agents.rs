use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use shep_domain::{AgentKind, AgentStatus, SessionId};

/// What Shep asks of an agent CLI.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AgentRequest<'a> {
    pub prompt: &'a str,
    /// A UUID naming the conversation, for agents that let Shep choose it.
    pub conversation: &'a str,
    /// Carry on that conversation instead of starting it.
    pub resume: bool,
    /// The session runs in a checkout of the person's repository (the task's worktree), which
    /// an agent trusts as it trusts the repository. Otherwise it runs in a folder of Shep's
    /// (the reviewer's), where an agent that asks before working in a new folder would wait
    /// for a person.
    pub in_repository: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AgentCommand {
    pub program: String,
    pub args: Vec<String>,
    /// Variables a running copy of this agent sets for the commands it runs. Shep started from
    /// inside that agent inherits them, and they would make this run a child of that one.
    pub clear_env: Vec<String>,
}

/// One coding agent CLI: how to run it unattended, and how to read its screen when it does
/// not report its status itself.
///
/// An agent that stays open after its turn (an interactive terminal UI, so a person can watch
/// and type) must say when the turn ends: by creating the file named in `SHEP_TURN_DONE_FILE`,
/// or in its terminal's title ([`AgentProvider::turn_over`]). Shep then stops it. An agent that
/// exits when done needs nothing more.
pub trait AgentProvider: Send + Sync {
    fn command(&self, request: &AgentRequest<'_>) -> AgentCommand;
    /// The status the screen shows, if it shows one (the fallback to OSC 7501).
    fn read_screen(&self, screen: &str) -> Option<AgentStatus>;
    /// Whether the terminal's titles (oldest first) show that the agent's turn is over, for an
    /// agent that stays open after it and says so in its title.
    fn turn_over(&self, titles: &[String]) -> bool;
    /// Whether the agent says the conversation it was asked to resume does not exist (its
    /// first turn failed before anything was saved): it can only be started again.
    fn conversation_lost(&self, screen: &str) -> bool;
    /// Whether the CLI is installed.
    fn installed(&self) -> bool;
    /// The command that installs it, for a person to run.
    fn install_hint(&self) -> String;
}

/// Resolves the agent the settings name. No component names an agent itself.
pub trait AgentProviders: Send + Sync {
    fn provider(&self, kind: AgentKind) -> Arc<dyn AgentProvider>;
}

/// A program to run in its own terminal.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SessionSpec {
    /// Names this start: asked again with the same key, the holder gives back the session it
    /// already started instead of starting another.
    pub key: String,
    pub program: String,
    pub args: Vec<String>,
    pub cwd: PathBuf,
    pub env: Vec<(String, String)>,
    /// Inherited variables the program must not see (cleared before `env` is applied).
    pub clear_env: Vec<String>,
    /// Everything the session prints is appended here.
    pub log: PathBuf,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SessionState {
    Running {
        /// The latest status the agent reported over OSC 7501.
        status: Option<AgentStatus>,
        /// The visible screen, for reading when the agent reports nothing.
        screen: String,
        /// The titles the agent gave its terminal, oldest first, a repeat counted once; only
        /// the latest few are kept.
        titles: Vec<String>,
    },
    Exited {
        code: Option<i32>,
        status: Option<AgentStatus>,
        screen: String,
    },
    /// The holder does not know the session (it restarted, the machine rebooted).
    Lost,
}

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
#[error("agent session: {0}")]
pub struct SessionError(pub String);

/// The PTY holder: runs agent sessions in their own terminals, outside the daemon, so they
/// survive a daemon restart.
pub trait AgentSessions: Send + Sync {
    fn spawn(&self, spec: &SessionSpec) -> Result<SessionId, SessionError>;
    fn poll(&self, session: &SessionId) -> Result<SessionState, SessionError>;
    fn kill(&self, session: &SessionId) -> Result<(), SessionError>;
    /// A live view of the session: its screen now and what it prints next.
    fn attach(&self, session: &SessionId) -> Result<Box<dyn AgentView>, SessionError>;
    /// Types into the session.
    fn write(&self, session: &SessionId, bytes: &[u8]) -> Result<(), SessionError>;
}

/// Watching an agent's terminal.
pub trait AgentView: Send {
    /// Bytes that redraw the screen as it was when the view opened.
    fn screen(&self) -> &[u8];
    /// The next bytes the agent prints, or `None` when nothing came within `timeout`.
    fn next_output(&mut self, timeout: Duration) -> Result<Option<Vec<u8>>, SessionError>;
}
