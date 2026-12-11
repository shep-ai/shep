//! The engine when things go wrong: questions, usage limits, lost sessions, crashes, restarts.

mod support;

use support::*;

#[test]
fn a_question_waits_for_the_answer_then_resumes_with_it() {
    let w = World::started();
    w.f.files
        .put("/tasks/1/question.md", "Which bucket, prod or staging?");
    w.f.sessions.exit(&w.session().0, 0, "");
    w.engine.tick();
    let task = w.task(1);
    assert_eq!(task.state, TaskState::NeedsYou);
    assert_eq!(
        task.question.as_deref(),
        Some("Which bucket, prod or staging?")
    );
    assert_eq!(
        w.f.files.get("/tasks/1/question.md"),
        None,
        "a question is asked once"
    );

    w.engine.tick();
    assert_eq!(
        w.f.sessions.spawned().len(),
        1,
        "nothing runs while it needs you"
    );

    w.shep
        .review(
            TaskId(1),
            ReviewAction::Answer {
                text: "prod".into(),
            },
        )
        .unwrap();
    w.engine.tick();
    assert_eq!(w.f.sessions.spawned().len(), 2);
    assert_eq!(w.mode(), "resume");
    let prompt = w.prompt();
    assert!(
        prompt.contains("Which bucket, prod or staging?"),
        "{prompt}"
    );
    assert!(prompt.contains("prod"), "{prompt}");
}

#[test]
fn a_usage_limit_parks_the_task_until_the_reset_then_resumes() {
    let w = World::started();
    w.f.agents.get(AgentKind::ClaudeCode).on_screen(
        "session limit",
        AgentStatus::UsageLimit {
            resets: ResetAt::InSeconds(600),
        },
    );
    let first = w.session().0;
    w.f.sessions.show(
        &first,
        None,
        "You've hit your session limit · resets 3:45pm",
    );
    w.engine.tick();
    assert_eq!(w.f.sessions.killed(), [first]);
    assert_eq!(
        w.state(1),
        TaskState::Working,
        "parked work is still Working"
    );
    assert!(w.kinds(1).contains(&EventKind::Parked));

    w.f.clock.advance(599);
    w.engine.tick();
    assert_eq!(w.f.sessions.spawned().len(), 1, "waits for the reset");
    w.f.clock.advance(2);
    w.engine.tick();
    assert_eq!(w.f.sessions.spawned().len(), 2);
    assert_eq!(w.mode(), "resume");
    assert!(w.prompt().contains("interrupted"), "{}", w.prompt());
}

#[test]
fn a_usage_limit_reported_over_osc_or_at_exit_parks_too() {
    let w = World::started();
    w.f.sessions.set(
        &w.session().0,
        shep_app::ports::SessionState::Exited {
            code: Some(1),
            status: Some(AgentStatus::UsageLimit {
                resets: ResetAt::TimeOfDay(ClockTime {
                    hour: 0,
                    minute: 30,
                }),
            }),
            screen: String::new(),
        },
    );
    w.engine.tick();
    assert!(w.kinds(1).contains(&EventKind::Parked));
    // START is 1970-01-12 13:46:40 UTC, so 00:30 comes 10h43m20s later.
    w.f.clock.advance(10 * 3600 + 43 * 60 + 19);
    w.engine.tick();
    assert_eq!(w.f.sessions.spawned().len(), 1);
    w.f.clock.advance(2);
    w.engine.tick();
    assert_eq!(w.f.sessions.spawned().len(), 2);
}

#[test]
fn a_lost_session_is_resumed_where_it_stopped() {
    let w = World::started();
    w.f.sessions.lose_all();
    w.engine.tick();
    assert_eq!(w.f.sessions.spawned().len(), 2);
    assert_eq!(w.mode(), "resume");
    assert!(w.kinds(1).contains(&EventKind::Interrupted));
}

#[test]
fn an_agent_that_keeps_crashing_ends_up_needing_you() {
    let w = World::started();
    for _ in 0..3 {
        w.f.sessions
            .exit(&w.session().0, 1, "Error: something broke\nat line 3");
        w.engine.tick();
    }
    let task = w.task(1);
    assert_eq!(task.state, TaskState::NeedsYou);
    assert!(task.question.unwrap().contains("something broke"));
    assert_eq!(
        w.f.sessions.spawned().len(),
        3,
        "two retries, then a person"
    );
}

#[test]
fn an_agent_that_changes_nothing_needs_you() {
    let w = World::started();
    w.f.sessions.exit(&w.session().0, 0, "all good");
    w.engine.tick();
    let task = w.task(1);
    assert_eq!(task.state, TaskState::NeedsYou);
    assert!(task.question.unwrap().contains("without changing"));
    assert_eq!(w.f.git.pushes().len(), 0);
}

#[test]
fn a_restarted_engine_carries_on_with_the_same_session() {
    let w = World::started();
    let again = Engine::new(w.shep.clone(), w.f.ports(), config());
    again.tick();
    assert_eq!(
        w.f.sessions.spawned().len(),
        1,
        "the running agent is not started twice"
    );
    w.agent_finishes();
    again.tick();
    assert_eq!(w.f.git.pushes().len(), 1);
}

#[test]
fn an_agent_started_just_before_the_daemon_stopped_is_picked_up_not_started_again() {
    use shep_app::ports::RunRepository;
    use shep_domain::{AgentJob, RunStep};
    let w = world();
    w.shep.add("#7", None).unwrap();
    w.shep.start(StartWhen::Now).unwrap();
    w.engine.tick();
    assert_eq!(w.f.sessions.spawned().len(), 1);
    let started = w.f.runs.load_run(TaskId(1)).unwrap().unwrap();
    let RunStep::Agent {
        session: Some(session),
        ..
    } = started.step.clone()
    else {
        panic!("{:?}", started.step);
    };

    // The daemon stopped after starting the agent and before saving that it had: the saved
    // run still says the agent is about to start.
    let mut unsaved = started.clone();
    unsaved.step = RunStep::Agent {
        job: AgentJob::Code,
        session: None,
        interrupted: false,
    };
    unsaved.agent_starts -= 1;
    w.f.runs.save_run(&unsaved).unwrap();

    w.engine_with(config()).tick();
    assert_eq!(
        w.f.sessions.spawned().len(),
        1,
        "the running agent is picked up"
    );
    let run = w.f.runs.load_run(TaskId(1)).unwrap().unwrap();
    assert!(matches!(run.step, RunStep::Agent { session: Some(s), .. } if s == session));
}

/// Where the fakes' task 1 marks the end of an agent's turn.
const TURN_DONE: &str = "/tasks/1/turn-done";

#[test]
fn an_agent_that_stays_open_after_its_turn_is_stopped_and_its_work_goes_on() {
    let w = World::started();
    assert_eq!(w.env(AGENT_ENV_TURN_DONE_FILE).as_deref(), Some(TURN_DONE));
    let (coder, _) = w.session();
    w.engine.tick();
    assert!(
        w.f.sessions.killed().is_empty(),
        "a turn still going is left alone"
    );

    let wt = w.f.git.worktrees().last().cloned().unwrap();
    w.f.git.touch(&wt);
    w.f.files.put(TURN_DONE, "");
    w.engine.tick();
    assert_eq!(
        w.f.sessions.killed(),
        [coder],
        "the finished agent is stopped"
    );
    assert_eq!(w.f.git.pushes(), [BRANCH], "and its work goes out");
    assert!(w.kinds(1).contains(&EventKind::AgentFinished));
    assert!(!w.kinds(1).contains(&EventKind::Interrupted));
    assert_eq!(w.f.files.get(TURN_DONE), None);
}

#[test]
fn a_question_asked_in_a_turn_that_stays_open_waits_for_the_answer() {
    let w = World::started();
    w.f.files.put("/tasks/1/question.md", "Prod or staging?");
    w.f.files.put(TURN_DONE, "");
    w.engine.tick();
    assert_eq!(w.f.sessions.killed(), [w.session().0]);
    let task = w.task(1);
    assert_eq!(task.state, TaskState::NeedsYou);
    assert_eq!(task.question.as_deref(), Some("Prod or staging?"));
}

#[test]
fn a_turn_marked_done_before_the_agent_starts_does_not_end_it() {
    let w = world();
    w.shep.add("#7", None).unwrap();
    w.shep.start(StartWhen::Now).unwrap();
    w.f.files.put(TURN_DONE, "");
    w.engine.tick();
    w.engine.tick();
    assert_eq!(w.f.sessions.spawned().len(), 1);
    assert!(w.f.sessions.killed().is_empty(), "the old mark was cleared");
}

#[test]
fn an_agent_whose_title_says_its_turn_is_over_is_stopped_and_its_work_goes_on() {
    let w = World::started();
    w.f.agents
        .get(AgentKind::ClaudeCode)
        .over_when_titled("ready");
    let (coder, _) = w.session();
    w.f.sessions.title(&coder, &["ready", "working"]);
    w.engine.tick();
    assert!(w.f.sessions.killed().is_empty(), "still working");

    let wt = w.f.git.worktrees().last().cloned().unwrap();
    w.f.git.touch(&wt);
    w.f.sessions.title(&coder, &["ready", "working", "ready"]);
    w.engine.tick();
    assert_eq!(w.f.sessions.killed(), [coder]);
    assert_eq!(w.f.git.pushes(), [BRANCH]);
    assert!(w.kinds(1).contains(&EventKind::AgentFinished));
}

/// Claude Code's "trust this folder?" question, as the screen shows it.
const TRUST_SCREEN: &str = "Quick safety check: Is this a project you created or one you trust?\n\
                            > 1. Yes, I trust this folder\n  2. No, exit\n\
                            Enter to confirm · Esc to cancel";

fn agent_asks_at_its_terminal(w: &World) -> SessionId {
    w.f.agents.get(AgentKind::ClaudeCode).on_screen(
        "Enter to confirm",
        AgentStatus::Blocked {
            kind: Some(BlockKind::Permission),
            message: None,
        },
    );
    let (coder, _) = w.session();
    w.f.sessions.show(&coder, None, TRUST_SCREEN);
    coder
}

fn asked(w: &World) -> usize {
    w.kinds(1)
        .iter()
        .filter(|k| **k == EventKind::Asked)
        .count()
}

#[test]
fn an_agent_waiting_at_its_terminal_needs_you_until_it_carries_on() {
    let w = World::started();
    let coder = agent_asks_at_its_terminal(&w);
    w.engine.tick();
    let task = w.task(1);
    assert_eq!(task.state, TaskState::NeedsYou);
    let question = task.question.unwrap();
    assert!(
        question.contains("Is this a project you created"),
        "{question}"
    );
    assert!(question.contains("split view"), "{question}");
    assert!(w.f.sessions.killed().is_empty(), "the agent keeps waiting");

    w.engine.tick();
    assert_eq!(asked(&w), 1, "asked once");
    assert_eq!(w.f.sessions.spawned().len(), 1);

    // The person answered in the split view; the agent works on.
    w.f.sessions
        .show(&coder, None, "Working… (esc to interrupt)");
    w.engine.tick();
    let task = w.task(1);
    assert_eq!(task.state, TaskState::Working);
    assert_eq!(task.question, None);

    let wt = w.f.git.worktrees().last().cloned().unwrap();
    w.f.git.touch(&wt);
    w.f.files.put(TURN_DONE, "");
    w.engine.tick();
    assert_eq!(w.f.git.pushes(), [BRANCH], "and its work goes out");
}

#[test]
fn an_answer_from_the_board_is_typed_into_the_waiting_agent() {
    let w = World::started();
    let coder = agent_asks_at_its_terminal(&w);
    w.engine.tick();
    w.shep
        .review(TaskId(1), ReviewAction::Answer { text: "1".into() })
        .unwrap();
    w.engine.tick();
    assert_eq!(w.f.sessions.typed(&coder), b"1\r");
    assert_eq!(w.f.sessions.spawned().len(), 1, "no second agent");

    // Still on the same question after the keys: asked again.
    w.engine.tick();
    assert_eq!(w.state(1), TaskState::NeedsYou);
    assert_eq!(asked(&w), 2);
    assert_eq!(w.f.sessions.typed(&coder), b"1\r", "typed once");
}

#[test]
fn a_question_reported_over_osc_says_what_the_agent_asks() {
    let w = World::started();
    let (coder, _) = w.session();
    w.f.sessions.show(
        &coder,
        Some(AgentStatus::Blocked {
            kind: Some(BlockKind::Question),
            message: Some("Which bucket, prod or staging?".into()),
        }),
        "",
    );
    w.engine.tick();
    let task = w.task(1);
    assert_eq!(task.state, TaskState::NeedsYou);
    assert!(task
        .question
        .unwrap()
        .contains("Which bucket, prod or staging?"));
}

#[test]
fn an_agent_reporting_done_over_osc_is_stopped_and_its_work_goes_on() {
    let w = World::started();
    let (coder, _) = w.session();
    w.f.sessions.show(&coder, Some(AgentStatus::Working), "");
    w.engine.tick();
    assert!(w.f.sessions.killed().is_empty(), "still working");
    let wt = w.f.git.worktrees().last().cloned().unwrap();
    w.f.git.touch(&wt);
    w.f.sessions.show(&coder, Some(AgentStatus::Done), "");
    w.engine.tick();
    assert_eq!(w.f.sessions.killed(), [coder]);
    assert_eq!(w.f.git.pushes(), [BRANCH]);
}

#[test]
fn an_agent_that_reports_an_error_and_waits_is_restarted_then_needs_you() {
    let w = World::started();
    for _ in 0..3 {
        let (agent, _) = w.session();
        w.f.sessions.show(
            &agent,
            Some(AgentStatus::Error {
                message: Some("API Error: 400 invalid request".into()),
            }),
            "● API Error: 400 invalid request\n❯ Resend your message to try again",
        );
        w.engine.tick();
        assert!(
            w.f.sessions.killed().contains(&agent),
            "a stuck agent is stopped"
        );
    }
    let task = w.task(1);
    assert_eq!(task.state, TaskState::NeedsYou);
    assert!(task.question.unwrap().contains("API Error: 400"));
    assert_eq!(
        w.f.sessions.spawned().len(),
        3,
        "two retries, then a person"
    );
}

#[test]
fn an_error_that_is_a_usage_limit_parks_the_task() {
    let w = World::started();
    w.f.agents.get(AgentKind::ClaudeCode).on_screen(
        "hit your session limit",
        AgentStatus::UsageLimit {
            resets: ResetAt::InSeconds(600),
        },
    );
    let (agent, _) = w.session();
    w.f.sessions.show(
        &agent,
        Some(AgentStatus::Error {
            message: Some("You've hit your session limit · resets 3pm".into()),
        }),
        "",
    );
    w.engine.tick();
    assert!(w.kinds(1).contains(&EventKind::Parked), "{:?}", w.kinds(1));
    assert_eq!(w.state(1), TaskState::Working);
}

#[test]
fn a_conversation_that_was_never_saved_is_started_again_not_resumed() {
    let w = World::started();
    w.f.sessions
        .exit(&w.session().0, 1, "API Error: 400 invalid request");
    w.engine.tick();
    assert_eq!(w.mode(), "resume", "a crash resumes the conversation");

    // The first turn failed before anything was saved, so there is nothing to resume.
    w.f.sessions.exit(
        &w.session().0,
        1,
        "Error resuming session: No previous sessions found for this project.",
    );
    w.engine.tick();
    assert_eq!(w.f.sessions.spawned().len(), 3);
    assert_eq!(w.mode(), "new", "the conversation starts over");
    assert!(w.prompt().contains("interrupted"), "{}", w.prompt());
}

#[test]
fn an_error_the_agent_reports_is_quoted_whole_even_before_its_screen_shows_it() {
    // Claude Code reports `state=error` before it has finished drawing the error, and Shep
    // stops it at once, so the screen it leaves can end mid-word.
    let w = World::started();
    for _ in 0..3 {
        let (agent, _) = w.session();
        w.f.sessions.show(
            &agent,
            Some(AgentStatus::Error {
                message: Some("API Error: 400 Mock model refuses this request.".into()),
            }),
            "● API Error: 400 Mock model re",
        );
        w.engine.tick();
    }
    let question = w.task(1).question.unwrap();
    assert!(
        question.contains("API Error: 400 Mock model refuses this request."),
        "{question}"
    );
}
