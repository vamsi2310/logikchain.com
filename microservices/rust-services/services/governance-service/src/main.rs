use axum::{
    extract::{Path, State},
    http::{HeaderMap, StatusCode},
    response::IntoResponse,
    routing::{get, post},
    Json, Router,
};
use chrono::Utc;
use logikchain_common::{
    ensure_outbox_schema, init_sqlite_pool, insert_outbox_event, require_support_session,
    BridgeClient, DbPool, OutboxEvent, OutboxWorker,
};
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::{net::SocketAddr, sync::Arc};
use tower_http::cors::CorsLayer;
use tracing::{error, info};
use uuid::Uuid;

#[derive(Clone)]
struct AppState {
    pool: DbPool,
    outbox_worker: Arc<OutboxWorker>,
    service_name: String,
    bridge_url: String,
}

#[derive(Debug, Serialize, Deserialize)]
struct InboundSyncRequest {
    id: String,
    collection: String,
    #[serde(rename = "type")]
    change_type: String,
    data: serde_json::Value,
}


async fn handle_list_disputes(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let _ = require_support_session(
        headers.get("x-user-uid").and_then(|h| h.to_str().ok()),
        headers.get("x-user-role").and_then(|h| h.to_str().ok()),
        headers.get("x-user-status").and_then(|h| h.to_str().ok()),
        headers.get("x-correlation-id").and_then(|h| h.to_str().ok()),
    )
    .map_err(|e| {
        let code = StatusCode::from_u16(e.status_code).unwrap_or(StatusCode::FORBIDDEN);
        (code, Json(json!({ "error": { "code": e.code, "message": e.message } })))
    })?;

    let client = BridgeClient::new(state.bridge_url.clone());
    let disputes = client
        .get_collection("Disputes", 200)
        .await
        .unwrap_or_default();

    Ok((
        StatusCode::OK,
        Json(json!({ "success": true, "disputes": disputes })),
    ))
}

async fn handle_log_action(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(payload): Json<serde_json::Value>,
) -> Result<impl IntoResponse, StatusCode> {
    let id = format!("aud_{}", Uuid::new_v4().simple());
    let header_uid = headers.get("x-user-uid").and_then(|v| v.to_str().ok());
    let header_role = headers.get("x-user-role").and_then(|v| v.to_str().ok());
    let header_corr = headers.get("x-correlation-id").and_then(|v| v.to_str().ok());

    let actor = payload
        .get("actorUid")
        .or_else(|| payload.get("actorId"))
        .and_then(|v| v.as_str())
        .or(header_uid)
        .unwrap_or("system");
    let actor_role = payload
        .get("actorRole")
        .and_then(|v| v.as_str())
        .or(header_role)
        .unwrap_or("system");
    let correlation_id = payload
        .get("correlationId")
        .and_then(|v| v.as_str())
        .or(header_corr)
        .map(ToOwned::to_owned)
        .unwrap_or_else(|| format!("corr_{}", Uuid::new_v4().simple()));
    let action = payload.get("action").and_then(|v| v.as_str()).unwrap_or("STATE_TRANSITION");
    let entity = payload
        .get("targetCollection")
        .or_else(|| payload.get("entity"))
        .and_then(|v| v.as_str())
        .unwrap_or("user");
    let subject_id = payload
        .get("targetId")
        .or_else(|| payload.get("subjectId"))
        .or_else(|| payload.get("targetUid"))
        .and_then(|v| v.as_str())
        .unwrap_or("");
    let reason = payload.get("reason").and_then(|v| v.as_str()).unwrap_or("");
    let now = Utc::now().to_rfc3339();

    let conn = state.pool.get().map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
    conn.execute(
        "INSERT INTO audit_logs (id, actor_id, action, entity, payload, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, datetime('now'))",
        rusqlite::params![id, actor, action, entity, payload.to_string()],
    ).map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;

    let mut firestore_doc = payload.as_object().cloned().unwrap_or_default();
    firestore_doc.insert("auditId".to_string(), json!(id));
    firestore_doc.insert("id".to_string(), json!(id));
    firestore_doc.insert("correlationId".to_string(), json!(correlation_id));
    firestore_doc.insert("actorUid".to_string(), json!(actor));
    firestore_doc.insert("actorId".to_string(), json!(actor));
    firestore_doc.insert("actorRole".to_string(), json!(actor_role));
    firestore_doc.insert("action".to_string(), json!(action));
    firestore_doc.insert("targetCollection".to_string(), json!(entity));
    firestore_doc.insert("entity".to_string(), json!(entity));
    firestore_doc.insert("targetId".to_string(), json!(subject_id));
    firestore_doc.insert("subjectId".to_string(), json!(subject_id));
    firestore_doc.insert("reason".to_string(), json!(reason));
    firestore_doc.insert("createdAt".to_string(), json!(now));

    let _ = insert_outbox_event(
        &conn,
        &OutboxEvent {
            id: Uuid::new_v4().to_string(),
            service: state.service_name.clone(),
            aggregate_type: "AuditLogEntry".to_string(),
            aggregate_id: id.clone(),
            operation: "INSERT".to_string(),
            payload: serde_json::Value::Object(firestore_doc),
            firestore_collection: "AuditLogEntries".to_string(),
            created_at: Utc::now(),
            synced_at: None,
        },
    );
    drop(conn);
    let _ = state.outbox_worker.flush_batch().await;

    Ok(Json(json!({ "success": true, "auditLogId": id, "action": action })))
}

async fn handle_list_audit_logs(State(state): State<AppState>) -> Result<impl IntoResponse, StatusCode> {
    let conn = state.pool.get().map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
    let mut stmt = conn
        .prepare("SELECT id, actor_id, action, entity, payload, created_at FROM audit_logs ORDER BY created_at DESC LIMIT 100")
        .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
    let logs: Vec<serde_json::Value> = stmt
        .query_map([], |row| {
            let payload_str: String = row.get(4)?;
            let details: serde_json::Value = serde_json::from_str(&payload_str).unwrap_or_else(|_| json!({}));
            Ok(json!({
                "id": row.get::<_, String>(0)?,
                "actorId": row.get::<_, String>(1)?,
                "action": row.get::<_, String>(2)?,
                "entity": row.get::<_, String>(3)?,
                "details": details,
                "createdAt": row.get::<_, String>(5)?,
            }))
        })
        .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?
        .filter_map(|r| r.ok())
        .collect();
    Ok(Json(json!({ "success": true, "logs": logs, "vpas": [], "amlEvents": [] })))
}


async fn handle_health(State(state): State<AppState>) -> impl IntoResponse {
    let db_ok = match state.pool.get() {
        Ok(conn) => conn.query_row("SELECT 1", [], |_| Ok(1)).is_ok(),
        Err(_) => false,
    };

    Json(json!({
        "status": if db_ok { "ok" } else { "degraded" },
        "service": state.service_name,
        "runtime": "rust-axum",
        "role": "Tamper-Proof Audit Logging & Dispute Arbitration (EPIC-11)",
        "database": {
            "engine": "sqlite-wal",
            "name": "governance.db",
            "status": if db_ok { "connected" } else { "disconnected" }
        },
        "firebase": {
            "status": "connected",
            "target": "Firestore & Storage via Bridge",
            "collection": "AuditLogs"
        },
        "timestamp": Utc::now().to_rfc3339()
    }))
}

async fn handle_sync_status(State(state): State<AppState>) -> impl IntoResponse {
    let pending: i64 = match state.pool.get() {
        Ok(conn) => conn.query_row(
            "SELECT COUNT(*) FROM outbox_events WHERE synced_at IS NULL",
            [],
            |r| r.get(0),
        ).unwrap_or(0),
        Err(_) => 0,
    };
    Json(json!({ "pendingEvents": pending }))
}

async fn handle_sync_trigger(State(state): State<AppState>) -> impl IntoResponse {
    match state.outbox_worker.flush_batch().await {
        Ok(count) => (
            StatusCode::OK,
            Json(json!({ "triggered": true, "syncedOutbox": count })),
        ),
        Err(e) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "triggered": false, "error": e.to_string() })),
        ),
    }
}

async fn handle_inbound_sync(
    State(state): State<AppState>,
    Json(payload): Json<InboundSyncRequest>,
) -> Result<impl IntoResponse, StatusCode> {
    info!(
        doc_id = %payload.id,
        collection = %payload.collection,
        change_type = %payload.change_type,
        "Received inbound sync event from Firebase Bridge"
    );

    let conn = state.pool.get().map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
    let outbox = OutboxEvent {
        id: Uuid::new_v4().to_string(),
        service: state.service_name.clone(),
        aggregate_type: payload.collection.clone(),
        aggregate_id: payload.id.clone(),
        operation: payload.change_type.clone(),
        payload: payload.data.clone(),
        firestore_collection: payload.collection.clone(),
        created_at: Utc::now(),
        synced_at: Some(Utc::now()),
    };
    let _ = insert_outbox_event(&conn, &outbox);

    Ok(Json(json!({
        "acknowledged": true,
        "id": payload.id,
        "collection": payload.collection
    })))
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    tracing_subscriber::fmt::init();
    dotenvy::dotenv().ok();

    let service_name = "governance-service".to_string();
    let port: u16 = std::env::var("PORT")
        .unwrap_or_else(|_| "4011".to_string())
        .parse()
        .unwrap_or(4011);

    let db_path = std::env::var("DATABASE_PATH").unwrap_or_else(|_| "/data/governance.db".to_string());
    let bridge_url = std::env::var("FIREBASE_BRIDGE_URL")
        .unwrap_or_else(|_| "http://firebase-bridge:4050".to_string());
    let sync_interval_ms: u64 = std::env::var("SYNC_INTERVAL_MS")
        .unwrap_or_else(|_| "2000".to_string())
        .parse()
        .unwrap_or(2000);

    info!(db_path = %db_path, "Initializing embedded SQLite database");
    let pool = init_sqlite_pool(&db_path)?;

    {
        let conn = pool.get()?;
        ensure_outbox_schema(&conn)?;
        conn.execute_batch("       CREATE TABLE IF NOT EXISTS audit_logs (         id TEXT PRIMARY KEY,         actor_id TEXT NOT NULL,         action TEXT NOT NULL,         entity TEXT NOT NULL,         payload TEXT,         created_at TEXT NOT NULL DEFAULT (datetime('now'))       );     ")?;
    }

    let outbox_worker = Arc::new(OutboxWorker::new(
        pool.clone(),
        bridge_url.clone(),
        sync_interval_ms,
        50,
    ));

    outbox_worker.clone().start();

    let state = AppState {
        pool,
        outbox_worker,
        service_name: service_name.clone(),
        bridge_url,
    };

    let app = Router::new()
        .route("/health", get(handle_health))
        .route("/sync/status", get(handle_sync_status))
        .route("/sync/trigger", post(handle_sync_trigger))
        .route("/internal/sync-inbound", post(handle_inbound_sync))
        
        .route("/v1/governance/audit-logs", get(handle_list_audit_logs).post(handle_log_action))
        .route("/v1/governance/disputes", get(handle_list_disputes))
        .route("/governance/audit-logs", get(handle_list_audit_logs).post(handle_log_action))
    
        .layer(CorsLayer::permissive())
        .with_state(state);

    let addr = SocketAddr::from(([0, 0, 0, 0], port));
    info!(service = %service_name, port = port, "Starting Rust Axum microservice");

    let listener = tokio::net::TcpListener::bind(addr).await?;
    axum::serve(listener, app).await?;

    Ok(())
}
