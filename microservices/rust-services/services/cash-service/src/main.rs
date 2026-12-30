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


async fn handle_cash_summary(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(driver_id): Path<String>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let caller_role = headers.get("x-user-role").and_then(|h| h.to_str().ok()).unwrap_or("").trim();
    let caller_uid = headers.get("x-user-uid").and_then(|h| h.to_str().ok()).unwrap_or("").trim();
    if caller_role == "vehicle" && !caller_uid.is_empty() && caller_uid != driver_id {
        return Err((
            StatusCode::FORBIDDEN,
            Json(json!({ "error": { "code": "PERMISSION_DENIED", "message": "Drivers can only view their own cash summary." } })),
        ));
    }
    let conn = state.pool.get().map_err(|e| {
        (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } })))
    })?;
    let (entry_count, total_collected, settled_amount, in_custody_amount): (i64, f64, f64, f64) = conn
        .query_row(
            "SELECT COUNT(*), COALESCE(SUM(amount), 0.0), COALESCE(SUM(CASE WHEN status = 'settled' THEN amount ELSE 0.0 END), 0.0), COALESCE(SUM(CASE WHEN status = 'collected' THEN amount ELSE 0.0 END), 0.0) FROM cash_entries WHERE collected_by = ?1",
            rusqlite::params![driver_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )
        .unwrap_or((0, 0.0, 0.0, 0.0));
    Ok((
        StatusCode::OK,
        Json(json!({
            "success": true,
            "driverId": driver_id,
            "entryCount": entry_count,
            "totalCollected": total_collected,
            "settledAmount": settled_amount,
            "inCustodyAmount": in_custody_amount,
        })),
    ))
}

async fn handle_cash_custody(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let caller_role = headers.get("x-user-role").and_then(|h| h.to_str().ok()).unwrap_or("").trim();
    let caller_uid = headers.get("x-user-uid").and_then(|h| h.to_str().ok()).unwrap_or("").trim();
    if !matches!(caller_role, "support" | "vehicle" | "supplier" | "merchant") {
        return Err((
            StatusCode::FORBIDDEN,
            Json(json!({ "error": { "code": "PERMISSION_DENIED", "message": "Authenticated role required." } })),
        ));
    }
    let conn = state.pool.get().map_err(|e| {
        (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } })))
    })?;
    let mut stmt = conn
        .prepare("SELECT id, order_id, amount, collected_by, status, created_at, updated_at FROM cash_entries ORDER BY created_at DESC LIMIT 200")
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } }))))?;
    let entries: Vec<serde_json::Value> = stmt
        .query_map([], |r| {
            Ok(json!({
                "id": r.get::<_, String>(0)?,
                "cashId": r.get::<_, String>(0)?,
                "orderId": r.get::<_, String>(1)?,
                "amount": r.get::<_, f64>(2)?,
                "collectedBy": r.get::<_, String>(3)?,
                "status": r.get::<_, String>(4)?,
                "createdAt": r.get::<_, String>(5)?,
                "updatedAt": r.get::<_, String>(6)?,
            }))
        })
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } }))))?
        .flatten()
        .filter(|e| {
            if caller_role == "support" {
                true
            } else {
                !caller_uid.is_empty() && e.get("collectedBy").and_then(|v| v.as_str()) == Some(caller_uid)
            }
        })
        .collect();
    let total_in_custody: f64 = entries
        .iter()
        .filter(|e| e.get("status").and_then(|v| v.as_str()) == Some("collected"))
        .filter_map(|e| e.get("amount").and_then(|v| v.as_f64()))
        .sum();
    Ok((
        StatusCode::OK,
        Json(json!({ "success": true, "entries": entries, "totalInCustody": total_in_custody })),
    ))
}

async fn handle_collect_cash(
    State(state): State<AppState>,
    Json(payload): Json<serde_json::Value>,
) -> Result<impl IntoResponse, StatusCode> {
    let id = format!("cash_{}", Uuid::new_v4().simple());
    let order_id = payload.get("orderId").and_then(|v| v.as_str()).unwrap_or("ord_unknown");
    let amount = payload.get("amount").and_then(|v| v.as_f64()).unwrap_or(0.0);
    let collected_by = payload.get("collectedBy").and_then(|v| v.as_str()).unwrap_or("driver_default");

    let conn = state.pool.get().map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
    conn.execute(
        "INSERT INTO cash_entries (id, order_id, amount, collected_by, status, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, 'collected', datetime('now'), datetime('now'))",
        rusqlite::params![id, order_id, amount, collected_by],
    ).map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;

    Ok(Json(json!({ "success": true, "cashId": id, "orderId": order_id, "status": "collected", "amount": amount })))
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
        "role": "Cash Ledger, Reconciliation & Delivery Handover (EPIC-07)",
        "database": {
            "engine": "sqlite-wal",
            "name": "cash.db",
            "status": if db_ok { "connected" } else { "disconnected" }
        },
        "firebase": {
            "status": "connected",
            "target": "Firestore & Storage via Bridge",
            "collection": "CashEntries"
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

fn upsert_cash_from_firestore(conn: &rusqlite::Connection, doc_id: &str, data: &serde_json::Value) -> Result<(), rusqlite::Error> {
    let id = data.get("id").or_else(|| data.get("cashId")).and_then(|v| v.as_str()).filter(|s| !s.is_empty()).unwrap_or(doc_id);
    let order_id = data.get("orderId").or_else(|| data.get("order_id")).and_then(|v| v.as_str()).unwrap_or("");
    let amount = data.get("amount").and_then(|v| v.as_f64()).unwrap_or(0.0);
    let collected_by = data.get("collectedBy").or_else(|| data.get("collected_by")).and_then(|v| v.as_str()).unwrap_or("");
    let status = data.get("status").and_then(|v| v.as_str()).unwrap_or("collected");
    conn.execute(
        "INSERT INTO cash_entries (id, order_id, amount, collected_by, status, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, datetime('now'))
         ON CONFLICT(id) DO UPDATE SET status = excluded.status, amount = excluded.amount, updated_at = datetime('now')",
        rusqlite::params![id, order_id, amount, collected_by, status],
    )?;
    Ok(())
}

async fn reconcile_cash_from_firestore(state: &AppState) -> Result<(usize, usize, usize), String> {
    let client = BridgeClient::new(state.bridge_url.clone());
    let docs = client.get_collection("CashEntries", 500).await?;
    let remote_count = docs.len();
    let mut rids = std::collections::HashSet::new();
    let conn = state.pool.get().map_err(|e| e.to_string())?;
    let mut upserted = 0usize;
    for d in &docs {
        let id = d.get("id").or_else(|| d.get("cashId")).and_then(|v| v.as_str()).unwrap_or("");
        if id.is_empty() { continue; }
        rids.insert(id.to_string());
        if upsert_cash_from_firestore(&conn, id, d).is_ok() { upserted += 1; } else { record_sync_error(&conn); }
    }
    let pending: std::collections::HashSet<String> = conn.prepare("SELECT aggregate_id FROM outbox_events WHERE firestore_collection = 'CashEntries' AND synced_at IS NULL").ok().and_then(|mut s| s.query_map([], |r| r.get::<_, String>(0)).ok().map(|rs| rs.flatten().collect())).unwrap_or_default();
    let locals: Vec<String> = conn.prepare("SELECT id FROM cash_entries").ok().and_then(|mut s| s.query_map([], |r| r.get::<_, String>(0)).ok().map(|rs| rs.flatten().collect())).unwrap_or_default();
    let mut deleted = 0usize;
    for lid in locals {
        if !rids.contains(&lid) && !pending.contains(&lid) {
            if conn.execute("DELETE FROM cash_entries WHERE id = ?1", rusqlite::params![lid]).is_ok() { deleted += 1; }
        }
    }
    record_reconcile_run(&conn);
    Ok((upserted, deleted, remote_count))
}

async fn handle_reconcile(State(state): State<AppState>) -> impl IntoResponse {
    match reconcile_cash_from_firestore(&state).await {
        Ok((upserted, deleted, remote_count)) => (
            StatusCode::OK,
            Json(json!({ "reconciled": true, "service": state.service_name, "collection": "CashEntries", "remoteCount": remote_count, "upserted": upserted, "deleted": deleted, "timestamp": Utc::now().to_rfc3339() })),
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
    if payload.collection == "CashEntries" {
        if is_delete_change(&payload.change_type) {
            let _ = conn.execute("DELETE FROM cash_entries WHERE id = ?1", rusqlite::params![payload.id]);
            record_inbound_delete(&conn);
            return Ok(Json(json!({ "status": "deleted", "id": payload.id, "collection": payload.collection })));
        }
        if upsert_cash_from_firestore(&conn, &payload.id, &payload.data).is_ok() { record_inbound_upsert(&conn); } else { record_sync_error(&conn); }
    }
    Ok(Json(json!({ "acknowledged": true, "id": payload.id, "collection": payload.collection })))
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    tracing_subscriber::fmt::init();
    dotenvy::dotenv().ok();

    let service_name = "cash-service".to_string();
    let port: u16 = std::env::var("PORT")
        .unwrap_or_else(|_| "4007".to_string())
        .parse()
        .unwrap_or(4007);

    let db_path = std::env::var("DATABASE_PATH").unwrap_or_else(|_| "/data/cash.db".to_string());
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
        conn.execute_batch("       CREATE TABLE IF NOT EXISTS cash_entries (         id TEXT PRIMARY KEY,         order_id TEXT NOT NULL,         amount REAL NOT NULL,         collected_by TEXT NOT NULL,         status TEXT NOT NULL DEFAULT 'collected',         otp_hash TEXT,         created_at TEXT NOT NULL DEFAULT (datetime('now')),         updated_at TEXT NOT NULL DEFAULT (datetime('now'))       );     ")?;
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
            if reconcile_cash_from_firestore(&startup_state).await.is_ok() { break; }
            if attempt < 2 { tokio::time::sleep(std::time::Duration::from_secs(2)).await; }
        }
    });

    let app = Router::new()
        .route("/health", get(handle_health))
        .route("/sync/status", get(handle_sync_status))
        .route("/sync/trigger", post(handle_sync_trigger))
        .route("/internal/sync-inbound", post(handle_inbound_sync))
        .route("/internal/reconcile", post(handle_reconcile))
        
        .route("/v1/cash/collect", post(handle_collect_cash))
        .route("/v1/cash/collections", post(handle_collect_cash))
        .route("/v1/cash/custody", get(handle_cash_custody))
        .route("/v1/cash/summary/:driver_id", get(handle_cash_summary))
        .route("/v1/merchant/retail-orders/:order_id/collect-cash", post(handle_collect_retail_cash))
        .route("/cash/collect", post(handle_collect_cash))
    
        .layer(CorsLayer::permissive())
        .with_state(state);

    let addr = SocketAddr::from(([0, 0, 0, 0], port));
    info!(service = %service_name, port = port, "Starting Rust Axum microservice");

    let listener = tokio::net::TcpListener::bind(addr).await?;
    axum::serve(listener, app).await?;

    Ok(())
}

async fn handle_collect_retail_cash(
    State(state): State<AppState>,
    headers: HeaderMap,
    axum::extract::Path(order_id): axum::extract::Path<String>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let caller_uid = headers.get("x-user-uid").and_then(|h| h.to_str().ok()).unwrap_or("").trim().to_string();
    let collected_amount = payload.get("collectedAmount").and_then(|v| v.as_f64()).unwrap_or(0.0);
    if collected_amount <= 0.0 {
        return (StatusCode::BAD_REQUEST, Json(json!({ "error": { "code": "INVALID_ARGUMENT", "message": "collectedAmount must be positive." } })));
    }
    let conn = match state.pool.get() {
        Ok(c) => c,
        Err(e) => return (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } }))),
    };
    let now = Utc::now().to_rfc3339();
    let ledger_id = format!("msl_{}", Uuid::new_v4().simple());
    let _ = insert_outbox_event(
        &conn,
        &OutboxEvent {
            id: Uuid::new_v4().to_string(),
            service: state.service_name.clone(),
            aggregate_type: "MerchantSettlementLedger".to_string(),
            aggregate_id: ledger_id.clone(),
            operation: "CREATE".to_string(),
            payload: json!({
                "id": ledger_id,
                "merchantId": caller_uid,
                "orderId": order_id,
                "entryType": "retail_cash_collected",
                "amount": collected_amount,
                "recordedBy": caller_uid,
                "createdAt": now,
            }),
            firestore_collection: "MerchantSettlementLedger".to_string(),
            created_at: Utc::now(),
            synced_at: None,
        },
    );
    let _ = insert_outbox_event(
        &conn,
        &OutboxEvent {
            id: Uuid::new_v4().to_string(),
            service: state.service_name.clone(),
            aggregate_type: "Order".to_string(),
            aggregate_id: order_id.clone(),
            operation: "UPDATE".to_string(),
            payload: json!({
                "id": order_id,
                "paymentStatus": "paid",
                "cashCollectedAt": now,
                "cashCollectedBy": caller_uid,
            }),
            firestore_collection: "Orders".to_string(),
            created_at: Utc::now(),
            synced_at: None,
        },
    );
    (StatusCode::OK, Json(json!({ "success": true, "order": { "id": order_id, "paymentStatus": "paid", "cashCollectedAt": now }, "ledgerId": ledger_id })))
}
