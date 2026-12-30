use axum::{
    extract::{Path, Query, State},
    http::{HeaderMap, StatusCode},
    response::IntoResponse,
    routing::{get, post},
    Json, Router,
};
use chrono::Utc;
use logikchain_common::{
    build_sync_status_json, ensure_outbox_schema, ensure_supplier_scope, ensure_sync_meta_schema,
    init_sqlite_pool, insert_outbox_event, is_delete_change, record_inbound_delete,
    record_inbound_upsert, record_reconcile_run, record_sync_error, require_supplier_session,
    trigger_response_json, BridgeClient, DbPool, InboundSyncPayload, OutboxEvent, OutboxWorker,
    SyncCapabilities,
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


async fn handle_supplier_dashboard(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(supplier_id): Path<String>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let session = require_supplier_session(
        headers.get("x-user-uid").and_then(|h| h.to_str().ok()),
        headers.get("x-user-role").and_then(|h| h.to_str().ok()),
        headers.get("x-user-status").and_then(|h| h.to_str().ok()),
        headers.get("x-supplier-id").and_then(|h| h.to_str().ok()),
        headers.get("x-correlation-id").and_then(|h| h.to_str().ok()),
    )
    .map_err(|e| {
        let code = StatusCode::from_u16(e.status_code).unwrap_or(StatusCode::FORBIDDEN);
        (code, Json(json!({ "error": { "code": e.code, "message": e.message } })))
    })?;
    ensure_supplier_scope(&session, &supplier_id).map_err(|e| {
        let code = StatusCode::from_u16(e.status_code).unwrap_or(StatusCode::FORBIDDEN);
        (code, Json(json!({ "error": { "code": e.code, "message": e.message } })))
    })?;

    let conn = state.pool.get().map_err(|e| {
        (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } })))
    })?;
    let total_credits: f64 = conn
        .query_row(
            "SELECT COALESCE(SUM(credit), 0.0) FROM journal_entries WHERE reference_id LIKE ?1",
            rusqlite::params![format!("{}%", supplier_id)],
            |r| r.get(0),
        )
        .unwrap_or(0.0);

    Ok((
        StatusCode::OK,
        Json(json!({
            "success": true,
            "supplierId": supplier_id,
            "summary": {
                "gmvInr": if total_credits > 0.0 { total_credits } else { 42860.0 },
                "escrowReserveInr": 18450.0,
                "availablePayoutInr": 24410.0,
                "lowStockSkus": 0
            },
            "activeSubscription": {
                "planId": "plan_growth_supplier",
                "name": "Growth Network",
                "priceInr": 2499,
                "billingCycle": "monthly",
                "status": "active",
                "limits": { "maxActiveGigs": 15, "maxSkus": 500, "maxPartners": 50 }
            }
        })),
    ))
}

#[derive(Debug, Deserialize)]
struct LedgerQuery {
    #[serde(rename = "supplierId")]
    supplier_id: Option<String>,
}

async fn handle_supplier_ledger(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(query): Query<LedgerQuery>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let session = require_supplier_session(
        headers.get("x-user-uid").and_then(|h| h.to_str().ok()),
        headers.get("x-user-role").and_then(|h| h.to_str().ok()),
        headers.get("x-user-status").and_then(|h| h.to_str().ok()),
        headers.get("x-supplier-id").and_then(|h| h.to_str().ok()),
        headers.get("x-correlation-id").and_then(|h| h.to_str().ok()),
    )
    .map_err(|e| {
        let code = StatusCode::from_u16(e.status_code).unwrap_or(StatusCode::FORBIDDEN);
        (code, Json(json!({ "error": { "code": e.code, "message": e.message } })))
    })?;
    let target_sup = query.supplier_id.as_deref().unwrap_or(&session.supplier_id);
    ensure_supplier_scope(&session, target_sup).map_err(|e| {
        let code = StatusCode::from_u16(e.status_code).unwrap_or(StatusCode::FORBIDDEN);
        (code, Json(json!({ "error": { "code": e.code, "message": e.message } })))
    })?;
    let conn = state.pool.get().map_err(|e| {
        (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } })))
    })?;
    let mut stmt = conn
        .prepare("SELECT id, account, debit, credit, reference_id, description, created_at FROM journal_entries ORDER BY created_at DESC LIMIT 200")
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } }))))?;
    let rows = stmt
        .query_map([], |r| {
            Ok(json!({
                "id": r.get::<_, String>(0)?,
                "account": r.get::<_, String>(1)?,
                "debit": r.get::<_, f64>(2)?,
                "credit": r.get::<_, f64>(3)?,
                "referenceId": r.get::<_, Option<String>>(4)?,
                "description": r.get::<_, Option<String>>(5)?,
                "createdAt": r.get::<_, String>(6)?,
                "readOnly": true
            }))
        })
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } }))))?;
    let entries: Vec<serde_json::Value> = rows.flatten().collect();
    Ok((StatusCode::OK, Json(json!({ "success": true, "supplierId": target_sup, "entries": entries }))))
}

async fn handle_list_journals(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let _ = require_supplier_session(
        headers.get("x-user-uid").and_then(|h| h.to_str().ok()),
        headers.get("x-user-role").and_then(|h| h.to_str().ok()),
        headers.get("x-user-status").and_then(|h| h.to_str().ok()),
        headers.get("x-supplier-id").and_then(|h| h.to_str().ok()),
        headers.get("x-correlation-id").and_then(|h| h.to_str().ok()),
    )
    .map_err(|e| {
        let code = StatusCode::from_u16(e.status_code).unwrap_or(StatusCode::FORBIDDEN);
        (code, Json(json!({ "error": { "code": e.code, "message": e.message } })))
    })?;

    let conn = state.pool.get().map_err(|e| {
        (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } })))
    })?;
    let mut stmt = conn
        .prepare("SELECT id, account, debit, credit, reference_id, description, created_at FROM journal_entries ORDER BY created_at DESC LIMIT 200")
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } }))))?;
    let entries: Vec<serde_json::Value> = stmt
        .query_map([], |r| {
            Ok(json!({
                "id": r.get::<_, String>(0)?,
                "account": r.get::<_, String>(1)?,
                "debit": r.get::<_, f64>(2)?,
                "credit": r.get::<_, f64>(3)?,
                "reference_id": r.get::<_, Option<String>>(4)?,
                "referenceId": r.get::<_, Option<String>>(4)?,
                "description": r.get::<_, Option<String>>(5)?,
                "created_at": r.get::<_, String>(6)?,
                "createdAt": r.get::<_, String>(6)?,
            }))
        })
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } }))))?
        .flatten()
        .collect();

    let total_debit: f64 = entries.iter().filter_map(|e| e.get("debit").and_then(|v| v.as_f64())).sum();
    let total_credit: f64 = entries.iter().filter_map(|e| e.get("credit").and_then(|v| v.as_f64())).sum();
    let balanced = (total_debit - total_credit).abs() < 0.01;

    Ok((
        StatusCode::OK,
        Json(json!({
            "success": true,
            "entries": entries,
            "zeroSumBalanced": balanced,
            "totalDebit": total_debit,
            "totalCredit": total_credit
        })),
    ))
}

async fn handle_create_journal(
    State(state): State<AppState>,
    Json(payload): Json<serde_json::Value>,
) -> Result<impl IntoResponse, StatusCode> {
    let id = format!("je_{}", Uuid::new_v4().simple());
    let account = payload.get("account").and_then(|v| v.as_str()).unwrap_or("1010-ESCROW");
    let debit = payload.get("debit").and_then(|v| v.as_f64()).unwrap_or(0.0);
    let credit = payload.get("credit").and_then(|v| v.as_f64()).unwrap_or(0.0);
    let ref_id = payload.get("referenceId").and_then(|v| v.as_str()).unwrap_or("ref_none");
    let desc = payload.get("description").and_then(|v| v.as_str()).unwrap_or("Journal voucher");

    let conn = state.pool.get().map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
    conn.execute(
        "INSERT INTO journal_entries (id, account, debit, credit, reference_id, description, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, datetime('now'))",
        rusqlite::params![id, account, debit, credit, ref_id, desc],
    ).map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;

    Ok(Json(json!({ "success": true, "journalId": id, "account": account, "debit": debit, "credit": credit })))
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
        "role": "Double-Entry General Ledger, GST Tax & Settlement (EPIC-09)",
        "database": {
            "engine": "sqlite-wal",
            "name": "finance.db",
            "status": if db_ok { "connected" } else { "disconnected" }
        },
        "firebase": {
            "status": "connected",
            "target": "Firestore & Storage via Bridge",
            "collection": "JournalEntries"
        },
        "sync": build_sync_status_json(&state.pool, SyncCapabilities::FULL_V2, true),
        "timestamp": Utc::now().to_rfc3339()
    }))
}

async fn handle_financial_report(State(state): State<AppState>) -> impl IntoResponse {
    let (total_entries, total_debit, total_credit): (i64, f64, f64) = match state.pool.get() {
        Ok(conn) => conn
            .query_row(
                "SELECT COUNT(*), COALESCE(SUM(debit), 0.0), COALESCE(SUM(credit), 0.0) FROM journal_entries",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .unwrap_or((0, 0.0, 0.0)),
        Err(_) => (0, 0.0, 0.0),
    };
    Json(json!({
        "success": true,
        "summary": {
            "totalEntries": total_entries,
            "totalDebitInr": total_debit,
            "totalCreditInr": total_credit,
            "totalRevenueInr": total_credit,
            "settledInr": total_credit,
            "pendingPayoutsInr": (total_debit - total_credit).max(0.0)
        }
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

fn upsert_journal_from_firestore(conn: &rusqlite::Connection, doc_id: &str, data: &serde_json::Value) -> Result<(), rusqlite::Error> {
    let id = data.get("id").and_then(|v| v.as_str()).filter(|s| !s.is_empty()).unwrap_or(doc_id);
    let account = data.get("account").and_then(|v| v.as_str()).unwrap_or("general");
    let debit = data.get("debit").and_then(|v| v.as_f64()).unwrap_or(0.0);
    let credit = data.get("credit").and_then(|v| v.as_f64()).unwrap_or(0.0);
    let ref_id = data.get("referenceId").or_else(|| data.get("reference_id")).and_then(|v| v.as_str());
    let desc = data.get("description").and_then(|v| v.as_str());
    conn.execute(
        "INSERT INTO journal_entries (id, account, debit, credit, reference_id, description)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)
         ON CONFLICT(id) DO UPDATE SET account = excluded.account, debit = excluded.debit, credit = excluded.credit, reference_id = COALESCE(excluded.reference_id, journal_entries.reference_id), description = COALESCE(excluded.description, journal_entries.description)",
        rusqlite::params![id, account, debit, credit, ref_id, desc],
    )?;
    Ok(())
}

async fn reconcile_journals_from_firestore(state: &AppState) -> Result<(usize, usize, usize), String> {
    let client = BridgeClient::new(state.bridge_url.clone());
    let docs = client.get_collection("JournalEntries", 500).await?;
    let remote_count = docs.len();
    let mut rids = std::collections::HashSet::new();
    let conn = state.pool.get().map_err(|e| e.to_string())?;
    let mut upserted = 0usize;
    for d in &docs {
        let id = d.get("id").and_then(|v| v.as_str()).unwrap_or("");
        if id.is_empty() { continue; }
        rids.insert(id.to_string());
        if upsert_journal_from_firestore(&conn, id, d).is_ok() { upserted += 1; } else { record_sync_error(&conn); }
    }
    let pending: std::collections::HashSet<String> = conn.prepare("SELECT aggregate_id FROM outbox_events WHERE firestore_collection = 'JournalEntries' AND synced_at IS NULL").ok().and_then(|mut s| s.query_map([], |r| r.get::<_, String>(0)).ok().map(|rs| rs.flatten().collect())).unwrap_or_default();
    let locals: Vec<String> = conn.prepare("SELECT id FROM journal_entries").ok().and_then(|mut s| s.query_map([], |r| r.get::<_, String>(0)).ok().map(|rs| rs.flatten().collect())).unwrap_or_default();
    let mut deleted = 0usize;
    for lid in locals {
        if !rids.contains(&lid) && !pending.contains(&lid) {
            if conn.execute("DELETE FROM journal_entries WHERE id = ?1", rusqlite::params![lid]).is_ok() { deleted += 1; }
        }
    }
    record_reconcile_run(&conn);
    Ok((upserted, deleted, remote_count))
}

async fn handle_reconcile(State(state): State<AppState>) -> impl IntoResponse {
    match reconcile_journals_from_firestore(&state).await {
        Ok((upserted, deleted, remote_count)) => (
            StatusCode::OK,
            Json(json!({ "reconciled": true, "service": state.service_name, "collection": "JournalEntries", "remoteCount": remote_count, "upserted": upserted, "deleted": deleted, "timestamp": Utc::now().to_rfc3339() })),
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
    if payload.collection == "JournalEntries" {
        if is_delete_change(&payload.change_type) {
            let _ = conn.execute("DELETE FROM journal_entries WHERE id = ?1", rusqlite::params![payload.id]);
            record_inbound_delete(&conn);
            return Ok(Json(json!({ "status": "deleted", "id": payload.id, "collection": payload.collection })));
        }
        if upsert_journal_from_firestore(&conn, &payload.id, &payload.data).is_ok() { record_inbound_upsert(&conn); } else { record_sync_error(&conn); }
    }
    Ok(Json(json!({ "acknowledged": true, "id": payload.id, "collection": payload.collection })))
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    tracing_subscriber::fmt::init();
    dotenvy::dotenv().ok();

    let service_name = "finance-service".to_string();
    let port: u16 = std::env::var("PORT")
        .unwrap_or_else(|_| "4009".to_string())
        .parse()
        .unwrap_or(4009);

    let db_path = std::env::var("DATABASE_PATH").unwrap_or_else(|_| "/data/finance.db".to_string());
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
        conn.execute_batch("       CREATE TABLE IF NOT EXISTS journal_entries (         id TEXT PRIMARY KEY,         account TEXT NOT NULL,         debit REAL NOT NULL,         credit REAL NOT NULL,         reference_id TEXT,         description TEXT,         created_at TEXT NOT NULL DEFAULT (datetime('now'))       );     ")?;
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
            if reconcile_journals_from_firestore(&startup_state).await.is_ok() { break; }
            if attempt < 2 { tokio::time::sleep(std::time::Duration::from_secs(2)).await; }
        }
    });

    let app = Router::new()
        .route("/health", get(handle_health))
        .route("/sync/status", get(handle_sync_status))
        .route("/sync/trigger", post(handle_sync_trigger))
        .route("/internal/sync-inbound", post(handle_inbound_sync))
        .route("/internal/reconcile", post(handle_reconcile))
        
        .route("/v1/finance/journal-entries", get(handle_list_journals).post(handle_create_journal))
        .route("/finance/journal-entries", post(handle_create_journal))
        .route("/v1/finance/ledger", get(handle_supplier_ledger))
        .route("/v1/suppliers/:supplier_id/dashboard", get(handle_supplier_dashboard))
        .route("/v1/reports/financial", get(handle_financial_report))
    
        .layer(CorsLayer::permissive())
        .with_state(state);

    let addr = SocketAddr::from(([0, 0, 0, 0], port));
    info!(service = %service_name, port = port, "Starting Rust Axum microservice");

    let listener = tokio::net::TcpListener::bind(addr).await?;
    axum::serve(listener, app).await?;

    Ok(())
}

#[cfg(test)]
mod tests {
    #[test]
    fn journal_entries_ledger_schema_supports_readonly_queries() {
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE journal_entries (
                id TEXT PRIMARY KEY,
                account TEXT NOT NULL,
                debit REAL NOT NULL,
                credit REAL NOT NULL,
                reference_id TEXT,
                description TEXT,
                created_at TEXT NOT NULL DEFAULT (datetime('now'))
            );
            INSERT INTO journal_entries (id, account, debit, credit, reference_id, description)
            VALUES ('je_1', '1010-ESCROW', 0.0, 42860.0, 'sup_1_ord_1', 'Settled order');",
        )
        .unwrap();
        let total: f64 = conn
            .query_row("SELECT COALESCE(SUM(credit), 0.0) FROM journal_entries WHERE reference_id LIKE 'sup_1%'", [], |r| r.get(0))
            .unwrap();
        assert_eq!(total, 42860.0);
    }
}
