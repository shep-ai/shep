//! The Gemini API's side of the mock: `streamGenerateContent` for the agent's turns and
//! `generateContent` for the CLI's helpers (model routing, "who speaks next").

use serde_json::{json, Value};

use crate::script::{self, Reply};

/// A turn is streamed; everything else is a helper.
pub const TURN: &str = ":streamGenerateContent";
/// Gemini CLI's shell tool.
const TOOL: &str = "run_shell_command";
const USER_ROLE: &str = "user";
/// Read by the router (`complexity_*`) and the next-speaker check, which then leaves the turn
/// to the person.
const HELPER_ANSWER: &str = r#"{"complexity_reasoning":"Mock.","complexity_score":10,"reasoning":"Mock.","next_speaker":"user"}"#;

pub fn reply(request: &Value) -> Reply {
    let has_tools = request["tools"].as_array().is_some_and(|t| !t.is_empty());
    let contents = request["contents"].as_array().cloned().unwrap_or_default();
    let Some(last) = contents.last() else {
        return script::done();
    };
    let parts = last["parts"].as_array().cloned().unwrap_or_default();
    let answers_a_tool = parts.iter().any(|p| p.get("functionResponse").is_some());
    if !has_tools || last["role"] != USER_ROLE || answers_a_tool {
        return script::done();
    }
    let prompt = parts
        .iter()
        .filter_map(|p| p["text"].as_str())
        .collect::<Vec<_>>()
        .join("\n");
    script::task(prompt)
}

/// The one chunk of a streamed turn.
pub fn turn_chunk(reply: &Reply) -> Value {
    let part = match reply {
        Reply::Command { command, .. } => json!({ "functionCall": {
            "name": TOOL,
            "args": { "command": command, "description": "Mock model step" }
        }}),
        Reply::Text(text) => json!({ "text": text }),
        Reply::Fail { .. } => json!({ "text": script::FAILURE }),
    };
    chunk(&part)
}

/// The Gemini API's body for a refused request.
pub fn failure() -> Value {
    json!({ "error": { "code": 400, "message": script::FAILURE, "status": "INVALID_ARGUMENT" } })
}

pub fn helper_answer() -> Value {
    chunk(&json!({ "text": HELPER_ANSWER }))
}

fn chunk(part: &Value) -> Value {
    json!({
        "candidates": [{
            "content": { "role": "model", "parts": [part] },
            "finishReason": "STOP",
            "index": 0
        }],
        "usageMetadata": { "promptTokenCount": 1, "candidatesTokenCount": 1, "totalTokenCount": 2 },
        "modelVersion": "gemini-mock"
    })
}
