use axum::{
    extract::{Path, State},
    http::{HeaderMap, StatusCode},
    response::IntoResponse,
    routing::{get, post},
    Json, Router,
};
use chrono::Utc;
use logikchain_common::{
    build_sync_status_json, ensure_outbox_schema, ensure_sync_meta_schema, init_sqlite_pool,
    insert_outbox_event, is_delete_change, record_inbound_delete, record_inbound_upsert,
    record_reconcile_run, record_sync_error, trigger_response_json, BridgeClient, DbPool,
    InboundSyncPayload, OutboxEvent, OutboxWorker, SyncCapabilities,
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


async fn handle_lock_escrow(
    State(state): State<AppState>,
    Json(payload): Json<serde_json::Value>,
) -> Result<impl IntoResponse, StatusCode> {
    let id = format!("pay_{}", Uuid::new_v4().simple());
    let order_id = payload.get("orderId").and_then(|v| v.as_str()).unwrap_or("ord_unknown");
    let amount = payload.get("amount").and_then(|v| v.as_f64()).unwrap_or(0.0);

    let conn = state.pool.get().map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
    conn.execute(
        "INSERT INTO payments (id, order_id, amount, status, method, escrow_status, created_at, updated_at)
         VALUES (?1, ?2, ?3, 'escrow_locked', 'upi', 'locked', datetime('now'), datetime('now'))",
        rusqlite::params![id, order_id, amount],
    ).map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;

    let outbox = OutboxEvent {
        id: Uuid::new_v4().to_string(),
        service: state.service_name.clone(),
        aggregate_type: "Payment".to_string(),
        aggregate_id: id.clone(),
        operation: "INSERT".to_string(),
        payload: json!({ "paymentId": id, "orderId": order_id, "amount": amount, "escrowStatus": "locked" }),
        firestore_collection: "Payments".to_string(),
        created_at: Utc::now(),
        synced_at: None,
    };
    let _ = insert_outbox_event(&conn, &outbox);

    Ok(Json(json!({ "success": true, "paymentId": id, "escrowStatus": "locked", "amount": amount })))
}

async fn handle_release_escrow(
    State(state): State<AppState>,
    Json(payload): Json<serde_json::Value>,
) -> Result<impl IntoResponse, StatusCode> {
    let order_id = payload.get("orderId").and_then(|v| v.as_str()).unwrap_or("ord_unknown");
    let conn = state.pool.get().map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
    conn.execute(
        "UPDATE payments SET escrow_status = 'released', status = 'settled', updated_at = datetime('now') WHERE order_id = ?1",
        rusqlite::params![order_id],
    ).map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;

    Ok(Json(json!({ "success": true, "orderId": order_id, "escrowStatus": "released" })))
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
        "role": "Payments, Escrow Locking & UPI Integrations (EPIC-05)",
        "database": {
            "engine": "sqlite-wal",
            "name": "payments.db",
            "status": if db_ok { "connected" } else { "disconnected" }
        },
        "firebase": {
            "status": "connected",
            "target": "Firestore & Storage via Bridge",
            "collection": "Payments"
        },
        "sync": build_sync_status_json(&state.pool, SyncCapabilities::FULL_V2, true),
        "timestamp": Utc::now().to_rfc3339()
    }))
}

async fn handle_sync_status(State(state): State<AppState>) -> impl IntoResponse {
    let mut payload = build_sync_status_json(&state.pool, SyncCapabilities::FULL_V2, true);
    if let Some(obj) = payload.as_object_mut() {
        obj.insert("service".to_string(), json!(state.service_name));
        obj.insert("timestamp".to_string(), json!(Utc::now().to_rfc3339()));
    }
    Json(payload)
}

async fn handle_sync_trigger(State(state): State<AppState>) -> impl IntoResponse {
    match state.outbox_worker.flush_batch().await {
        Ok(count) => (StatusCode::OK, Json(trigger_response_json(count))),
        Err(e) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "triggered": false, "error": e.to_string() })),
        ),
    }
}

fn upsert_payment_from_firestore(conn: &rusqlite::Connection, doc_id: &str, data: &serde_json::Value) -> Result<(), rusqlite::Error> {
    let id = data.get("id").or_else(|| data.get("paymentId")).and_then(|v| v.as_str()).filter(|s| !s.is_empty()).unwrap_or(doc_id);
    let order_id = data.get("orderId").or_else(|| data.get("order_id")).and_then(|v| v.as_str()).unwrap_or("");
    let amount = data.get("amount").and_then(|v| v.as_f64()).unwrap_or(0.0);
    let status = data.get("status").and_then(|v| v.as_str()).unwrap_or("escrow_locked");
    let method = data.get("method").and_then(|v| v.as_str()).unwrap_or("upi");
    let escrow = data.get("escrowStatus").or_else(|| data.get("escrow_status")).and_then(|v| v.as_str()).unwrap_or("locked");
    conn.execute(
        "INSERT INTO payments (id, order_id, amount, status, method, escrow_status, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, datetime('now'))
         ON CONFLICT(id) DO UPDATE SET status = excluded.status, amount = excluded.amount, escrow_status = excluded.escrow_status, updated_at = datetime('now')",
        rusqlite::params![id, order_id, amount, status, method, escrow],
    )?;
    Ok(())
}

async fn reconcile_payments_from_firestore(state: &AppState) -> Result<(usize, usize, usize), String> {
    let client = BridgeClient::new(state.bridge_url.clone());
    let docs = client.get_collection("Payments", 500).await?;
    let remote_count = docs.len();
    let mut rids = std::collections::HashSet::new();
    let conn = state.pool.get().map_err(|e| e.to_string())?;
    let mut upserted = 0usize;
    for d in &docs {
        let id = d.get("id").or_else(|| d.get("paymentId")).and_then(|v| v.as_str()).unwrap_or("");
        if id.is_empty() { continue; }
        rids.insert(id.to_string());
        if upsert_payment_from_firestore(&conn, id, d).is_ok() { upserted += 1; } else { record_sync_error(&conn); }
    }
    let pending: std::collections::HashSet<String> = conn.prepare("SELECT aggregate_id FROM outbox_events WHERE firestore_collection = 'Payments' AND synced_at IS NULL").ok().and_then(|mut s| s.query_map([], |r| r.get::<_, String>(0)).ok().map(|rs| rs.flatten().collect())).unwrap_or_default();
    let locals: Vec<String> = conn.prepare("SELECT id FROM payments").ok().and_then(|mut s| s.query_map([], |r| r.get::<_, String>(0)).ok().map(|rs| rs.flatten().collect())).unwrap_or_default();
    let mut deleted = 0usize;
    for lid in locals {
        if !rids.contains(&lid) && !pending.contains(&lid) {
            if conn.execute("DELETE FROM payments WHERE id = ?1", rusqlite::params![lid]).is_ok() { deleted += 1; }
        }
    }
    record_reconcile_run(&conn);
    Ok((upserted, deleted, remote_count))
}

async fn handle_reconcile(State(state): State<AppState>) -> impl IntoResponse {
    match reconcile_payments_from_firestore(&state).await {
        Ok((upserted, deleted, remote_count)) => (
            StatusCode::OK,
            Json(json!({ "reconciled": true, "service": state.service_name, "collection": "Payments", "remoteCount": remote_count, "upserted": upserted, "deleted": deleted, "timestamp": Utc::now().to_rfc3339() })),
        ),
        Err(e) => {
            if let Ok(conn) = state.pool.get() { record_sync_error(&conn); }
            (StatusCode::BAD_GATEWAY, Json(json!({ "reconciled": false, "error": e })))
        }
    }
}

async fn handle_inbound_sync(
    State(state): State<AppState>,
    Json(payload): Json<InboundSyncPayload>,
) -> Result<impl IntoResponse, StatusCode> {
    info!(doc_id = %payload.id, collection = %payload.collection, change_type = %payload.change_type, "Sync v2 inbound event");
    let conn = state.pool.get().map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
    if payload.collection == "Payments" {
        if is_delete_change(&payload.change_type) {
            let _ = conn.execute("DELETE FROM payments WHERE id = ?1", rusqlite::params![payload.id]);
            record_inbound_delete(&conn);
            return Ok(Json(json!({ "status": "deleted", "id": payload.id, "collection": payload.collection })));
        }
        if upsert_payment_from_firestore(&conn, &payload.id, &payload.data).is_ok() { record_inbound_upsert(&conn); } else { record_sync_error(&conn); }
    }
    Ok(Json(json!({ "acknowledged": true, "id": payload.id, "collection": payload.collection })))
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    tracing_subscriber::fmt::init();
    dotenvy::dotenv().ok();

    let service_name = "payments-service".to_string();
    let port: u16 = std::env::var("PORT")
        .unwrap_or_else(|_| "4005".to_string())
        .parse()
        .unwrap_or(4005);

    let db_path = std::env::var("DATABASE_PATH").unwrap_or_else(|_| "/data/payments.db".to_string());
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
        ensure_sync_meta_schema(&conn)?;
        conn.execute_batch("       CREATE TABLE IF NOT EXISTS payments (         id TEXT PRIMARY KEY,         order_id TEXT NOT NULL,         amount REAL NOT NULL,         status TEXT NOT NULL DEFAULT 'escrow_locked',         method TEXT NOT NULL DEFAULT 'upi',         escrow_status TEXT NOT NULL DEFAULT 'locked',         created_at TEXT NOT NULL DEFAULT (datetime('now')),         updated_at TEXT NOT NULL DEFAULT (datetime('now'))       );     ")?;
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

    let startup_state = state.clone();
    tokio::spawn(async move {
        for attempt in 0..3 {
            if reconcile_payments_from_firestore(&startup_state).await.is_ok() { break; }
            if attempt < 2 { tokio::time::sleep(std::time::Duration::from_secs(2)).await; }
        }
    });

    let app = Router::new()
        .route("/health", get(handle_health))
        .route("/sync/status", get(handle_sync_status))
        .route("/sync/trigger", post(handle_sync_trigger))
        .route("/internal/sync-inbound", post(handle_inbound_sync))
        .route("/internal/reconcile", post(handle_reconcile))
        
        .route("/v1/payments/escrow/lock", post(handle_lock_escrow))
        .route("/v1/payments/escrow/release", post(handle_release_escrow))
        .route("/payments/escrow/lock", post(handle_lock_escrow))
        .route("/payments/escrow/release", post(handle_release_escrow))
    
        .layer(CorsLayer::permissive())
        .with_state(state);

    let addr = SocketAddr::from(([0, 0, 0, 0], port));
    info!(service = %service_name, port = port, "Starting Rust Axum microservice");

    let listener = tokio::net::TcpListener::bind(addr).await?;
    axum::serve(listener, app).await?;

    Ok(())
}
