//! Molecule search proxy and identity tests (US-004, ADR 0019,
//! `docs/planning/contracts.md` §3.7).
//!
//! Every test uses a deterministic loopback HTTP stub bound to
//! `127.0.0.1:0` and an injected clock/timeout seam. No test contacts PubChem,
//! another host or the developer's network. The stub records method paths and
//! headers so the client headers, query forwarding and privacy rules are
//! observable. Failure log tests capture the tracing output with a scoped
//! subscriber.

use std::io::Write;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use axum::body::Body;
use axum::extract::{Request, State};
use axum::http::{header, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Router;
use serde_json::{json, Value};
use tokio::sync::{Notify, Semaphore};
use tower::ServiceExt;

use crate::observability::search_failure_event;
use crate::service::search::{
    SearchClock, SearchConfig, SearchService, PUBCHEM_BASE_URL, SEARCH_MAX_RESULTS,
    SEARCH_MIN_INTERVAL, SEARCH_QUERY_MAX_CHARS, SEARCH_TIMEOUT, SEARCH_USER_AGENT,
};
use crate::service::search_identity::{normalize_inchikey, resolve_identity};
use crate::tests::*;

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
    cids: Mutex<Reply>,
    properties: Mutex<Reply>,
    requests: Mutex<Vec<RecordedRequest>>,
    entered: Notify,
    release: Semaphore,
}

struct StubServer {
    base_url: String,
    state: Arc<StubState>,
}

impl StubServer {
    async fn start(cids: Reply, properties: Reply) -> Self {
        let state = Arc::new(StubState {
            cids: Mutex::new(cids),
            properties: Mutex::new(properties),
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
            path: target.clone(),
            headers,
        });

    let reply = if target.contains("/name/") && target.ends_with("/cids/JSON") {
        state
            .cids
            .lock()
            .expect("the stub cids lock is healthy")
            .clone()
    } else if target.contains("/cid/") && target.contains("/property/") {
        state
            .properties
            .lock()
            .expect("the stub properties lock is healthy")
            .clone()
    } else {
        Reply::raw(StatusCode::NOT_FOUND, "{}")
    };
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

fn cids_reply(cids: &[u64]) -> Reply {
    Reply::json(json!({ "IdentifierList": { "CID": cids } }))
}

fn properties_reply(rows: Vec<Value>) -> Reply {
    Reply::json(json!({ "PropertyTable": { "Properties": rows } }))
}

fn aspirin_row() -> Value {
    json!({
        "CID": 2244,
        "Title": "Aspirin",
        "IUPACName": "2-acetyloxybenzoic acid",
        "CanonicalSMILES": "CC(=O)Oc1ccccc1C(=O)O",
        "IsomericSMILES": "CC(=O)Oc1ccccc1C(=O)O",
        "InChIKey": "BSYNRYMUTXBXSQ-UHFFFAOYSA-N",
        "MolecularFormula": "C9H8O4",
        "MolecularWeight": "180.16"
    })
}

fn service_with(
    base_url: String,
    timeout: Duration,
    min_interval: Duration,
    clock: Option<SearchClock>,
) -> SearchService {
    SearchService::with_config(SearchConfig {
        base_url,
        timeout,
        min_interval,
        max_results: SEARCH_MAX_RESULTS,
        clock,
    })
}

fn fake_clock(start_ms: u64) -> (Arc<AtomicU64>, SearchClock) {
    let millis = Arc::new(AtomicU64::new(start_ms));
    let reader = Arc::clone(&millis);
    let clock: SearchClock = Arc::new(move || Duration::from_millis(reader.load(Ordering::SeqCst)));
    (millis, clock)
}

/// Base URL whose loopback listener accepts and immediately closes connections.
///
/// A closed port fails fast on Unix but can sit until the request timeout on
/// Windows, which would classify the failure as `timeout` instead of
/// `unavailable`. Accepting then dropping the socket produces a prompt,
/// non-timeout transport error on every platform.
async fn aborted_connection_base_url() -> String {
    let listener = tokio::net::TcpListener::bind(("127.0.0.1", 0))
        .await
        .expect("the aborted-connection probe must bind");
    let port = listener
        .local_addr()
        .expect("the aborted-connection probe must have an address")
        .port();
    tokio::spawn(async move {
        if let Ok((socket, _)) = listener.accept().await {
            drop(socket);
        }
    });
    format!("http://127.0.0.1:{port}/rest/pug/")
}

async fn post_search(app: &Router, body: Value) -> (StatusCode, Value) {
    post_json(app, "/v2/search/pubchem", body).await
}

async fn post_search_owned(app: Router, body: Value) -> (StatusCode, Value) {
    let request = Request::builder()
        .method("POST")
        .uri("/v2/search/pubchem")
        .header("content-type", "application/json")
        .body(Body::from(body.to_string()))
        .expect("the search request must build");
    let response = app
        .oneshot(request)
        .await
        .expect("the search router must answer");
    let status = response.status();
    let bytes = axum::body::to_bytes(response.into_body(), usize::MAX)
        .await
        .expect("the search response body must be readable");
    let body: Value = if bytes.is_empty() {
        json!({})
    } else {
        serde_json::from_slice(&bytes).unwrap_or(Value::Null)
    };
    (status, body)
}

// ── Contract constants and route ─────────────────────────────

#[test]
fn test_search_contract_constants_and_route_are_pinned() {
    assert_eq!(
        PUBCHEM_BASE_URL,
        "https://pubchem.ncbi.nlm.nih.gov/rest/pug/"
    );
    assert_eq!(SEARCH_TIMEOUT, Duration::from_secs(5));
    assert_eq!(SEARCH_MIN_INTERVAL, Duration::from_secs(1));
    assert_eq!(SEARCH_MAX_RESULTS, 10);
    assert_eq!(SEARCH_QUERY_MAX_CHARS, 256);
    assert_eq!(
        SEARCH_USER_AGENT,
        concat!("Zuro/", env!("CARGO_PKG_VERSION"))
    );

    let lib = include_str!("../lib.rs");
    assert!(lib.contains("\"/v2/search/pubchem\""));
    let transport = include_str!("../transport/search.rs");
    assert!(transport.contains("post_search"));
    let service = include_str!("../service/search.rs");
    assert!(service.contains("search_failure_event"));
}

#[test]
fn test_search_failure_event_has_stable_fields_without_query() {
    assert_eq!(
        search_failure_event("upstream_error", Some(500)),
        "event=search_failed code=upstream_error upstream_status=500"
    );
    assert_eq!(
        search_failure_event("invalid_query", None),
        "event=search_failed code=invalid_query upstream_status=none"
    );
}

// ── Identity helper ──────────────────────────────────────────

#[test]
fn test_identity_helper_uses_validated_inchikey_else_source_id_fallback() {
    let key = "bsynrymutxbxsq-uhfffaoysa-n";
    assert_eq!(
        normalize_inchikey(key).as_deref(),
        Some("BSYNRYMUTXBXSQ-UHFFFAOYSA-N")
    );

    let with_key = resolve_identity("pubchem", "2244", "CC(=O)Oc1ccccc1C(=O)O", Some(key));
    assert_eq!(
        with_key.inchikey.as_deref(),
        Some("BSYNRYMUTXBXSQ-UHFFFAOYSA-N")
    );
    assert_eq!(with_key.identity, "inchikey:BSYNRYMUTXBXSQ-UHFFFAOYSA-N");

    for malformed in [
        None,
        Some(""),
        Some("NOT-A-KEY"),
        Some("BSYNRYMUTXBXSQ-UHFFFAOYSA"),
        Some("BSYNRYMUTXBXSQ-UHFFFAOYSA-NN"),
        Some("BSYNRYMUTXBXS0-UHFFFAOYSA-N"),
        Some("bsynrymutxbxsq-uhfffaoysa"),
    ] {
        let resolved = resolve_identity("pubchem", "297", "C", malformed);
        assert_eq!(
            resolved.inchikey, None,
            "malformed key {malformed:?} must not be used"
        );
        assert_eq!(resolved.identity, "pubchem:297");
    }
}

// ── Success, normalization, dedupe, cap, empty ───────────────

#[tokio::test]
async fn test_search_success_normalizes_results_fields_and_headers() {
    let stub = StubServer::start(cids_reply(&[2244]), properties_reply(vec![aspirin_row()])).await;
    let service = service_with(
        stub.base_url(),
        Duration::from_secs(1),
        Duration::from_secs(1),
        None,
    );
    let app = test_app_with_search(service);

    let (status, body) = post_search(&app, json!({ "query": "aspirin" })).await;

    assert_eq!(status, StatusCode::OK, "body: {body}");
    let results = body["results"]
        .as_array()
        .expect("the success body must carry a results array");
    assert_eq!(results.len(), 1);
    let result = &results[0];
    assert_eq!(result["source"], "pubchem");
    assert_eq!(result["id"], "2244");
    assert_eq!(result["name"], "Aspirin");
    assert_eq!(result["aliases"], json!(["2-acetyloxybenzoic acid"]));
    assert_eq!(result["smiles"], "CC(=O)Oc1ccccc1C(=O)O");
    assert_eq!(result["inchikey"], "BSYNRYMUTXBXSQ-UHFFFAOYSA-N");
    assert_eq!(result["identity"], "inchikey:BSYNRYMUTXBXSQ-UHFFFAOYSA-N");
    assert_eq!(result["molecular_formula"], "C9H8O4");
    assert_eq!(result["molecular_weight"], json!(180.16));
    assert_eq!(result["iupac_name"], "2-acetyloxybenzoic acid");
    assert_eq!(
        result
            .as_object()
            .expect("a result must be an object")
            .len(),
        10,
        "the normalized result carries exactly the documented fields"
    );

    let requests = stub.requests();
    assert_eq!(requests.len(), 2);
    assert_eq!(
        requests[0].path,
        "/rest/pug/compound/name/aspirin/cids/JSON"
    );
    assert_eq!(
        requests[1].path,
        "/rest/pug/compound/cid/2244/property/Title,IUPACName,CanonicalSMILES,IsomericSMILES,InChIKey,MolecularFormula,MolecularWeight/JSON"
    );
    for request in &requests {
        assert_eq!(
            request.header("user-agent"),
            Some(format!("Zuro/{}", env!("CARGO_PKG_VERSION")).as_str()),
            "the fixed User-Agent identifies Zuro"
        );
        assert_eq!(request.header("accept"), Some("application/json"));
        assert!(request.header("cookie").is_none());
        assert!(request.header("authorization").is_none());
    }
}

#[tokio::test]
async fn test_search_drops_records_without_smiles_dedupes_and_falls_back() {
    let rows = vec![
        aspirin_row(),
        json!({
            "CID": 9999,
            "Title": "Aspirin copy",
            "CanonicalSMILES": "CC(=O)Oc1ccccc1C(=O)O",
            "InChIKey": "BSYNRYMUTXBXSQ-UHFFFAOYSA-N"
        }),
        json!({
            "CID": 2519,
            "Title": "Missing smiles",
            "CanonicalSMILES": "",
            "IsomericSMILES": "   "
        }),
        json!({
            "CID": 300,
            "IsomericSMILES": "",
            "CanonicalSMILES": "C"
        }),
        json!({
            "CID": 301,
            "Title": "Methane",
            "CanonicalSMILES": "C",
            "InChIKey": "not-a-key",
            "IUPACName": "methane",
            "MolecularWeight": 16.04
        }),
    ];
    let stub = StubServer::start(
        cids_reply(&[2244, 9999, 2519, 300, 301]),
        properties_reply(rows),
    )
    .await;
    let service = service_with(
        stub.base_url(),
        Duration::from_secs(1),
        Duration::ZERO,
        None,
    );
    let app = test_app_with_search(service);

    let (status, body) = post_search(&app, json!({ "query": "aspirin" })).await;

    assert_eq!(status, StatusCode::OK, "body: {body}");
    let results = body["results"]
        .as_array()
        .expect("the body must carry results");
    assert_eq!(
        results.len(),
        3,
        "duplicate and smile-less records are dropped"
    );

    assert_eq!(
        results[0]["id"], "2244",
        "dedupe keeps the first occurrence"
    );
    assert_eq!(results[0]["name"], "Aspirin");

    assert_eq!(results[1]["id"], "300");
    assert_eq!(results[1]["name"], "PubChem CID 300");
    assert_eq!(results[1]["aliases"], json!([]));
    assert_eq!(results[1]["smiles"], "C");
    assert_eq!(results[1]["inchikey"], Value::Null);
    assert_eq!(results[1]["identity"], "pubchem:300");
    assert_eq!(results[1]["molecular_formula"], Value::Null);
    assert_eq!(results[1]["molecular_weight"], Value::Null);
    assert_eq!(results[1]["iupac_name"], Value::Null);

    assert_eq!(results[2]["id"], "301");
    assert_eq!(results[2]["name"], "Methane");
    assert_eq!(results[2]["aliases"], json!(["methane"]));
    assert_eq!(results[2]["inchikey"], Value::Null);
    assert_eq!(results[2]["identity"], "pubchem:301");
    assert_eq!(results[2]["molecular_weight"], json!(16.04));

    let requests = stub.requests();
    assert_eq!(
        requests[1].path,
        "/rest/pug/compound/cid/2244,9999,2519,300,301/property/Title,IUPACName,CanonicalSMILES,IsomericSMILES,InChIKey,MolecularFormula,MolecularWeight/JSON"
    );
}

#[tokio::test]
async fn test_search_caps_results_at_ten() {
    let cids: Vec<u64> = (1..=15).collect();
    let rows: Vec<Value> = (1..=15)
        .map(|cid| {
            json!({
                "CID": cid,
                "Title": format!("Molecule {cid}"),
                "CanonicalSMILES": "C"
            })
        })
        .collect();
    let stub = StubServer::start(cids_reply(&cids), properties_reply(rows)).await;
    let service = service_with(
        stub.base_url(),
        Duration::from_secs(1),
        Duration::ZERO,
        None,
    );
    let app = test_app_with_search(service);

    let (status, body) = post_search(&app, json!({ "query": "methane" })).await;

    assert_eq!(status, StatusCode::OK);
    let results = body["results"]
        .as_array()
        .expect("the body must carry results");
    assert_eq!(results.len(), 10, "results are capped at ten");
    let ids: Vec<&str> = results
        .iter()
        .map(|result| result["id"].as_str().expect("id must be a string"))
        .collect();
    assert_eq!(ids, ["1", "2", "3", "4", "5", "6", "7", "8", "9", "10"]);
    assert!(
        stub.requests()[1]
            .path
            .contains("/compound/cid/1,2,3,4,5,6,7,8,9,10/property/"),
        "only the first ten CIDs are requested"
    );
}

#[tokio::test]
async fn test_search_no_match_returns_empty_results() {
    for reply in [
        Reply::raw(
            StatusCode::NOT_FOUND,
            r#"{"Fault":{"Code":"PUGREST.NotFound","Message":"no match"}}"#,
        ),
        Reply::json(json!({ "IdentifierList": { "CID": [] } })),
    ] {
        let stub = StubServer::start(reply, properties_reply(vec![])).await;
        let service = service_with(
            stub.base_url(),
            Duration::from_secs(1),
            Duration::ZERO,
            None,
        );
        let app = test_app_with_search(service);

        let (status, body) = post_search(&app, json!({ "query": "no-such-molecule" })).await;

        assert_eq!(status, StatusCode::OK, "body: {body}");
        assert_eq!(body, json!({ "results": [] }));
        assert_eq!(
            stub.request_count(),
            1,
            "an empty identifier list skips the property lookup"
        );
    }
}

// ── Query validation and forwarding ──────────────────────────

#[tokio::test]
async fn test_search_invalid_queries_return_400_without_upstream_call() {
    let stub = StubServer::start(
        Reply::raw(StatusCode::NOT_FOUND, "{}"),
        properties_reply(vec![]),
    )
    .await;
    let service = service_with(
        stub.base_url(),
        Duration::from_secs(1),
        Duration::ZERO,
        None,
    );
    let app = test_app_with_search(service);

    let invalid_bodies = [
        json!({}),
        json!({ "query": "" }),
        json!({ "query": "   \t\n " }),
        json!({ "query": 123 }),
        json!({ "query": null }),
        json!({ "query": ["aspirin"] }),
        json!({ "query": "a".repeat(SEARCH_QUERY_MAX_CHARS + 1) }),
        json!({ "query": "é".repeat(SEARCH_QUERY_MAX_CHARS + 1) }),
        json!(["aspirin"]),
    ];
    for body in &invalid_bodies {
        let (status, response) = post_search(&app, body.clone()).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "body: {body}");
        assert_eq!(response["code"], "invalid_query");
        assert_eq!(response["retry_after_seconds"], Value::Null);
        assert!(
            response["error"]
                .as_str()
                .is_some_and(|message| !message.is_empty()),
            "the error message must be actionable: {response}"
        );
        let serialized = response.to_string();
        assert!(!serialized.contains("aaaa"));
        assert!(!serialized.contains("é"));
    }

    let (status, response) = post_bytes(
        &app,
        "/v2/search/pubchem",
        "application/json",
        b"{".to_vec(),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(response["code"], "invalid_query");
    assert_eq!(response["retry_after_seconds"], Value::Null);
    assert_eq!(
        stub.request_count(),
        0,
        "invalid queries must never reach PubChem"
    );

    let (status, body) =
        post_search(&app, json!({ "query": "a".repeat(SEARCH_QUERY_MAX_CHARS) })).await;
    assert_eq!(
        status,
        StatusCode::OK,
        "256 characters is the inclusive maximum: {body}"
    );
    assert_eq!(stub.request_count(), 1);
}

#[tokio::test]
async fn test_search_trims_query_encodes_path_and_ignores_extra_fields() {
    let stub = StubServer::start(cids_reply(&[2244]), properties_reply(vec![aspirin_row()])).await;
    let service = service_with(
        stub.base_url(),
        Duration::from_secs(1),
        Duration::ZERO,
        None,
    );
    let app = test_app_with_search(service);

    let (status, _) = post_search(
        &app,
        json!({
            "query": "  acetylsalicylic acid  ",
            "secret": "TOPSECRET",
            "struct": "CCO",
            "options": { "extra": true }
        }),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let requests = stub.requests();
    assert_eq!(
        requests[0].path,
        "/rest/pug/compound/name/acetylsalicylic%20acid/cids/JSON"
    );
    for request in &requests {
        assert!(!request.path.contains("TOPSECRET"));
        assert!(!request.path.contains("CCO"));
        assert!(!request.path.contains('?'));
    }

    let (status, _) = post_search(&app, json!({ "query": "a/b?c=d" })).await;
    assert_eq!(status, StatusCode::OK);
    let path = stub
        .requests()
        .last()
        .and_then(|request| {
            if request.path.contains("/name/") {
                Some(request.path.clone())
            } else {
                None
            }
        })
        .or_else(|| {
            stub.requests()
                .into_iter()
                .rev()
                .find(|request| request.path.contains("/name/"))
                .map(|request| request.path)
        })
        .expect("the second search must reach the name lookup");
    assert!(
        path.ends_with("/compound/name/a%2Fb%3Fc%3Dd/cids/JSON"),
        "path: {path}"
    );
}

// ── Rate limit, timeout, unavailable, upstream error ─────────

#[tokio::test]
async fn test_search_rejects_concurrent_request_with_429_and_no_upstream_call() {
    let stub = StubServer::start(
        cids_reply(&[2244]).held(),
        properties_reply(vec![aspirin_row()]),
    )
    .await;
    let service = service_with(
        stub.base_url(),
        Duration::from_secs(2),
        Duration::from_secs(1),
        None,
    );
    let app = test_app_with_search(service);

    let first = tokio::spawn(post_search_owned(
        app.clone(),
        json!({ "query": "aspirin" }),
    ));
    stub.wait_entered().await;

    let (status, body) = post_search(&app, json!({ "query": "caffeine" })).await;
    assert_eq!(status, StatusCode::TOO_MANY_REQUESTS);
    assert_eq!(body["code"], "rate_limited");
    assert_eq!(body["retry_after_seconds"], json!(1));
    assert_eq!(stub.request_count(), 1, "the limited request made no call");

    stub.release();
    let (status, _) = first.await.expect("the first search task must finish");
    assert_eq!(status, StatusCode::OK);
    assert_eq!(stub.request_count(), 2);
}

#[tokio::test]
async fn test_search_enforces_cooldown_between_upstream_starts() {
    let (millis, clock) = fake_clock(1_000);
    let stub = StubServer::start(cids_reply(&[2244]), properties_reply(vec![aspirin_row()])).await;
    let service = service_with(
        stub.base_url(),
        Duration::from_secs(1),
        Duration::from_secs(1),
        Some(clock),
    );
    let app = test_app_with_search(service);

    let (status, _) = post_search(&app, json!({ "query": "aspirin" })).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(stub.request_count(), 2);

    let (status, body) = post_search(&app, json!({ "query": "aspirin" })).await;
    assert_eq!(status, StatusCode::TOO_MANY_REQUESTS);
    assert_eq!(body["code"], "rate_limited");
    assert_eq!(body["retry_after_seconds"], json!(1));
    assert_eq!(
        stub.request_count(),
        2,
        "the cooldown made no upstream call"
    );

    millis.store(2_001, Ordering::SeqCst);
    let (status, _) = post_search(&app, json!({ "query": "aspirin" })).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(stub.request_count(), 4);
}

#[tokio::test]
async fn test_search_maps_upstream_429_and_parses_retry_after() {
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
        let stub = StubServer::start(reply, properties_reply(vec![])).await;
        let (_, clock) = fake_clock(0);
        let service = service_with(
            stub.base_url(),
            Duration::from_secs(1),
            Duration::from_secs(1),
            Some(clock),
        );
        let app = test_app_with_search(service);

        let (status, body) = post_search(&app, json!({ "query": "aspirin" })).await;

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
async fn test_search_timeout_maps_503_timeout_within_bound() {
    let stub = StubServer::start(
        cids_reply(&[2244]).delayed(Duration::from_secs(2)),
        properties_reply(vec![]),
    )
    .await;
    let (_, clock) = fake_clock(0);
    let service = service_with(
        stub.base_url(),
        Duration::from_millis(80),
        Duration::from_secs(1),
        Some(clock),
    );
    let app = test_app_with_search(service);

    let started = tokio::time::Instant::now();
    let (status, body) = tokio::time::timeout(
        Duration::from_secs(1),
        post_search(&app, json!({ "query": "aspirin" })),
    )
    .await
    .expect("the search must time out within its bound");

    assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
    assert_eq!(body["code"], "timeout");
    assert_eq!(body["retry_after_seconds"], Value::Null);
    assert!(started.elapsed() < Duration::from_secs(1));
    assert!(!body.to_string().contains("aspirin"));
}

#[tokio::test]
async fn test_search_unavailable_maps_503_and_keeps_existing_routes_working() {
    let base_url = aborted_connection_base_url().await;
    let (_, clock) = fake_clock(0);
    let service = service_with(
        base_url,
        Duration::from_secs(5),
        Duration::from_secs(1),
        Some(clock),
    );
    let app = test_app_with_search(service);

    let (status, body) = post_search(&app, json!({ "query": "aspirin" })).await;
    assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
    assert_eq!(body["code"], "unavailable");
    assert_eq!(body["retry_after_seconds"], Value::Null);
    assert!(!body.to_string().contains("127.0.0.1"));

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
}

#[tokio::test]
async fn test_search_maps_upstream_failures_and_malformed_bodies_to_upstream_error() {
    let raw_secret = "RAW_UPSTREAM_SECRET_BODY";
    let failing = [
        Reply::raw(StatusCode::INTERNAL_SERVER_ERROR, raw_secret),
        Reply::raw(StatusCode::BAD_GATEWAY, raw_secret),
        Reply::raw(StatusCode::OK, "{not json"),
        Reply::raw(StatusCode::OK, r#"{"IdentifierList":{}}"#),
    ];
    for reply in failing {
        let stub = StubServer::start(reply, properties_reply(vec![])).await;
        let (_, clock) = fake_clock(0);
        let service = service_with(
            stub.base_url(),
            Duration::from_secs(1),
            Duration::from_secs(1),
            Some(clock),
        );
        let app = test_app_with_search(service);

        let (status, body) = post_search(&app, json!({ "query": "aspirin-secret" })).await;

        assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
        assert_eq!(body["code"], "upstream_error");
        assert_eq!(body["retry_after_seconds"], Value::Null);
        let serialized = body.to_string();
        assert!(!serialized.contains("aspirin-secret"));
        assert!(!serialized.contains(raw_secret));
        assert!(!serialized.contains("http://"));
        assert_eq!(stub.request_count(), 1);
    }

    let stub = StubServer::start(
        cids_reply(&[2244]),
        Reply::raw(StatusCode::OK, r#"{"PropertyTable":{}}"#),
    )
    .await;
    let (_, clock) = fake_clock(0);
    let service = service_with(
        stub.base_url(),
        Duration::from_secs(1),
        Duration::from_secs(1),
        Some(clock),
    );
    let app = test_app_with_search(service);
    let (status, body) = post_search(&app, json!({ "query": "aspirin" })).await;
    assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
    assert_eq!(body["code"], "upstream_error");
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
async fn test_search_failure_logs_event_without_query_url_or_body() {
    let logs = Arc::new(Mutex::new(Vec::<u8>::new()));
    let writer_logs = Arc::clone(&logs);
    let subscriber = tracing_subscriber::fmt()
        .with_writer(move || SharedLog(Arc::clone(&writer_logs)))
        .with_ansi(false)
        .with_max_level(tracing::Level::INFO)
        .finish();
    let guard = tracing::subscriber::set_default(subscriber);

    let raw_secret = "RAW_UPSTREAM_SECRET_BODY";
    let query = "secret-query-text";
    let stub = StubServer::start(
        Reply::raw(StatusCode::INTERNAL_SERVER_ERROR, raw_secret),
        properties_reply(vec![]),
    )
    .await;
    let (_, clock) = fake_clock(0);
    let service = service_with(
        stub.base_url(),
        Duration::from_secs(1),
        Duration::from_secs(1),
        Some(clock),
    );
    let app = test_app_with_search(service);

    let (status, body) = post_search(&app, json!({ "query": query })).await;
    assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
    drop(guard);

    let captured = String::from_utf8(logs.lock().expect("the log buffer lock is healthy").clone())
        .expect("captured logs are UTF-8");
    assert!(captured.contains("event=search_failed"), "logs: {captured}");
    assert!(captured.contains("code=upstream_error"), "logs: {captured}");
    assert!(captured.contains("upstream_status=500"), "logs: {captured}");
    for leaked in [
        query,
        raw_secret,
        "pubchem.ncbi.nlm.nih.gov",
        "http://127.0.0.1",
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
async fn test_search_success_logs_do_not_include_query_or_result_content() {
    let logs = Arc::new(Mutex::new(Vec::<u8>::new()));
    let writer_logs = Arc::clone(&logs);
    let subscriber = tracing_subscriber::fmt()
        .with_writer(move || SharedLog(Arc::clone(&writer_logs)))
        .with_ansi(false)
        .with_max_level(tracing::Level::INFO)
        .finish();
    let guard = tracing::subscriber::set_default(subscriber);

    let stub = StubServer::start(cids_reply(&[2244]), properties_reply(vec![aspirin_row()])).await;
    let (_, clock) = fake_clock(0);
    let service = service_with(
        stub.base_url(),
        Duration::from_secs(1),
        Duration::from_secs(1),
        Some(clock),
    );
    let app = test_app_with_search(service);

    let (status, _) = post_search(&app, json!({ "query": "secret-success-query" })).await;
    assert_eq!(status, StatusCode::OK);
    drop(guard);

    let captured = String::from_utf8(logs.lock().expect("the log buffer lock is healthy").clone())
        .expect("captured logs are UTF-8");
    for leaked in [
        "secret-success-query",
        "CC(=O)Oc1ccccc1C(=O)O",
        "2-acetyloxybenzoic acid",
        "Aspirin",
    ] {
        assert!(
            !captured.contains(leaked),
            "logs leaked {leaked}: {captured}"
        );
    }
}
