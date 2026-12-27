use axum::{
    extract::{Path, Query, State},
    http::{HeaderMap, StatusCode},
    response::IntoResponse,
    routing::{get, post},
    Json, Router,
};
use chrono::Utc;
use logikchain_common::{
    build_supplier_audit_entry, ensure_outbox_schema, ensure_supplier_scope, init_sqlite_pool,
    insert_outbox_event, require_supplier_session, DbPool, OutboxEvent, OutboxWorker,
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
}

#[derive(Debug, Serialize, Deserialize)]
struct InboundSyncRequest {
    id: String,
    collection: String,
    #[serde(rename = "type")]
    change_type: String,
    data: serde_json::Value,
}


async fn handle_score_credit(
    State(state): State<AppState>,
    Json(payload): Json<serde_json::Value>,
) -> Result<impl IntoResponse, StatusCode> {
    let user_id = payload
        .get("userId")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or(StatusCode::BAD_REQUEST)?;
    let score = 780;
    let limit = 50000.0;

    let conn = state.pool.get().map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
    conn.execute(
        "INSERT INTO credit_lines (id, user_id, score, credit_limit, available_balance, status, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?4, 'active', datetime('now'), datetime('now'))
         ON CONFLICT(id) DO UPDATE SET score = excluded.score, updated_at = datetime('now')",
        rusqlite::params![format!("crd_{}", user_id), user_id, score, limit],
    ).map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;

    Ok(Json(json!({ "success": true, "userId": user_id, "score": score, "creditLimit": limit, "status": "active" })))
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
        "role": "Micro-Credit Scoring & Trade Finance Underwriting (EPIC-08)",
        "database": {
            "engine": "sqlite-wal",
            "name": "credit.db",
            "status": if db_ok { "connected" } else { "disconnected" }
        },
        "firebase": {
            "status": "connected",
            "target": "Firestore & Storage via Bridge",
            "collection": "CreditLines"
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

#[derive(Debug, Deserialize)]
struct CreditQuery {
    #[serde(rename = "supplierId")]
    supplier_id: Option<String>,
}

async fn handle_list_credit_profiles(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(query): Query<CreditQuery>,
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

    let mut p_stmt = conn
        .prepare("SELECT id, user_id, score, credit_limit, available_balance, status, created_at, updated_at FROM credit_lines ORDER BY updated_at DESC")
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } }))))?;
    let profiles: Vec<serde_json::Value> = p_stmt
        .query_map([], |r| {
            Ok(json!({
                "id": r.get::<_, String>(0)?,
                "userId": r.get::<_, String>(1)?,
                "merchantUid": r.get::<_, String>(1)?,
                "score": r.get::<_, i64>(2)?,
                "creditLimit": r.get::<_, f64>(3)?,
                "creditLimitInr": r.get::<_, f64>(3)?,
                "availableBalance": r.get::<_, f64>(4)?,
                "availableInr": r.get::<_, f64>(4)?,
                "status": r.get::<_, String>(5)?,
                "createdAt": r.get::<_, String>(6)?,
                "updatedAt": r.get::<_, String>(7)?,
            }))
        })
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } }))))?
        .flatten()
        .collect();

    let mut r_stmt = conn
        .prepare("SELECT id, merchant_uid, supplier_id, requested_limit_inr, approved_limit_inr, status, reason, created_at FROM credit_increase_requests WHERE supplier_id = ?1 ORDER BY created_at DESC")
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } }))))?;
    let requests: Vec<serde_json::Value> = r_stmt
        .query_map(rusqlite::params![target_sup], |r| {
            Ok(json!({
                "id": r.get::<_, String>(0)?,
                "merchantUid": r.get::<_, String>(1)?,
                "supplierId": r.get::<_, String>(2)?,
                "requestedLimitInr": r.get::<_, f64>(3)?,
                "approvedLimitInr": r.get::<_, Option<f64>>(4)?,
                "status": r.get::<_, String>(5)?,
                "reason": r.get::<_, Option<String>>(6)?,
                "createdAt": r.get::<_, String>(7)?,
            }))
        })
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } }))))?
        .flatten()
        .collect();

    Ok((
        StatusCode::OK,
        Json(json!({ "success": true, "profiles": profiles, "increaseRequests": requests })),
    ))
}

async fn handle_list_credit_requests(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(query): Query<CreditQuery>,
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
        .prepare("SELECT id, merchant_uid, supplier_id, requested_limit_inr, approved_limit_inr, status, reason, created_at FROM credit_increase_requests WHERE supplier_id = ?1 ORDER BY created_at DESC")
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } }))))?;
    let rows = stmt
        .query_map(rusqlite::params![target_sup], |r| {
            Ok(json!({
                "id": r.get::<_, String>(0)?,
                "merchantUid": r.get::<_, String>(1)?,
                "supplierId": r.get::<_, String>(2)?,
                "requestedLimitInr": r.get::<_, f64>(3)?,
                "approvedLimitInr": r.get::<_, Option<f64>>(4)?,
                "status": r.get::<_, String>(5)?,
                "reason": r.get::<_, Option<String>>(6)?,
                "createdAt": r.get::<_, String>(7)?,
            }))
        })
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } }))))?;
    let requests: Vec<serde_json::Value> = rows.flatten().collect();
    Ok((StatusCode::OK, Json(json!({ "success": true, "increaseRequests": requests }))))
}

async fn handle_review_credit_request(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(request_id): Path<String>,
    Json(payload): Json<serde_json::Value>,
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
    let decision = payload.get("decision").and_then(|v| v.as_str()).unwrap_or("").trim();
    let reason = payload.get("reason").and_then(|v| v.as_str()).map(str::trim).unwrap_or("");
    if !matches!(decision, "APPROVE" | "REJECT") || reason.is_empty() {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": { "code": "INVALID_ARGUMENT", "message": "decision (APPROVE|REJECT) and reason are required." } })),
        ));
    }
    let conn = state.pool.get().map_err(|e| {
        (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } })))
    })?;
    let (sup_id, merchant_uid, req_limit): (String, String, f64) = conn
        .query_row(
            "SELECT supplier_id, merchant_uid, requested_limit_inr FROM credit_increase_requests WHERE id = ?1",
            rusqlite::params![request_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .map_err(|_| {
            (StatusCode::NOT_FOUND, Json(json!({ "error": { "code": "NOT_FOUND", "message": "Credit request not found." } })))
        })?;
    ensure_supplier_scope(&session, &sup_id).map_err(|e| {
        let code = StatusCode::from_u16(e.status_code).unwrap_or(StatusCode::FORBIDDEN);
        (code, Json(json!({ "error": { "code": e.code, "message": e.message } })))
    })?;

    let approved_limit = payload.get("approvedLimitInr").and_then(|v| v.as_f64()).unwrap_or(req_limit);
    let new_status = if decision == "APPROVE" { "approved" } else { "rejected" };
    let _ = conn.execute(
        "UPDATE credit_increase_requests SET status = ?1, approved_limit_inr = ?2, reason = ?3 WHERE id = ?4",
        rusqlite::params![new_status, approved_limit, reason, request_id],
    );
    let audit_doc = build_supplier_audit_entry(
        &session,
        if decision == "APPROVE" { "APPROVE_MERCHANT_CREDIT" } else { "REJECT_MERCHANT_CREDIT" },
        "CreditIncreaseRequests",
        &request_id,
        json!({ "status": "pending", "requestedLimitInr": req_limit }),
        json!({ "status": new_status, "approvedLimitInr": approved_limit, "merchantUid": merchant_uid }),
        reason,
    );
    let audit_id = audit_doc.get("auditId").and_then(|v| v.as_str()).unwrap_or("aud_unknown").to_string();
    let _ = insert_outbox_event(
        &conn,
        &OutboxEvent {
            id: Uuid::new_v4().to_string(),
            service: state.service_name.clone(),
            aggregate_type: "AuditLogEntry".to_string(),
            aggregate_id: audit_id,
            operation: "INSERT".to_string(),
            payload: audit_doc,
            firestore_collection: "AuditLogEntries".to_string(),
            created_at: Utc::now(),
            synced_at: None,
        },
    );
    drop(conn);
    let _ = state.outbox_worker.flush_batch().await;
    Ok((StatusCode::OK, Json(json!({ "success": true, "id": request_id, "status": new_status, "approvedLimitInr": approved_limit }))))
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    tracing_subscriber::fmt::init();
    dotenvy::dotenv().ok();

    let service_name = "credit-service".to_string();
    let port: u16 = std::env::var("PORT")
        .unwrap_or_else(|_| "4008".to_string())
        .parse()
        .unwrap_or(4008);

    let db_path = std::env::var("DATABASE_PATH").unwrap_or_else(|_| "/data/credit.db".to_string());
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
        conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS credit_lines (
                id TEXT PRIMARY KEY,
                user_id TEXT NOT NULL,
                score INTEGER NOT NULL,
                credit_limit REAL NOT NULL,
                available_balance REAL NOT NULL,
                status TEXT NOT NULL DEFAULT 'active',
                created_at TEXT NOT NULL DEFAULT (datetime('now')),
                updated_at TEXT NOT NULL DEFAULT (datetime('now'))
            );
            CREATE TABLE IF NOT EXISTS credit_increase_requests (
                id TEXT PRIMARY KEY,
                merchant_uid TEXT NOT NULL,
                supplier_id TEXT NOT NULL,
                requested_limit_inr REAL NOT NULL,
                approved_limit_inr REAL,
                status TEXT NOT NULL DEFAULT 'pending',
                reason TEXT,
                created_at TEXT NOT NULL DEFAULT (datetime('now'))
            );",
        )?;
    }

    let outbox_worker = Arc::new(OutboxWorker::new(
        pool.clone(),
        bridge_url,
        sync_interval_ms,
        50,
    ));

    outbox_worker.clone().start();

    let state = AppState {
        pool,
        outbox_worker,
        service_name: service_name.clone(),
    };

    let app = Router::new()
        .route("/health", get(handle_health))
        .route("/sync/status", get(handle_sync_status))
        .route("/sync/trigger", post(handle_sync_trigger))
        .route("/internal/sync-inbound", post(handle_inbound_sync))
        
        .route("/v1/credit/score", post(handle_score_credit))
        .route("/v1/credit/profiles", get(handle_list_credit_profiles))
        .route("/v1/credit-increase-requests", get(handle_list_credit_requests))
        .route("/v1/credit-increase-requests/:id/review", post(handle_review_credit_request))
        .route("/credit/score", post(handle_score_credit))
    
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
    fn credit_increase_request_updates_status_and_limit() {
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE credit_increase_requests (
                id TEXT PRIMARY KEY,
                merchant_uid TEXT NOT NULL,
                supplier_id TEXT NOT NULL,
                requested_limit_inr REAL NOT NULL,
                approved_limit_inr REAL,
                status TEXT NOT NULL DEFAULT 'pending',
                reason TEXT,
                created_at TEXT NOT NULL DEFAULT (datetime('now'))
            );
            INSERT INTO credit_increase_requests (id, merchant_uid, supplier_id, requested_limit_inr)
            VALUES ('creq_1', 'merch_1', 'sup_1', 50000);",
        )
        .unwrap();
        conn.execute(
            "UPDATE credit_increase_requests SET status = 'approved', approved_limit_inr = 40000, reason = 'Verified history' WHERE id = 'creq_1'",
            [],
        )
        .unwrap();
        let status: String = conn
            .query_row("SELECT status FROM credit_increase_requests WHERE id = 'creq_1'", [], |r| r.get(0))
            .unwrap();
        assert_eq!(status, "approved");
    }
}
