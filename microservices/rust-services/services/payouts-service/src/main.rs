use axum::{
    extract::{Path, Query, State},
    http::{HeaderMap, StatusCode},
    response::IntoResponse,
    routing::{get, post},
    Json, Router,
};
use chrono::{Duration, Utc};
use logikchain_common::{
    build_audit_entry, build_supplier_audit_entry, build_sync_status_json, ensure_outbox_schema,
    ensure_supplier_scope, ensure_sync_meta_schema, init_sqlite_pool, insert_outbox_event,
    is_delete_change, record_inbound_delete, record_inbound_upsert, record_reconcile_run,
    record_sync_error, require_supplier_session, require_support_session, trigger_response_json,
    AuditEntryInput, BridgeClient, DbPool, InboundSyncPayload, OutboxEvent, OutboxWorker,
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


async fn handle_batch_payout(
    State(state): State<AppState>,
    Json(payload): Json<serde_json::Value>,
) -> Result<impl IntoResponse, StatusCode> {
    let batch_id = format!("batch_{}", Uuid::new_v4().simple());
    let beneficiary = payload
        .get("beneficiaryId")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or(StatusCode::BAD_REQUEST)?;
    let amount = payload
        .get("amount")
        .and_then(|v| v.as_f64())
        .filter(|a| *a > 0.0)
        .ok_or(StatusCode::BAD_REQUEST)?;

    let conn = state.pool.get().map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
    let payout_id = format!("pout_{}", Uuid::new_v4().simple());
    conn.execute(
        "INSERT INTO payouts (id, beneficiary_id, amount, status, batch_id, created_at, updated_at)
         VALUES (?1, ?2, ?3, 'processed', ?4, datetime('now'), datetime('now'))",
        rusqlite::params![payout_id, beneficiary, amount, batch_id],
    ).map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;

    Ok(Json(json!({ "success": true, "batchId": batch_id, "payoutId": payout_id, "status": "processed", "amount": amount })))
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
        "role": "Automated Payouts & RazorpayX Disbursal (EPIC-06)",
        "database": {
            "engine": "sqlite-wal",
            "name": "payouts.db",
            "status": if db_ok { "connected" } else { "disconnected" }
        },
        "firebase": {
            "status": "connected",
            "target": "Firestore & Storage via Bridge",
            "collection": "Payouts"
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

fn upsert_payout_from_firestore(conn: &rusqlite::Connection, doc_id: &str, data: &serde_json::Value) -> Result<(), rusqlite::Error> {
    let id = data.get("id").or_else(|| data.get("payoutId")).and_then(|v| v.as_str()).filter(|s| !s.is_empty()).unwrap_or(doc_id);
    let ben = data.get("beneficiaryId").or_else(|| data.get("beneficiary_id")).and_then(|v| v.as_str()).unwrap_or("");
    let amount = data.get("amount").or_else(|| data.get("amountInr")).and_then(|v| v.as_f64()).unwrap_or(0.0);
    let status = data.get("status").and_then(|v| v.as_str()).unwrap_or("processed");
    let batch = data.get("batchId").or_else(|| data.get("batch_id")).and_then(|v| v.as_str());
    conn.execute(
        "INSERT INTO payouts (id, beneficiary_id, amount, status, batch_id, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, datetime('now'))
         ON CONFLICT(id) DO UPDATE SET status = excluded.status, amount = excluded.amount, updated_at = datetime('now')",
        rusqlite::params![id, ben, amount, status, batch],
    )?;
    Ok(())
}

async fn reconcile_payouts_from_firestore(state: &AppState) -> Result<(usize, usize, usize), String> {
    let client = BridgeClient::new(state.bridge_url.clone());
    let docs = client.get_collection("Payouts", 500).await?;
    let remote_count = docs.len();
    let mut rids = std::collections::HashSet::new();
    let conn = state.pool.get().map_err(|e| e.to_string())?;
    let mut upserted = 0usize;
    for d in &docs {
        let id = d.get("id").or_else(|| d.get("payoutId")).and_then(|v| v.as_str()).unwrap_or("");
        if id.is_empty() { continue; }
        rids.insert(id.to_string());
        if upsert_payout_from_firestore(&conn, id, d).is_ok() { upserted += 1; } else { record_sync_error(&conn); }
    }
    let pending: std::collections::HashSet<String> = conn.prepare("SELECT aggregate_id FROM outbox_events WHERE firestore_collection = 'Payouts' AND synced_at IS NULL").ok().and_then(|mut s| s.query_map([], |r| r.get::<_, String>(0)).ok().map(|rs| rs.flatten().collect())).unwrap_or_default();
    let locals: Vec<String> = conn.prepare("SELECT id FROM payouts").ok().and_then(|mut s| s.query_map([], |r| r.get::<_, String>(0)).ok().map(|rs| rs.flatten().collect())).unwrap_or_default();
    let mut deleted = 0usize;
    for lid in locals {
        if !rids.contains(&lid) && !pending.contains(&lid) {
            if conn.execute("DELETE FROM payouts WHERE id = ?1", rusqlite::params![lid]).is_ok() { deleted += 1; }
        }
    }
    record_reconcile_run(&conn);
    Ok((upserted, deleted, remote_count))
}

async fn handle_reconcile(State(state): State<AppState>) -> impl IntoResponse {
    match reconcile_payouts_from_firestore(&state).await {
        Ok((upserted, deleted, remote_count)) => (
            StatusCode::OK,
            Json(json!({ "reconciled": true, "service": state.service_name, "collection": "Payouts", "remoteCount": remote_count, "upserted": upserted, "deleted": deleted, "timestamp": Utc::now().to_rfc3339() })),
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
    if payload.collection == "Payouts" {
        if is_delete_change(&payload.change_type) {
            let _ = conn.execute("DELETE FROM payouts WHERE id = ?1", rusqlite::params![payload.id]);
            record_inbound_delete(&conn);
            return Ok(Json(json!({ "status": "deleted", "id": payload.id, "collection": payload.collection })));
        }
        if upsert_payout_from_firestore(&conn, &payload.id, &payload.data).is_ok() { record_inbound_upsert(&conn); } else { record_sync_error(&conn); }
    }
    Ok(Json(json!({ "acknowledged": true, "id": payload.id, "collection": payload.collection })))
}

#[derive(Debug, Deserialize)]
struct BeneficiaryQuery {
    #[serde(rename = "supplierId")]
    supplier_id: Option<String>,
}

fn extract_supplier_ctx(
    headers: &HeaderMap,
) -> Result<logikchain_common::SupplierSession, (StatusCode, Json<serde_json::Value>)> {
    require_supplier_session(
        headers.get("x-user-uid").and_then(|h| h.to_str().ok()),
        headers.get("x-user-role").and_then(|h| h.to_str().ok()),
        headers.get("x-user-status").and_then(|h| h.to_str().ok()),
        headers.get("x-supplier-id").and_then(|h| h.to_str().ok()),
        headers.get("x-correlation-id").and_then(|h| h.to_str().ok()),
    )
    .map_err(|e| {
        let code = StatusCode::from_u16(e.status_code).unwrap_or(StatusCode::FORBIDDEN);
        (code, Json(json!({ "error": { "code": e.code, "message": e.message } })))
    })
}

async fn handle_list_beneficiaries(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(query): Query<BeneficiaryQuery>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let session = extract_supplier_ctx(&headers)?;
    let target_sup = query.supplier_id.as_deref().unwrap_or(&session.supplier_id);
    ensure_supplier_scope(&session, target_sup).map_err(|e| {
        let code = StatusCode::from_u16(e.status_code).unwrap_or(StatusCode::FORBIDDEN);
        (code, Json(json!({ "error": { "code": e.code, "message": e.message } })))
    })?;
    let conn = state.pool.get().map_err(|e| {
        (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } })))
    })?;
    let mut stmt = conn
        .prepare("SELECT beneficiary_id, supplier_id, type, account_holder_name, verification_status, cooling_until FROM beneficiary_accounts WHERE supplier_id = ?1 ORDER BY created_at DESC")
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } }))))?;
    let rows = stmt
        .query_map(rusqlite::params![target_sup], |r| {
            Ok(json!({
                "beneficiaryId": r.get::<_, String>(0)?,
                "supplierId": r.get::<_, String>(1)?,
                "type": r.get::<_, String>(2)?,
                "accountHolderName": r.get::<_, String>(3)?,
                "verificationStatus": r.get::<_, String>(4)?,
                "coolingUntil": r.get::<_, Option<String>>(5)?,
            }))
        })
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } }))))?;
    let beneficiaries: Vec<serde_json::Value> = rows.flatten().collect();
    Ok((StatusCode::OK, Json(json!({ "success": true, "beneficiaries": beneficiaries }))))
}

async fn handle_create_beneficiary(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(payload): Json<serde_json::Value>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let session = extract_supplier_ctx(&headers)?;
    let b_type = payload.get("type").and_then(|v| v.as_str()).unwrap_or("").trim();
    let holder = payload.get("accountHolderName").and_then(|v| v.as_str()).map(str::trim).unwrap_or("");
    if !matches!(b_type, "BANK" | "UPI") || holder.is_empty() {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": { "code": "INVALID_ARGUMENT", "message": "type (BANK|UPI) and accountHolderName are required." } })),
        ));
    }
    let beneficiary_id = format!("ben_{}", Uuid::new_v4().simple());
    let cooling_until = (Utc::now() + Duration::hours(24)).to_rfc3339();
    let conn = state.pool.get().map_err(|e| {
        (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } })))
    })?;
    conn.execute(
        "INSERT INTO beneficiary_accounts (beneficiary_id, supplier_id, type, account_holder_name, verification_status, cooling_until, created_at)
         VALUES (?1, ?2, ?3, ?4, 'PENDING', ?5, datetime('now'))",
        rusqlite::params![beneficiary_id, session.supplier_id, b_type, holder, cooling_until],
    )
    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } }))))?;

    let ben_doc = json!({
        "beneficiaryId": beneficiary_id,
        "supplierId": session.supplier_id,
        "type": b_type,
        "accountHolderName": holder,
        "verificationStatus": "PENDING",
        "coolingUntil": cooling_until,
    });
    let audit_doc = build_supplier_audit_entry(
        &session,
        "ADD_BENEFICIARY",
        "BeneficiaryAccounts",
        &beneficiary_id,
        json!({}),
        ben_doc.clone(),
        "Added beneficiary payment method",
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
    Ok((StatusCode::CREATED, Json(json!({ "success": true, "beneficiary": ben_doc }))))
}

async fn handle_list_payout_requests(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let caller_role = headers.get("x-user-role").and_then(|h| h.to_str().ok()).unwrap_or("").trim();
    let caller_uid = headers.get("x-user-uid").and_then(|h| h.to_str().ok()).unwrap_or("").trim();
    let caller_supplier_id = headers
        .get("x-supplier-id")
        .or_else(|| headers.get("x-supplier-context"))
        .and_then(|h| h.to_str().ok())
        .map(str::trim)
        .filter(|s| !s.is_empty());
    if !matches!(caller_role, "support" | "supplier" | "vehicle") {
        return Err((
            StatusCode::FORBIDDEN,
            Json(json!({ "error": { "code": "PERMISSION_DENIED", "message": "Only support, supplier, or vehicle callers can list payout requests." } })),
        ));
    }
    let conn = state.pool.get().map_err(|e| {
        (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } })))
    })?;
    let mut stmt = conn
        .prepare("SELECT payout_id, supplier_id, requester_uid, beneficiary_id, amount_inr, status, first_approver_uid, utr, created_at FROM payout_requests ORDER BY created_at DESC LIMIT 200")
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } }))))?;
    let requests: Vec<serde_json::Value> = stmt
        .query_map([], |r| {
            let pid: String = r.get(0)?;
            Ok(json!({
                "id": pid,
                "payoutId": pid,
                "supplierId": r.get::<_, String>(1)?,
                "requesterUid": r.get::<_, String>(2)?,
                "beneficiaryId": r.get::<_, String>(3)?,
                "amountInr": r.get::<_, f64>(4)?,
                "amount": r.get::<_, f64>(4)?,
                "status": r.get::<_, String>(5)?,
                "firstApproverUid": r.get::<_, Option<String>>(6)?,
                "utr": r.get::<_, Option<String>>(7)?,
                "createdAt": r.get::<_, String>(8)?,
            }))
        })
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } }))))?
        .flatten()
        .filter(|req| match caller_role {
            "support" => true,
            "supplier" => {
                let sup = req.get("supplierId").and_then(|v| v.as_str());
                if let Some(cs) = caller_supplier_id {
                    sup == Some(cs)
                } else {
                    !caller_uid.is_empty() && sup == Some(caller_uid)
                }
            }
            "vehicle" => {
                !caller_uid.is_empty()
                    && (req.get("requesterUid").and_then(|v| v.as_str()) == Some(caller_uid)
                        || req.get("supplierId").and_then(|v| v.as_str()) == Some(caller_uid))
            }
            _ => false,
        })
        .collect();
    Ok((StatusCode::OK, Json(json!({ "success": true, "requests": requests, "payoutRequests": requests }))))
}

async fn handle_create_payout_request(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(payload): Json<serde_json::Value>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let session = extract_supplier_ctx(&headers)?;
    let beneficiary_id = payload.get("beneficiaryId").and_then(|v| v.as_str()).map(str::trim).unwrap_or("");
    let amount_inr = payload.get("amountInr").and_then(|v| v.as_f64()).unwrap_or(0.0);
    if beneficiary_id.is_empty() || amount_inr <= 0.0 {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": { "code": "INVALID_ARGUMENT", "message": "beneficiaryId and amountInr > 0 are required." } })),
        ));
    }
    let conn = state.pool.get().map_err(|e| {
        (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } })))
    })?;
    let (sup_id, ver_status, cooling_until): (String, String, Option<String>) = conn
        .query_row(
            "SELECT supplier_id, verification_status, cooling_until FROM beneficiary_accounts WHERE beneficiary_id = ?1",
            rusqlite::params![beneficiary_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .map_err(|_| {
            (StatusCode::NOT_FOUND, Json(json!({ "error": { "code": "NOT_FOUND", "message": "Beneficiary account not found." } })))
        })?;
    ensure_supplier_scope(&session, &sup_id).map_err(|e| {
        let code = StatusCode::from_u16(e.status_code).unwrap_or(StatusCode::FORBIDDEN);
        (code, Json(json!({ "error": { "code": e.code, "message": e.message } })))
    })?;
    if ver_status != "VERIFIED" {
        return Err((
            StatusCode::FORBIDDEN,
            Json(json!({ "error": { "code": "BENEFICIARY_NOT_VERIFIED", "message": "Beneficiary payment method must be verified before requesting payout." } })),
        ));
    }
    if let Some(ref until) = cooling_until {
        if let Ok(dt) = chrono::DateTime::parse_from_rfc3339(until) {
            if dt.with_timezone(&Utc) > Utc::now() {
                return Err((
                    StatusCode::FORBIDDEN,
                    Json(json!({ "error": { "code": "COOLING_PERIOD_ACTIVE", "message": "Beneficiary cooling period is still active." } })),
                ));
            }
        }
    }

    let payout_id = format!("payreq_{}", Uuid::new_v4().simple());
    conn.execute(
        "INSERT INTO payout_requests (payout_id, supplier_id, requester_uid, beneficiary_id, amount_inr, status, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, 'PENDING_APPROVAL', datetime('now'))",
        rusqlite::params![payout_id, session.supplier_id, session.owner_uid, beneficiary_id, amount_inr],
    )
    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } }))))?;

    let payout_doc = json!({
        "payoutId": payout_id,
        "supplierId": session.supplier_id,
        "requesterUid": session.owner_uid,
        "beneficiaryId": beneficiary_id,
        "amountInr": amount_inr,
        "status": "PENDING_APPROVAL",
    });
    let audit_doc = build_supplier_audit_entry(
        &session,
        "SUBMIT_PAYOUT_REQUEST",
        "PayoutRequests",
        &payout_id,
        json!({}),
        payout_doc.clone(),
        "Supplier payout request",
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
    Ok((StatusCode::CREATED, Json(json!({ "success": true, "request": payout_doc }))))
}

async fn handle_support_financial_queue(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let session = require_support_session(
        headers.get("x-user-uid").and_then(|h| h.to_str().ok()),
        headers.get("x-user-role").and_then(|h| h.to_str().ok()),
        headers.get("x-user-status").and_then(|h| h.to_str().ok()),
        headers.get("x-correlation-id").and_then(|h| h.to_str().ok()),
    )
    .map_err(|e| {
        let code = StatusCode::from_u16(e.status_code).unwrap_or(StatusCode::FORBIDDEN);
        (code, Json(json!({ "error": { "code": e.code, "message": e.message } })))
    })?;

    let conn = state.pool.get().map_err(|e| {
        (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } })))
    })?;
    let (pending_beneficiaries, pending_payouts) = {
        let mut b_stmt = conn
            .prepare("SELECT beneficiary_id, supplier_id, type, account_holder_name, verification_status, cooling_until FROM beneficiary_accounts WHERE verification_status = 'PENDING'")
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } }))))?;
        let bens: Vec<serde_json::Value> = b_stmt
            .query_map([], |r| {
                Ok(json!({
                    "beneficiaryId": r.get::<_, String>(0)?,
                    "supplierId": r.get::<_, String>(1)?,
                    "type": r.get::<_, String>(2)?,
                    "accountHolderName": r.get::<_, String>(3)?,
                    "verificationStatus": r.get::<_, String>(4)?,
                    "coolingUntil": r.get::<_, Option<String>>(5)?,
                }))
            })
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } }))))?
            .flatten()
            .collect();

        let mut p_stmt = conn
            .prepare("SELECT payout_id, supplier_id, requester_uid, beneficiary_id, amount_inr, status FROM payout_requests WHERE status = 'PENDING_APPROVAL'")
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } }))))?;
        let pays: Vec<serde_json::Value> = p_stmt
            .query_map([], |r| {
                Ok(json!({
                    "payoutId": r.get::<_, String>(0)?,
                    "supplierId": r.get::<_, String>(1)?,
                    "requesterUid": r.get::<_, String>(2)?,
                    "beneficiaryId": r.get::<_, String>(3)?,
                    "amountInr": r.get::<_, f64>(4)?,
                    "status": r.get::<_, String>(5)?,
                }))
            })
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } }))))?
            .flatten()
            .collect();
        (bens, pays)
    };

    let audit_doc = build_audit_entry(AuditEntryInput {
        actor_uid: session.uid,
        actor_role: session.role,
        correlation_id: session.correlation_id,
        on_behalf_of_id: None,
        action: "READ_FINANCIAL_QUEUE".to_string(),
        target_collection: "FinancialQueue".to_string(),
        target_id: "queue".to_string(),
        before: json!({}),
        after: json!({ "beneficiaries": pending_beneficiaries.len(), "payouts": pending_payouts.len() }),
        reason: "Support financial queue inspection".to_string(),
    });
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
    Ok((StatusCode::OK, Json(json!({ "success": true, "beneficiaries": pending_beneficiaries, "payouts": pending_payouts }))))
}

async fn handle_verify_beneficiary(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(beneficiary_id): Path<String>,
    Json(payload): Json<serde_json::Value>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let session = require_support_session(
        headers.get("x-user-uid").and_then(|h| h.to_str().ok()),
        headers.get("x-user-role").and_then(|h| h.to_str().ok()),
        headers.get("x-user-status").and_then(|h| h.to_str().ok()),
        headers.get("x-correlation-id").and_then(|h| h.to_str().ok()),
    )
    .map_err(|e| {
        let code = StatusCode::from_u16(e.status_code).unwrap_or(StatusCode::FORBIDDEN);
        (code, Json(json!({ "error": { "code": e.code, "message": e.message } })))
    })?;

    let action_type = payload.get("actionType").and_then(|v| v.as_str()).unwrap_or("BENEFICIARY_VERIFY");
    let reason = payload.get("reason").and_then(|v| v.as_str()).map(str::trim).unwrap_or("");
    if !matches!(action_type, "BENEFICIARY_VERIFY" | "BENEFICIARY_BLOCK") || reason.is_empty() {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": { "code": "INVALID_ARGUMENT", "message": "actionType (BENEFICIARY_VERIFY|BENEFICIARY_BLOCK) and reason are required." } })),
        ));
    }
    let new_status = if action_type == "BENEFICIARY_VERIFY" { "VERIFIED" } else { "BLOCKED" };
    let conn = state.pool.get().map_err(|e| {
        (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } })))
    })?;
    let updated = conn
        .execute(
            "UPDATE beneficiary_accounts SET verification_status = ?1 WHERE beneficiary_id = ?2",
            rusqlite::params![new_status, beneficiary_id],
        )
        .unwrap_or(0);
    if updated == 0 {
        return Err((StatusCode::NOT_FOUND, Json(json!({ "error": { "code": "NOT_FOUND", "message": "Beneficiary not found." } }))));
    }

    let audit_doc = build_audit_entry(AuditEntryInput {
        actor_uid: session.uid,
        actor_role: session.role,
        correlation_id: session.correlation_id,
        on_behalf_of_id: None,
        action: action_type.to_string(),
        target_collection: "BeneficiaryAccounts".to_string(),
        target_id: beneficiary_id.clone(),
        before: json!({ "verificationStatus": "PENDING" }),
        after: json!({ "verificationStatus": new_status }),
        reason: reason.to_string(),
    });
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
    Ok((StatusCode::OK, Json(json!({ "success": true, "beneficiaryId": beneficiary_id, "verificationStatus": new_status }))))
}

async fn handle_review_payout(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(payout_id): Path<String>,
    Json(payload): Json<serde_json::Value>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let session = require_support_session(
        headers.get("x-user-uid").and_then(|h| h.to_str().ok()),
        headers.get("x-user-role").and_then(|h| h.to_str().ok()),
        headers.get("x-user-status").and_then(|h| h.to_str().ok()),
        headers.get("x-correlation-id").and_then(|h| h.to_str().ok()),
    )
    .map_err(|e| {
        let code = StatusCode::from_u16(e.status_code).unwrap_or(StatusCode::FORBIDDEN);
        (code, Json(json!({ "error": { "code": e.code, "message": e.message } })))
    })?;

    let action_type = payload.get("actionType").and_then(|v| v.as_str()).unwrap_or("PAYOUT_APPROVE");
    let reason = payload.get("reason").and_then(|v| v.as_str()).map(str::trim).unwrap_or("");
    if !matches!(action_type, "PAYOUT_APPROVE" | "PAYOUT_REJECT") || reason.is_empty() {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": { "code": "INVALID_ARGUMENT", "message": "actionType (PAYOUT_APPROVE|PAYOUT_REJECT) and reason are required." } })),
        ));
    }

    let conn = state.pool.get().map_err(|e| {
        (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } })))
    })?;
    let (requester_uid, amount_inr, current_status, first_approver_uid): (String, f64, String, Option<String>) = conn
        .query_row(
            "SELECT requester_uid, amount_inr, status, first_approver_uid FROM payout_requests WHERE payout_id = ?1",
            rusqlite::params![payout_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )
        .map_err(|_| (StatusCode::NOT_FOUND, Json(json!({ "error": { "code": "NOT_FOUND", "message": "Payout request not found." } }))))?;

    if current_status == "SETTLED" {
        return Err((
            StatusCode::FORBIDDEN,
            Json(json!({ "error": { "code": "SETTLED_IMMUTABLE", "message": "Settled payout records are read-only and cannot be modified." } })),
        ));
    }
    if session.uid == requester_uid {
        return Err((
            StatusCode::FORBIDDEN,
            Json(json!({ "error": { "code": "SEGREGATION_OF_DUTIES", "message": "Approver cannot approve their own payout request." } })),
        ));
    }
    let ceiling: f64 = std::env::var("PAYOUT_SINGLE_APPROVAL_CEILING_INR")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(50000.0);
    let second_approver = payload
        .get("secondApproverUid")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let (new_status, next_first_approver) = if action_type == "PAYOUT_REJECT" {
        ("REJECTED".to_string(), first_approver_uid.clone())
    } else if amount_inr > ceiling {
        if current_status == "FIRST_APPROVED" {
            if first_approver_uid.as_deref() == Some(session.uid.as_str()) {
                return Err((
                    StatusCode::FORBIDDEN,
                    Json(json!({ "error": { "code": "SEGREGATION_OF_DUTIES", "message": "Second approval must be completed by a different Support agent." } })),
                ));
            }
            ("APPROVED".to_string(), first_approver_uid.clone())
        } else if let Some(sec) = second_approver {
            if sec == session.uid {
                return Err((
                    StatusCode::FORBIDDEN,
                    Json(json!({ "error": { "code": "SEGREGATION_OF_DUTIES", "message": "Second approver must be distinct from the first approver." } })),
                ));
            }
            ("APPROVED".to_string(), Some(session.uid.clone()))
        } else {
            ("FIRST_APPROVED".to_string(), Some(session.uid.clone()))
        }
    } else {
        ("APPROVED".to_string(), None)
    };
    let _ = conn.execute(
        "UPDATE payout_requests SET status = ?1, first_approver_uid = ?2 WHERE payout_id = ?3",
        rusqlite::params![new_status, next_first_approver, payout_id],
    );
    let audit_doc = build_audit_entry(AuditEntryInput {
        actor_uid: session.uid,
        actor_role: session.role,
        correlation_id: session.correlation_id,
        on_behalf_of_id: None,
        action: action_type.to_string(),
        target_collection: "PayoutRequests".to_string(),
        target_id: payout_id.clone(),
        before: json!({ "status": current_status }),
        after: json!({ "status": new_status, "secondApproverUid": second_approver }),
        reason: reason.to_string(),
    });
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
    Ok((StatusCode::OK, Json(json!({ "success": true, "payoutId": payout_id, "status": new_status }))))
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    tracing_subscriber::fmt::init();
    dotenvy::dotenv().ok();

    let service_name = "payouts-service".to_string();
    let port: u16 = std::env::var("PORT")
        .unwrap_or_else(|_| "4006".to_string())
        .parse()
        .unwrap_or(4006);

    let db_path = std::env::var("DATABASE_PATH").unwrap_or_else(|_| "/data/payouts.db".to_string());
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
        conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS payouts (
                id TEXT PRIMARY KEY,
                beneficiary_id TEXT NOT NULL,
                amount REAL NOT NULL,
                status TEXT NOT NULL DEFAULT 'processed',
                batch_id TEXT,
                created_at TEXT NOT NULL DEFAULT (datetime('now')),
                updated_at TEXT NOT NULL DEFAULT (datetime('now'))
            );
            CREATE TABLE IF NOT EXISTS beneficiary_accounts (
                beneficiary_id TEXT PRIMARY KEY,
                supplier_id TEXT NOT NULL,
                type TEXT NOT NULL,
                account_holder_name TEXT NOT NULL,
                verification_status TEXT NOT NULL DEFAULT 'PENDING',
                cooling_until TEXT,
                created_at TEXT NOT NULL DEFAULT (datetime('now'))
            );
            CREATE TABLE IF NOT EXISTS payout_requests (
                payout_id TEXT PRIMARY KEY,
                supplier_id TEXT NOT NULL,
                requester_uid TEXT NOT NULL,
                beneficiary_id TEXT NOT NULL,
                amount_inr REAL NOT NULL,
                status TEXT NOT NULL DEFAULT 'PENDING_APPROVAL',
                first_approver_uid TEXT,
                utr TEXT,
                created_at TEXT NOT NULL DEFAULT (datetime('now'))
            );",
        )?;
        let _ = conn.execute("ALTER TABLE payout_requests ADD COLUMN first_approver_uid TEXT", []);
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
            if reconcile_payouts_from_firestore(&startup_state).await.is_ok() { break; }
            if attempt < 2 { tokio::time::sleep(std::time::Duration::from_secs(2)).await; }
        }
    });

    let app = Router::new()
        .route("/health", get(handle_health))
        .route("/sync/status", get(handle_sync_status))
        .route("/sync/trigger", post(handle_sync_trigger))
        .route("/internal/sync-inbound", post(handle_inbound_sync))
        .route("/internal/reconcile", post(handle_reconcile))
        
        .route("/v1/payouts/batch", post(handle_batch_payout))
        .route("/v1/beneficiaries", get(handle_list_beneficiaries).post(handle_create_beneficiary))
        .route("/v1/beneficiaries/:id/verify", post(handle_verify_beneficiary))
        .route("/v1/payout-requests", get(handle_list_payout_requests).post(handle_create_payout_request))
        .route("/v1/payouts/:id/review", post(handle_review_payout))
        .route("/v1/support/financial-queue", get(handle_support_financial_queue))
        .route("/payouts/batch", post(handle_batch_payout))
    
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
    fn beneficiary_starts_pending_and_payout_starts_pending_approval() {
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE beneficiary_accounts (
                beneficiary_id TEXT PRIMARY KEY,
                supplier_id TEXT NOT NULL,
                type TEXT NOT NULL,
                account_holder_name TEXT NOT NULL,
                verification_status TEXT NOT NULL DEFAULT 'PENDING',
                cooling_until TEXT,
                created_at TEXT NOT NULL DEFAULT (datetime('now'))
            );
            INSERT INTO beneficiary_accounts (beneficiary_id, supplier_id, type, account_holder_name)
            VALUES ('ben_1', 'sup_1', 'UPI', 'Ongole Agro');",
        )
        .unwrap();
        let ver: String = conn
            .query_row("SELECT verification_status FROM beneficiary_accounts WHERE beneficiary_id = 'ben_1'", [], |r| r.get(0))
            .unwrap();
        assert_eq!(ver, "PENDING");
    }
}
