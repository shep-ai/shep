//! The mock model speaking the Gemini API, for the real Gemini CLI (`GOOGLE_GEMINI_BASE_URL`).

use std::io::{Read, Write};
use std::net::TcpStream;

use serde_json::{json, Value};
use shep_mock_model::MockModel;

const TURN: &str = "/v1beta/models/gemini-test:streamGenerateContent?alt=sse";
const SIDE: &str = "/v1beta/models/gemini-test-lite:generateContent";

/// Posts to `path` and returns the reply's head and body.
fn post(model: &MockModel, path: &str, body: &Value) -> (String, String) {
    let (head, body) = post_any(model, path, body);
    assert!(head.starts_with("HTTP/1.1 200"), "{head}");
    (head, body)
}

fn post_any(model: &MockModel, path: &str, body: &Value) -> (String, String) {
    let mut stream = TcpStream::connect(model.addr()).unwrap();
    let body = body.to_string();
    write!(
        stream,
        "POST {path} HTTP/1.1\r\nhost: x\r\ncontent-type: application/json\r\n\
         content-length: {}\r\n\r\n{body}",
        body.len()
    )
    .unwrap();
    let mut reply = String::new();
    stream.read_to_string(&mut reply).unwrap();
    let (head, body) = reply.split_once("\r\n\r\n").unwrap();
    (head.to_owned(), body.to_owned())
}

/// The one streamed chunk's content parts.
fn turn(model: &MockModel, body: &Value) -> Vec<Value> {
    let (head, body) = post(model, TURN, body);
    assert!(head.contains("content-type: text/event-stream"), "{head}");
    let chunks: Vec<Value> = body
        .lines()
        .filter_map(|l| l.strip_prefix("data: "))
        .map(|d| serde_json::from_str(d).unwrap())
        .collect();
    assert_eq!(chunks.len(), 1, "{body}");
    assert_eq!(chunks[0]["candidates"][0]["finishReason"], "STOP");
    chunks[0]["candidates"][0]["content"]["parts"]
        .as_array()
        .unwrap()
        .clone()
}

fn request(contents: &Value) -> Value {
    json!({
        "contents": contents,
        "tools": [{ "functionDeclarations": [{ "name": "run_shell_command" }] }]
    })
}

fn user(prompt: &str) -> Value {
    json!({ "role": "user", "parts": [
        { "text": "<session_context>\nThis is the Gemini CLI.\n</session_context>" },
        { "text": prompt }
    ]})
}

#[test]
fn a_task_gets_one_shell_command_through_gemini_s_shell_tool() {
    let model = MockModel::start().unwrap();
    let parts = turn(&model, &request(&json!([user("Fix the login loop")])));
    let call = &parts[0]["functionCall"];
    assert_eq!(call["name"], "run_shell_command", "{parts:?}");
    assert!(
        call["args"]["command"]
            .as_str()
            .unwrap()
            .contains("MOCK_CHANGE.md"),
        "{call}"
    );
    assert!(model.prompts()[0].contains("Fix the login loop"));

    let review = turn(
        &model,
        &request(&json!([user("You are a second-opinion reviewer.")])),
    );
    assert!(review[0]["functionCall"]["args"]["command"]
        .as_str()
        .unwrap()
        .contains("SHEP_REVIEW_FILE"));
}

#[test]
fn a_tool_result_ends_the_turn_with_text() {
    let model = MockModel::start().unwrap();
    let parts = turn(
        &model,
        &request(&json!([
            user("Fix the login loop"),
            { "role": "model", "parts": [{ "functionCall": { "name": "run_shell_command", "args": {} } }] },
            { "role": "user", "parts": [{ "functionResponse": { "name": "run_shell_command", "response": {} } }] }
        ])),
    );
    assert_eq!(parts, [json!({ "text": "Done." })]);
    assert!(
        model.prompts().is_empty(),
        "a tool result is not a task prompt"
    );
}

#[test]
fn side_requests_get_json_every_helper_can_read() {
    let model = MockModel::start().unwrap();
    let (head, body) = post(&model, SIDE, &json!({ "contents": [user("route this")] }));
    assert!(head.contains("content-type: application/json"), "{head}");
    let reply: Value = serde_json::from_str(&body).unwrap();
    let text = reply["candidates"][0]["content"]["parts"][0]["text"]
        .as_str()
        .unwrap();
    let answer: Value = serde_json::from_str(text).unwrap();
    assert!(answer["complexity_score"].is_number(), "{answer}");
    assert_eq!(answer["next_speaker"], "user", "{answer}");
}

#[test]
fn a_prompt_asking_to_fail_gets_a_refused_request() {
    let model = MockModel::start().unwrap();
    let (head, body) = post_any(
        &model,
        TURN,
        &request(&json!([user("Store uploads [mock:fail]")])),
    );
    assert!(head.starts_with("HTTP/1.1 400"), "{head}");
    assert!(body.contains("INVALID_ARGUMENT"), "{body}");
}
