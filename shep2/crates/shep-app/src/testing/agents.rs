use std::collections::{HashMap, VecDeque};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use shep_domain::{AgentKind, AgentStatus, SessionId};

use super::lock;
use crate::ports::{
    AgentCommand, AgentProvider, AgentProviders, AgentRequest, AgentSessions, AgentView,
    SessionError, SessionSpec, SessionState,
};

/// The fake agent's program name, so tests can tell its sessions apart.
pub const FAKE_AGENT: &str = "fake-agent";
/// What the fake agent says when the conversation to resume does not exist.
pub const FAKE_CONVERSATION_LOST: &str = "No previous sessions found";
/// What a running fake agent marks its commands with; cleared for the sessions Shep starts.
pub const FAKE_AGENT_PARENT: &str = "FAKE_AGENT_PARENT";

/// Runs `fake-agent <conversation> new|resume repository|elsewhere <prompt>`; reads a screen
/// through rules a test sets (text on screen → status).
pub struct FakeProvider {
    installed: AtomicBool,
    screen_rules: Mutex<Vec<(String, AgentStatus)>>,
    over_title: Mutex<Option<String>>,
}

impl Default for FakeProvider {
    fn default() -> Self {
        Self {
            installed: AtomicBool::new(true),
            screen_rules: Mutex::default(),
            over_title: Mutex::default(),
        }
    }
}

impl FakeProvider {
    pub fn set_installed(&self, installed: bool) {
        self.installed.store(installed, Ordering::SeqCst);
    }
    pub fn on_screen(&self, text: &str, status: AgentStatus) {
        lock(&self.screen_rules).push((text.to_owned(), status));
    }
    /// The turn counts as over once this is the terminal's latest title.
    pub fn over_when_titled(&self, title: &str) {
        *lock(&self.over_title) = Some(title.to_owned());
    }
}

impl AgentProvider for FakeProvider {
    fn command(&self, request: &AgentRequest<'_>) -> AgentCommand {
        let mode = if request.resume { "resume" } else { "new" };
        let place = if request.in_repository {
            "repository"
        } else {
            "elsewhere"
        };
        AgentCommand {
            program: FAKE_AGENT.into(),
            args: vec![
                request.conversation.to_owned(),
                mode.into(),
                place.into(),
                request.prompt.to_owned(),
            ],
            clear_env: vec![FAKE_AGENT_PARENT.into()],
        }
    }
    fn read_screen(&self, screen: &str) -> Option<AgentStatus> {
        lock(&self.screen_rules)
            .iter()
            .find(|(text, _)| screen.contains(text.as_str()))
            .map(|(_, status)| status.clone())
    }
    fn conversation_lost(&self, screen: &str) -> bool {
        screen.contains(FAKE_CONVERSATION_LOST)
    }
    fn turn_over(&self, titles: &[String]) -> bool {
        lock(&self.over_title)
            .as_ref()
            .is_some_and(|over| titles.last() == Some(over))
    }
    fn installed(&self) -> bool {
        self.installed.load(Ordering::SeqCst)
    }
    fn install_hint(&self) -> String {
        "npm install -g fake-agent".into()
    }
}

/// One fake provider per agent kind; records which kinds were asked for.
#[derive(Default)]
pub struct FakeAgents {
    providers: Mutex<HashMap<AgentKind, Arc<FakeProvider>>>,
    asked: Mutex<Vec<AgentKind>>,
}

impl FakeAgents {
    pub fn get(&self, kind: AgentKind) -> Arc<FakeProvider> {
        lock(&self.providers).entry(kind).or_default().clone()
    }
    pub fn asked(&self) -> Vec<AgentKind> {
        lock(&self.asked).clone()
    }
}

impl AgentProviders for FakeAgents {
    fn provider(&self, kind: AgentKind) -> Arc<dyn AgentProvider> {
        lock(&self.asked).push(kind);
        self.get(kind)
    }
}

#[derive(Default)]
struct Sessions {
    spawned: Vec<(SessionId, SessionSpec)>,
    states: HashMap<SessionId, SessionState>,
    killed: Vec<SessionId>,
    lost: bool,
    typed: HashMap<SessionId, Vec<u8>>,
    output: HashMap<SessionId, Arc<Mutex<VecDeque<Vec<u8>>>>>,
}

/// Sessions a test drives by hand: each spawn starts `Running` until the test ends it.
#[derive(Default)]
pub struct FakeSessions(Mutex<Sessions>);

impl FakeSessions {
    pub fn spawned(&self) -> Vec<(SessionId, SessionSpec)> {
        lock(&self.0).spawned.clone()
    }
    /// The latest session started.
    ///
    /// # Panics
    ///
    /// When no session was started: the test expected one.
    pub fn last(&self) -> (SessionId, SessionSpec) {
        self.spawned()
            .last()
            .cloned()
            .expect("no session was started")
    }
    pub fn set(&self, id: &SessionId, state: SessionState) {
        lock(&self.0).states.insert(id.clone(), state);
    }
    /// Ends a session with this exit code and screen.
    pub fn exit(&self, id: &SessionId, code: i32, screen: &str) {
        self.set(
            id,
            SessionState::Exited {
                code: Some(code),
                status: None,
                screen: screen.to_owned(),
            },
        );
    }
    /// Shows `screen` on a running session, with an optional reported status.
    pub fn show(&self, id: &SessionId, status: Option<AgentStatus>, screen: &str) {
        self.set(
            id,
            SessionState::Running {
                status,
                screen: screen.to_owned(),
                titles: Vec::new(),
            },
        );
    }
    /// The running session's terminal has had these titles, oldest first.
    pub fn title(&self, id: &SessionId, titles: &[&str]) {
        self.set(
            id,
            SessionState::Running {
                status: None,
                screen: String::new(),
                titles: titles.iter().map(|&t| t.to_owned()).collect(),
            },
        );
    }
    pub fn killed(&self) -> Vec<SessionId> {
        lock(&self.0).killed.clone()
    }
    /// The session prints `bytes` (seen by attached views).
    pub fn emit(&self, id: &SessionId, bytes: &[u8]) {
        let queue = lock(&self.0).output.entry(id.clone()).or_default().clone();
        lock(&queue).push_back(bytes.to_vec());
    }
    /// Everything typed into a session.
    pub fn typed(&self, id: &SessionId) -> Vec<u8> {
        lock(&self.0).typed.get(id).cloned().unwrap_or_default()
    }
    /// Every session is forgotten, as when the holder restarts.
    pub fn lose_all(&self) {
        lock(&self.0).lost = true;
    }
}

struct FakeView {
    screen: Vec<u8>,
    output: Arc<Mutex<VecDeque<Vec<u8>>>>,
}

impl AgentView for FakeView {
    fn screen(&self) -> &[u8] {
        &self.screen
    }
    fn next_output(
        &mut self,
        _timeout: std::time::Duration,
    ) -> Result<Option<Vec<u8>>, SessionError> {
        Ok(lock(&self.output).pop_front())
    }
}

impl AgentSessions for FakeSessions {
    fn attach(&self, session: &SessionId) -> Result<Box<dyn AgentView>, SessionError> {
        let mut s = lock(&self.0);
        let screen = match s.states.get(session) {
            Some(SessionState::Running { screen, .. } | SessionState::Exited { screen, .. }) => {
                screen.clone().into_bytes()
            }
            _ => return Err(SessionError(format!("no session {session}"))),
        };
        let output = s.output.entry(session.clone()).or_default().clone();
        Ok(Box::new(FakeView { screen, output }))
    }
    fn write(&self, session: &SessionId, bytes: &[u8]) -> Result<(), SessionError> {
        lock(&self.0)
            .typed
            .entry(session.clone())
            .or_default()
            .extend_from_slice(bytes);
        Ok(())
    }
    fn spawn(&self, spec: &SessionSpec) -> Result<SessionId, SessionError> {
        let mut s = lock(&self.0);
        if let Some((id, _)) = s
            .spawned
            .iter()
            .find(|(_, started)| started.key == spec.key)
        {
            if !s.lost {
                return Ok(id.clone());
            }
        }
        s.lost = false;
        let id = SessionId(format!("s{}", s.spawned.len() + 1));
        s.spawned.push((id.clone(), spec.clone()));
        s.states.insert(
            id.clone(),
            SessionState::Running {
                status: None,
                screen: String::new(),
                titles: Vec::new(),
            },
        );
        Ok(id)
    }
    fn poll(&self, session: &SessionId) -> Result<SessionState, SessionError> {
        let s = lock(&self.0);
        if s.lost {
            return Ok(SessionState::Lost);
        }
        Ok(s.states.get(session).cloned().unwrap_or(SessionState::Lost))
    }
    fn kill(&self, session: &SessionId) -> Result<(), SessionError> {
        let mut s = lock(&self.0);
        s.killed.push(session.clone());
        s.states.insert(
            session.clone(),
            SessionState::Exited {
                code: None,
                status: None,
                screen: String::new(),
            },
        );
        Ok(())
    }
}
