//! Common-name lookup proxy tests (US-005, ADR 0020,
//! `docs/planning/contracts.md` §3.8).
//!
//! Every test uses a deterministic loopback HTTP stub bound to
//! `127.0.0.1:0` and an injected clock/timeout seam. No test contacts PubChem,
//! another host or the developer's network. The stub records method, path and
//! headers so the identity-only request, fixed headers and privacy rules are
//! observable. Failure log tests capture the tracing output with a scoped
//! subscriber.

use std::io::Write;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use axum::body::Body;
use axum::extract::{Request, State};
use axum::http::{header, Method, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Router;
use serde_json::{json, Value};
use tokio::sync::{Notify, Semaphore};
use tower::ServiceExt;

use crate::observability::name_lookup_failure_event;
use crate::service::names::{
    validate_identity, NameLookupClock, NameLookupConfig, NameLookupService,
    NAME_LOOKUP_IDENTITY_MAX_CHARS, NAME_LOOKUP_MIN_INTERVAL, NAME_LOOKUP_NAME_MAX_CHARS,
    NAME_LOOKUP_TIMEOUT, NAME_LOOKUP_USER_AGENT, PUBCHEM_NAMES_BASE_URL,
};
use crate::tests::*;

const ASPIRIN_IDENTITY: &str = "smiles:CC(=O)Oc1ccccc1C(=O)O";
const ASPIRIN_SMILES: &str = "CC(=O)Oc1ccccc1C(=O)O";
const ETHANOL_IDENTITY: &str = "smiles:CCO";

// ── Deterministic loopback PubChem stub ──────────────────────

#[derive(Clone)]
enum BaseReply {
    Json(Value),
    Raw {
        status: StatusCode,
        body: String,
        content_type: String,
        headers: Vec<(String, String)>,
    },
}

#[derive(Clone)]
struct Reply {
    base: BaseReply,
    delay: Option<Duration>,
    hold: bool,
}

impl Reply {
    fn json(value: Value) -> Self {
        Self {
            base: BaseReply::Json(value),
            delay: None,
            hold: false,
        }
    }

    fn raw(status: StatusCode, body: impl Into<String>) -> Self {
        Self {
            base: BaseReply::Raw {
                status,
                body: body.into(),
                content_type: "application/json".into(),
                headers: Vec::new(),
            },
            delay: None,
            hold: false,
        }
    }

    fn with_header(mut self, name: &str, value: &str) -> Self {
        if let BaseReply::Raw { headers, .. } = &mut self.base {
            headers.push((name.to_string(), value.to_string()));
        }
        self
    }

    fn delayed(mut self, duration: Duration) -> Self {
        self.delay = Some(duration);
        self
    }

    fn held(mut self) -> Self {
        self.hold = true;
        self
    }
}

#[derive(Clone, Debug)]
struct RecordedRequest {
    method: String,
    path: String,
    headers: Vec<(String, String)>,
}

impl RecordedRequest {
    fn header(&self, name: &str) -> Option<&str> {
        self.headers
            .iter()
            .find(|(key, _)| key.eq_ignore_ascii_case(name))
            .map(|(_, value)| value.as_str())
    }
}

struct StubState {
    reply: Mutex<Reply>,
    requests: Mutex<Vec<RecordedRequest>>,
    entered: Notify,
    release: Semaphore,
}

struct StubServer {
    base_url: String,
    state: Arc<StubState>,
}

impl StubServer {
    async fn start(reply: Reply) -> Self {
        let state = Arc::new(StubState {
            reply: Mutex::new(reply),
            requests: Mutex::new(Vec::new()),
            entered: Notify::new(),
            release: Semaphore::new(0),
        });
        let listener = tokio::net::TcpListener::bind(("127.0.0.1", 0))
            .await
            .expect("the stub server must bind a loopback port");
        let address = listener
            .local_addr()
            .expect("the bound stub must have a local address");
        let app = Router::new()
            .fallback(stub_serve)
            .with_state(Arc::clone(&state));
        tokio::spawn(async move {
            axum::serve(listener, app)
                .await
                .expect("the stub server must keep serving");
        });
        Self {
            base_url: format!("http://127.0.0.1:{}/rest/pug/", address.port()),
            state,
        }
    }

    fn base_url(&self) -> String {
        self.base_url.clone()
    }

    fn requests(&self) -> Vec<RecordedRequest> {
        self.state
            .requests
            .lock()
            .expect("the stub request log lock is healthy")
            .clone()
    }

    fn request_count(&self) -> usize {
        self.state
            .requests
            .lock()
            .expect("the stub request log lock is healthy")
            .len()
    }

    async fn wait_entered(&self) {
        self.state.entered.notified().await;
    }

    fn release(&self) {
        self.state.release.add_permits(1);
    }
}

async fn stub_serve(State(state): State<Arc<StubState>>, request: Request) -> Response {
    let target = request.uri().to_string();
    let headers = request
        .headers()
        .iter()
        .map(|(name, value)| {
            (
                name.as_str().to_string(),
                value.to_str().unwrap_or("<non-utf8>").to_string(),
            )
        })
        .collect();
    state
        .requests
        .lock()
        .expect("the stub request log lock is healthy")
        .push(RecordedRequest {
            method: request.method().to_string(),
            path: target,
            headers,
        });

    let reply = state
        .reply
        .lock()
        .expect("the stub reply lock is healthy")
        .clone();
    respond(reply, &state).await
}

async fn respond(reply: Reply, state: &Arc<StubState>) -> Response {
    if reply.hold {
        state.entered.notify_one();
        let _permit = state
            .release
            .acquire()
            .await
            .expect("the stub release semaphore must stay open");
    }
    if let Some(delay) = reply.delay {
        tokio::time::sleep(delay).await;
    }
    match reply.base {
        BaseReply::Json(value) => (
            StatusCode::OK,
            [(header::CONTENT_TYPE, "application/json")],
            value.to_string(),
        )
            .into_response(),
        BaseReply::Raw {
            status,
            body,
            content_type,
            headers,
        } => {
            let mut builder = Response::builder()
                .status(status)
                .header(header::CONTENT_TYPE, content_type);
            for (name, value) in headers {
                builder = builder.header(name, value);
            }
            builder
                .body(Body::from(body))
                .expect("the stub response must build")
        }
    }
}

fn name_record(title: Option<Value>, iupac: Option<Value>) -> Reply {
    let mut row = serde_json::Map::new();
    row.insert("CID".into(), json!(2244));
    if let Some(title) = title {
        row.insert("Title".into(), title);
    }
    if let Some(iupac) = iupac {
        row.insert("IUPACName".into(), iupac);
    }
    Reply::json(json!({
        "PropertyTable": {
            "Properties": [Value::Object(row)]
        }
    }))
}

fn properties_reply(properties: Value) -> Reply {
    Reply::json(json!({
        "PropertyTable": {
            "Properties": properties
        }
    }))
}

fn no_match_fault() -> Reply {
    Reply::raw(
        StatusCode::NOT_FOUND,
        r#"{"Fault":{"Code":"PUGREST.NotFound","Message":"no result"}}"#,
    )
}

fn service_with(
    base_url: String,
    timeout: Duration,
    min_interval: Duration,
    clock: Option<NameLookupClock>,
) -> NameLookupService {
    NameLookupService::with_config(NameLookupConfig {
        base_url,
        timeout,
        min_interval,
        clock,
    })
}

fn fake_clock(start_ms: u64) -> (Arc<AtomicU64>, NameLookupClock) {
    let millis = Arc::new(AtomicU64::new(start_ms));
    let reader = Arc::clone(&millis);
    let clock: NameLookupClock =
        Arc::new(move || Duration::from_millis(reader.load(Ordering::SeqCst)));
    (millis, clock)
}

/// Base URL whose loopback listener accepts and immediately closes every
/// connection.
///
/// A closed port fails fast on Unix but can sit until the request timeout on
/// Windows, which would classify the failure as `timeout` instead of
/// `unavailable`. Accepting then dropping the socket produces a prompt,
/// non-timeout transport error on every platform. The listener loops so a
/// transport retry can never hang on a half-open backlog.
async fn aborted_connection_base_url() -> String {
    let listener = tokio::net::TcpListener::bind(("127.0.0.1", 0))
        .await
        .expect("the aborted-connection probe must bind");
    let port = listener
        .local_addr()
        .expect("the aborted-connection probe must have an address")
        .port();
    tokio::spawn(async move {
        while let Ok((socket, _)) = listener.accept().await {
            drop(socket);
        }
    });
    format!("http://127.0.0.1:{port}/rest/pug/")
}

async fn post_names(app: &Router, body: Value) -> (StatusCode, Value) {
    post_json(app, "/v2/names/pubchem", body).await
}

async fn post_names_owned(app: Router, body: Value) -> (StatusCode, Value) {
    let request = Request::builder()
        .method("POST")
        .uri("/v2/names/pubchem")
        .header("content-type", "application/json")
        .body(Body::from(body.to_string()))
        .expect("the name lookup request must build");
    let response = app
        .oneshot(request)
        .await
        .expect("the name lookup router must answer");
    let status = response.status();
    let bytes = axum::body::to_bytes(response.into_body(), usize::MAX)
        .await
        .expect("the name lookup response body must be readable");
    let body: Value = if bytes.is_empty() {
        json!({})
    } else {
        serde_json::from_slice(&bytes).unwrap_or(Value::Null)
    };
    (status, body)
}

// ── Contract constants, route and event shape ────────────────

#[test]
fn test_names_contract_constants_and_route_are_pinned() {
    assert_eq!(
        PUBCHEM_NAMES_BASE_URL,
        "https://pubchem.ncbi.nlm.nih.gov/rest/pug/"
    );
    assert_eq!(NAME_LOOKUP_TIMEOUT, Duration::from_secs(5));
    assert_eq!(NAME_LOOKUP_MIN_INTERVAL, Duration::from_secs(1));
    assert_eq!(NAME_LOOKUP_IDENTITY_MAX_CHARS, 4096);
    assert_eq!(NAME_LOOKUP_NAME_MAX_CHARS, 256);
    assert_eq!(
        NAME_LOOKUP_USER_AGENT,
        concat!("Zuro/", env!("CARGO_PKG_VERSION"))
    );

    let lib = include_str!("../lib.rs");
    assert!(lib.contains("\"/v2/names/pubchem\""));
    let transport = include_str!("../transport/names.rs");
    assert!(transport.contains("post_names"));
    let service = include_str!("../service/names.rs");
    assert!(service.contains("name_lookup_failure_event"));
}

#[test]
fn test_name_lookup_failure_event_has_stable_fields_without_identity() {
    assert_eq!(
        name_lookup_failure_event("upstream_error", Some(500)),
        "event=name_lookup_failed code=upstream_error upstream_status=500"
    );
    assert_eq!(
        name_lookup_failure_event("invalid_identity", None),
        "event=name_lookup_failed code=invalid_identity upstream_status=none"
    );
}

#[test]
fn test_validate_identity_accepts_only_smiles_prefixed_canonical_smiles() {
    assert_eq!(
        validate_identity("  smiles:CC(=O)Oc1ccccc1C(=O)O  ").expect("valid identity"),
        ASPIRIN_IDENTITY
    );
    let max = format!(
        "smiles:{}",
        "C".repeat(NAME_LOOKUP_IDENTITY_MAX_CHARS - "smiles:".len())
    );
    assert_eq!(
        validate_identity(&max).expect("4096 chars is the maximum"),
        max
    );

    for invalid in [
        "",
        "   ",
        "CC(=O)Oc1ccccc1C(=O)O",
        "smiles:",
        "smiles:   ",
        "inchikey:BSYNRYMUTXBXSQ-UHFFFAOYSA-N",
        "smiles:CC(=O)O c1ccccc1",
        "smiles:CCO\nCCC",
        "smiles:CCO\tCCC",
        "smiles:C\u{00e9}",
        "smiles:CCO;DROP",
    ] {
        let error = validate_identity(invalid).expect_err("identity must be rejected");
        assert_eq!(error.code(), "invalid_identity", "identity: {invalid:?}");
        assert_eq!(error.retry_after_seconds(), None);
    }
    let overlong = format!("smiles:{}", "C".repeat(NAME_LOOKUP_IDENTITY_MAX_CHARS - 6));
    let error = validate_identity(&overlong).expect_err("4097 chars is over the bound");
    assert_eq!(error.code(), "invalid_identity");
}

// ── Success and normalization ────────────────────────────────

#[tokio::test]
async fn test_names_success_returns_normalized_shape_and_identity_only_request() {
    let stub = StubServer::start(name_record(
        Some(json!("Aspirin")),
        Some(json!("2-acetyloxybenzoic acid")),
    ))
    .await;
    let service = service_with(
        stub.base_url(),
        Duration::from_secs(1),
        Duration::ZERO,
        None,
    );
    let app = test_app_with_names(service);

    let (status, body) = post_names(
        &app,
        json!({
            "identity": ASPIRIN_IDENTITY,
            "ket": "{\"ket_version\":\"2.0.0\",\"root\":{}}",
            "image": "data:image/png;base64,AAAA",
            "path": "/private/secret.ket",
            "tab": "SecretTabName",
            "secret": "TOPSECRET",
            "options": { "extra": true }
        }),
    )
    .await;

    assert_eq!(status, StatusCode::OK, "body: {body}");
    assert_eq!(
        body,
        json!({
            "identity": ASPIRIN_IDENTITY,
            "source": "pubchem",
            "name": "Aspirin"
        })
    );
    assert_eq!(
        body.as_object()
            .expect("the response must be an object")
            .len(),
        3,
        "the normalized response carries exactly identity, source and name"
    );

    let requests = stub.requests();
    assert_eq!(
        requests.len(),
        1,
        "one logical lookup makes one upstream call"
    );
    assert_eq!(requests[0].method, Method::GET.as_str());
    assert_eq!(
        requests[0].path,
        "/rest/pug/compound/smiles/CC%28%3DO%29Oc1ccccc1C%28%3DO%29O/property/Title,IUPACName/JSON"
    );
    assert!(!requests[0].path.contains("smiles:"));
    assert!(!requests[0].path.contains('?'));
    assert!(!requests[0].path.contains("SecretTabName"));
    assert!(!requests[0].path.contains("TOPSECRET"));
    assert_eq!(
        requests[0].header("user-agent"),
        Some(NAME_LOOKUP_USER_AGENT)
    );
    assert_eq!(requests[0].header("accept"), Some("application/json"));
    assert!(requests[0].header("cookie").is_none());
    assert!(requests[0].header("authorization").is_none());
}

#[tokio::test]
async fn test_names_trims_echoed_identity_and_normalizes_selected_name() {
    let stub = StubServer::start(name_record(
        Some(json!("  Acetyl   salicylic\tacid  ")),
        Some(json!("2-acetyloxybenzoic acid")),
    ))
    .await;
    let service = service_with(
        stub.base_url(),
        Duration::from_secs(1),
        Duration::ZERO,
        None,
    );
    let app = test_app_with_names(service);

    let (status, body) = post_names(
        &app,
        json!({ "identity": format!("  {ASPIRIN_IDENTITY}  ") }),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "body: {body}");
    assert_eq!(body["identity"], ASPIRIN_IDENTITY);
    assert_eq!(body["source"], "pubchem");
    assert_eq!(body["name"], "Acetyl salicylic acid");

    // Title missing or blank falls back to the IUPAC name.
    let stub = StubServer::start(name_record(
        Some(json!("   ")),
        Some(json!("2-acetyloxybenzoic acid")),
    ))
    .await;
    let service = service_with(
        stub.base_url(),
        Duration::from_secs(1),
        Duration::ZERO,
        None,
    );
    let app = test_app_with_names(service);
    let (status, body) = post_names(&app, json!({ "identity": ASPIRIN_IDENTITY })).await;
    assert_eq!(status, StatusCode::OK, "body: {body}");
    assert_eq!(body["name"], "2-acetyloxybenzoic acid");

    // Over-long names are bounded to the documented 256 characters.
    let long_name = "N".repeat(NAME_LOOKUP_NAME_MAX_CHARS + 50);
    let stub = StubServer::start(name_record(Some(json!(long_name)), None)).await;
    let service = service_with(
        stub.base_url(),
        Duration::from_secs(1),
        Duration::ZERO,
        None,
    );
    let app = test_app_with_names(service);
    let (status, body) = post_names(&app, json!({ "identity": ASPIRIN_IDENTITY })).await;
    assert_eq!(status, StatusCode::OK, "body: {body}");
    assert_eq!(
        body["name"]
            .as_str()
            .expect("name must be a string")
            .chars()
            .count(),
        NAME_LOOKUP_NAME_MAX_CHARS
    );
}

#[tokio::test]
async fn test_names_no_match_is_200_with_null_name() {
    for reply in [
        no_match_fault(),
        properties_reply(json!([])),
        name_record(Some(json!("   ")), None),
    ] {
        let stub = StubServer::start(reply).await;
        let service = service_with(
            stub.base_url(),
            Duration::from_secs(1),
            Duration::ZERO,
            None,
        );
        let app = test_app_with_names(service);

        let (status, body) = post_names(&app, json!({ "identity": ETHANOL_IDENTITY })).await;

        assert_eq!(status, StatusCode::OK, "body: {body}");
        assert_eq!(
            body,
            json!({
                "identity": ETHANOL_IDENTITY,
                "source": "pubchem",
                "name": null
            })
        );
        assert_eq!(stub.request_count(), 1);
    }
}

// ── Identity validation ──────────────────────────────────────

#[tokio::test]
async fn test_names_invalid_identities_return_400_without_upstream_call() {
    let stub = StubServer::start(no_match_fault()).await;
    let service = service_with(
        stub.base_url(),
        Duration::from_secs(1),
        Duration::ZERO,
        None,
    );
    let app = test_app_with_names(service);

    let overlong = format!(
        "smiles:{}",
        "C".repeat(NAME_LOOKUP_IDENTITY_MAX_CHARS - "smiles:".len() + 1)
    );
    let invalid_bodies = [
        json!({}),
        json!({ "identity": "" }),
        json!({ "identity": "   \t\n " }),
        json!({ "identity": 123 }),
        json!({ "identity": null }),
        json!({ "identity": ["smiles:CCO"] }),
        json!({ "identity": "CCO" }),
        json!({ "identity": "smiles:" }),
        json!({ "identity": "smiles:   " }),
        json!({ "identity": "smiles:not a molecule" }),
        json!({ "identity": "smiles:CCO\nCCC" }),
        json!({ "identity": "smiles:CCO;DROP" }),
        json!({ "identity": "inchikey:BSYNRYMUTXBXSQ-UHFFFAOYSA-N" }),
        json!({ "identity": overlong }),
        json!(["smiles:CCO"]),
        json!({ "identity": "smiles:", "secret": "TOPSECRET" }),
    ];
    for body in &invalid_bodies {
        let (status, response) = post_names(&app, body.clone()).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "body: {body}");
        assert_eq!(response["code"], "invalid_identity");
        assert_eq!(response["retry_after_seconds"], Value::Null);
        assert!(
            response["error"]
                .as_str()
                .is_some_and(|message| !message.is_empty()),
            "the error message must be actionable: {response}"
        );
        let serialized = response.to_string();
        assert!(!serialized.contains("TOPSECRET"));
        assert!(!serialized.contains("smiles:"));
        assert!(!serialized.contains("inchikey:"));
    }

    let (status, response) =
        post_bytes(&app, "/v2/names/pubchem", "application/json", b"{".to_vec()).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(response["code"], "invalid_identity");
    assert_eq!(response["retry_after_seconds"], Value::Null);

    assert_eq!(
        stub.request_count(),
        0,
        "invalid identities must never reach PubChem"
    );

    let max = format!(
        "smiles:{}",
        "C".repeat(NAME_LOOKUP_IDENTITY_MAX_CHARS - "smiles:".len())
    );
    let (status, body) = post_names(&app, json!({ "identity": max })).await;
    assert_eq!(
        status,
        StatusCode::OK,
        "4096 characters is the inclusive maximum: {body}"
    );
    assert_eq!(body["identity"], max);
    assert_eq!(stub.request_count(), 1);
}

// ── Rate limit, timeout, unavailable, upstream error ─────────

#[tokio::test]
async fn test_names_rejects_concurrent_lookup_with_429_and_no_upstream_call() {
    let stub = StubServer::start(name_record(Some(json!("Aspirin")), None).held()).await;
    let service = service_with(
        stub.base_url(),
        Duration::from_secs(2),
        Duration::from_secs(1),
        None,
    );
    let app = test_app_with_names(service);

    let first = tokio::spawn(post_names_owned(
        app.clone(),
        json!({ "identity": ASPIRIN_IDENTITY }),
    ));
    stub.wait_entered().await;

    let (status, body) = post_names(&app, json!({ "identity": ETHANOL_IDENTITY })).await;
    assert_eq!(status, StatusCode::TOO_MANY_REQUESTS);
    assert_eq!(body["code"], "rate_limited");
    assert_eq!(body["retry_after_seconds"], json!(1));
    assert!(
        !body.to_string().contains("CCO"),
        "error bodies never echo the identity: {body}"
    );
    assert_eq!(stub.request_count(), 1, "the limited request made no call");

    stub.release();
    let (status, _) = first.await.expect("the first lookup task must finish");
    assert_eq!(status, StatusCode::OK);
    assert_eq!(stub.request_count(), 1);
}

#[tokio::test]
async fn test_names_enforces_cooldown_between_upstream_starts() {
    let (millis, clock) = fake_clock(1_000);
    let stub = StubServer::start(no_match_fault()).await;
    let service = service_with(
        stub.base_url(),
        Duration::from_secs(1),
        Duration::from_secs(1),
        Some(clock),
    );
    let app = test_app_with_names(service);

    let (status, _) = post_names(&app, json!({ "identity": ASPIRIN_IDENTITY })).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(stub.request_count(), 1);

    let (status, body) = post_names(&app, json!({ "identity": ASPIRIN_IDENTITY })).await;
    assert_eq!(status, StatusCode::TOO_MANY_REQUESTS);
    assert_eq!(body["code"], "rate_limited");
    assert_eq!(body["retry_after_seconds"], json!(1));
    assert_eq!(
        stub.request_count(),
        1,
        "the cooldown made no upstream call"
    );

    millis.store(2_001, Ordering::SeqCst);
    let (status, _) = post_names(&app, json!({ "identity": ASPIRIN_IDENTITY })).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(stub.request_count(), 2);
}

#[tokio::test]
async fn test_names_maps_upstream_429_and_parses_retry_after() {
    let cases = [
        (None, 5_u64),
        (Some("0"), 0),
        (Some("2"), 2),
        (Some("120"), 60),
        (Some("-1"), 5),
        (Some("not-a-number"), 5),
    ];
    for (retry_after, expected) in cases {
        let mut reply = Reply::raw(
            StatusCode::TOO_MANY_REQUESTS,
            r#"{"Fault":{"Code":"PUGREST.TooManyRequests"}}"#,
        );
        if let Some(value) = retry_after {
            reply = reply.with_header("retry-after", value);
        }
        let stub = StubServer::start(reply).await;
        let (_, clock) = fake_clock(0);
        let service = service_with(
            stub.base_url(),
            Duration::from_secs(1),
            Duration::from_secs(1),
            Some(clock),
        );
        let app = test_app_with_names(service);

        let (status, body) = post_names(&app, json!({ "identity": ASPIRIN_IDENTITY })).await;

        assert_eq!(
            status,
            StatusCode::TOO_MANY_REQUESTS,
            "retry {retry_after:?}"
        );
        assert_eq!(body["code"], "rate_limited");
        assert_eq!(body["retry_after_seconds"], json!(expected));
        assert_eq!(stub.request_count(), 1);
    }
}

#[tokio::test]
async fn test_names_timeout_maps_503_timeout_within_bound() {
    let stub = StubServer::start(
        name_record(Some(json!("Aspirin")), None).delayed(Duration::from_secs(2)),
    )
    .await;
    let (_, clock) = fake_clock(0);
    let service = service_with(
        stub.base_url(),
        Duration::from_millis(80),
        Duration::from_secs(1),
        Some(clock),
    );
    let app = test_app_with_names(service);

    let started = tokio::time::Instant::now();
    let (status, body) = tokio::time::timeout(
        Duration::from_secs(1),
        post_names(&app, json!({ "identity": ASPIRIN_IDENTITY })),
    )
    .await
    .expect("the lookup must time out within its bound");

    assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
    assert_eq!(body["code"], "timeout");
    assert_eq!(body["retry_after_seconds"], Value::Null);
    assert!(started.elapsed() < Duration::from_secs(1));
    assert!(!body.to_string().contains("smiles:"));
    assert!(!body.to_string().contains(ASPIRIN_SMILES));
}

#[tokio::test]
async fn test_names_unavailable_maps_503_and_keeps_existing_routes_working() {
    let base_url = aborted_connection_base_url().await;
    let (_, clock) = fake_clock(0);
    let service = service_with(
        base_url,
        Duration::from_secs(5),
        Duration::from_secs(1),
        Some(clock),
    );
    let app = test_app_with_names(service);

    let (status, body) = post_names(&app, json!({ "identity": ASPIRIN_IDENTITY })).await;
    assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
    assert_eq!(body["code"], "unavailable");
    assert_eq!(body["retry_after_seconds"], Value::Null);
    assert!(!body.to_string().contains("127.0.0.1"));
    assert!(!body.to_string().contains("smiles:"));

    let (health_status, health) = fetch_get(&app, "/v2/health").await;
    assert_eq!(health_status, StatusCode::OK);
    assert_eq!(health["status"], "ok");

    let (info_status, info) = fetch_get(&app, "/v2/info").await;
    assert_eq!(info_status, StatusCode::OK);
    assert!(info["indigo_version"].is_string());

    let (convert_status, converted) =
        post_json(&app, "/v2/indigo/convert", json!({ "struct": ETHANOL })).await;
    assert_eq!(convert_status, StatusCode::OK);
    assert!(converted["struct"]
        .as_str()
        .expect("convert must return a struct")
        .contains("V2000"));

    let (models_status, models) = fetch_get(&app, "/v2/models").await;
    assert_eq!(models_status, StatusCode::OK);
    assert!(models["models"].is_array());

    // An invalid search query answers locally without touching the network,
    // proving the existing search route still parses and maps errors unchanged.
    let (search_status, search_body) = post_json(&app, "/v2/search/pubchem", json!({})).await;
    assert_eq!(search_status, StatusCode::BAD_REQUEST);
    assert_eq!(search_body["code"], "invalid_query");
}

#[tokio::test]
async fn test_names_maps_upstream_failures_and_malformed_bodies_to_upstream_error() {
    let raw_secret = "RAW_UPSTREAM_SECRET_BODY";
    let failing = [
        Reply::raw(StatusCode::INTERNAL_SERVER_ERROR, raw_secret),
        Reply::raw(StatusCode::BAD_GATEWAY, raw_secret),
        Reply::raw(StatusCode::OK, "{not json"),
        Reply::json(json!({ "PropertyTable": {} })),
        Reply::json(json!({ "PropertyTable": { "Properties": ["not-an-object"] } })),
        Reply::json(json!({
            "PropertyTable": {
                "Properties": [{ "Title": 123 }]
            }
        })),
        Reply::raw(StatusCode::FOUND, raw_secret)
            .with_header("location", "https://example.com/redirected-secret"),
    ];
    for reply in failing {
        let stub = StubServer::start(reply).await;
        let (_, clock) = fake_clock(0);
        let service = service_with(
            stub.base_url(),
            Duration::from_secs(1),
            Duration::from_secs(1),
            Some(clock),
        );
        let app = test_app_with_names(service);

        let (status, body) =
            post_names(&app, json!({ "identity": "smiles:CC(=O)Oc1ccccc1C(=O)O" })).await;

        assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
        assert_eq!(body["code"], "upstream_error");
        assert_eq!(body["retry_after_seconds"], Value::Null);
        let serialized = body.to_string();
        assert!(!serialized.contains("smiles:"));
        assert!(!serialized.contains(ASPIRIN_SMILES));
        assert!(!serialized.contains(raw_secret));
        assert!(!serialized.contains("http://"));
        assert!(!serialized.contains("example.com"));
        assert_eq!(stub.request_count(), 1, "redirects are never followed");
    }
}

// ── Logging privacy ──────────────────────────────────────────

struct SharedLog(Arc<Mutex<Vec<u8>>>);

impl Write for SharedLog {
    fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
        self.0
            .lock()
            .expect("the log buffer lock is healthy")
            .extend_from_slice(buf);
        Ok(buf.len())
    }

    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

#[tokio::test]
async fn test_names_failure_logs_event_without_identity_url_or_body() {
    let logs = Arc::new(Mutex::new(Vec::<u8>::new()));
    let writer_logs = Arc::clone(&logs);
    let subscriber = tracing_subscriber::fmt()
        .with_writer(move || SharedLog(Arc::clone(&writer_logs)))
        .with_ansi(false)
        .with_max_level(tracing::Level::INFO)
        .finish();
    let guard = tracing::subscriber::set_default(subscriber);

    let raw_secret = "RAW_UPSTREAM_SECRET_BODY";
    let stub = StubServer::start(Reply::raw(StatusCode::INTERNAL_SERVER_ERROR, raw_secret)).await;
    let (_, clock) = fake_clock(0);
    let service = service_with(
        stub.base_url(),
        Duration::from_secs(1),
        Duration::from_secs(1),
        Some(clock),
    );
    let app = test_app_with_names(service);

    let (status, body) = post_names(
        &app,
        json!({
            "identity": ASPIRIN_IDENTITY,
            "document": "{\"ket_version\":\"2.0.0\"}",
            "path": "/private/secret.ket",
            "tab": "SecretTabName",
            "secret": "TOPSECRET",
        }),
    )
    .await;
    assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
    drop(guard);

    let captured = String::from_utf8(logs.lock().expect("the log buffer lock is healthy").clone())
        .expect("captured logs are UTF-8");
    assert!(
        captured.contains("event=name_lookup_failed"),
        "logs: {captured}"
    );
    assert!(captured.contains("code=upstream_error"), "logs: {captured}");
    assert!(captured.contains("upstream_status=500"), "logs: {captured}");
    for leaked in [
        ASPIRIN_IDENTITY,
        ASPIRIN_SMILES,
        raw_secret,
        "pubchem.ncbi.nlm.nih.gov",
        "http://127.0.0.1",
        "ket_version",
        "/private/secret.ket",
        "SecretTabName",
        "TOPSECRET",
    ] {
        assert!(
            !captured.contains(leaked),
            "logs leaked {leaked}: {captured}"
        );
        assert!(
            !body.to_string().contains(leaked),
            "body leaked {leaked}: {body}"
        );
    }
}

#[tokio::test]
async fn test_names_success_logs_do_not_include_identity_name_or_structure() {
    let logs = Arc::new(Mutex::new(Vec::<u8>::new()));
    let writer_logs = Arc::clone(&logs);
    let subscriber = tracing_subscriber::fmt()
        .with_writer(move || SharedLog(Arc::clone(&writer_logs)))
        .with_ansi(false)
        .with_max_level(tracing::Level::INFO)
        .finish();
    let guard = tracing::subscriber::set_default(subscriber);

    let stub = StubServer::start(name_record(
        Some(json!("Aspirin")),
        Some(json!("2-acetyloxybenzoic acid")),
    ))
    .await;
    let (_, clock) = fake_clock(0);
    let service = service_with(
        stub.base_url(),
        Duration::from_secs(1),
        Duration::from_secs(1),
        Some(clock),
    );
    let app = test_app_with_names(service);

    let (status, body) = post_names(
        &app,
        json!({
            "identity": ASPIRIN_IDENTITY,
            "document": "{\"ket_version\":\"2.0.0\"}",
            "image": "data:image/png;base64,AAAA",
            "path": "/private/secret.ket",
            "tab": "SecretTabName",
            "secret": "TOPSECRET",
        }),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "body: {body}");
    drop(guard);

    let captured = String::from_utf8(logs.lock().expect("the log buffer lock is healthy").clone())
        .expect("captured logs are UTF-8");
    for leaked in [
        ASPIRIN_IDENTITY,
        ASPIRIN_SMILES,
        "Aspirin",
        "2-acetyloxybenzoic acid",
        "ket_version",
        "data:image",
        "/private/secret.ket",
        "SecretTabName",
        "TOPSECRET",
        "http://127.0.0.1",
    ] {
        assert!(
            !captured.contains(leaked),
            "logs leaked {leaked}: {captured}"
        );
    }
}
