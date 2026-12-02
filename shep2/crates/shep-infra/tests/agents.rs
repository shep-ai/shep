use std::os::unix::fs::PermissionsExt;

use shep_app::ports::{AgentProviders, AgentRequest};
use shep_app::AGENT_ENV_TURN_DONE_FILE;
use shep_domain::{AgentKind, AgentStatus, BlockKind, ClockTime, ResetAt, UnixTime};
use shep_infra::CliAgents;

const CONVERSATION: &str = "6914a2c0-5e70-4000-8000-000000000007";

fn agents() -> CliAgents {
    CliAgents::with_search_path(Vec::new())
}

/// The command for a task's coder, in the worktree.
fn args(kind: AgentKind, resume: bool) -> (String, Vec<String>) {
    command(kind, resume, true)
}

fn command(kind: AgentKind, resume: bool, in_repository: bool) -> (String, Vec<String>) {
    let c = agents().provider(kind).command(&AgentRequest {
        prompt: "Fix it",
        conversation: CONVERSATION,
        resume,
        in_repository,
    });
    (c.program, c.args)
}

/// The settings Claude Code is started with (`--settings <json>`).
fn claude_settings(args: &[String]) -> serde_json::Value {
    let at = args
        .iter()
        .position(|a| a == "--settings")
        .expect("Claude Code gets its settings on the command line");
    serde_json::from_str(&args[at + 1]).unwrap()
}

/// The shell command Claude Code's `Stop` hook runs.
fn stop_hook(args: &[String]) -> String {
    let settings = claude_settings(args);
    let hook = &settings["hooks"]["Stop"][0]["hooks"][0];
    assert_eq!(hook["type"], "command", "{settings}");
    hook["command"].as_str().unwrap().to_owned()
}

#[test]
fn claude_code_runs_in_its_own_terminal_ui_in_the_worktree() {
    let (program, coder) = args(AgentKind::ClaudeCode, false);
    assert_eq!(program, "claude");
    assert!(
        !coder.iter().any(|a| a == "-p" || a == "--print"),
        "print mode shows nothing until the end and reads no keys: {coder:?}"
    );
    assert_eq!(coder[0], "--dangerously-skip-permissions");
    assert_eq!(
        coder[coder.len() - 3..],
        [
            "--session-id".to_owned(),
            CONVERSATION.to_owned(),
            "Fix it".to_owned()
        ],
        "the prompt goes in as the first message"
    );
    assert_eq!(
        claude_settings(&coder)["skipDangerousModePermissionPrompt"],
        true,
        "no bypass-permissions warning waits for a person"
    );
    let (_, resumed) = args(AgentKind::ClaudeCode, true);
    assert_eq!(
        resumed[resumed.len() - 3..],
        [
            "--resume".to_owned(),
            CONVERSATION.to_owned(),
            "Fix it".to_owned()
        ]
    );
}

#[test]
fn claude_codes_stop_hook_marks_the_turn_done_and_never_blocks() {
    let hook = stop_hook(&args(AgentKind::ClaudeCode, false).1);
    let dir = tempfile::tempdir().unwrap();
    let mark = dir.path().join("turn-done");
    let run = |mark: &std::path::Path| {
        std::process::Command::new("/bin/sh")
            .args(["-c", &hook])
            .env(AGENT_ENV_TURN_DONE_FILE, mark)
            .output()
            .unwrap()
    };
    let out = run(&mark);
    assert!(out.status.success(), "{out:?}");
    assert!(mark.exists(), "the hook marks the turn done");

    // Exit code 2 from a Stop hook makes Claude Code carry on working, so a hook that cannot
    // write its mark must still succeed.
    let out = run(&dir.path().join("missing/turn-done"));
    assert_eq!(out.status.code(), Some(0), "{out:?}");
}

#[test]
fn claude_code_is_not_made_a_child_of_the_claude_code_that_started_shep() {
    let cleared = agents()
        .provider(AgentKind::ClaudeCode)
        .command(&AgentRequest {
            prompt: "Fix it",
            conversation: CONVERSATION,
            resume: false,
            in_repository: true,
        })
        .clear_env;
    for marker in [
        "CLAUDECODE",
        "CLAUDE_CODE_CHILD_SESSION",
        "CLAUDE_CODE_SESSION_ID",
        "CLAUDE_CODE_SESSION_ATTENDED",
        "CLAUDE_PID",
    ] {
        assert!(
            cleared.iter().any(|c| c == marker),
            "{marker} in {cleared:?}"
        );
    }
}

#[test]
fn gemini_is_not_made_a_child_of_the_gemini_that_started_shep() {
    let cleared = agents()
        .provider(AgentKind::Gemini)
        .command(&AgentRequest {
            prompt: "Fix it",
            conversation: CONVERSATION,
            resume: false,
            in_repository: true,
        })
        .clear_env;
    for marker in [
        "GEMINI_CLI",
        "GEMINI_CLI_IN_SHELL",
        "GEMINI_CLI_NESTED_SESSION",
    ] {
        assert!(
            cleared.iter().any(|c| c == marker),
            "{marker} in {cleared:?}"
        );
    }
}

fn turn_over(kind: AgentKind, titles: &[&str]) -> bool {
    let titles: Vec<String> = titles.iter().map(|&t| t.to_owned()).collect();
    agents().provider(kind).turn_over(&titles)
}

#[test]
fn geminis_turn_is_over_when_its_title_is_back_to_ready() {
    const READY: &str = "\u{25c7}  Ready (wt)";
    const WORKING: &str = "\u{2726}  Working\u{2026} (wt)";
    const SHELL: &str = "\u{23f2}  Working\u{2026} (wt)";
    const ASKING: &str = "\u{270b}  Action Required (wt)";
    use AgentKind::{ClaudeCode, Codex, Gemini};
    assert!(!turn_over(Gemini, &[]));
    assert!(
        !turn_over(Gemini, &[READY]),
        "ready before the prompt is sent"
    );
    assert!(!turn_over(Gemini, &[READY, WORKING]));
    assert!(!turn_over(Gemini, &[READY, WORKING, ASKING]));
    assert!(turn_over(Gemini, &[READY, WORKING, READY]));
    assert!(turn_over(Gemini, &[READY, WORKING, SHELL, READY]));
    assert!(turn_over(Gemini, &[WORKING, READY]));
    for other in [ClaudeCode, Codex] {
        assert!(!turn_over(other, &[READY, WORKING, READY]));
    }
}

#[test]
fn outside_the_repository_claude_code_runs_headless() {
    // The reviewer's folder is Shep's own: Claude Code would stop at its "trust this folder?"
    // prompt there, which print mode skips.
    assert_eq!(
        command(AgentKind::ClaudeCode, false, false),
        (
            "claude".into(),
            vec![
                "-p".into(),
                "Fix it".into(),
                "--dangerously-skip-permissions".into(),
                "--session-id".into(),
                CONVERSATION.into()
            ]
        )
    );
}

#[test]
fn each_agent_runs_unattended_and_resumes_its_own_conversation() {
    for in_repository in [true, false] {
        assert_eq!(
            command(AgentKind::Codex, false, in_repository),
            (
                "codex".into(),
                ["exec", "--sandbox", "danger-full-access", "Fix it"]
                    .map(String::from)
                    .to_vec()
            )
        );
        assert_eq!(
            command(AgentKind::Codex, true, in_repository).1,
            [
                "exec",
                "--sandbox",
                "danger-full-access",
                "resume",
                "--last",
                "Fix it"
            ]
            .map(String::from)
        );
        assert_eq!(
            command(AgentKind::Gemini, false, in_repository),
            (
                "gemini".into(),
                [
                    "-i",
                    "Fix it",
                    "-y",
                    "--skip-trust",
                    "--session-id",
                    CONVERSATION
                ]
                .map(String::from)
                .to_vec()
            ),
            "Gemini's terminal UI, trusting the folder Shep runs it in"
        );
        assert_eq!(
            command(AgentKind::Gemini, true, in_repository).1,
            [
                "-p",
                "Fix it",
                "-y",
                "--skip-trust",
                "--resume",
                CONVERSATION
            ]
            .map(String::from),
            "a resumed turn in print mode, which loads the conversation before the prompt"
        );
    }
    assert_eq!(
        command(AgentKind::ClaudeCode, true, false).1[3..],
        ["--resume".to_owned(), CONVERSATION.to_owned()]
    );
}

fn read(kind: AgentKind, screen: &str) -> Option<AgentStatus> {
    agents().provider(kind).read_screen(screen)
}

fn limit(resets: ResetAt) -> AgentStatus {
    AgentStatus::UsageLimit { resets }
}

fn at(hour: u8, minute: u8) -> ResetAt {
    ResetAt::TimeOfDay(ClockTime { hour, minute })
}

#[test]
fn usage_limits_are_read_with_their_reset_time() {
    use AgentKind::{ClaudeCode, Codex, Gemini};
    let cases = [
        (
            ClaudeCode,
            "You've hit your session limit · resets 3:45pm",
            at(15, 45),
        ),
        (
            ClaudeCode,
            "You've hit your weekly limit · resets Mon 12:00am",
            at(0, 0),
        ),
        (
            ClaudeCode,
            "Usage limit reached · limit resets 3am",
            at(3, 0),
        ),
        (
            ClaudeCode,
            "You've hit your Opus limit · resets 11:30pm",
            at(23, 30),
        ),
        (
            ClaudeCode,
            "Claude AI usage limit reached|1753441200",
            ResetAt::At(UnixTime(1_753_441_200)),
        ),
        (
            ClaudeCode,
            "You've hit your monthly spend limit",
            ResetAt::Unknown,
        ),
        (
            Codex,
            "You\u{2019}ve hit your usage limit. Upgrade to Plus to continue using Codex \
             (https://chatgpt.com/explore/plus), or try again at 3:05 PM.",
            at(15, 5),
        ),
        (
            Codex,
            "You've hit your usage limit. Try again at Nov 4th, 2026 12:15 AM.",
            at(0, 15),
        ),
        (
            Codex,
            "You\u{2019}ve hit your usage limit. Try again later.",
            ResetAt::Unknown,
        ),
        (
            Gemini,
            "Usage limit reached for gemini-3-pro.\nAccess resets at 3:05 PM PST.",
            at(15, 5),
        ),
        (
            Gemini,
            "You have exhausted your daily quota on this model.",
            ResetAt::Unknown,
        ),
    ];
    for (kind, screen, resets) in cases {
        assert_eq!(
            read(kind, screen),
            Some(limit(resets)),
            "{kind:?}: {screen}"
        );
    }
}

#[test]
fn look_alikes_are_not_limits() {
    for screen in [
        "You've used 85% of your session limit · resets 3:45pm",
        "API Error: Server is temporarily limiting requests (not your usage limit)",
        "Added a usage limit reached banner\nto the billing page\n\n\n\n\n\n\n\nDone.",
    ] {
        assert!(
            !read(AgentKind::ClaudeCode, screen).is_some_and(|s| s.is_usage_limit()),
            "{screen}"
        );
    }
}

#[test]
fn prompts_and_activity_are_read_from_the_screen() {
    assert_eq!(
        read(
            AgentKind::ClaudeCode,
            "Do you want to proceed?\n❯ 1. Yes\n  2. No"
        ),
        Some(AgentStatus::Blocked {
            kind: Some(BlockKind::Permission),
            message: None
        })
    );
    assert_eq!(
        read(
            AgentKind::ClaudeCode,
            "✻ Thinking… (12s · esc to interrupt)"
        ),
        Some(AgentStatus::Working)
    );
    assert!(matches!(
        read(AgentKind::Codex, "Allow command? [y/n]"),
        Some(AgentStatus::Blocked { .. })
    ));
    assert!(matches!(
        read(AgentKind::Gemini, "│ Allow execution of: rm -rf"),
        Some(AgentStatus::Blocked { .. })
    ));
    assert_eq!(read(AgentKind::Codex, "plain output"), None);
}

#[test]
fn an_agent_is_installed_when_its_cli_is_on_the_search_path() {
    let dir = tempfile::tempdir().unwrap();
    let codex = dir.path().join("codex");
    std::fs::write(&codex, "#!/bin/sh\n").unwrap();
    std::fs::set_permissions(&codex, std::fs::Permissions::from_mode(0o755)).unwrap();
    std::fs::write(dir.path().join("claude"), "not executable").unwrap();
    let agents = CliAgents::with_search_path(vec![dir.path().to_path_buf()]);
    assert!(agents.provider(AgentKind::Codex).installed());
    assert!(!agents.provider(AgentKind::ClaudeCode).installed());
    assert!(!agents.provider(AgentKind::Gemini).installed());
}

#[test]
fn an_api_error_at_the_bottom_of_the_screen_is_an_error() {
    let claude = "● Ran 1 shell command\n\n● API Error: 400 · invalid request\n\n\
                  ❯ Resend your message to try again\n  ⏵⏵ bypass permissions on";
    assert_eq!(
        read(AgentKind::ClaudeCode, claude),
        Some(AgentStatus::Error {
            message: Some("API Error: 400 · invalid request".into())
        })
    );
    let on_macos = claude.replace('●', "⏺");
    assert!(matches!(
        read(AgentKind::ClaudeCode, &on_macos),
        Some(AgentStatus::Error { .. })
    ));
    let gemini = "✕ [API Error: quota]\nℹ This request failed.\n? for shortcuts\n────\n\
                  YOLO Ctrl+Y\n*   Type your message\nworkspace (/directory)\n/wt  main";
    assert_eq!(
        read(AgentKind::Gemini, gemini),
        Some(AgentStatus::Error {
            message: Some("API Error: quota".into())
        })
    );

    let earlier = format!("● API Error: 400\n{}", "fixed it\n".repeat(20));
    assert_eq!(
        read(AgentKind::ClaudeCode, &earlier),
        None,
        "only the bottom counts"
    );
    let mentioned = "  ⎿  API error: 503 in the retry test\n  ⎿  3 passed";
    assert_eq!(
        read(AgentKind::ClaudeCode, mentioned),
        None,
        "output that mentions one"
    );
}

#[test]
fn each_agent_says_when_the_conversation_to_resume_does_not_exist() {
    let lost = |kind: AgentKind, screen: &str| agents().provider(kind).conversation_lost(screen);
    assert!(lost(
        AgentKind::ClaudeCode,
        "No conversation found with session ID: 6b0fcaa6-5e70-4000-8000-000000000001"
    ));
    assert!(lost(
        AgentKind::Gemini,
        "Error resuming session: No previous sessions found for this project."
    ));
    assert!(lost(
        AgentKind::Gemini,
        "Invalid session identifier \"6b0fcaa6\"."
    ));
    assert!(!lost(AgentKind::ClaudeCode, "API Error: 400"));
}
