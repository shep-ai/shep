//! The coding agent CLIs Shep runs, each unattended in its own worktree. Which one runs is a
//! setting; nothing outside this module names an agent's command line.

mod manifest;
mod reset;

use std::os::unix::fs::PermissionsExt;
use std::path::PathBuf;
use std::sync::Arc;

use serde_json::json;
use shep_app::ports::{AgentCommand, AgentProvider, AgentProviders, AgentRequest};
use shep_app::AGENT_ENV_TURN_DONE_FILE;
use shep_domain::{AgentKind, AgentStatus};

use manifest::Manifest;

const EXECUTABLE_BITS: u32 = 0o111;

/// Set by Claude Code 2.1 for its tools' commands, hooks and MCP servers.
const CLAUDE_CODE_CHILD_MARKERS: [&str; 8] = [
    "CLAUDECODE",
    "CLAUDE_CODE_CHILD_SESSION",
    "CLAUDE_CODE_SESSION_ID",
    "CLAUDE_CODE_SESSION_ATTENDED",
    "CLAUDE_CODE_LAUNCHED_BY_SESSION_IDS",
    "CLAUDE_CODE_ENTRYPOINT",
    "CLAUDE_PROJECT_DIR",
    "CLAUDE_PID",
];

/// Set by Gemini CLI for its shell commands; a Gemini that inherits them refuses to start its
/// terminal UI.
const GEMINI_CHILD_MARKERS: [&str; 3] = [
    "GEMINI_CLI",
    "GEMINI_CLI_IN_SHELL",
    "GEMINI_CLI_NESTED_SESSION",
];

/// Every agent Shep knows, found on a search path (normally `PATH`).
pub struct CliAgents {
    search_path: Arc<Vec<PathBuf>>,
}

impl CliAgents {
    pub fn from_env() -> Self {
        let path = std::env::var_os("PATH").unwrap_or_default();
        Self::with_search_path(std::env::split_paths(&path).collect())
    }

    pub fn with_search_path(dirs: Vec<PathBuf>) -> Self {
        Self {
            search_path: Arc::new(dirs),
        }
    }

    /// Whether an executable `program` is on the search path.
    pub fn finds(&self, program: &str) -> bool {
        finds(&self.search_path, program)
    }
}

fn finds(dirs: &[PathBuf], program: &str) -> bool {
    dirs.iter().any(|dir| {
        std::fs::metadata(dir.join(program))
            .is_ok_and(|m| m.is_file() && m.permissions().mode() & EXECUTABLE_BITS != 0)
    })
}

impl AgentProviders for CliAgents {
    fn provider(&self, kind: AgentKind) -> Arc<dyn AgentProvider> {
        Arc::new(CliAgent {
            kind,
            search_path: Arc::clone(&self.search_path),
        })
    }
}

struct CliAgent {
    kind: AgentKind,
    search_path: Arc<Vec<PathBuf>>,
}

impl CliAgent {
    fn program(&self) -> &'static str {
        match self.kind {
            AgentKind::ClaudeCode => "claude",
            AgentKind::Codex => "codex",
            AgentKind::Gemini => "gemini",
        }
    }

    /// What a running copy of the agent sets for the commands it runs. A Claude Code that
    /// inherits `CLAUDE_CODE_CHILD_SESSION` saves no conversation, so `--resume` finds none.
    fn child_markers(&self) -> &'static [&'static str] {
        match self.kind {
            AgentKind::ClaudeCode => &CLAUDE_CODE_CHILD_MARKERS,
            AgentKind::Gemini => &GEMINI_CHILD_MARKERS,
            AgentKind::Codex => &[],
        }
    }

    fn manifest(&self) -> &'static Manifest {
        match self.kind {
            AgentKind::ClaudeCode => &manifest::CLAUDE_CODE,
            AgentKind::Codex => &manifest::CODEX,
            AgentKind::Gemini => &manifest::GEMINI,
        }
    }
}

impl AgentProvider for CliAgent {
    /// With permission prompts off (the worktree is the agent's to change), resuming the task's
    /// own conversation when asked.
    fn command(&self, r: &AgentRequest<'_>) -> AgentCommand {
        let prompt = r.prompt.to_owned();
        let args: Vec<String> = match self.kind {
            AgentKind::ClaudeCode => claude_code(r),
            // `codex exec resume --last` picks the latest session in this directory: the
            // task's worktree (the reviewer runs elsewhere).
            AgentKind::Codex => {
                let mut args = vec![
                    "exec".into(),
                    "--sandbox".into(),
                    "danger-full-access".into(),
                ];
                if r.resume {
                    args.extend(["resume".into(), "--last".into()]);
                }
                args.push(prompt);
                args
            }
            AgentKind::Gemini => gemini(r),
        };
        AgentCommand {
            program: self.program().into(),
            args,
            clear_env: self.child_markers().iter().map(|&m| m.to_owned()).collect(),
        }
    }

    fn read_screen(&self, screen: &str) -> Option<AgentStatus> {
        self.manifest().read(screen)
    }

    fn conversation_lost(&self, screen: &str) -> bool {
        self.manifest().conversation_lost(screen)
    }

    fn turn_over(&self, titles: &[String]) -> bool {
        self.manifest().turn_over(titles)
    }

    fn installed(&self) -> bool {
        finds(&self.search_path, self.program())
    }

    fn install_hint(&self) -> String {
        let package = match self.kind {
            AgentKind::ClaudeCode => "@anthropic-ai/claude-code",
            AgentKind::Codex => "@openai/codex",
            AgentKind::Gemini => "@google/gemini-cli",
        };
        format!("npm install -g {package}")
    }
}

/// In the worktree, Claude Code's own terminal UI: a person can watch it and type to it, and its
/// screen shows what it is doing. The prompt is its first message, and a `Stop` hook marks the
/// end of the turn, since the UI stays open. Elsewhere (the reviewer's folder, which Claude Code
/// would ask to trust) print mode, which skips that question and exits when done.
fn claude_code(r: &AgentRequest<'_>) -> Vec<String> {
    let conversation_flag = if r.resume { "--resume" } else { "--session-id" };
    if !r.in_repository {
        return vec![
            "-p".into(),
            r.prompt.to_owned(),
            "--dangerously-skip-permissions".into(),
            conversation_flag.into(),
            r.conversation.to_owned(),
        ];
    }
    vec![
        "--dangerously-skip-permissions".into(),
        "--settings".into(),
        claude_code_settings(),
        conversation_flag.into(),
        r.conversation.to_owned(),
        r.prompt.to_owned(),
    ]
}

/// A new conversation in Gemini CLI's terminal UI, which says in its title when the turn is
/// over. A resumed one in print mode: Gemini CLI 0.72 sends an `-i` prompt before it has loaded
/// the conversation it resumes, so the turn would start without it. Gemini is told to trust the
/// folder: in one it does not trust it turns `-y` off and stops to ask. Shep names the
/// conversation, so a resume finds this task's own.
fn gemini(r: &AgentRequest<'_>) -> Vec<String> {
    let (prompt_flag, conversation_flag) = if r.resume {
        ("-p", "--resume")
    } else {
        ("-i", "--session-id")
    };
    vec![
        prompt_flag.into(),
        r.prompt.to_owned(),
        "-y".into(),
        "--skip-trust".into(),
        conversation_flag.into(),
        r.conversation.to_owned(),
    ]
}

/// Settings added for Shep's run, on top of the person's own. The bypass-permissions warning is
/// already accepted, so no dialog waits for a person. The hook always exits 0: a `Stop` hook
/// that exits 2 makes Claude Code carry on working.
fn claude_code_settings() -> String {
    let mark_turn_done = format!("touch \"${AGENT_ENV_TURN_DONE_FILE}\" || true");
    json!({
        "skipDangerousModePermissionPrompt": true,
        "hooks": {
            "Stop": [{ "hooks": [{ "type": "command", "command": mark_turn_done }] }]
        }
    })
    .to_string()
}
