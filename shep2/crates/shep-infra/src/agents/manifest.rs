//! Reading an agent's screen when it does not report its status over OSC 7501.
//!
//! The blocked and working patterns follow herdr's screen-reading manifests
//! (`src/detect/manifests/{claude,codex,gemini}.toml`, Apache-2.0, revisions after 2026-07-22,
//! <https://github.com/herdrdev/herdr>); the usage-limit wording comes from each CLI's own
//! messages. Patterns are matched on lowercase text with curly apostrophes made straight.

use shep_domain::{AgentStatus, BlockKind};

use super::reset;

/// Only the last lines count for a usage limit, so code or output that merely mentions one
/// earlier on the screen is not mistaken for it.
const LIMIT_LINES: usize = 6;
/// Prompts and spinners sit at the bottom of the screen.
const STATUS_LINES: usize = 12;
/// How a failed request is shown, after the agent's own marker so that output which merely
/// mentions an API error does not count: Claude Code ("● API Error: 400 …", "⏺" on macOS) and
/// Gemini CLI ("✕ [API Error: …]").
const CLAUDE_CODE_API_ERRORS: [&str; 2] = ["\u{25cf} api error:", "\u{23fa} api error:"];
const GEMINI_API_ERRORS: [&str; 1] = ["\u{2715} [api error:"];

pub struct Manifest {
    /// The conversation asked for does not exist, so it cannot be resumed.
    pub lost_conversation: &'static [&'static str],
    pub limit: &'static [&'static str],
    /// The agent stopped on an error and waits (its terminal UI does not exit).
    pub error: &'static [&'static str],
    pub blocked: &'static [&'static str],
    pub working: &'static [&'static str],
    /// How the terminal's title starts while the agent waits for its next message, for an agent
    /// that keeps its title up to date.
    pub ready_title: Option<&'static str>,
}

pub static CLAUDE_CODE: Manifest = Manifest {
    lost_conversation: &["no conversation found with session id"],
    error: &CLAUDE_CODE_API_ERRORS,
    limit: &[
        "you've hit your",
        "usage limit reached ·",
        "usage limit reached|",
    ],
    blocked: &[
        "do you want to proceed?",
        "waiting for permission",
        "enter to confirm",
    ],
    working: &["esc to interrupt"],
    ready_title: None,
};

pub static CODEX: Manifest = Manifest {
    lost_conversation: &[],
    error: &[],
    limit: &["you've hit your usage limit"],
    blocked: &[
        "allow command?",
        "press enter to confirm or esc to cancel",
        "do you trust the contents of this directory?",
    ],
    working: &["esc to interrupt"],
    ready_title: None,
};

pub static GEMINI: Manifest = Manifest {
    lost_conversation: &["no previous sessions found", "invalid session identifier"],
    error: &GEMINI_API_ERRORS,
    limit: &[
        "usage limit reached for",
        "you have exhausted your daily quota",
    ],
    blocked: &[
        "allow execution",
        "apply this change",
        "waiting for user confirmation",
    ],
    working: &["esc to cancel"],
    // Gemini CLI's dynamic window title (on unless `ui.dynamicWindowTitle` is off).
    ready_title: Some("\u{25c7}  Ready"),
};

impl Manifest {
    pub fn conversation_lost(&self, screen: &str) -> bool {
        let text = normalize(screen);
        self.lost_conversation.iter().any(|p| text.contains(p))
    }

    /// The title is back to ready after the agent worked: before the prompt is sent the title
    /// is already ready, so a ready title alone does not count.
    pub fn turn_over(&self, titles: &[String]) -> bool {
        let Some(ready) = self.ready_title else {
            return false;
        };
        let is_ready = |t: &String| t.starts_with(ready);
        titles.last().is_some_and(is_ready) && titles.iter().any(|t| !is_ready(t))
    }

    pub fn read(&self, screen: &str) -> Option<AgentStatus> {
        let text = normalize(screen);
        let limit_area = last_lines(&text, LIMIT_LINES);
        if let Some(at) = self.limit.iter().find_map(|p| limit_area.find(p)) {
            return Some(AgentStatus::UsageLimit {
                resets: reset::parse(&limit_area[at..]),
            });
        }
        // Below the error sit the prompt box and the footer (eight lines for Gemini CLI).
        if let Some(line) = last_lines(screen, STATUS_LINES)
            .lines()
            .find(|line| self.error.iter().any(|p| normalize(line).contains(p)))
        {
            let message = line
                .trim_start_matches(|c: char| !c.is_alphanumeric())
                .trim_end_matches([']', ' ']);
            return Some(AgentStatus::Error {
                message: Some(message.to_owned()),
            });
        }
        let status_area = last_lines(&text, STATUS_LINES);
        if self.blocked.iter().any(|p| status_area.contains(p)) {
            return Some(AgentStatus::Blocked {
                kind: Some(BlockKind::Permission),
                message: None,
            });
        }
        if self.working.iter().any(|p| status_area.contains(p)) {
            return Some(AgentStatus::Working);
        }
        None
    }
}

/// Lowercase, with curly apostrophes made straight.
fn normalize(text: &str) -> String {
    text.to_lowercase().replace('\u{2019}', "'")
}

/// The last `n` lines that have something on them.
fn last_lines(text: &str, n: usize) -> String {
    let lines: Vec<&str> = text.lines().filter(|l| !l.trim().is_empty()).collect();
    lines[lines.len().saturating_sub(n)..].join("\n")
}
