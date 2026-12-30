use axum::{
    extract::{Path, Query, State},
    http::{HeaderMap, StatusCode},
    response::IntoResponse,
    routing::{get, patch, post},
    Json, Router,
};
use chrono::Utc;
use logikchain_common::{
    build_supplier_audit_entry, build_sync_status_json, ensure_outbox_schema,
    ensure_supplier_scope, ensure_sync_meta_schema, init_sqlite_pool, insert_outbox_event,
    is_delete_change, record_inbound_delete, record_inbound_upsert, record_reconcile_run,
    record_sync_error, require_supplier_session, require_support_session, trigger_response_json,
    BridgeClient, DbPool, InboundSyncPayload, OutboxEvent, OutboxWorker, SyncCapabilities,
};
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::{net::SocketAddr, sync::Arc};
use tower_http::cors::CorsLayer;
use tracing::info;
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


async fn handle_list_pamphlets(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(query): Query<ProductQuery>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let caller_role = headers.get("x-user-role").and_then(|h| h.to_str().ok()).unwrap_or("").trim();
    let requested_supplier_id = query
        .supplier_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());

    let effective_supplier_filter: Option<String> = if caller_role == "supplier" {
        let session = require_supplier_session(
            headers.get("x-user-uid").and_then(|h| h.to_str().ok()),
            headers.get("x-user-role").and_then(|h| h.to_str().ok()),
            headers.get("x-user-status").and_then(|h| h.to_str().ok()),
            headers
                .get("x-supplier-id")
                .or_else(|| headers.get("x-supplier-context"))
                .and_then(|h| h.to_str().ok()),
            headers.get("x-correlation-id").and_then(|h| h.to_str().ok()),
        )
        .map_err(|e| {
            let code = StatusCode::from_u16(e.status_code).unwrap_or(StatusCode::FORBIDDEN);
            (code, Json(json!({ "error": { "code": e.code, "message": e.message } })))
        })?;
        if let Some(req_sid) = requested_supplier_id {
            ensure_supplier_scope(&session, req_sid).map_err(|e| {
                let code = StatusCode::from_u16(e.status_code).unwrap_or(StatusCode::FORBIDDEN);
                (code, Json(json!({ "error": { "code": e.code, "message": e.message } })))
            })?;
        }
        Some(session.supplier_id)
    } else {
        requested_supplier_id.map(String::from)
    };

    let conn = state.pool.get().map_err(|e| {
        (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } })))
    })?;
    let map_row = |row: &rusqlite::Row<'_>| {
        let alloc_str: String = row.get::<_, Option<String>>(8).unwrap_or(None).unwrap_or_else(|| "[]".to_string());
        let allocs: serde_json::Value = serde_json::from_str(&alloc_str).unwrap_or_else(|_| json!([]));
        Ok(json!({
            "id": row.get::<_, String>(0)?,
            "pamphletId": row.get::<_, String>(0)?,
            "title": row.get::<_, String>(1)?,
            "content": row.get::<_, String>(2)?,
            "language": row.get::<_, String>(3)?,
            "audioUrl": row.get::<_, Option<String>>(4)?,
            "villageId": row.get::<_, Option<String>>(5)?,
            "status": row.get::<_, String>(6)?,
            "createdAt": row.get::<_, String>(7)?,
            "skuAllocations": allocs,
            "items": allocs,
            "supplierId": row.get::<_, Option<String>>(9)?,
        }))
    };
    let items: Vec<serde_json::Value> = if let Some(ref sid) = effective_supplier_filter {
        let mut stmt = conn
            .prepare("SELECT id, title, content, language, audio_url, village_id, status, created_at, sku_allocations_json, supplier_id FROM pamphlets WHERE supplier_id = ?1 LIMIT 50")
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } }))))?;
        let rows = stmt
            .query_map(rusqlite::params![sid], map_row)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } }))))?
            .filter_map(|r| r.ok())
            .collect();
        rows
    } else {
        let mut stmt = conn
            .prepare("SELECT id, title, content, language, audio_url, village_id, status, created_at, sku_allocations_json, supplier_id FROM pamphlets LIMIT 50")
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } }))))?;
        let rows = stmt
            .query_map([], map_row)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } }))))?
            .filter_map(|r| r.ok())
            .collect();
        rows
    };

    Ok(Json(json!({ "success": true, "pamphlets": items })))
}

async fn handle_feed(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(query): Query<ProductQuery>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    handle_list_pamphlets(State(state), headers, Query(query)).await
}

fn validate_pamphlet_items(
    conn: &rusqlite::Connection,
    items: &[serde_json::Value],
) -> Result<(), (StatusCode, Json<serde_json::Value>)> {
    for item in items {
        let sku_code = item
            .get("skuCode")
            .or_else(|| item.get("skuId"))
            .and_then(|v| v.as_str())
            .map(str::trim)
            .unwrap_or("");
        let allocated = item
            .get("allocatedQty")
            .or_else(|| item.get("qty"))
            .and_then(|v| v.as_i64())
            .unwrap_or(0);
        if sku_code.is_empty() || allocated <= 0 {
            return Err((
                StatusCode::BAD_REQUEST,
                Json(json!({ "error": { "code": "INVALID_ARGUMENT", "message": "Each pamphlet item requires skuCode and allocatedQty > 0." } })),
            ));
        }
        let stock: i64 = conn
            .query_row(
                "SELECT warehouse_stock FROM products WHERE sku_id = ?1",
                rusqlite::params![sku_code],
                |r| r.get(0),
            )
            .unwrap_or(0);
        if allocated > stock {
            return Err((
                StatusCode::UNPROCESSABLE_ENTITY,
                Json(json!({
                    "error": {
                        "code": "OVER_ALLOCATION",
                        "message": format!("Allocated quantity ({}) for SKU {} exceeds available stock ({}).", allocated, sku_code, stock)
                    }
                })),
            ));
        }
    }
    Ok(())
}

async fn handle_publish_pamphlet(
    State(state): State<AppState>,
    Json(payload): Json<serde_json::Value>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let id = payload
        .get("id")
        .or_else(|| payload.get("pamphletId"))
        .and_then(|v| v.as_str())
        .map(String::from)
        .unwrap_or_else(|| format!("pam_{}", Uuid::new_v4().simple()));
    let title = payload.get("title").and_then(|v| v.as_str()).unwrap_or("Daily Village Pamphlet");
    let content = payload
        .get("content")
        .or_else(|| payload.get("summary"))
        .and_then(|v| v.as_str())
        .unwrap_or("");
    let language = payload.get("language").and_then(|v| v.as_str()).unwrap_or("te");
    let audio_url = payload.get("audioUrl").and_then(|v| v.as_str());
    let village_id = payload
        .get("villageId")
        .or_else(|| payload.get("village_id"))
        .and_then(|v| v.as_str());
    let status = payload.get("status").and_then(|v| v.as_str()).unwrap_or("published");

    let conn = state.pool.get().map_err(|_| {
        (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": "Database unavailable" } })))
    })?;
    let allocs = payload
        .get("skuAllocations")
        .or_else(|| payload.get("items"))
        .cloned()
        .unwrap_or_else(|| json!([]));
    if let Some(items_arr) = allocs.as_array() {
        validate_pamphlet_items(&conn, items_arr)?;
    }
    let supplier_id = payload
        .get("supplierId")
        .or_else(|| payload.get("supplier_id"))
        .and_then(|v| v.as_str());
    conn.execute(
        "INSERT INTO pamphlets (id, title, content, language, audio_url, village_id, status, sku_allocations_json, supplier_id, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, datetime('now'), datetime('now'))
         ON CONFLICT(id) DO UPDATE SET
           title = excluded.title,
           content = excluded.content,
           language = excluded.language,
           audio_url = excluded.audio_url,
           village_id = excluded.village_id,
           status = excluded.status,
           sku_allocations_json = excluded.sku_allocations_json,
           supplier_id = COALESCE(excluded.supplier_id, pamphlets.supplier_id),
           updated_at = datetime('now')",
        rusqlite::params![id, title, content, language, audio_url, village_id, status, allocs.to_string(), supplier_id],
    )
    .map_err(|_| {
        (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": "Failed to save pamphlet" } })))
    })?;

    let pamphlet = json!({
        "id": id,
        "pamphletId": id,
        "gigId": payload.get("gigId").and_then(|v| v.as_str()),
        "supplierId": payload.get("supplierId").and_then(|v| v.as_str()),
        "items": allocs,
        "skuAllocations": allocs,
        "sealCode": payload.get("sealCode").and_then(|v| v.as_str()),
        "title": title,
        "content": content,
        "language": language,
        "audioUrl": audio_url,
        "villageId": village_id,
        "status": status,
    });
    let _ = insert_outbox_event(
        &conn,
        &OutboxEvent {
            id: Uuid::new_v4().to_string(),
            service: state.service_name.clone(),
            aggregate_type: "Pamphlet".to_string(),
            aggregate_id: id.clone(),
            operation: "UPSERT".to_string(),
            payload: pamphlet.clone(),
            firestore_collection: "Pamphlets".to_string(),
            created_at: Utc::now(),
            synced_at: None,
        },
    );
    drop(conn);
    let _ = state.outbox_worker.flush_batch().await;

    Ok((StatusCode::CREATED, Json(json!({ "success": true, "pamphlet": pamphlet }))))
}

async fn handle_deduct_pamphlet_stock(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(pamphlet_id): Path<String>,
    Json(payload): Json<serde_json::Value>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let idempotency_key = headers
        .get("x-idempotency-key")
        .or_else(|| headers.get("idempotency-key"))
        .and_then(|h| h.to_str().ok())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(pamphlet_id.as_str())
        .to_string();

    let conn = state.pool.get().map_err(|_| {
        (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": "Database unavailable" } })))
    })?;
    let already_deducted: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM bulk_import_batches WHERE idempotency_key = ?1",
            rusqlite::params![format!("deduct_{}", idempotency_key)],
            |r| r.get(0),
        )
        .unwrap_or(0);
    if already_deducted > 0 {
        return Ok((StatusCode::OK, Json(json!({ "success": true, "deduplicated": true }))));
    }

    let items = payload.get("items").and_then(|v| v.as_array()).cloned().unwrap_or_default();
    validate_pamphlet_items(&conn, &items)?;
    for item in &items {
        let sku_code = item
            .get("skuCode")
            .or_else(|| item.get("skuId"))
            .and_then(|v| v.as_str())
            .unwrap_or("");
        let allocated = item
            .get("allocatedQty")
            .or_else(|| item.get("qty"))
            .and_then(|v| v.as_i64())
            .unwrap_or(0);
        let _ = conn.execute(
            "UPDATE products SET warehouse_stock = MAX(0, warehouse_stock - ?1), updated_at = datetime('now') WHERE sku_id = ?2",
            rusqlite::params![allocated, sku_code],
        );
    }
    let _ = conn.execute(
        "INSERT OR IGNORE INTO bulk_import_batches (batch_id, idempotency_key, supplier_id, response_json, created_at)
         VALUES (?1, ?2, ?3, '{}', datetime('now'))",
        rusqlite::params![format!("ded_{}", Uuid::new_v4().simple()), format!("deduct_{}", idempotency_key), pamphlet_id],
    );
    drop(conn);
    let _ = state.outbox_worker.flush_batch().await;
    Ok((StatusCode::OK, Json(json!({ "success": true, "pamphletId": pamphlet_id, "deductedItems": items.len() }))))
}

async fn handle_update_pamphlet(
    State(state): State<AppState>,
    Path(pamphlet_id): Path<String>,
    Json(payload): Json<serde_json::Value>,
) -> Result<impl IntoResponse, StatusCode> {
    let conn = state.pool.get().map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
    let exists: i64 = conn
        .query_row("SELECT COUNT(*) FROM pamphlets WHERE id = ?1", rusqlite::params![pamphlet_id], |r| r.get(0))
        .unwrap_or(0);
    if exists == 0 {
        let title = payload.get("title").and_then(|v| v.as_str()).unwrap_or("Daily Village Pamphlet");
        let content = payload.get("content").and_then(|v| v.as_str()).unwrap_or("");
        let status = payload.get("status").and_then(|v| v.as_str()).unwrap_or("published");
        let allocs = payload
            .get("skuAllocations")
            .or_else(|| payload.get("items"))
            .cloned()
            .unwrap_or_else(|| json!([]));
        conn.execute(
            "INSERT INTO pamphlets (id, title, content, language, status, sku_allocations_json, created_at, updated_at)
             VALUES (?1, ?2, ?3, 'te', ?4, ?5, datetime('now'), datetime('now'))",
            rusqlite::params![pamphlet_id, title, content, status, allocs.to_string()],
        )
        .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
    } else {
        if let Some(title) = payload.get("title").and_then(|v| v.as_str()) {
            conn.execute(
                "UPDATE pamphlets SET title = ?1, updated_at = datetime('now') WHERE id = ?2",
                rusqlite::params![title, pamphlet_id],
            )
            .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
        }
        if let Some(status) = payload.get("status").and_then(|v| v.as_str()) {
            conn.execute(
                "UPDATE pamphlets SET status = ?1, updated_at = datetime('now') WHERE id = ?2",
                rusqlite::params![status, pamphlet_id],
            )
            .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
        }
        if let Some(content) = payload.get("content").and_then(|v| v.as_str()) {
            conn.execute(
                "UPDATE pamphlets SET content = ?1, updated_at = datetime('now') WHERE id = ?2",
                rusqlite::params![content, pamphlet_id],
            )
            .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
        }
        if let Some(allocs) = payload.get("skuAllocations").or_else(|| payload.get("items")) {
            conn.execute(
                "UPDATE pamphlets SET sku_allocations_json = ?1, updated_at = datetime('now') WHERE id = ?2",
                rusqlite::params![allocs.to_string(), pamphlet_id],
            )
            .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
        }
    }
    let updated_pamphlet = conn
        .query_row(
            "SELECT id, title, content, language, audio_url, village_id, status, created_at, sku_allocations_json FROM pamphlets WHERE id = ?1",
            rusqlite::params![pamphlet_id],
            |row| {
                let alloc_str: String = row.get::<_, Option<String>>(8).unwrap_or(None).unwrap_or_else(|| "[]".to_string());
                let allocs: serde_json::Value = serde_json::from_str(&alloc_str).unwrap_or_else(|_| json!([]));
                Ok(json!({
                    "id": row.get::<_, String>(0)?,
                    "pamphletId": row.get::<_, String>(0)?,
                    "title": row.get::<_, String>(1)?,
                    "content": row.get::<_, String>(2)?,
                    "language": row.get::<_, String>(3)?,
                    "audioUrl": row.get::<_, Option<String>>(4)?,
                    "villageId": row.get::<_, Option<String>>(5)?,
                    "status": row.get::<_, String>(6)?,
                    "createdAt": row.get::<_, String>(7)?,
                    "skuAllocations": allocs,
                    "items": allocs,
                }))
            },
        )
        .unwrap_or_else(|_| payload.clone());
    let _ = insert_outbox_event(
        &conn,
        &OutboxEvent {
            id: Uuid::new_v4().to_string(),
            service: state.service_name.clone(),
            aggregate_type: "Pamphlet".to_string(),
            aggregate_id: pamphlet_id.clone(),
            operation: "UPDATE".to_string(),
            payload: updated_pamphlet.clone(),
            firestore_collection: "Pamphlets".to_string(),
            created_at: Utc::now(),
            synced_at: None,
        },
    );
    drop(conn);
    let _ = state.outbox_worker.flush_batch().await;
    Ok(Json(json!({ "success": true, "pamphletId": pamphlet_id, "pamphlet": updated_pamphlet })))
}

async fn handle_deactivate_pamphlet(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(pamphlet_id): Path<String>,
    Json(payload): Json<serde_json::Value>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let reason = payload.get("reason").and_then(|v| v.as_str()).map(str::trim).unwrap_or("");
    if reason.is_empty() {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": { "code": "INVALID_ARGUMENT", "message": "Audit reason is required." } })),
        ));
    }
    let conn = state.pool.get().map_err(|e| {
        (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } })))
    })?;
    let current_status: String = conn
        .query_row("SELECT status FROM pamphlets WHERE id = ?1", rusqlite::params![pamphlet_id], |r| r.get(0))
        .map_err(|_| (StatusCode::NOT_FOUND, Json(json!({ "error": { "code": "NOT_FOUND", "message": "Pamphlet not found." } }))))?;
    if matches!(current_status.as_str(), "dispatched" | "settled" | "completed") {
        return Err((
            StatusCode::CONFLICT,
            Json(json!({ "error": { "code": "FAILED_PRECONDITION", "message": "Dispatched or settled pamphlets cannot be deactivated." } })),
        ));
    }
    conn.execute(
        "UPDATE pamphlets SET status = 'cancelled', updated_at = datetime('now') WHERE id = ?1",
        rusqlite::params![pamphlet_id],
    )
    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } }))))?;
    let actor_uid = headers.get("x-user-uid").and_then(|h| h.to_str().ok()).unwrap_or("support");
    let _ = insert_outbox_event(
        &conn,
        &OutboxEvent {
            id: Uuid::new_v4().to_string(),
            service: state.service_name.clone(),
            aggregate_type: "Pamphlet".to_string(),
            aggregate_id: pamphlet_id.clone(),
            operation: "UPDATE".to_string(),
            payload: json!({ "id": pamphlet_id, "status": "cancelled", "reason": reason, "actorUid": actor_uid }),
            firestore_collection: "Pamphlets".to_string(),
            created_at: Utc::now(),
            synced_at: None,
        },
    );
    drop(conn);
    let _ = state.outbox_worker.flush_batch().await;
    Ok((StatusCode::OK, Json(json!({ "success": true, "pamphletId": pamphlet_id, "status": "cancelled" }))))
}

#[derive(Debug, Deserialize)]
struct ProductQuery {
    #[serde(rename = "supplierId")]
    supplier_id: Option<String>,
}

fn product_row_to_json(row: &rusqlite::Row<'_>) -> rusqlite::Result<serde_json::Value> {
    let sku_id: String = row.get(0)?;
    Ok(json!({
        "skuId": sku_id,
        "sku_id": sku_id,
        "supplierId": row.get::<_, String>(1)?,
        "name": row.get::<_, String>(2)?,
        "category": row.get::<_, String>(3)?,
        "unit": row.get::<_, String>(4)?,
        "retailInr": row.get::<_, f64>(5)?,
        "priceInr": row.get::<_, f64>(5)?,
        "wholesaleInr": row.get::<_, f64>(6)?,
        "mrpInr": row.get::<_, f64>(7)?,
        "warehouseStock": row.get::<_, i64>(8)?,
        "availableQty": row.get::<_, i64>(8)?,
        "minOrderQty": row.get::<_, i64>(9)?,
        "status": row.get::<_, String>(10)?,
        "createdAt": row.get::<_, String>(11)?,
        "updatedAt": row.get::<_, String>(12)?,
        "unitWeightKg": row.get::<_, f64>(13).unwrap_or(1.0),
        "isPerishable": row.get::<_, i64>(14).unwrap_or(0) != 0,
        "needsRefrigeration": row.get::<_, i64>(15).unwrap_or(0) != 0,
        "isFragile": row.get::<_, i64>(16).unwrap_or(0) != 0,
        "needsServedHot": row.get::<_, i64>(17).unwrap_or(0) != 0,
        "unitValue": row.get::<_, f64>(18).unwrap_or(1.0),
        "unitType": row.get::<_, String>(19).unwrap_or_else(|_| "weight".to_string()),
        "dimensions": {
            "length": row.get::<_, Option<f64>>(20).unwrap_or(None),
            "width": row.get::<_, Option<f64>>(21).unwrap_or(None),
            "height": row.get::<_, Option<f64>>(22).unwrap_or(None),
            "unit": row.get::<_, String>(23).unwrap_or_else(|_| "cm".to_string()),
        },
        "imageUrl": row.get::<_, Option<String>>(24).unwrap_or(None),
    }))
}

const PRODUCT_SELECT_COLS: &str = "sku_id, supplier_id, name, category, unit, retail_inr, wholesale_inr, mrp_inr, warehouse_stock, min_order_qty, status, created_at, updated_at, unit_weight_kg, is_perishable, needs_refrigeration, is_fragile, needs_served_hot, unit_value, unit_type, dim_length, dim_width, dim_height, dim_unit, image_url";

async fn handle_list_products(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(query): Query<ProductQuery>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let caller_role = headers.get("x-user-role").and_then(|h| h.to_str().ok()).unwrap_or("").trim();
    let requested_supplier_id = query
        .supplier_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());

    let effective_supplier_filter: Option<String> = if caller_role == "supplier" {
        let session = require_supplier_session(
            headers.get("x-user-uid").and_then(|h| h.to_str().ok()),
            headers.get("x-user-role").and_then(|h| h.to_str().ok()),
            headers.get("x-user-status").and_then(|h| h.to_str().ok()),
            headers
                .get("x-supplier-id")
                .or_else(|| headers.get("x-supplier-context"))
                .and_then(|h| h.to_str().ok()),
            headers.get("x-correlation-id").and_then(|h| h.to_str().ok()),
        )
        .map_err(|e| {
            let code = StatusCode::from_u16(e.status_code).unwrap_or(StatusCode::FORBIDDEN);
            (code, Json(json!({ "error": { "code": e.code, "message": e.message } })))
        })?;
        if let Some(req_sid) = requested_supplier_id {
            ensure_supplier_scope(&session, req_sid).map_err(|e| {
                let code = StatusCode::from_u16(e.status_code).unwrap_or(StatusCode::FORBIDDEN);
                (code, Json(json!({ "error": { "code": e.code, "message": e.message } })))
            })?;
        }
        Some(session.supplier_id)
    } else {
        requested_supplier_id.map(String::from)
    };

    let conn = state.pool.get().map_err(|e| {
        (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } })))
    })?;
    let items: Vec<serde_json::Value> = if let Some(ref sid) = effective_supplier_filter {
        let sql = format!("SELECT {} FROM products WHERE supplier_id = ?1 ORDER BY updated_at DESC LIMIT 200", PRODUCT_SELECT_COLS);
        let mut stmt = conn
            .prepare(&sql)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } }))))?;
        let rows = stmt
            .query_map(rusqlite::params![sid], product_row_to_json)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } }))))?
            .filter_map(|r| r.ok())
            .collect();
        rows
    } else {
        let sql = format!("SELECT {} FROM products ORDER BY updated_at DESC LIMIT 200", PRODUCT_SELECT_COLS);
        let mut stmt = conn
            .prepare(&sql)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } }))))?;
        let rows = stmt
            .query_map([], product_row_to_json)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } }))))?
            .filter_map(|r| r.ok())
            .collect();
        rows
    };
    Ok(Json(json!({ "success": true, "products": items })))
}

async fn handle_create_product(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(payload): Json<serde_json::Value>,
) -> Result<impl IntoResponse, StatusCode> {
    let sku_id = payload
        .get("skuId")
        .or_else(|| payload.get("sku_id"))
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(String::from)
        .unwrap_or_else(|| format!("sku_{}", Uuid::new_v4().simple()));
    let supplier_id = payload
        .get("supplierId")
        .or_else(|| payload.get("supplier_id"))
        .and_then(|v| v.as_str())
        .or_else(|| headers.get("x-supplier-context").and_then(|v| v.to_str().ok()))
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or(StatusCode::BAD_REQUEST)?;
    let name = payload.get("name").and_then(|v| v.as_str()).unwrap_or("Unnamed SKU").trim();
    let category = payload.get("category").and_then(|v| v.as_str()).unwrap_or("Grains & Pulses");
    let unit = payload.get("unit").and_then(|v| v.as_str()).unwrap_or("kg");
    let retail_inr = payload
        .get("retailInr")
        .or_else(|| payload.get("priceInr"))
        .and_then(|v| v.as_f64())
        .unwrap_or(0.0);
    let wholesale_inr = payload
        .get("wholesaleInr")
        .and_then(|v| v.as_f64())
        .unwrap_or(retail_inr);
    let mrp_inr = payload
        .get("mrpInr")
        .and_then(|v| v.as_f64())
        .unwrap_or(retail_inr);
    let warehouse_stock = payload
        .get("warehouseStock")
        .or_else(|| payload.get("availableQty"))
        .and_then(|v| v.as_i64())
        .unwrap_or(0);
    let min_order_qty = payload
        .get("minOrderQty")
        .and_then(|v| v.as_i64())
        .unwrap_or(1);
    let unit_weight_kg = payload
        .get("unitWeightKg")
        .and_then(|v| v.as_f64())
        .filter(|w| w.is_finite() && *w >= 0.0)
        .unwrap_or(1.0);
    let is_perishable = payload.get("isPerishable").and_then(|v| v.as_bool()).unwrap_or(false);
    let needs_refrigeration = payload.get("needsRefrigeration").and_then(|v| v.as_bool()).unwrap_or(false);
    let is_fragile = payload.get("isFragile").and_then(|v| v.as_bool()).unwrap_or(false);
    let needs_served_hot = payload.get("needsServedHot").and_then(|v| v.as_bool()).unwrap_or(false);
    let unit_value = payload.get("unitValue").and_then(|v| v.as_f64()).filter(|v| v.is_finite() && *v > 0.0).unwrap_or(1.0);
    let unit_type = payload.get("unitType").and_then(|v| v.as_str()).unwrap_or("weight");
    let dims = payload.get("dimensions");
    let dim_length = dims.and_then(|d| d.get("length")).or_else(|| payload.get("dimLength")).and_then(|v| v.as_f64());
    let dim_width = dims.and_then(|d| d.get("width")).or_else(|| payload.get("dimWidth")).and_then(|v| v.as_f64());
    let dim_height = dims.and_then(|d| d.get("height")).or_else(|| payload.get("dimHeight")).and_then(|v| v.as_f64());
    let dim_unit = dims.and_then(|d| d.get("unit")).or_else(|| payload.get("dimUnit")).and_then(|v| v.as_str()).unwrap_or("cm");
    let image_url = payload.get("imageUrl").or_else(|| payload.get("image_url")).and_then(|v| v.as_str()).map(str::trim).filter(|s| !s.is_empty());

    let conn = state.pool.get().map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
    conn.execute(
        "INSERT INTO products (sku_id, supplier_id, name, category, unit, retail_inr, wholesale_inr, mrp_inr, warehouse_stock, min_order_qty, unit_weight_kg, is_perishable, needs_refrigeration, is_fragile, needs_served_hot, unit_value, unit_type, dim_length, dim_width, dim_height, dim_unit, image_url, status, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22, 'active', datetime('now'), datetime('now'))
         ON CONFLICT(sku_id) DO UPDATE SET
           supplier_id = excluded.supplier_id,
           name = excluded.name,
           category = excluded.category,
           unit = excluded.unit,
           retail_inr = excluded.retail_inr,
           wholesale_inr = excluded.wholesale_inr,
           mrp_inr = excluded.mrp_inr,
           warehouse_stock = excluded.warehouse_stock,
           min_order_qty = excluded.min_order_qty,
           unit_weight_kg = excluded.unit_weight_kg,
           is_perishable = excluded.is_perishable,
           needs_refrigeration = excluded.needs_refrigeration,
           is_fragile = excluded.is_fragile,
           needs_served_hot = excluded.needs_served_hot,
           unit_value = excluded.unit_value,
           unit_type = excluded.unit_type,
           dim_length = excluded.dim_length,
           dim_width = excluded.dim_width,
           dim_height = excluded.dim_height,
           dim_unit = excluded.dim_unit,
           image_url = COALESCE(excluded.image_url, products.image_url),
           updated_at = datetime('now')",
        rusqlite::params![
            sku_id,
            supplier_id,
            name,
            category,
            unit,
            retail_inr,
            wholesale_inr,
            mrp_inr,
            warehouse_stock,
            min_order_qty,
            unit_weight_kg,
            if is_perishable { 1 } else { 0 },
            if needs_refrigeration { 1 } else { 0 },
            if is_fragile { 1 } else { 0 },
            if needs_served_hot { 1 } else { 0 },
            unit_value,
            unit_type,
            dim_length,
            dim_width,
            dim_height,
            dim_unit,
            image_url,
        ],
    )
    .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;

    let product = json!({
        "skuId": sku_id,
        "sku_id": sku_id,
        "supplierId": supplier_id,
        "name": name,
        "category": category,
        "unit": unit,
        "unitValue": unit_value,
        "unitType": unit_type,
        "unitWeightKg": unit_weight_kg,
        "isPerishable": is_perishable,
        "needsRefrigeration": needs_refrigeration,
        "isFragile": is_fragile,
        "needsServedHot": needs_served_hot,
        "dimensions": {
            "length": dim_length,
            "width": dim_width,
            "height": dim_height,
            "unit": dim_unit,
        },
        "retailInr": retail_inr,
        "priceInr": retail_inr,
        "wholesaleInr": wholesale_inr,
        "mrpInr": mrp_inr,
        "warehouseStock": warehouse_stock,
        "availableQty": warehouse_stock,
        "minOrderQty": min_order_qty,
        "imageUrl": image_url,
        "status": "active",
    });

    let _ = insert_outbox_event(
        &conn,
        &OutboxEvent {
            id: Uuid::new_v4().to_string(),
            service: state.service_name.clone(),
            aggregate_type: "Product".to_string(),
            aggregate_id: sku_id.clone(),
            operation: "UPSERT".to_string(),
            payload: product.clone(),
            firestore_collection: "Products".to_string(),
            created_at: Utc::now(),
            synced_at: None,
        },
    );
    drop(conn);
    let _ = state.outbox_worker.flush_batch().await;

    Ok((StatusCode::CREATED, Json(json!({ "success": true, "product": product }))))
}

async fn handle_update_product(
    State(state): State<AppState>,
    Path(sku_id): Path<String>,
    Json(payload): Json<serde_json::Value>,
) -> Result<impl IntoResponse, StatusCode> {
    let conn = state.pool.get().map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
    let mut effective_sku_id = sku_id.clone();
    if let Some(new_sku) = payload.get("newSkuId").or_else(|| payload.get("skuId")).and_then(|v| v.as_str()).map(str::trim).filter(|s| !s.is_empty()) {
        if new_sku != sku_id {
            let exists: i64 = conn.query_row("SELECT COUNT(*) FROM products WHERE sku_id = ?1", rusqlite::params![new_sku], |r| r.get(0)).unwrap_or(0);
            if exists > 0 {
                return Err(StatusCode::CONFLICT);
            }
            let old_exists: i64 = conn.query_row("SELECT COUNT(*) FROM products WHERE sku_id = ?1", rusqlite::params![sku_id], |r| r.get(0)).unwrap_or(0);
            if old_exists > 0 {
                conn.execute("UPDATE products SET sku_id = ?1, updated_at = datetime('now') WHERE sku_id = ?2", rusqlite::params![new_sku, sku_id])
                    .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
                let _ = insert_outbox_event(
                    &conn,
                    &OutboxEvent {
                        id: Uuid::new_v4().to_string(),
                        service: state.service_name.clone(),
                        aggregate_type: "Product".to_string(),
                        aggregate_id: sku_id.clone(),
                        operation: "DELETE".to_string(),
                        payload: json!({}),
                        firestore_collection: "Products".to_string(),
                        created_at: Utc::now(),
                        synced_at: None,
                    },
                );
            }
            effective_sku_id = new_sku.to_string();
        }
    }
    let exists_eff: i64 = conn
        .query_row("SELECT COUNT(*) FROM products WHERE sku_id = ?1", rusqlite::params![effective_sku_id], |r| r.get(0))
        .unwrap_or(0);
    if exists_eff == 0 {
        let supplier_id = payload.get("supplierId").and_then(|v| v.as_str()).unwrap_or("sup_default");
        let name = payload.get("name").and_then(|v| v.as_str()).unwrap_or(&effective_sku_id);
        let category = payload.get("category").and_then(|v| v.as_str()).unwrap_or("Grains & Pulses");
        let unit = payload.get("unit").and_then(|v| v.as_str()).unwrap_or("unit");
        let retail_inr = payload.get("retailInr").or_else(|| payload.get("priceInr")).and_then(|v| v.as_f64()).unwrap_or(0.0);
        let wholesale_inr = payload.get("wholesaleInr").and_then(|v| v.as_f64()).unwrap_or(retail_inr);
        let mrp_inr = payload.get("mrpInr").and_then(|v| v.as_f64()).unwrap_or(retail_inr);
        let warehouse_stock = payload.get("warehouseStock").and_then(|v| v.as_i64()).unwrap_or(0);
        let status = payload.get("status").and_then(|v| v.as_str()).unwrap_or("active");
        conn.execute(
            "INSERT INTO products (sku_id, supplier_id, name, category, unit, retail_inr, wholesale_inr, mrp_inr, warehouse_stock, status, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, datetime('now'), datetime('now'))",
            rusqlite::params![effective_sku_id, supplier_id, name, category, unit, retail_inr, wholesale_inr, mrp_inr, warehouse_stock, status],
        )
        .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
    }
    if let Some(img) = payload.get("imageUrl").or_else(|| payload.get("image_url")).and_then(|v| v.as_str()) {
        let _ = conn.execute("UPDATE products SET image_url = ?1, updated_at = datetime('now') WHERE sku_id = ?2", rusqlite::params![img.trim(), effective_sku_id]);
    }
    if let Some(name) = payload.get("name").and_then(|v| v.as_str()) {
        let _ = conn.execute("UPDATE products SET name = ?1, updated_at = datetime('now') WHERE sku_id = ?2", rusqlite::params![name, effective_sku_id]);
    }
    if let Some(v) = payload.get("retailInr").or_else(|| payload.get("priceInr")).and_then(|v| v.as_f64()) {
        let _ = conn.execute("UPDATE products SET retail_inr = ?1, updated_at = datetime('now') WHERE sku_id = ?2", rusqlite::params![v, effective_sku_id]);
    }
    if let Some(v) = payload.get("wholesaleInr").and_then(|v| v.as_f64()) {
        let _ = conn.execute("UPDATE products SET wholesale_inr = ?1, updated_at = datetime('now') WHERE sku_id = ?2", rusqlite::params![v, effective_sku_id]);
    }
    if let Some(v) = payload.get("mrpInr").and_then(|v| v.as_f64()) {
        let _ = conn.execute("UPDATE products SET mrp_inr = ?1, updated_at = datetime('now') WHERE sku_id = ?2", rusqlite::params![v, effective_sku_id]);
    }
    if let Some(v) = payload.get("warehouseStock").and_then(|v| v.as_i64()) {
        let _ = conn.execute("UPDATE products SET warehouse_stock = ?1, updated_at = datetime('now') WHERE sku_id = ?2", rusqlite::params![v, effective_sku_id]);
    }
    if let Some(v) = payload.get("status").and_then(|v| v.as_str()) {
        let _ = conn.execute("UPDATE products SET status = ?1, updated_at = datetime('now') WHERE sku_id = ?2", rusqlite::params![v, effective_sku_id]);
    }
    if let Some(v) = payload.get("category").and_then(|v| v.as_str()) {
        let _ = conn.execute("UPDATE products SET category = ?1, updated_at = datetime('now') WHERE sku_id = ?2", rusqlite::params![v, effective_sku_id]);
    }
    if let Some(v) = payload.get("unit").and_then(|v| v.as_str()) {
        let _ = conn.execute("UPDATE products SET unit = ?1, updated_at = datetime('now') WHERE sku_id = ?2", rusqlite::params![v, effective_sku_id]);
    }
    if let Some(v) = payload.get("unitWeightKg").and_then(|v| v.as_f64()).filter(|w| w.is_finite() && *w >= 0.0) {
        let _ = conn.execute("UPDATE products SET unit_weight_kg = ?1, updated_at = datetime('now') WHERE sku_id = ?2", rusqlite::params![v, effective_sku_id]);
    }
    if let Some(v) = payload.get("unitValue").and_then(|v| v.as_f64()).filter(|w| w.is_finite() && *w > 0.0) {
        let _ = conn.execute("UPDATE products SET unit_value = ?1, updated_at = datetime('now') WHERE sku_id = ?2", rusqlite::params![v, effective_sku_id]);
    }
    if let Some(v) = payload.get("unitType").and_then(|v| v.as_str()) {
        let _ = conn.execute("UPDATE products SET unit_type = ?1, updated_at = datetime('now') WHERE sku_id = ?2", rusqlite::params![v, effective_sku_id]);
    }
    if let Some(dims) = payload.get("dimensions") {
        if let Some(v) = dims.get("length").and_then(|x| x.as_f64()) {
            let _ = conn.execute("UPDATE products SET dim_length = ?1, updated_at = datetime('now') WHERE sku_id = ?2", rusqlite::params![v, effective_sku_id]);
        }
        if let Some(v) = dims.get("width").and_then(|x| x.as_f64()) {
            let _ = conn.execute("UPDATE products SET dim_width = ?1, updated_at = datetime('now') WHERE sku_id = ?2", rusqlite::params![v, effective_sku_id]);
        }
        if let Some(v) = dims.get("height").and_then(|x| x.as_f64()) {
            let _ = conn.execute("UPDATE products SET dim_height = ?1, updated_at = datetime('now') WHERE sku_id = ?2", rusqlite::params![v, effective_sku_id]);
        }
        if let Some(v) = dims.get("unit").and_then(|x| x.as_str()) {
            let _ = conn.execute("UPDATE products SET dim_unit = ?1, updated_at = datetime('now') WHERE sku_id = ?2", rusqlite::params![v, effective_sku_id]);
        }
    }
    for (field, col) in [
        ("isPerishable", "is_perishable"),
        ("needsRefrigeration", "needs_refrigeration"),
        ("isFragile", "is_fragile"),
        ("needsServedHot", "needs_served_hot"),
    ] {
        if let Some(b) = payload.get(field).and_then(|v| v.as_bool()) {
            let sql = format!("UPDATE products SET {} = ?1, updated_at = datetime('now') WHERE sku_id = ?2", col);
            let _ = conn.execute(&sql, rusqlite::params![if b { 1 } else { 0 }, effective_sku_id]);
        }
    }

    let select_sql = format!("SELECT {} FROM products WHERE sku_id = ?1", PRODUCT_SELECT_COLS);
    let product = conn
        .query_row(
            &select_sql,
            rusqlite::params![effective_sku_id],
            product_row_to_json,
        )
        .map_err(|_| StatusCode::NOT_FOUND)?;

    let _ = insert_outbox_event(
        &conn,
        &OutboxEvent {
            id: Uuid::new_v4().to_string(),
            service: state.service_name.clone(),
            aggregate_type: "Product".to_string(),
            aggregate_id: effective_sku_id.clone(),
            operation: if effective_sku_id != sku_id { "UPSERT" } else { "UPDATE" }.to_string(),
            payload: product.clone(),
            firestore_collection: "Products".to_string(),
            created_at: Utc::now(),
            synced_at: None,
        },
    );
    drop(conn);
    let _ = state.outbox_worker.flush_batch().await;
    Ok(Json(json!({ "success": true, "product": product })))
}

async fn handle_deactivate_inventory(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(sku_id): Path<String>,
    Json(payload): Json<serde_json::Value>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let reason = payload.get("reason").and_then(|v| v.as_str()).map(str::trim).unwrap_or("");
    if reason.is_empty() {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": { "code": "INVALID_ARGUMENT", "message": "Audit reason is required." } })),
        ));
    }
    let conn = state.pool.get().map_err(|e| {
        (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } })))
    })?;
    let updated = conn
        .execute("UPDATE products SET status = 'inactive', updated_at = datetime('now') WHERE sku_id = ?1", rusqlite::params![sku_id])
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } }))))?;
    if updated == 0 {
        return Err((
            StatusCode::NOT_FOUND,
            Json(json!({ "error": { "code": "NOT_FOUND", "message": "Inventory SKU not found." } })),
        ));
    }
    let actor_uid = headers.get("x-user-uid").and_then(|h| h.to_str().ok()).unwrap_or("support");
    let _ = insert_outbox_event(
        &conn,
        &OutboxEvent {
            id: Uuid::new_v4().to_string(),
            service: state.service_name.clone(),
            aggregate_type: "Product".to_string(),
            aggregate_id: sku_id.clone(),
            operation: "UPDATE".to_string(),
            payload: json!({ "skuId": sku_id, "status": "inactive", "reason": reason, "actorUid": actor_uid }),
            firestore_collection: "Products".to_string(),
            created_at: Utc::now(),
            synced_at: None,
        },
    );
    drop(conn);
    let _ = state.outbox_worker.flush_batch().await;
    Ok((StatusCode::OK, Json(json!({ "success": true, "skuId": sku_id, "status": "inactive" }))))
}

async fn handle_adjust_product_stock(
    State(state): State<AppState>,
    Path(sku_id): Path<String>,
    Json(payload): Json<serde_json::Value>,
) -> Result<impl IntoResponse, StatusCode> {
    let conn = state.pool.get().map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
    if let Some(delta) = payload.get("delta").and_then(|v| v.as_i64()) {
        conn.execute(
            "UPDATE products SET warehouse_stock = MAX(0, warehouse_stock + ?1), updated_at = datetime('now') WHERE sku_id = ?2",
            rusqlite::params![delta, sku_id],
        )
        .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
    } else if let Some(qty) = payload.get("warehouseStock").or_else(|| payload.get("quantity")).and_then(|v| v.as_i64()) {
        conn.execute(
            "UPDATE products SET warehouse_stock = MAX(0, ?1), updated_at = datetime('now') WHERE sku_id = ?2",
            rusqlite::params![qty, sku_id],
        )
        .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
    }

    let select_sql = format!("SELECT {} FROM products WHERE sku_id = ?1", PRODUCT_SELECT_COLS);
    let product = conn
        .query_row(
            &select_sql,
            rusqlite::params![sku_id],
            product_row_to_json,
        )
        .map_err(|_| StatusCode::NOT_FOUND)?;

    let _ = insert_outbox_event(
        &conn,
        &OutboxEvent {
            id: Uuid::new_v4().to_string(),
            service: state.service_name.clone(),
            aggregate_type: "Product".to_string(),
            aggregate_id: sku_id.clone(),
            operation: "STOCK_ADJUST".to_string(),
            payload: product.clone(),
            firestore_collection: "Products".to_string(),
            created_at: Utc::now(),
            synced_at: None,
        },
    );
    drop(conn);
    let _ = state.outbox_worker.flush_batch().await;
    Ok(Json(json!({ "success": true, "product": product })))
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
        "role": "Pamphlet Broadcast, Geospatial Search & Local Feeds (EPIC-03)",
        "database": {
            "engine": "sqlite-wal",
            "name": "pamphlet.db",
            "status": if db_ok { "connected" } else { "disconnected" }
        },
        "firebase": {
            "status": "connected",
            "target": "Firestore & Storage via Bridge",
            "collection": "Pamphlets"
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

fn upsert_product_from_firestore(conn: &rusqlite::Connection, doc_id: &str, item: &serde_json::Value) -> Result<(), rusqlite::Error> {
    let sku_id = item
        .get("skuId")
        .or_else(|| item.get("sku_id"))
        .or_else(|| item.get("productId"))
        .or_else(|| item.get("id"))
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .unwrap_or(doc_id);
    let sup = item
        .get("supplierId")
        .or_else(|| item.get("supplier_id"))
        .and_then(|v| v.as_str())
        .unwrap_or("");
    let name = item.get("name").and_then(|v| v.as_str()).unwrap_or(sku_id);
    let cat = item.get("category").and_then(|v| v.as_str()).unwrap_or("Grains & Pulses");
    let unit = item.get("unit").and_then(|v| v.as_str()).unwrap_or("kg");
    let retail = item
        .get("retailInr")
        .or_else(|| item.get("retail_inr"))
        .or_else(|| item.get("priceInr"))
        .or_else(|| item.get("price_inr"))
        .or_else(|| item.get("price"))
        .and_then(|v| v.as_f64())
        .unwrap_or(0.0);
    let wholesale = item
        .get("wholesaleInr")
        .or_else(|| item.get("wholesale_inr"))
        .and_then(|v| v.as_f64())
        .unwrap_or(retail);
    let mrp = item
        .get("mrpInr")
        .or_else(|| item.get("mrp_inr"))
        .and_then(|v| v.as_f64())
        .unwrap_or(retail);
    let stock = item
        .get("warehouseStock")
        .or_else(|| item.get("warehouse_stock"))
        .or_else(|| item.get("availableQty"))
        .or_else(|| item.get("available_qty"))
        .or_else(|| item.get("stockQty"))
        .or_else(|| item.get("stock"))
        .and_then(|v| v.as_i64())
        .unwrap_or(0);
    let status = item.get("status").and_then(|v| v.as_str()).unwrap_or("active");
    conn.execute(
        "INSERT INTO products (sku_id, supplier_id, name, category, unit, retail_inr, wholesale_inr, mrp_inr, warehouse_stock, status)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
         ON CONFLICT(sku_id) DO UPDATE SET
           supplier_id = CASE WHEN excluded.supplier_id != '' THEN excluded.supplier_id ELSE products.supplier_id END,
           name = excluded.name,
           retail_inr = CASE WHEN excluded.retail_inr > 0 THEN excluded.retail_inr ELSE products.retail_inr END,
           wholesale_inr = CASE WHEN excluded.wholesale_inr > 0 THEN excluded.wholesale_inr ELSE products.wholesale_inr END,
           mrp_inr = CASE WHEN excluded.mrp_inr > 0 THEN excluded.mrp_inr ELSE products.mrp_inr END,
           warehouse_stock = excluded.warehouse_stock,
           status = excluded.status,
           updated_at = datetime('now')",
        rusqlite::params![sku_id, sup, name, cat, unit, retail, wholesale, mrp, stock, status],
    )?;
    Ok(())
}

fn upsert_pamphlet_from_firestore(conn: &rusqlite::Connection, doc_id: &str, item: &serde_json::Value) -> Result<(), rusqlite::Error> {
    let id = item
        .get("pamphletId")
        .or_else(|| item.get("pamphlet_id"))
        .or_else(|| item.get("id"))
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .unwrap_or(doc_id);
    let title = item.get("title").and_then(|v| v.as_str()).unwrap_or(id);
    let content = item.get("content").and_then(|v| v.as_str()).unwrap_or("");
    let lang = item.get("language").and_then(|v| v.as_str()).unwrap_or("te");
    let audio = item.get("audioUrl").or_else(|| item.get("audio_url")).and_then(|v| v.as_str());
    let vid = item.get("villageId").or_else(|| item.get("village_id")).and_then(|v| v.as_str());
    let status = item.get("status").and_then(|v| v.as_str()).unwrap_or("published");
    let allocs = item
        .get("skuAllocations")
        .or_else(|| item.get("items"))
        .cloned()
        .or_else(|| {
            item.get("sku_allocations")
                .and_then(|v| v.as_str())
                .and_then(|s| serde_json::from_str::<serde_json::Value>(s).ok())
        })
        .unwrap_or_else(|| json!([]));
    let sup = item
        .get("supplierId")
        .or_else(|| item.get("supplier_id"))
        .and_then(|v| v.as_str());
    conn.execute(
        "INSERT INTO pamphlets (id, title, content, language, audio_url, village_id, status, sku_allocations_json, supplier_id)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
         ON CONFLICT(id) DO UPDATE SET
           title = excluded.title,
           content = excluded.content,
           village_id = COALESCE(excluded.village_id, pamphlets.village_id),
           status = excluded.status,
           supplier_id = COALESCE(excluded.supplier_id, pamphlets.supplier_id),
           sku_allocations_json = CASE WHEN excluded.sku_allocations_json != '[]' THEN excluded.sku_allocations_json ELSE pamphlets.sku_allocations_json END,
           updated_at = datetime('now')",
        rusqlite::params![id, title, content, lang, audio, vid, status, allocs.to_string(), sup],
    )?;
    Ok(())
}

async fn reconcile_pamphlets_from_firestore(state: &AppState) -> Result<(usize, usize, usize), String> {
    let client = BridgeClient::new(state.bridge_url.clone());
    let mut upserted = 0usize;
    let mut deleted = 0usize;
    let mut remote_count = 0usize;
    let conn = state.pool.get().map_err(|e| e.to_string())?;

    if let Ok(items) = client.get_collection("Products", 500).await {
        let mut rids = std::collections::HashSet::new();
        for item in &items {
            let id = item.get("skuId").or_else(|| item.get("sku_id")).or_else(|| item.get("id")).and_then(|v| v.as_str()).unwrap_or("");
            if id.is_empty() { continue; }
            rids.insert(id.to_string());
            if upsert_product_from_firestore(&conn, id, item).is_ok() { upserted += 1; } else { record_sync_error(&conn); }
        }
        let pending: std::collections::HashSet<String> = conn.prepare("SELECT aggregate_id FROM outbox_events WHERE firestore_collection = 'Products' AND synced_at IS NULL").ok().and_then(|mut s| s.query_map([], |r| r.get::<_, String>(0)).ok().map(|rs| rs.flatten().collect())).unwrap_or_default();
        let locals: Vec<String> = conn.prepare("SELECT sku_id FROM products").ok().and_then(|mut s| s.query_map([], |r| r.get::<_, String>(0)).ok().map(|rs| rs.flatten().collect())).unwrap_or_default();
        for lid in locals {
            if !rids.contains(&lid) && !pending.contains(&lid) {
                if conn.execute("DELETE FROM products WHERE sku_id = ?1", rusqlite::params![lid]).is_ok() { deleted += 1; }
            }
        }
        remote_count += items.len();
    }

    let pam_items = client.get_collection("Pamphlets", 500).await?;
    remote_count += pam_items.len();
    let mut pids = std::collections::HashSet::new();
    for item in &pam_items {
        let id = item.get("pamphletId").or_else(|| item.get("id")).and_then(|v| v.as_str()).unwrap_or("");
        if id.is_empty() { continue; }
        pids.insert(id.to_string());
        if upsert_pamphlet_from_firestore(&conn, id, item).is_ok() { upserted += 1; } else { record_sync_error(&conn); }
    }
    let pending: std::collections::HashSet<String> = conn.prepare("SELECT aggregate_id FROM outbox_events WHERE firestore_collection = 'Pamphlets' AND synced_at IS NULL").ok().and_then(|mut s| s.query_map([], |r| r.get::<_, String>(0)).ok().map(|rs| rs.flatten().collect())).unwrap_or_default();
    let locals: Vec<String> = conn.prepare("SELECT id FROM pamphlets").ok().and_then(|mut s| s.query_map([], |r| r.get::<_, String>(0)).ok().map(|rs| rs.flatten().collect())).unwrap_or_default();
    for lid in locals {
        if !pids.contains(&lid) && !pending.contains(&lid) {
            if conn.execute("DELETE FROM pamphlets WHERE id = ?1", rusqlite::params![lid]).is_ok() { deleted += 1; }
        }
    }

    record_reconcile_run(&conn);
    Ok((upserted, deleted, remote_count))
}

async fn handle_reconcile(State(state): State<AppState>) -> impl IntoResponse {
    match reconcile_pamphlets_from_firestore(&state).await {
        Ok((upserted, deleted, remote_count)) => (
            StatusCode::OK,
            Json(json!({ "reconciled": true, "service": state.service_name, "collection": "Pamphlets,Products", "remoteCount": remote_count, "upserted": upserted, "deleted": deleted, "timestamp": Utc::now().to_rfc3339() })),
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
    if payload.collection == "Pamphlets" {
        if is_delete_change(&payload.change_type) {
            let _ = conn.execute("DELETE FROM pamphlets WHERE id = ?1", rusqlite::params![payload.id]);
            record_inbound_delete(&conn);
            return Ok(Json(json!({ "status": "deleted", "id": payload.id, "collection": payload.collection })));
        }
        if upsert_pamphlet_from_firestore(&conn, &payload.id, &payload.data).is_ok() { record_inbound_upsert(&conn); } else { record_sync_error(&conn); }
    } else if payload.collection == "Products" {
        if is_delete_change(&payload.change_type) {
            let _ = conn.execute("DELETE FROM products WHERE sku_id = ?1", rusqlite::params![payload.id]);
            record_inbound_delete(&conn);
            return Ok(Json(json!({ "status": "deleted", "id": payload.id, "collection": payload.collection })));
        }
        if upsert_product_from_firestore(&conn, &payload.id, &payload.data).is_ok() { record_inbound_upsert(&conn); } else { record_sync_error(&conn); }
    }
    Ok(Json(json!({ "acknowledged": true, "id": payload.id, "collection": payload.collection })))
}

async fn handle_create_inventory(
    State(state): State<AppState>,
    headers: HeaderMap,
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

    let supplier_id = payload.get("supplierId").and_then(|v| v.as_str()).map(str::trim).unwrap_or("");
    let sku_code = payload.get("skuCode").and_then(|v| v.as_str()).map(str::trim).unwrap_or("");
    let name = payload.get("name").and_then(|v| v.as_str()).map(str::trim).unwrap_or("");
    let unit = payload.get("unit").and_then(|v| v.as_str()).map(str::trim).unwrap_or("");
    let base_price = payload.get("basePriceInr").and_then(|v| v.as_f64());
    let stock_qty = payload.get("stockQty").and_then(|v| v.as_i64());

    if supplier_id.is_empty()
        || sku_code.is_empty()
        || name.is_empty()
        || unit.is_empty()
        || base_price.map(|p| p < 0.0).unwrap_or(true)
        || stock_qty.map(|q| q < 0).unwrap_or(true)
    {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": { "code": "INVALID_ARGUMENT", "message": "supplierId, skuCode, name, unit, basePriceInr >= 0, and stockQty >= 0 are required." } })),
        ));
    }

    let price = base_price.unwrap();
    let qty = stock_qty.unwrap();
    let category = payload.get("category").and_then(|v| v.as_str()).unwrap_or("Grains & Pulses");
    let conn = state.pool.get().map_err(|e| {
        (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } })))
    })?;
    conn.execute(
        "INSERT INTO products (sku_id, supplier_id, name, category, unit, retail_inr, wholesale_inr, mrp_inr, warehouse_stock, status, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, 'active', datetime('now'))
         ON CONFLICT(sku_id) DO UPDATE SET name = excluded.name, unit = excluded.unit, retail_inr = excluded.retail_inr, warehouse_stock = excluded.warehouse_stock, updated_at = datetime('now')",
        rusqlite::params![sku_code, supplier_id, name, category, unit, price, (price * 0.92).round(), price, qty],
    )
    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } }))))?;

    let item_doc = json!({
        "skuId": sku_code,
        "skuCode": sku_code,
        "supplierId": supplier_id,
        "name": name,
        "unit": unit,
        "basePriceInr": price,
        "stockQty": qty,
        "category": category,
        "hsnCode": payload.get("hsnCode").and_then(|v| v.as_str()),
        "imageUrl": payload.get("imageUrl").and_then(|v| v.as_str()),
    });
    let audit_doc = logikchain_common::build_audit_entry(logikchain_common::AuditEntryInput {
        actor_uid: session.uid,
        actor_role: session.role,
        correlation_id: session.correlation_id,
        on_behalf_of_id: Some(supplier_id.to_string()),
        action: "CREATE_INVENTORY_ITEM".to_string(),
        target_collection: "Products".to_string(),
        target_id: sku_code.to_string(),
        before: json!({}),
        after: item_doc.clone(),
        reason: "Support inventory creation".to_string(),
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
    Ok((StatusCode::CREATED, Json(json!({ "success": true, "item": item_doc }))))
}

async fn handle_bulk_inventory_upsert(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(supplier_id): Path<String>,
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
    ensure_supplier_scope(&session, &supplier_id).map_err(|e| {
        let code = StatusCode::from_u16(e.status_code).unwrap_or(StatusCode::FORBIDDEN);
        (code, Json(json!({ "error": { "code": e.code, "message": e.message } })))
    })?;

    let idempotency_key = headers
        .get("x-idempotency-key")
        .or_else(|| headers.get("idempotency-key"))
        .and_then(|h| h.to_str().ok())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("")
        .to_string();

    let rows = payload
        .get("items")
        .and_then(|v| v.as_array())
        .ok_or_else(|| {
            (
                StatusCode::BAD_REQUEST,
                Json(json!({ "error": { "code": "INVALID_ARGUMENT", "message": "items array is required." } })),
            )
        })?;

    let conn = state.pool.get().map_err(|e| {
        (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } })))
    })?;

    if !idempotency_key.is_empty() {
        if let Ok(existing_json) = conn.query_row(
            "SELECT response_json FROM bulk_import_batches WHERE idempotency_key = ?1 AND supplier_id = ?2",
            rusqlite::params![idempotency_key, supplier_id],
            |r| r.get::<_, String>(0),
        ) {
            if let Ok(parsed) = serde_json::from_str::<serde_json::Value>(&existing_json) {
                return Ok((StatusCode::OK, Json(parsed)));
            }
        }
    }

    let mut valid_count: i64 = 0;
    let mut errors: Vec<serde_json::Value> = Vec::new();
    for (idx, row) in rows.iter().enumerate() {
        let row_num = idx + 1;
        let sku_code = row
            .get("skuCode")
            .or_else(|| row.get("skuId"))
            .and_then(|v| v.as_str())
            .map(str::trim)
            .unwrap_or("");
        let name = row.get("name").and_then(|v| v.as_str()).map(str::trim).unwrap_or("");
        let unit = row.get("unit").and_then(|v| v.as_str()).map(str::trim).unwrap_or("");
        let base_price = row
            .get("basePriceInr")
            .or_else(|| row.get("priceInr"))
            .and_then(|v| v.as_f64());
        let stock_qty = row
            .get("stockQty")
            .or_else(|| row.get("availableQty"))
            .and_then(|v| v.as_i64());

        if sku_code.is_empty() {
            errors.push(json!({ "rowNumber": row_num, "skuCode": "", "field": "skuCode", "message": "skuCode is required" }));
            continue;
        }
        if name.is_empty() {
            errors.push(json!({ "rowNumber": row_num, "skuCode": sku_code, "field": "name", "message": "name is required" }));
            continue;
        }
        if unit.is_empty() {
            errors.push(json!({ "rowNumber": row_num, "skuCode": sku_code, "field": "unit", "message": "unit is required" }));
            continue;
        }
        let Some(price) = base_price.filter(|p| *p >= 0.0) else {
            errors.push(json!({ "rowNumber": row_num, "skuCode": sku_code, "field": "basePriceInr", "message": "basePriceInr must be >= 0" }));
            continue;
        };
        let Some(qty) = stock_qty.filter(|q| *q >= 0) else {
            errors.push(json!({ "rowNumber": row_num, "skuCode": sku_code, "field": "stockQty", "message": "stockQty must be >= 0" }));
            continue;
        };

        let category = row.get("category").and_then(|v| v.as_str()).unwrap_or("Grains & Pulses");
        let wholesale = row.get("wholesaleInr").and_then(|v| v.as_f64()).unwrap_or((price * 0.92).round());
        let mrp = row.get("mrpInr").and_then(|v| v.as_f64()).unwrap_or(price);

        let existing_owner: Option<String> = conn
            .query_row("SELECT supplier_id FROM products WHERE sku_id = ?1", rusqlite::params![sku_code], |r| r.get(0))
            .ok();
        if let Some(owner) = existing_owner {
            if owner != supplier_id {
                errors.push(json!({ "rowNumber": row_num, "skuCode": sku_code, "field": "skuCode", "message": "SKU belongs to another supplier" }));
                continue;
            }
        }

        let res = conn.execute(
            "INSERT INTO products (sku_id, supplier_id, name, category, unit, retail_inr, wholesale_inr, mrp_inr, warehouse_stock, status, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, 'active', datetime('now'))
             ON CONFLICT(sku_id) DO UPDATE SET
                name = excluded.name,
                category = excluded.category,
                unit = excluded.unit,
                retail_inr = excluded.retail_inr,
                wholesale_inr = excluded.wholesale_inr,
                mrp_inr = excluded.mrp_inr,
                warehouse_stock = excluded.warehouse_stock,
                status = 'active',
                updated_at = datetime('now')",
            rusqlite::params![sku_code, supplier_id, name, category, unit, price, wholesale, mrp, qty],
        );
        if res.is_ok() {
            valid_count += 1;
            let prod_doc = json!({
                "skuId": sku_code,
                "skuCode": sku_code,
                "supplierId": supplier_id,
                "name": name,
                "category": category,
                "unit": unit,
                "priceInr": price,
                "basePriceInr": price,
                "wholesaleInr": wholesale,
                "mrpInr": mrp,
                "warehouseStock": qty,
                "availableQty": qty,
                "stockQty": qty,
                "status": "active"
            });
            let _ = insert_outbox_event(
                &conn,
                &OutboxEvent {
                    id: Uuid::new_v4().to_string(),
                    service: state.service_name.clone(),
                    aggregate_type: "InventoryItem".to_string(),
                    aggregate_id: sku_code.to_string(),
                    operation: "UPSERT".to_string(),
                    payload: prod_doc,
                    firestore_collection: "Products".to_string(),
                    created_at: Utc::now(),
                    synced_at: None,
                },
            );
        } else {
            errors.push(json!({ "rowNumber": row_num, "skuCode": sku_code, "field": "db", "message": "Database write failed" }));
        }
    }

    let batch_id = format!("batch_{}", Uuid::new_v4().simple());
    let total_rows = rows.len() as i64;
    let failed_rows = errors.len() as i64;
    let resp = json!({
        "success": true,
        "batchId": batch_id,
        "idempotencyKey": idempotency_key,
        "supplierId": supplier_id,
        "totalRows": total_rows,
        "validRows": valid_count,
        "failedRows": failed_rows,
        "errors": errors
    });
    let _ = conn.execute(
        "INSERT OR IGNORE INTO bulk_import_batches (batch_id, idempotency_key, supplier_id, response_json, created_at)
         VALUES (?1, ?2, ?3, ?4, datetime('now'))",
        rusqlite::params![batch_id, idempotency_key, supplier_id, resp.to_string()],
    );
    let audit_doc = build_supplier_audit_entry(
        &session,
        "BULK_INVENTORY_UPSERT",
        "Products",
        &batch_id,
        json!({}),
        json!({ "totalRows": total_rows, "validRows": valid_count, "failedRows": failed_rows }),
        "Bulk supplier inventory upload",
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
    Ok((StatusCode::OK, Json(resp)))
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    tracing_subscriber::fmt::init();
    dotenvy::dotenv().ok();

    let service_name = "pamphlet-service".to_string();
    let port: u16 = std::env::var("PORT")
        .unwrap_or_else(|_| "4004".to_string())
        .parse()
        .unwrap_or(4004);

    let db_path = std::env::var("DATABASE_PATH").unwrap_or_else(|_| "/data/pamphlet.db".to_string());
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
            "CREATE TABLE IF NOT EXISTS pamphlets (
                id TEXT PRIMARY KEY,
                title TEXT NOT NULL,
                content TEXT NOT NULL,
                language TEXT NOT NULL DEFAULT 'te',
                audio_url TEXT,
                village_id TEXT,
                status TEXT NOT NULL DEFAULT 'published',
                created_at TEXT NOT NULL DEFAULT (datetime('now')),
                updated_at TEXT NOT NULL DEFAULT (datetime('now'))
            );
            CREATE TABLE IF NOT EXISTS products (
                sku_id TEXT PRIMARY KEY,
                supplier_id TEXT NOT NULL,
                name TEXT NOT NULL,
                category TEXT NOT NULL DEFAULT 'Grains & Pulses',
                unit TEXT NOT NULL DEFAULT 'kg',
                retail_inr REAL NOT NULL DEFAULT 0,
                wholesale_inr REAL NOT NULL DEFAULT 0,
                mrp_inr REAL NOT NULL DEFAULT 0,
                warehouse_stock INTEGER NOT NULL DEFAULT 0,
                min_order_qty INTEGER NOT NULL DEFAULT 1,
                unit_weight_kg REAL NOT NULL DEFAULT 1.0,
                is_perishable INTEGER NOT NULL DEFAULT 0,
                needs_refrigeration INTEGER NOT NULL DEFAULT 0,
                is_fragile INTEGER NOT NULL DEFAULT 0,
                needs_served_hot INTEGER NOT NULL DEFAULT 0,
                unit_value REAL NOT NULL DEFAULT 1.0,
                unit_type TEXT NOT NULL DEFAULT 'weight',
                dim_length REAL,
                dim_width REAL,
                dim_height REAL,
                dim_unit TEXT NOT NULL DEFAULT 'cm',
                status TEXT NOT NULL DEFAULT 'active',
                created_at TEXT NOT NULL DEFAULT (datetime('now')),
                updated_at TEXT NOT NULL DEFAULT (datetime('now'))
            );
            CREATE TABLE IF NOT EXISTS bulk_import_batches (
                batch_id TEXT PRIMARY KEY,
                idempotency_key TEXT NOT NULL,
                supplier_id TEXT NOT NULL,
                response_json TEXT NOT NULL,
                created_at TEXT NOT NULL DEFAULT (datetime('now'))
            );",
        )?;
        for alter in [
            "ALTER TABLE products ADD COLUMN unit_weight_kg REAL NOT NULL DEFAULT 1.0",
            "ALTER TABLE products ADD COLUMN is_perishable INTEGER NOT NULL DEFAULT 0",
            "ALTER TABLE products ADD COLUMN needs_refrigeration INTEGER NOT NULL DEFAULT 0",
            "ALTER TABLE products ADD COLUMN is_fragile INTEGER NOT NULL DEFAULT 0",
            "ALTER TABLE products ADD COLUMN needs_served_hot INTEGER NOT NULL DEFAULT 0",
            "ALTER TABLE products ADD COLUMN unit_value REAL NOT NULL DEFAULT 1.0",
            "ALTER TABLE products ADD COLUMN unit_type TEXT NOT NULL DEFAULT 'weight'",
            "ALTER TABLE products ADD COLUMN dim_length REAL",
            "ALTER TABLE products ADD COLUMN dim_width REAL",
            "ALTER TABLE products ADD COLUMN dim_height REAL",
            "ALTER TABLE products ADD COLUMN dim_unit TEXT NOT NULL DEFAULT 'cm'",
            "ALTER TABLE products ADD COLUMN image_url TEXT",
            "ALTER TABLE pamphlets ADD COLUMN sku_allocations_json TEXT NOT NULL DEFAULT '[]'",
            "ALTER TABLE pamphlets ADD COLUMN supplier_id TEXT",
        ] {
            let _ = conn.execute(alter, []);
        }
    }

    let outbox_worker = Arc::new(OutboxWorker::new(
        pool.clone(),
        bridge_url.clone(),
        sync_interval_ms,
        50,
    ));

    outbox_worker.clone().start();

    let hydrate_pool = pool.clone();
    let hydrate_bridge = bridge_url.clone();
    tokio::spawn(async move {
        let client = logikchain_common::BridgeClient::new(hydrate_bridge);
        if let Ok(items) = client.get_collection("Products", 500).await {
            if let Ok(conn) = hydrate_pool.get() {
                for item in &items {
                    if let (Some(sku_id), Some(sup), Some(name)) = (
                        item.get("skuId").or_else(|| item.get("sku_id")).or_else(|| item.get("id")).and_then(|v| v.as_str()),
                        item.get("supplierId").and_then(|v| v.as_str()),
                        item.get("name").and_then(|v| v.as_str()),
                    ) {
                        let cat = item.get("category").and_then(|v| v.as_str()).unwrap_or("Grains & Pulses");
                        let unit = item.get("unit").and_then(|v| v.as_str()).unwrap_or("kg");
                        let retail = item.get("retailInr").or_else(|| item.get("priceInr")).and_then(|v| v.as_f64()).unwrap_or(0.0);
                        let wholesale = item.get("wholesaleInr").and_then(|v| v.as_f64()).unwrap_or(retail);
                        let mrp = item.get("mrpInr").and_then(|v| v.as_f64()).unwrap_or(retail);
                        let stock = item.get("warehouseStock").or_else(|| item.get("availableQty")).and_then(|v| v.as_i64()).unwrap_or(0);
                        let unit_w = item.get("unitWeightKg").and_then(|v| v.as_f64()).unwrap_or(1.0);
                        let unit_val = item.get("unitValue").and_then(|v| v.as_f64()).unwrap_or(1.0);
                        let unit_type = item.get("unitType").and_then(|v| v.as_str()).unwrap_or("weight");
                        let per = item.get("isPerishable").and_then(|v| v.as_bool()).unwrap_or(false);
                        let refrig = item.get("needsRefrigeration").and_then(|v| v.as_bool()).unwrap_or(false);
                        let frag = item.get("isFragile").and_then(|v| v.as_bool()).unwrap_or(false);
                        let hot = item.get("needsServedHot").and_then(|v| v.as_bool()).unwrap_or(false);
                        let dims = item.get("dimensions");
                        let dl = dims.and_then(|d| d.get("length")).and_then(|v| v.as_f64());
                        let dw = dims.and_then(|d| d.get("width")).and_then(|v| v.as_f64());
                        let dh = dims.and_then(|d| d.get("height")).and_then(|v| v.as_f64());
                        let du = dims.and_then(|d| d.get("unit")).and_then(|v| v.as_str()).unwrap_or("cm");
                        let status = item.get("status").and_then(|v| v.as_str()).unwrap_or("active");
                        let _ = conn.execute(
                            "INSERT INTO products (sku_id, supplier_id, name, category, unit, retail_inr, wholesale_inr, mrp_inr, warehouse_stock, unit_weight_kg, is_perishable, needs_refrigeration, is_fragile, needs_served_hot, unit_value, unit_type, dim_length, dim_width, dim_height, dim_unit, status)
                             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21)
                             ON CONFLICT(sku_id) DO UPDATE SET warehouse_stock = excluded.warehouse_stock, status = excluded.status, updated_at = datetime('now')",
                            rusqlite::params![sku_id, sup, name, cat, unit, retail, wholesale, mrp, stock, unit_w, if per { 1 } else { 0 }, if refrig { 1 } else { 0 }, if frag { 1 } else { 0 }, if hot { 1 } else { 0 }, unit_val, unit_type, dl, dw, dh, du, status],
                        );
                    }
                }
            }
        }
        if let Ok(items) = client.get_collection("Pamphlets", 500).await {
            if let Ok(conn) = hydrate_pool.get() {
                for item in &items {
                    if let (Some(id), Some(title)) = (
                        item.get("pamphletId").or_else(|| item.get("id")).and_then(|v| v.as_str()),
                        item.get("title").and_then(|v| v.as_str()),
                    ) {
                        let content = item.get("content").and_then(|v| v.as_str()).unwrap_or("");
                        let sup = item.get("supplierId").or_else(|| item.get("supplier_id")).and_then(|v| v.as_str());
                        let status = item.get("status").and_then(|v| v.as_str()).unwrap_or("published");
                        let _ = conn.execute(
                            "INSERT INTO pamphlets (id, title, content, supplier_id, status) VALUES (?1, ?2, ?3, ?4, ?5)
                             ON CONFLICT(id) DO UPDATE SET title = excluded.title, supplier_id = COALESCE(excluded.supplier_id, pamphlets.supplier_id), status = excluded.status",
                            rusqlite::params![id, title, content, sup, status],
                        );
                    }
                }
            }
        }
    });

    let state = AppState {
        pool,
        outbox_worker,
        service_name: service_name.clone(),
        bridge_url,
    };

    let startup_state = state.clone();
    tokio::spawn(async move {
        for attempt in 0..3 {
            if reconcile_pamphlets_from_firestore(&startup_state).await.is_ok() { break; }
            if attempt < 2 { tokio::time::sleep(std::time::Duration::from_secs(2)).await; }
        }
    });

    let app = Router::new()
        .route("/health", get(handle_health))
        .route("/sync/status", get(handle_sync_status))
        .route("/sync/trigger", post(handle_sync_trigger))
        .route("/internal/sync-inbound", post(handle_inbound_sync))
        .route("/internal/reconcile", post(handle_reconcile))
        
        .route("/v1/pamphlets", get(handle_list_pamphlets).post(handle_publish_pamphlet))
        .route("/v1/pamphlets/:pamphlet_id", patch(handle_update_pamphlet))
        .route("/v1/pamphlets/:pamphlet_id/deactivate", post(handle_deactivate_pamphlet))
        .route("/v1/pamphlets/:pamphlet_id/deduct", post(handle_deduct_pamphlet_stock))
        .route("/v1/pamphlets/feed", get(handle_feed))
        .route("/pamphlets", get(handle_list_pamphlets).post(handle_publish_pamphlet))
        .route("/pamphlets/feed", get(handle_feed))
        .route("/v1/products", get(handle_list_products).post(handle_create_product))
        .route("/v1/products/:sku_id", patch(handle_update_product))
        .route("/v1/products/:sku_id/stock", post(handle_adjust_product_stock))
        .route("/v1/inventory", post(handle_create_inventory))
        .route("/v1/inventory/:sku_id", patch(handle_update_product))
        .route("/v1/inventory/:sku_id/deactivate", post(handle_deactivate_inventory))
        .route("/v1/suppliers/:supplier_id/inventory/bulk", post(handle_bulk_inventory_upsert))
        .route("/products", get(handle_list_products).post(handle_create_product))
    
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
    use super::*;

    #[test]
    fn pamphlet_validation_blocks_over_allocation() {
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE products (
                sku_id TEXT PRIMARY KEY,
                supplier_id TEXT NOT NULL,
                name TEXT NOT NULL,
                warehouse_stock INTEGER NOT NULL DEFAULT 0
            );
            INSERT INTO products (sku_id, supplier_id, name, warehouse_stock) VALUES ('SKU-1', 'sup_1', 'Rice', 10);",
        )
        .unwrap();

        let ok_items = vec![json!({ "skuCode": "SKU-1", "allocatedQty": 5 })];
        assert!(validate_pamphlet_items(&conn, &ok_items).is_ok());

        let over_items = vec![json!({ "skuCode": "SKU-1", "allocatedQty": 15 })];
        let err = validate_pamphlet_items(&conn, &over_items).unwrap_err();
        assert_eq!(err.0, StatusCode::UNPROCESSABLE_ENTITY);
        assert_eq!(err.1 .0["error"]["code"], "OVER_ALLOCATION");
    }

    #[test]
    fn sku_unit_value_and_dimensions_schema() {
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE products (
                sku_id TEXT PRIMARY KEY,
                unit TEXT NOT NULL,
                unit_value REAL NOT NULL DEFAULT 1.0,
                unit_type TEXT NOT NULL DEFAULT 'weight',
                dim_length REAL,
                dim_width REAL,
                dim_height REAL,
                dim_unit TEXT NOT NULL DEFAULT 'cm'
            );
            INSERT INTO products (sku_id, unit, unit_value, unit_type, dim_length, dim_width, dim_height, dim_unit)
            VALUES ('SKU-DIM-1', '500 mL', 500.0, 'volume', 12.5, 6.0, 20.0, 'cm');",
        )
        .unwrap();
        let (unit, unit_val, dl, du): (String, f64, f64, String) = conn
            .query_row(
                "SELECT unit, unit_value, dim_length, dim_unit FROM products WHERE sku_id = 'SKU-DIM-1'",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
            )
            .unwrap();
        assert_eq!(unit, "500 mL");
        assert_eq!(unit_val, 500.0);
        assert_eq!(dl, 12.5);
        assert_eq!(du, "cm");
    }
}
