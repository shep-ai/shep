//! The real Claude Code CLI, run by Shep, against the mock model: no API key, no cost. Only the
//! model is scripted (`shep-mock-model`); Shep's prompts, the PTY, Claude Code's flags,
//! `--session-id`, `--resume` and exit codes are all real.
//!
//! Needs `claude` on `PATH`, so it is opt-in locally:
//! `cargo test -p shep-cli --test real_claude -- --include-ignored`. CI installs Claude Code
//! and runs it.

mod support;

use std::path::Path;

use std::time::Duration;

use shep_app::ShepApi;
use shep_domain::TaskId;
use shep_infra::ShepHome;
use shep_mock_model::MockModel;
use shep_rpc::RemoteShep;
use support::{git, Home, FAKE_GH_RED_ONCE};

const BRANCH: &str = "shep/1-fix-login-redirect-loop";
const NEEDS_CLAUDE: &str = "runs the real Claude Code CLI; needs `claude` on PATH";
const MOCK_API_KEY: &str = "sk-ant-mock";
const ARROW_DOWN: &[u8] = b"\x1b[B";
/// Keys typed apart, as a person types them: a terminal UI may read an escape and the key
/// right after it as one.
const KEY_GAP: Duration = Duration::from_millis(300);
/// How long a person takes to answer, and how often the answer is tried.
const ANSWER_PAUSE: Duration = Duration::from_secs(3);
const ANSWER_TRIES: usize = 5;
/// What Claude Code 2.1 sets for the commands it runs.
const PARENT_CLAUDE_CODE: [(&str, &str); 5] = [
    ("CLAUDECODE", "1"),
    ("CLAUDE_CODE_CHILD_SESSION", "1"),
    (
        "CLAUDE_CODE_SESSION_ID",
        "0b5f3c7e-2d4a-4e1b-9c8d-7a6b5c4d3e2f",
    ),
    ("CLAUDE_CODE_SESSION_ATTENDED", "1"),
    ("CLAUDE_PID", "4242"),
];

/// Puts a `claude` in the sandbox that runs the real one, with its own folder (and so `node`)
/// on PATH, and points it at the mock model with a config home of its own: that of a person
/// who already uses Claude Code in `repo` (set up, the API key approved, the folder trusted).
fn use_real_claude(home: &Home, model: &MockModel, repo: &Path) {
    use_real_claude_trusting(home, model, Some(repo));
}

/// As [`use_real_claude`], with `trusted` the one folder the person trusted, if any.
fn use_real_claude_trusting(home: &Home, model: &MockModel, trusted: Option<&Path>) {
    home.install_real("claude", "@anthropic-ai/claude-code");
    let config = home.dir.path().join("claude-home");
    std::fs::create_dir_all(&config).unwrap();
    // Task worktrees are checkouts of `repo`, so Claude Code trusts them as it trusts `repo`.
    let mut projects = serde_json::Map::new();
    let trusted = trusted.map(|r| [r.to_path_buf(), r.canonicalize().unwrap()]);
    for path in trusted.into_iter().flatten() {
        projects.insert(
            path.display().to_string(),
            serde_json::json!({ "hasTrustDialogAccepted": true }),
        );
    }
    let person = serde_json::json!({
        "hasCompletedOnboarding": true,
        "theme": "dark",
        "customApiKeyResponses": { "approved": [MOCK_API_KEY], "rejected": [] },
        "projects": projects,
    });
    std::fs::write(config.join(".claude.json"), person.to_string()).unwrap();
    home.set_env("HOME", &config.display().to_string());
    home.set_env("ANTHROPIC_BASE_URL", &model.url());
    home.set_env("ANTHROPIC_API_KEY", MOCK_API_KEY);
    home.set_env("CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC", "1");
    // Claude Code refuses --dangerously-skip-permissions as root unless it is told it runs in a
    // sandbox; CI containers and this test's sandbox are exactly that.
    home.set_env("IS_SANDBOX", "1");
}

/// Every Claude Code conversation file in the sandbox's config home, with its text.
fn conversations(home: &Home) -> Vec<(String, String)> {
    let projects = home.dir.path().join("claude-home/.claude/projects");
    let mut found = Vec::new();
    for project in std::fs::read_dir(projects).into_iter().flatten().flatten() {
        for file in std::fs::read_dir(project.path())
            .into_iter()
            .flatten()
            .flatten()
        {
            let name = file.file_name().to_string_lossy().into_owned();
            if let Some(id) = name.strip_suffix(".jsonl") {
                let text = std::fs::read_to_string(file.path()).unwrap_or_default();
                found.push((id.to_owned(), text));
            }
        }
    }
    found
}

#[test]
#[ignore = "runs the real Claude Code CLI; needs `claude` on PATH"]
fn claude_code_carries_a_task_through_a_ci_fix_to_a_ready_pr() {
    let _ = NEEDS_CLAUDE;
    let model = MockModel::start().unwrap();
    let home = Home::new();
    let (origin, checkout) = home.repos();
    use_real_claude(&home, &model, &checkout);
    home.install("gh", FAKE_GH_RED_ONCE);
    // Shep started by a person's own Claude Code (its Bash tool runs `shep go`): every command
    // it runs carries these, and a Claude Code that inherits them saves no conversation.
    for (key, value) in PARENT_CLAUDE_CODE {
        home.set_env(key, value);
    }

    home.shep_in(&checkout)
        .args(["add", "#7"])
        .assert()
        .success();
    home.shep()
        .args(["config", "--agent", "claude-code"])
        .assert()
        .success();
    home.shep().arg("go").assert().success();
    let board = home.wait_for_board("Ready (1)");
    assert!(
        board.contains("https://github.com/acme/app/pull/12"),
        "{board}"
    );

    // The coder ran in Claude Code's terminal UI, which shows each command as it runs (print
    // mode shows only the last words, at the end), so the split view had something to show.
    let terminals = home.agent_terminals();
    assert!(
        terminals.iter().any(|t| t.contains("MOCK_CHANGE.md")),
        "no agent terminal showed the coder's command: {terminals:#?}"
    );

    // The agent's change, and the CI fix it committed itself, are on origin's task branch.
    let change = git(&origin, &["show", &format!("{BRANCH}:MOCK_CHANGE.md")]);
    assert_eq!(change, "Changed by the mock model.");
    let fix = git(&origin, &["show", &format!("{BRANCH}:MOCK_FIX.md")]);
    assert_eq!(fix, "fixed by the mock model");

    // Three agent turns: the task, the CI fix, the second opinion.
    let prompts = model.prompts();
    assert_eq!(prompts.len(), 3, "{prompts:#?}");
    assert!(
        prompts[0].contains("Users land on /login again."),
        "{}",
        prompts[0]
    );
    assert!(
        prompts[1].contains("CI failed on your pull request: lint"),
        "{}",
        prompts[1]
    );
    assert!(
        prompts[2].contains("second-opinion reviewer"),
        "{}",
        prompts[2]
    );

    // The fix went into the coder's own conversation (`--resume`), the review into another.
    let conversations = conversations(&home);
    assert_eq!(
        conversations.len(),
        2,
        "coder and reviewer: {conversations:#?}"
    );
    let coder = conversations
        .iter()
        .find(|(_, text)| text.contains("Users land on /login again."))
        .expect("the coder's conversation");
    assert!(
        coder.1.contains("CI failed on your pull request"),
        "the fix resumed it"
    );
    assert!(!coder.1.contains("second-opinion reviewer"));

    let gh = home.calls("gh");
    let body = gh
        .iter()
        .rev()
        .find(|c| c.starts_with("pr edit 12"))
        .unwrap();
    for part in [
        "Mock review: the change does what the task asks.",
        "3 passed",
        "lint failed",
        "all checks pass",
    ] {
        assert!(body.contains(part), "{part:?} missing from {body}");
    }
}

#[test]
#[ignore = "runs the real Claude Code CLI; needs `claude` on PATH"]
fn a_question_from_claude_code_waits_for_the_answer() {
    let model = MockModel::start().unwrap();
    let home = Home::new();
    let (_origin, checkout) = home.repos();
    use_real_claude(&home, &model, &checkout);
    home.install("gh", FAKE_GH_RED_ONCE);

    home.shep_in(&checkout)
        .args(["add", "Store uploads [mock:ask]"])
        .assert()
        .success();
    home.shep()
        .args(["config", "--agent", "claude-code"])
        .assert()
        .success();
    home.shep().arg("go").assert().success();
    let board = home.wait_for_board("Needs you (1)");
    assert!(
        board.contains("Which bucket should this use, prod or staging?"),
        "{board}"
    );
}

#[test]
#[ignore = "runs the real Claude Code CLI; needs `claude` on PATH"]
fn claude_code_asking_to_trust_the_repository_needs_you_until_answered() {
    let model = MockModel::start().unwrap();
    let home = Home::new();
    let (_origin, checkout) = home.repos();
    use_real_claude_trusting(&home, &model, None);
    home.install("gh", FAKE_GH_RED_ONCE);

    home.shep_in(&checkout)
        .args(["add", "#7"])
        .assert()
        .success();
    home.shep()
        .args(["config", "--agent", "claude-code"])
        .assert()
        .success();
    home.shep().arg("go").assert().success();
    let board = home.wait_for_board("Needs you (1)");
    assert!(board.contains("waiting for you in its terminal"), "{board}");
    assert!(
        board.contains("trust"),
        "Claude Code's own question: {board}"
    );
    assert!(model.prompts().is_empty(), "nothing ran before the answer");

    // The person answers in the split view: down to "Yes, I trust", then Enter. Claude Code
    // reads keys once it has finished starting, so the answer is tried until it takes.
    let daemon = RemoteShep::connect(&ShepHome::new(home.shep_home()).daemon_socket()).unwrap();
    for _ in 0..ANSWER_TRIES {
        std::thread::sleep(ANSWER_PAUSE);
        if !model.prompts().is_empty() {
            break;
        }
        daemon.send_to_agent(TaskId(1), ARROW_DOWN).unwrap();
        std::thread::sleep(KEY_GAP);
        daemon.send_to_agent(TaskId(1), b"\r").unwrap();
    }
    home.wait_for("the agent to work", || {
        (!model.prompts().is_empty()).then_some(())
    });
    let board = home.wait_for_board("Ready (1)");
    assert!(!board.contains("waiting for you"), "{board}");
}

#[test]
#[ignore = "runs the real Claude Code CLI; needs `claude` on PATH"]
fn claude_code_stopped_by_an_api_error_is_retried_then_needs_you() {
    // A terminal UI waits at its prompt after a failed request instead of exiting.
    let model = MockModel::start().unwrap();
    let home = Home::new();
    let (_origin, checkout) = home.repos();
    use_real_claude(&home, &model, &checkout);
    home.install("gh", FAKE_GH_RED_ONCE);

    home.shep_in(&checkout)
        .args(["add", "Store uploads [mock:fail]"])
        .assert()
        .success();
    home.shep()
        .args(["config", "--agent", "claude-code"])
        .assert()
        .success();
    home.shep().arg("go").assert().success();
    let board = home.wait_for_board("Needs you (1)");
    assert!(
        board.contains("The agent stopped with an error and did not recover"),
        "{board}"
    );
    assert!(
        board.contains("Mock model refuses this request."),
        "{board}"
    );
}
