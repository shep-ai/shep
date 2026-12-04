//! The real Gemini CLI, run by Shep, against the mock model (`GOOGLE_GEMINI_BASE_URL`): no API
//! key, no cost. Shep's prompts, the PTY, Gemini's terminal UI, its title, `--session-id`,
//! `--resume` and its shell tool are all real; only the model is scripted.
//!
//! Needs `gemini` on `PATH`, so it is opt-in locally:
//! `cargo test -p shep-cli --test real_gemini -- --include-ignored`. CI installs Gemini CLI
//! and runs it.

mod support;

use shep_mock_model::MockModel;
use support::{git, Home, FAKE_GH_RED_ONCE};

const BRANCH: &str = "shep/1-fix-login-redirect-loop";
const MOCK_API_KEY: &str = "gemini-mock";
/// What Gemini CLI sets for the commands it runs; a Gemini that inherits it refuses to start
/// its terminal UI.
const PARENT_GEMINI: [(&str, &str); 2] = [("GEMINI_CLI", "1"), ("GEMINI_CLI_IN_SHELL", "1")];

/// Puts a `gemini` in the sandbox that runs the real one, pointed at the mock model with a home
/// of its own: that of a person who signed in with an API key.
fn use_real_gemini(home: &Home, model: &MockModel) {
    home.install_real("gemini", "@google/gemini-cli");
    let config = home.dir.path().join("gemini-home");
    std::fs::create_dir_all(config.join(".gemini")).unwrap();
    let person = serde_json::json!({
        "security": { "auth": { "selectedType": "gemini-api-key" } },
        "general": { "enableAutoUpdate": false, "enableAutoUpdateNotification": false },
        "privacy": { "usageStatisticsEnabled": false },
    });
    std::fs::write(config.join(".gemini/settings.json"), person.to_string()).unwrap();
    home.set_env("HOME", &config.display().to_string());
    home.set_env("GOOGLE_GEMINI_BASE_URL", &model.url());
    home.set_env("GEMINI_API_KEY", MOCK_API_KEY);
    for (key, value) in PARENT_GEMINI {
        home.set_env(key, value);
    }
}

/// Every Gemini conversation the sandbox's home holds, as text.
fn conversations(home: &Home) -> Vec<String> {
    let mut found = Vec::new();
    let mut dirs = vec![home.dir.path().join("gemini-home/.gemini/tmp")];
    while let Some(dir) = dirs.pop() {
        for entry in std::fs::read_dir(dir).into_iter().flatten().flatten() {
            let path = entry.path();
            if path.is_dir() {
                dirs.push(path);
            } else if path.parent().is_some_and(|p| p.ends_with("chats")) {
                found.push(std::fs::read_to_string(&path).unwrap_or_default());
            }
        }
    }
    found
}

#[test]
#[ignore = "runs the real Gemini CLI; needs `gemini` on PATH"]
fn gemini_carries_a_task_through_a_ci_fix_to_a_ready_pr() {
    let model = MockModel::start().unwrap();
    let home = Home::new();
    let (origin, checkout) = home.repos();
    use_real_gemini(&home, &model);
    home.install("gh", FAKE_GH_RED_ONCE);

    home.shep_in(&checkout)
        .args(["add", "#7"])
        .assert()
        .success();
    home.shep()
        .args(["config", "--agent", "gemini"])
        .assert()
        .success();
    home.shep().arg("go").assert().success();
    let board = home.wait_for_board("Ready (1)");
    assert!(
        board.contains("https://github.com/acme/app/pull/12"),
        "{board}"
    );

    let change = git(&origin, &["show", &format!("{BRANCH}:MOCK_CHANGE.md")]);
    assert_eq!(change, "Changed by the mock model.");
    let fix = git(&origin, &["show", &format!("{BRANCH}:MOCK_FIX.md")]);
    assert_eq!(fix, "fixed by the mock model");

    let prompts = model.prompts();
    assert_eq!(prompts.len(), 3, "{prompts:#?}");
    assert!(prompts[0].contains("Users land on /login again."));
    assert!(prompts[1].contains("CI failed on your pull request: lint"));
    assert!(prompts[2].contains("second-opinion reviewer"));

    // The fix went into the coder's own conversation, the review into another.
    let conversations = conversations(&home);
    let coder: Vec<&String> = conversations
        .iter()
        .filter(|c| c.contains("Users land on /login again."))
        .collect();
    assert_eq!(coder.len(), 1, "{conversations:#?}");
    assert!(
        coder[0].contains("CI failed on your pull request"),
        "the fix resumed it"
    );
    assert!(!coder[0].contains("second-opinion reviewer"));

    // Gemini ran in its terminal UI, which shows each tool call (by its description) as it
    // runs; print mode shows only the last words.
    let terminals = home.agent_terminals();
    assert!(
        terminals.iter().any(|t| t.contains("Mock model step")),
        "no agent terminal showed the coder's tool call: {terminals:#?}"
    );

    let gh = home.calls("gh");
    let body = gh
        .iter()
        .rev()
        .find(|c| c.starts_with("pr edit 12"))
        .unwrap();
    assert!(
        body.contains("Mock review: the change does what the task asks."),
        "{body}"
    );
}

#[test]
#[ignore = "runs the real Gemini CLI; needs `gemini` on PATH"]
fn a_question_from_gemini_waits_for_the_answer() {
    let model = MockModel::start().unwrap();
    let home = Home::new();
    let (_origin, checkout) = home.repos();
    use_real_gemini(&home, &model);
    home.install("gh", FAKE_GH_RED_ONCE);

    home.shep_in(&checkout)
        .args(["add", "Store uploads [mock:ask]"])
        .assert()
        .success();
    home.shep()
        .args(["config", "--agent", "gemini"])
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
#[ignore = "runs the real Gemini CLI CLI; needs `gemini` on PATH"]
fn gemini_stopped_by_an_api_error_is_retried_then_needs_you() {
    // A terminal UI waits at its prompt after a failed request instead of exiting.
    let model = MockModel::start().unwrap();
    let home = Home::new();
    let (_origin, checkout) = home.repos();
    use_real_gemini(&home, &model);
    home.install("gh", FAKE_GH_RED_ONCE);

    home.shep_in(&checkout)
        .args(["add", "Store uploads [mock:fail]"])
        .assert()
        .success();
    home.shep()
        .args(["config", "--agent", "gemini"])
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
