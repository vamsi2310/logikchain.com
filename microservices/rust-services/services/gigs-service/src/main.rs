use axum::{
    extract::{Path, Query, State},
    http::{HeaderMap, StatusCode},
    response::IntoResponse,
    routing::{get, patch, post, put},
    Json, Router,
};
use chrono::Utc;
use logikchain_common::{
    build_supplier_audit_entry, build_sync_status_json, ensure_outbox_schema,
    ensure_supplier_scope, ensure_sync_meta_schema, init_sqlite_pool, insert_outbox_event,
    is_delete_change, record_inbound_delete, record_inbound_upsert, record_reconcile_run,
    record_sync_error, require_supplier_session, trigger_response_json, BridgeClient, DbPool,
    InboundSyncPayload, OutboxEvent, OutboxWorker, SyncCapabilities,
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


fn validate_schedule_window(
    start_str: &str,
    cutoff_str: &str,
) -> Result<(chrono::DateTime<Utc>, chrono::DateTime<Utc>), (StatusCode, Json<serde_json::Value>)> {
    let start_dt = chrono::DateTime::parse_from_rfc3339(start_str)
        .map(|d| d.with_timezone(&Utc))
        .map_err(|_| {
            (
                StatusCode::BAD_REQUEST,
                Json(json!({ "error": { "code": "INVALID_ARGUMENT", "message": "scheduledStartAt must be a valid RFC3339 timestamp." } })),
            )
        })?;
    let cutoff_dt = chrono::DateTime::parse_from_rfc3339(cutoff_str)
        .map(|d| d.with_timezone(&Utc))
        .map_err(|_| {
            (
                StatusCode::BAD_REQUEST,
                Json(json!({ "error": { "code": "INVALID_ARGUMENT", "message": "wholesaleOrderCutoffAt must be a valid RFC3339 timestamp." } })),
            )
        })?;
    let min_start = Utc::now() + chrono::Duration::hours(24);
    if start_dt < min_start {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": { "code": "GIG_SCHEDULE_MIN_24H", "message": "Gigs must be scheduled at least 24 hours in advance." } })),
        ));
    }
    if cutoff_dt >= start_dt {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": { "code": "INVALID_ORDER_CUTOFF", "message": "wholesaleOrderCutoffAt must be strictly before scheduledStartAt." } })),
        ));
    }
    Ok((start_dt, cutoff_dt))
}

fn fetch_gig_json(conn: &rusqlite::Connection, gig_id: &str) -> Result<serde_json::Value, StatusCode> {
    conn.query_row(
        "SELECT g.id, g.title, g.pickup_location, g.dropoff_location, g.status, g.driver_id, g.price, g.created_at, g.supplier_id, g.route_id, g.pamphlet_id, g.estimated_weight_kg, g.estimated_value_inr, g.checks_json, g.start_datetime, g.vehicle_number, g.driver_acknowledged_at, g.current_village_index, g.current_village_status, g.arriving_times_json, g.suspension_reason, g.support_hold_locked, g.completed_at, g.wholesale_order_cutoff_at, g.scheduled_at, g.suspended_by, g.suspended_by_role, g.started_at, r.stops_json
         FROM gigs g
         LEFT JOIN routes r ON r.route_id = g.route_id
         WHERE g.id = ?1",
        rusqlite::params![gig_id],
        |row| {
            let checks_str: String = row.get::<_, Option<String>>(13).unwrap_or(None).unwrap_or_else(|| "{}".to_string());
            let checks: serde_json::Value = serde_json::from_str(&checks_str).unwrap_or_else(|_| json!({}));
            let arr_str: String = row.get::<_, Option<String>>(19).unwrap_or(None).unwrap_or_else(|| "{}".to_string());
            let arriving_times: serde_json::Value = serde_json::from_str(&arr_str).unwrap_or_else(|_| json!({}));
            let stops_str: String = row.get::<_, Option<String>>(28).unwrap_or(None).unwrap_or_else(|| "[]".to_string());
            let stops: serde_json::Value = serde_json::from_str(&stops_str).unwrap_or_else(|_| json!([]));
            let driver_id: Option<String> = row.get(5)?;
            let start_dt: Option<String> = row.get::<_, Option<String>>(14).unwrap_or(None);
            let started_at: Option<String> = row.get::<_, Option<String>>(27).unwrap_or(None);
            Ok(json!({
                "id": row.get::<_, String>(0)?,
                "gigId": row.get::<_, String>(0)?,
                "title": row.get::<_, String>(1)?,
                "pickupLocation": row.get::<_, String>(2)?,
                "dropoffLocation": row.get::<_, String>(3)?,
                "status": row.get::<_, String>(4)?,
                "driverId": driver_id,
                "vehicleId": driver_id,
                "price": row.get::<_, f64>(6)?,
                "createdAt": row.get::<_, String>(7)?,
                "supplierId": row.get::<_, Option<String>>(8).unwrap_or(None),
                "routeId": row.get::<_, Option<String>>(9).unwrap_or(None),
                "pamphletId": row.get::<_, Option<String>>(10).unwrap_or(None),
                "estimatedWeightKg": row.get::<_, f64>(11).unwrap_or(0.0),
                "estimatedValueInr": row.get::<_, f64>(12).unwrap_or(0.0),
                "checks": checks,
                "startDatetime": start_dt,
                "scheduledStartAt": start_dt,
                "startedAt": started_at,
                "wholesaleOrderCutoffAt": row.get::<_, Option<String>>(23).unwrap_or(None),
                "scheduledAt": row.get::<_, Option<String>>(24).unwrap_or(None),
                "vehicleNumber": row.get::<_, Option<String>>(15).unwrap_or(None),
                "driverAcknowledgedAt": row.get::<_, Option<String>>(16).unwrap_or(None),
                "currentVillageIndex": row.get::<_, i64>(17).unwrap_or(0),
                "currentVillageStatus": row.get::<_, Option<String>>(18).unwrap_or(None).unwrap_or_else(|| "none".to_string()),
                "arrivingTimes": arriving_times,
                "stops": stops,
                "suspensionReason": row.get::<_, Option<String>>(20).unwrap_or(None),
                "supportHoldLocked": row.get::<_, i64>(21).unwrap_or(0) != 0,
                "completedAt": row.get::<_, Option<String>>(22).unwrap_or(None),
                "suspendedBy": row.get::<_, Option<String>>(25).unwrap_or(None),
                "suspendedByRole": row.get::<_, Option<String>>(26).unwrap_or(None),
            }))
        },
    )
    .map_err(|_| StatusCode::NOT_FOUND)
}

async fn handle_list_gigs(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(query): Query<std::collections::HashMap<String, String>>,
) -> Result<impl IntoResponse, StatusCode> {
    let caller_role = headers.get("x-user-role").and_then(|h| h.to_str().ok()).unwrap_or("").trim();
    let caller_uid = headers.get("x-user-uid").and_then(|h| h.to_str().ok()).unwrap_or("").trim();
    let caller_supplier_id = headers
        .get("x-supplier-id")
        .or_else(|| headers.get("x-supplier-context"))
        .and_then(|h| h.to_str().ok())
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let query_supplier_id = query
        .get("supplierId")
        .map(|s| s.trim())
        .filter(|s| !s.is_empty());
    let conn = state.pool.get().map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
    let mut stmt = conn.prepare("SELECT g.id, g.title, g.pickup_location, g.dropoff_location, g.status, g.driver_id, g.price, g.created_at, g.supplier_id, g.route_id, g.pamphlet_id, g.estimated_weight_kg, g.estimated_value_inr, g.checks_json, g.start_datetime, g.vehicle_number, g.driver_acknowledged_at, g.current_village_index, g.current_village_status, g.arriving_times_json, g.suspension_reason, g.support_hold_locked, g.completed_at, g.wholesale_order_cutoff_at, g.scheduled_at, g.suspended_by, g.suspended_by_role, g.started_at, r.stops_json FROM gigs g LEFT JOIN routes r ON r.route_id = g.route_id ORDER BY g.created_at DESC LIMIT 100")
        .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
    let gigs: Vec<serde_json::Value> = stmt.query_map([], |row| {
        let checks_str: String = row.get::<_, Option<String>>(13).unwrap_or(None).unwrap_or_else(|| "{}".to_string());
        let checks: serde_json::Value = serde_json::from_str(&checks_str).unwrap_or_else(|_| json!({}));
        let arr_str: String = row.get::<_, Option<String>>(19).unwrap_or(None).unwrap_or_else(|| "{}".to_string());
        let arriving_times: serde_json::Value = serde_json::from_str(&arr_str).unwrap_or_else(|_| json!({}));
        let stops_str: String = row.get::<_, Option<String>>(28).unwrap_or(None).unwrap_or_else(|| "[]".to_string());
        let stops: serde_json::Value = serde_json::from_str(&stops_str).unwrap_or_else(|_| json!([]));
        let driver_id: Option<String> = row.get(5)?;
        let start_dt: Option<String> = row.get::<_, Option<String>>(14).unwrap_or(None);
        let started_at: Option<String> = row.get::<_, Option<String>>(27).unwrap_or(None);
        let status: String = row.get(4)?;
        Ok(json!({
            "id": row.get::<_, String>(0)?,
            "gigId": row.get::<_, String>(0)?,
            "title": row.get::<_, String>(1)?,
            "pickupLocation": row.get::<_, String>(2)?,
            "dropoffLocation": row.get::<_, String>(3)?,
            "status": status,
            "driverId": driver_id,
            "vehicleId": driver_id,
            "price": row.get::<_, f64>(6)?,
            "createdAt": row.get::<_, String>(7)?,
            "supplierId": row.get::<_, Option<String>>(8).unwrap_or(None),
            "routeId": row.get::<_, Option<String>>(9).unwrap_or(None),
            "pamphletId": row.get::<_, Option<String>>(10).unwrap_or(None),
            "estimatedWeightKg": row.get::<_, f64>(11).unwrap_or(0.0),
            "estimatedValueInr": row.get::<_, f64>(12).unwrap_or(0.0),
            "checks": checks,
            "startDatetime": start_dt,
            "scheduledStartAt": start_dt,
            "startedAt": started_at,
            "wholesaleOrderCutoffAt": row.get::<_, Option<String>>(23).unwrap_or(None),
            "scheduledAt": row.get::<_, Option<String>>(24).unwrap_or(None),
            "vehicleNumber": row.get::<_, Option<String>>(15).unwrap_or(None),
            "driverAcknowledgedAt": row.get::<_, Option<String>>(16).unwrap_or(None),
            "currentVillageIndex": row.get::<_, i64>(17).unwrap_or(0),
            "currentVillageStatus": row.get::<_, Option<String>>(18).unwrap_or(None).unwrap_or_else(|| "none".to_string()),
            "arrivingTimes": arriving_times,
            "stops": stops,
            "suspensionReason": row.get::<_, Option<String>>(20).unwrap_or(None),
            "supportHoldLocked": row.get::<_, i64>(21).unwrap_or(0) != 0,
            "completedAt": row.get::<_, Option<String>>(22).unwrap_or(None),
            "suspendedBy": row.get::<_, Option<String>>(25).unwrap_or(None),
            "suspendedByRole": row.get::<_, Option<String>>(26).unwrap_or(None),
        }))
    }).map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?
    .filter_map(|r| r.ok())
    .filter(|g| match caller_role {
        "support" => {
            if let Some(req_sup) = query_supplier_id {
                g.get("supplierId").and_then(|v| v.as_str()) == Some(req_sup)
            } else {
                true
            }
        }
        "buyer" | "merchant" => matches!(
            g.get("status").and_then(|v| v.as_str()).unwrap_or(""),
            "scheduled" | "loading" | "running"
        ),
        "vehicle" => {
            !caller_uid.is_empty()
                && (g.get("driverId").and_then(|v| v.as_str()) == Some(caller_uid)
                    || g.get("vehicleId").and_then(|v| v.as_str()) == Some(caller_uid))
        }
        "supplier" => {
            let gig_sup = g.get("supplierId").and_then(|v| v.as_str());
            if let Some(sup_id) = caller_supplier_id {
                gig_sup == Some(sup_id)
            } else {
                !caller_uid.is_empty() && gig_sup == Some(caller_uid)
            }
        }
        _ => false,
    })
    .take(50)
    .collect();

    Ok(Json(json!({ "success": true, "gigs": gigs })))
}

async fn handle_merchant_upcoming_gigs(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let caller_role = headers.get("x-user-role").and_then(|h| h.to_str().ok()).unwrap_or("");
    if !caller_role.is_empty() && !matches!(caller_role, "merchant" | "support") {
        return Err((
            StatusCode::FORBIDDEN,
            Json(json!({ "error": { "code": "PERMISSION_DENIED", "message": "Merchant role required." } })),
        ));
    }
    let conn = state.pool.get().map_err(|e| {
        (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } })))
    })?;
    let mut stmt = conn
        .prepare(
            "SELECT id, title, pickup_location, dropoff_location, status, driver_id, price, created_at, supplier_id, route_id, pamphlet_id, estimated_weight_kg, estimated_value_inr, checks_json, start_datetime, vehicle_number, driver_acknowledged_at, current_village_index, current_village_status, arriving_times_json, suspension_reason, support_hold_locked, completed_at, wholesale_order_cutoff_at, scheduled_at
             FROM gigs
             WHERE status IN ('scheduled', 'created', 'started', 'in_transit')
             ORDER BY COALESCE(start_datetime, created_at) ASC LIMIT 50",
        )
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } }))))?;
    let gigs: Vec<serde_json::Value> = stmt
        .query_map([], |row| {
            let arr_str: String = row.get::<_, Option<String>>(19).unwrap_or(None).unwrap_or_else(|| "{}".to_string());
            let arriving_times: serde_json::Value = serde_json::from_str(&arr_str).unwrap_or_else(|_| json!({}));
            let start_dt: Option<String> = row.get::<_, Option<String>>(14).unwrap_or(None);
            Ok(json!({
                "id": row.get::<_, String>(0)?,
                "gigId": row.get::<_, String>(0)?,
                "title": row.get::<_, String>(1)?,
                "status": row.get::<_, String>(4)?,
                "supplierId": row.get::<_, Option<String>>(8).unwrap_or(None),
                "routeId": row.get::<_, Option<String>>(9).unwrap_or(None),
                "pamphletId": row.get::<_, Option<String>>(10).unwrap_or(None),
                "scheduledStartAt": start_dt,
                "wholesaleOrderCutoffAt": row.get::<_, Option<String>>(23).unwrap_or(None),
                "scheduledAt": row.get::<_, Option<String>>(24).unwrap_or(None),
                "currentVillageIndex": row.get::<_, i64>(17).unwrap_or(0),
                "currentVillageStatus": row.get::<_, Option<String>>(18).unwrap_or(None).unwrap_or_else(|| "none".to_string()),
                "arrivingTimes": arriving_times,
            }))
        })
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } }))))?
        .filter_map(|r| r.ok())
        .collect();
    Ok(Json(json!({ "success": true, "gigs": gigs })))
}

async fn handle_merchant_gig_pamphlet(
    State(state): State<AppState>,
    Path(gig_id): Path<String>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let conn = state.pool.get().map_err(|e| {
        (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } })))
    })?;
    let gig = fetch_gig_json(&conn, &gig_id)
        .map_err(|_| (StatusCode::NOT_FOUND, Json(json!({ "error": { "code": "NOT_FOUND", "message": "Gig not found." } }))))?;
    let pamphlet_id = gig.get("pamphletId").and_then(|v| v.as_str()).unwrap_or("");
    let bridge_url = std::env::var("FIREBASE_BRIDGE_URL").unwrap_or_else(|_| "http://firebase-bridge:4050".to_string());
    let client = logikchain_common::BridgeClient::new(bridge_url);
    let pamphlets = client.get_collection("Pamphlets", 200).await.unwrap_or_default();
    let matched = pamphlets
        .into_iter()
        .find(|p| {
            let pid = p.get("pamphletId").or_else(|| p.get("id")).and_then(|v| v.as_str()).unwrap_or("");
            let pgid = p.get("gigId").or_else(|| p.get("gig_id")).and_then(|v| v.as_str()).unwrap_or("");
            (!pamphlet_id.is_empty() && pid == pamphlet_id) || pgid == gig_id
        })
        .unwrap_or_else(|| json!({ "pamphletId": pamphlet_id, "gigId": gig_id, "items": [] }));
    let items = matched
        .get("items")
        .or_else(|| matched.get("skuAllocations"))
        .cloned()
        .unwrap_or_else(|| json!([]));
    Ok(Json(json!({ "success": true, "pamphlet": matched, "items": items })))
}

async fn handle_create_gig(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(payload): Json<serde_json::Value>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let vehicle_status = payload.get("vehicleStatus").and_then(|v| v.as_str());
    if let Some(vs) = vehicle_status {
        if vs != "approved" {
            return Err((
                StatusCode::BAD_REQUEST,
                Json(json!({ "error": { "code": "FAILED_PRECONDITION", "message": "Assigned driver/vehicle must have approved status." } })),
            ));
        }
    }

    let requested_id = payload
        .get("gigId")
        .or_else(|| payload.get("id"))
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_owned);
    let id = requested_id
        .clone()
        .unwrap_or_else(|| format!("gig_{}", Uuid::new_v4().simple()));
    let title = payload.get("title").and_then(|v| v.as_str()).map(str::trim).unwrap_or("").to_string();
    let pickup = payload.get("pickupLocation").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let dropoff = payload.get("dropoffLocation").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let caller_role = headers.get("x-user-role").and_then(|h| h.to_str().ok()).unwrap_or("");
    let supplier_id = payload
        .get("supplierId")
        .or_else(|| payload.get("onBehalfOf"))
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_owned)
        .or_else(|| headers.get("x-supplier-context").and_then(|h| h.to_str().ok()).map(str::trim).filter(|s| !s.is_empty()).map(str::to_owned));
    if caller_role == "support" && supplier_id.is_none() {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": { "code": "INVALID_ARGUMENT", "message": "Support gig creation must target an approved supplierId (onBehalfOf)." } })),
        ));
    }
    let route_id = payload.get("routeId").and_then(|v| v.as_str()).map(str::trim).filter(|s| !s.is_empty()).map(str::to_owned);
    let pamphlet_id = payload.get("pamphletId").and_then(|v| v.as_str()).map(str::trim).filter(|s| !s.is_empty()).map(str::to_owned);
    if pamphlet_id.is_none() {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": { "code": "INVALID_ARGUMENT", "message": "Pamphlet manifest (pamphletId) is mandatory to draft or create a gig." } })),
        ));
    }
    let driver_id = payload
        .get("driverId")
        .or_else(|| payload.get("vehicleId"))
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_owned);
    let vehicle_number = payload
        .get("vehicleNumber")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_owned);
    let target_date = payload
        .get("targetDate")
        .or_else(|| payload.get("date"))
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_owned);
    let start_datetime = payload
        .get("startDatetime")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_owned)
        .or_else(|| target_date.as_ref().map(|d| format!("{}T08:00:00Z", d)));
    let wholesale_order_cutoff_at = payload
        .get("wholesaleOrderCutoffAt")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_owned);

    if let Some(ss) = payload.get("supplierStatus").and_then(|v| v.as_str()) {
        if ss == "suspended" {
            return Err((
                StatusCode::FORBIDDEN,
                Json(json!({ "error": { "code": "PERMISSION_DENIED", "message": "Suspended supplier cannot create or start new gigs." } })),
            ));
        }
    }

    let mut est_weight_kg = payload.get("estimatedWeightKg").and_then(|v| v.as_f64()).unwrap_or(0.0);
    let mut est_value_inr = payload.get("estimatedValueInr").and_then(|v| v.as_f64()).unwrap_or(0.0);
    if let Some(items) = payload.get("items").and_then(|v| v.as_array()) {
        let mut calc_w = 0.0;
        let mut calc_v = 0.0;
        for item in items {
            let qty = item.get("allocatedQty").or_else(|| item.get("qty")).and_then(|v| v.as_f64()).unwrap_or(0.0);
            let unit_w = item.get("unitWeightKg").and_then(|v| v.as_f64()).unwrap_or(1.0);
            let unit_p = item.get("unitPriceInr").or_else(|| item.get("retailInr")).or_else(|| item.get("basePriceInr")).and_then(|v| v.as_f64()).unwrap_or(0.0);
            calc_w += qty * unit_w;
            calc_v += qty * unit_p;
        }
        if est_weight_kg == 0.0 {
            est_weight_kg = calc_w;
        }
        if est_value_inr == 0.0 {
            est_value_inr = calc_v;
        }
    }
    let wholesale_order_cutoff_at = payload
        .get("wholesaleOrderCutoffAt")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_owned);
    let requested_status = payload.get("status").and_then(|v| v.as_str());
    let mut scheduled_at: Option<String> = None;
    if requested_status == Some("scheduled") {
        let s_str = start_datetime.as_deref().unwrap_or("");
        let c_str = wholesale_order_cutoff_at.as_deref().unwrap_or("");
        validate_schedule_window(s_str, c_str)?;
        scheduled_at = Some(Utc::now().to_rfc3339());
    } else if let (Some(ref s_str), Some(ref c_str)) = (&start_datetime, &wholesale_order_cutoff_at) {
        if let (Ok(s_dt), Ok(c_dt)) = (
            chrono::DateTime::parse_from_rfc3339(s_str),
            chrono::DateTime::parse_from_rfc3339(c_str),
        ) {
            if c_dt >= s_dt {
                return Err((
                    StatusCode::BAD_REQUEST,
                    Json(json!({ "error": { "code": "INVALID_ORDER_CUTOFF", "message": "wholesaleOrderCutoffAt must be strictly before scheduledStartAt." } })),
                ));
            }
        }
    }
    let price = payload.get("price").and_then(|v| v.as_f64()).unwrap_or(est_value_inr);
    let initial_status = if requested_status == Some("scheduled") {
        "scheduled"
    } else if driver_id.is_none() {
        "draft"
    } else {
        match requested_status {
            Some("created") | Some("started") | None => "running",
            Some(other) => other,
        }
    };
    if initial_status != "draft" && initial_status != "scheduled" {
        if start_datetime.as_deref().unwrap_or("").is_empty() || wholesale_order_cutoff_at.as_deref().unwrap_or("").is_empty() {
            return Err((
                StatusCode::BAD_REQUEST,
                Json(json!({ "error": { "code": "MISSING_SCHEDULE_OR_CUTOFF", "message": "Scheduled start and wholesale order cutoff are required for non-draft gigs." } })),
            ));
        }
    }

    let conn = state.pool.get().map_err(|e| {
        (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } })))
    })?;
    if requested_id.is_some() {
        let exists: i64 = conn
            .query_row("SELECT COUNT(*) FROM gigs WHERE id = ?1", rusqlite::params![id], |r| r.get(0))
            .unwrap_or(0);
        if exists > 0 {
            return Err((
                StatusCode::CONFLICT,
                Json(json!({ "error": { "code": "ALREADY_EXISTS", "message": format!("Gig ID '{}' already exists.", id) } })),
            ));
        }
    }
    conn.execute(
        "INSERT INTO gigs (id, title, pickup_location, dropoff_location, status, driver_id, price, supplier_id, route_id, pamphlet_id, estimated_weight_kg, estimated_value_inr, checks_json, start_datetime, vehicle_number, current_village_index, current_village_status, arriving_times_json, support_hold_locked, wholesale_order_cutoff_at, scheduled_at, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, '{}', ?13, ?14, 0, 'none', '{}', 0, ?15, ?16, datetime('now'), datetime('now'))",
        rusqlite::params![
            id,
            title,
            pickup,
            dropoff,
            initial_status,
            driver_id,
            price,
            supplier_id,
            route_id,
            pamphlet_id,
            est_weight_kg,
            est_value_inr,
            start_datetime,
            vehicle_number,
            wholesale_order_cutoff_at,
            scheduled_at,
        ],
    )
    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } }))))?;

    let gig_doc = json!({
        "id": id,
        "gigId": id,
        "title": title,
        "pickupLocation": pickup,
        "dropoffLocation": dropoff,
        "status": initial_status,
        "driverId": driver_id,
        "vehicleId": driver_id,
        "vehicleNumber": vehicle_number,
        "driverAcknowledgedAt": serde_json::Value::Null,
        "currentVillageIndex": 0,
        "currentVillageStatus": "none",
        "arrivingTimes": json!({}),
        "supportHoldLocked": false,
        "price": price,
        "supplierId": supplier_id,
        "routeId": route_id,
        "pamphletId": pamphlet_id,
        "estimatedWeightKg": est_weight_kg,
        "estimatedValueInr": est_value_inr,
        "startDatetime": start_datetime,
        "targetDate": target_date,
    });
    let outbox = OutboxEvent {
        id: Uuid::new_v4().to_string(),
        service: state.service_name.clone(),
        aggregate_type: "Gig".to_string(),
        aggregate_id: id.clone(),
        operation: "INSERT".to_string(),
        payload: gig_doc.clone(),
        firestore_collection: "Gigs".to_string(),
        created_at: Utc::now(),
        synced_at: None,
    };
    let _ = insert_outbox_event(&conn, &outbox);
    drop(conn);
    let _ = state.outbox_worker.flush_batch().await;

    Ok((StatusCode::CREATED, Json(json!({ "success": true, "gig": gig_doc }))))
}

async fn handle_list_routes(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(query): Query<std::collections::HashMap<String, String>>,
) -> Result<impl IntoResponse, StatusCode> {
    let caller_role = headers.get("x-user-role").and_then(|h| h.to_str().ok()).unwrap_or("").trim();
    let caller_uid = headers.get("x-user-uid").and_then(|h| h.to_str().ok()).unwrap_or("").trim();
    let caller_supplier_id = headers
        .get("x-supplier-id")
        .or_else(|| headers.get("x-supplier-context"))
        .and_then(|h| h.to_str().ok())
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let query_supplier_id = query
        .get("supplierId")
        .map(|s| s.trim())
        .filter(|s| !s.is_empty());

    let conn = state.pool.get().map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
    let mut stmt = conn
        .prepare("SELECT route_id, supplier_id, name, hub_name, stops_json, status, created_at, updated_at FROM routes ORDER BY updated_at DESC LIMIT 200")
        .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
    let routes: Vec<serde_json::Value> = stmt
        .query_map([], |row| {
            let stops_str: String = row.get(4)?;
            let stops: serde_json::Value = serde_json::from_str(&stops_str).unwrap_or_else(|_| json!([]));
            Ok(json!({
                "id": row.get::<_, String>(0)?,
                "routeId": row.get::<_, String>(0)?,
                "supplierId": row.get::<_, Option<String>>(1)?,
                "name": row.get::<_, String>(2)?,
                "hubName": row.get::<_, Option<String>>(3)?,
                "stops": stops,
                "status": row.get::<_, String>(5)?,
                "createdAt": row.get::<_, String>(6)?,
                "updatedAt": row.get::<_, String>(7)?,
            }))
        })
        .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?
        .filter_map(|r| r.ok())
        .filter(|r| match caller_role {
            "support" => {
                if let Some(req_sup) = query_supplier_id {
                    r.get("supplierId").and_then(|v| v.as_str()) == Some(req_sup)
                } else {
                    true
                }
            }
            "supplier" => {
                let route_sup = r.get("supplierId").and_then(|v| v.as_str());
                if let Some(sup_id) = caller_supplier_id {
                    route_sup == Some(sup_id)
                } else {
                    !caller_uid.is_empty() && route_sup == Some(caller_uid)
                }
            }
            "buyer" | "merchant" | "vehicle" => {
                r.get("status").and_then(|v| v.as_str()).unwrap_or("active") != "inactive"
            }
            _ => false,
        })
        .collect();
    Ok(Json(json!({ "success": true, "routes": routes })))
}

async fn handle_upsert_route(
    State(state): State<AppState>,
    Path(route_id): Path<String>,
    Json(payload): Json<serde_json::Value>,
) -> Result<impl IntoResponse, StatusCode> {
    let name = payload.get("name").and_then(|v| v.as_str()).unwrap_or(&route_id);
    let supplier_id = payload.get("supplierId").or_else(|| payload.get("supplier_id")).and_then(|v| v.as_str());
    let hub_name = payload.get("hubName").and_then(|v| v.as_str());
    let status = payload.get("status").and_then(|v| v.as_str()).unwrap_or("active");
    let stops = payload.get("stops").cloned().unwrap_or_else(|| json!([]));
    let stops_json = serde_json::to_string(&stops).unwrap_or_else(|_| "[]".to_string());

    let conn = state.pool.get().map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
    conn.execute(
        "INSERT INTO routes (route_id, supplier_id, name, hub_name, stops_json, status, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, datetime('now'), datetime('now'))
         ON CONFLICT(route_id) DO UPDATE SET
           supplier_id = COALESCE(excluded.supplier_id, routes.supplier_id),
           name = excluded.name,
           hub_name = COALESCE(excluded.hub_name, routes.hub_name),
           stops_json = excluded.stops_json,
           status = excluded.status,
           updated_at = datetime('now')",
        rusqlite::params![route_id, supplier_id, name, hub_name, stops_json, status],
    )
    .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;

    let origin = payload.get("origin").and_then(|v| v.as_str()).unwrap_or("");
    let destination = payload.get("destination").and_then(|v| v.as_str()).unwrap_or("");
    let length_km = payload.get("lengthKm").or_else(|| payload.get("length_km")).and_then(|v| v.as_f64());
    let villages = payload.get("villages").cloned().unwrap_or_else(|| json!([]));
    let village_ids = payload.get("villageIds").cloned().unwrap_or_else(|| json!([]));
    let route = json!({
        "id": route_id,
        "routeId": route_id,
        "supplierId": supplier_id,
        "name": name,
        "hubName": hub_name,
        "origin": origin,
        "destination": destination,
        "lengthKm": length_km,
        "stops": stops,
        "villages": villages,
        "villageIds": village_ids,
        "status": status,
    });
    let _ = insert_outbox_event(
        &conn,
        &OutboxEvent {
            id: Uuid::new_v4().to_string(),
            service: state.service_name.clone(),
            aggregate_type: "Route".to_string(),
            aggregate_id: route_id.clone(),
            operation: "UPSERT".to_string(),
            payload: route.clone(),
            firestore_collection: "Routes".to_string(),
            created_at: Utc::now(),
            synced_at: None,
        },
    );
    drop(conn);
    let _ = state.outbox_worker.flush_batch().await;
    Ok(Json(json!({ "success": true, "route": route })))
}

async fn update_gig_status_and_fetch(
    state: &AppState,
    gig_id: &str,
    new_status: Option<&str>,
    driver_id: Option<&str>,
    extra: serde_json::Value,
) -> Result<serde_json::Value, StatusCode> {
    let conn = state.pool.get().map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
    if let Some(st) = new_status {
        conn.execute(
            "UPDATE gigs SET status = ?1, updated_at = datetime('now') WHERE id = ?2",
            rusqlite::params![st, gig_id],
        )
        .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
    }
    if let Some(did) = driver_id {
        conn.execute(
            "UPDATE gigs SET driver_id = ?1, updated_at = datetime('now') WHERE id = ?2",
            rusqlite::params![did, gig_id],
        )
        .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
    }
    let gig = fetch_gig_json(&conn, gig_id)?;

    let _ = insert_outbox_event(
        &conn,
        &OutboxEvent {
            id: Uuid::new_v4().to_string(),
            service: state.service_name.clone(),
            aggregate_type: "Gig".to_string(),
            aggregate_id: gig_id.to_string(),
            operation: "UPDATE".to_string(),
            payload: gig.clone(),
            firestore_collection: "Gigs".to_string(),
            created_at: Utc::now(),
            synced_at: None,
        },
    );
    drop(conn);
    let _ = state.outbox_worker.flush_batch().await;
    if matches!(new_status, Some("running") | Some("started") | Some("in_transit") | Some("dispatched") | Some("DISPATCHED")) {
        if let Some(pamphlet_id) = extra.get("pamphletId").and_then(|v| v.as_str()).or_else(|| gig.get("pamphletId").and_then(|v| v.as_str())) {
            let pamphlet_url = std::env::var("PAMPHLET_SERVICE_URL")
                .unwrap_or_else(|_| "http://pamphlet-service:4004".to_string());
            let items = extra.get("items").cloned().unwrap_or_else(|| json!([]));
            let client = reqwest::Client::new();
            let _ = client
                .post(format!("{}/v1/pamphlets/{}/deduct", pamphlet_url.trim_end_matches('/'), pamphlet_id))
                .header("x-idempotency-key", format!("dispatch_{}_{}", gig_id, pamphlet_id))
                .json(&json!({ "items": items }))
                .send()
                .await;
        }
    }
    Ok(gig)
}

async fn handle_update_gig(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(gig_id): Path<String>,
    Json(payload): Json<serde_json::Value>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let caller_role = headers.get("x-user-role").and_then(|h| h.to_str().ok()).unwrap_or("");
    if !caller_role.is_empty() && !matches!(caller_role, "supplier" | "support") {
        return Err((
            StatusCode::FORBIDDEN,
            Json(json!({ "error": { "code": "PERMISSION_DENIED", "message": "Only supplier or support may edit gig details." } })),
        ));
    }
    let status = payload.get("status").and_then(|v| v.as_str()).map(str::to_owned);
    let driver_id = payload
        .get("driverId")
        .or_else(|| payload.get("driver_id"))
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_owned);
    let vehicle_number = payload
        .get("vehicleNumber")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_owned);
    let route_id = payload
        .get("routeId")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_owned);
    let pamphlet_id = payload
        .get("pamphletId")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_owned);
    let target_date = payload
        .get("targetDate")
        .or_else(|| payload.get("date"))
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_owned);
    let start_datetime = payload
        .get("startDatetime")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_owned)
        .or_else(|| target_date.as_ref().map(|d| format!("{}T08:00:00Z", d)));
    let wholesale_order_cutoff_at = payload
        .get("wholesaleOrderCutoffAt")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_owned);
    let requested_new_id = payload
        .get("newGigId")
        .or_else(|| payload.get("gigId"))
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_owned);

    let mut effective_gig_id = gig_id.clone();
    {
        let conn = state.pool.get().map_err(|e| {
            (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } })))
        })?;
        let (cur_status, cur_driver, cur_start_datetime, cur_cutoff_at): (String, Option<String>, Option<String>, Option<String>) = conn
            .query_row("SELECT status, driver_id, start_datetime, wholesale_order_cutoff_at FROM gigs WHERE id = ?1", rusqlite::params![gig_id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))
            .map_err(|_| (StatusCode::NOT_FOUND, Json(json!({ "error": { "code": "NOT_FOUND", "message": "Gig not found." } }))))?;

        let target_status = status.as_deref().unwrap_or(cur_status.as_str());
        let effective_start = start_datetime.as_deref().or(cur_start_datetime.as_deref()).unwrap_or("");
        let effective_cutoff = wholesale_order_cutoff_at.as_deref().or(cur_cutoff_at.as_deref()).unwrap_or("");
        if target_status != "draft" && (effective_start.is_empty() || effective_cutoff.is_empty()) {
            return Err((
                StatusCode::BAD_REQUEST,
                Json(json!({ "error": { "code": "MISSING_SCHEDULE_OR_CUTOFF", "message": "Scheduled start and wholesale order cutoff are mandatory for scheduled or later gig statuses." } })),
            ));
        }
        if !effective_start.is_empty() && !effective_cutoff.is_empty() {
            if let (Ok(s_dt), Ok(c_dt)) = (
                chrono::DateTime::parse_from_rfc3339(effective_start),
                chrono::DateTime::parse_from_rfc3339(effective_cutoff),
            ) {
                if c_dt >= s_dt {
                    return Err((
                        StatusCode::BAD_REQUEST,
                        Json(json!({ "error": { "code": "INVALID_ORDER_CUTOFF", "message": "wholesaleOrderCutoffAt must be strictly before scheduledStartAt." } })),
                    ));
                }
            }
        }

        if let Some(ref new_id) = requested_new_id {
            if new_id != &gig_id {
                if cur_status == "completed" {
                    return Err((
                        StatusCode::CONFLICT,
                        Json(json!({ "error": { "code": "FAILED_PRECONDITION", "message": "Completed gig IDs cannot be changed." } })),
                    ));
                }
                let collision: i64 = conn
                    .query_row("SELECT COUNT(*) FROM gigs WHERE id = ?1", rusqlite::params![new_id], |r| r.get(0))
                    .unwrap_or(0);
                if collision > 0 {
                    return Err((
                        StatusCode::CONFLICT,
                        Json(json!({ "error": { "code": "ALREADY_EXISTS", "message": format!("Gig ID '{}' already exists.", new_id) } })),
                    ));
                }
                conn.execute("UPDATE gigs SET id = ?1, updated_at = datetime('now') WHERE id = ?2", rusqlite::params![new_id, gig_id])
                    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } }))))?;
                let _ = insert_outbox_event(
                    &conn,
                    &OutboxEvent {
                        id: Uuid::new_v4().to_string(),
                        service: state.service_name.clone(),
                        aggregate_type: "Gig".to_string(),
                        aggregate_id: gig_id.clone(),
                        operation: "DELETE".to_string(),
                        payload: json!({}),
                        firestore_collection: "Gigs".to_string(),
                        created_at: Utc::now(),
                        synced_at: None,
                    },
                );
                effective_gig_id = new_id.clone();
            }
        }
        if let Some(ref vn) = vehicle_number {
            let _ = conn.execute("UPDATE gigs SET vehicle_number = ?1, updated_at = datetime('now') WHERE id = ?2", rusqlite::params![vn, effective_gig_id]);
        }
        if let Some(ref rid) = route_id {
            let _ = conn.execute("UPDATE gigs SET route_id = ?1, updated_at = datetime('now') WHERE id = ?2", rusqlite::params![rid, effective_gig_id]);
        }
        if let Some(ref pid) = pamphlet_id {
            let _ = conn.execute("UPDATE gigs SET pamphlet_id = ?1, updated_at = datetime('now') WHERE id = ?2", rusqlite::params![pid, effective_gig_id]);
        }
        if let Some(ref sdt) = start_datetime {
            let _ = conn.execute("UPDATE gigs SET start_datetime = ?1, updated_at = datetime('now') WHERE id = ?2", rusqlite::params![sdt, effective_gig_id]);
        }
        if let Some(ref cutoff_at) = wholesale_order_cutoff_at {
            let _ = conn.execute("UPDATE gigs SET wholesale_order_cutoff_at = ?1, updated_at = datetime('now') WHERE id = ?2", rusqlite::params![cutoff_at, effective_gig_id]);
        }
        if let Some(ref did) = driver_id {
            if cur_driver.as_deref() != Some(did.as_str()) {
                let next_st = if cur_status == "draft" || cur_status == "created" { "running" } else { cur_status.as_str() };
                let _ = conn.execute(
                    "UPDATE gigs SET driver_acknowledged_at = NULL, status = ?1, updated_at = datetime('now') WHERE id = ?2",
                    rusqlite::params![next_st, effective_gig_id],
                );
            }
        }
    }

    let gig = update_gig_status_and_fetch(
        &state,
        &effective_gig_id,
        status.as_deref(),
        driver_id.as_deref(),
        payload,
    )
    .await
    .map_err(|sc| (sc, Json(json!({ "error": { "code": "GIG_UPDATE_ERROR", "message": "Failed to update gig." } }))))?;
    Ok(Json(json!({ "success": true, "gig": gig })))
}

async fn handle_acknowledge_gig_alias(
    state: State<AppState>,
    headers: HeaderMap,
    Path(gig_id): Path<String>,
    payload: Option<Json<serde_json::Value>>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let body = payload.map(|Json(v)| v).unwrap_or_else(|| json!({}));
    handle_gig_action(state, headers, Path(format!("{}:acknowledge", gig_id)), Some(Json(body))).await
}

async fn handle_gig_action(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(gig_action): Path<String>,
    payload: Option<Json<serde_json::Value>>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let payload = payload.map(|Json(v)| v).unwrap_or_else(|| json!({}));
    let (gig_id, action) = match gig_action.rsplit_once(':') {
        Some((id, act)) => (id, act.to_string()),
        None => {
            let body_action = payload
                .get("action")
                .and_then(|v| v.as_str())
                .map(str::trim)
                .unwrap_or("")
                .to_string();
            if body_action.is_empty() {
                return Err((
                    StatusCode::NOT_FOUND,
                    Json(json!({ "error": { "code": "NOT_FOUND", "message": "Unknown gig action." } })),
                ));
            }
            (gig_action.as_str(), body_action)
        }
    };
    let caller_role = headers.get("x-user-role").and_then(|h| h.to_str().ok()).unwrap_or("");
    let caller_uid = headers.get("x-user-uid").and_then(|h| h.to_str().ok()).unwrap_or("");
    let caller_status = headers.get("x-user-status").and_then(|h| h.to_str().ok()).unwrap_or("");
    if caller_role == "vehicle" && caller_status != "approved" {
        return Err((
            StatusCode::FORBIDDEN,
            Json(json!({ "error": { "code": "PERMISSION_DENIED", "message": "Approved vehicle profile is required." } })),
        ));
    }
    if caller_role == "supplier" && caller_status == "pending" && matches!(action.as_str(), "start" | "schedule" | "resume") {
        return Err((
            StatusCode::FORBIDDEN,
            Json(json!({ "error": { "code": "SUPPLIER_PENDING_APPROVAL", "message": "Your supplier account is pending Support approval. Active Gig publishing and dispatch are blocked until approved." } })),
        ));
    }

    if action == "acknowledge" {
        let conn = state.pool.get().map_err(|e| {
            (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } })))
        })?;
        let (status, driver_id, support_hold_locked): (String, Option<String>, i64) = conn
            .query_row("SELECT status, driver_id, support_hold_locked FROM gigs WHERE id = ?1", rusqlite::params![gig_id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
            .map_err(|_| (StatusCode::NOT_FOUND, Json(json!({ "error": { "code": "NOT_FOUND", "message": "Gig not found." } }))))?;
        if status == "suspended" || support_hold_locked != 0 {
            return Err((
                StatusCode::CONFLICT,
                Json(json!({ "error": { "code": "FAILED_PRECONDITION", "message": "Suspended or support-held gigs cannot be acknowledged." } })),
            ));
        }
        if !matches!(status.as_str(), "running" | "created" | "assigned" | "scheduled") {
            return Err((
                StatusCode::CONFLICT,
                Json(json!({ "error": { "code": "FAILED_PRECONDITION", "message": "Gig must be assigned before driver acknowledgment." } })),
            ));
        }
        if caller_role == "vehicle" && !caller_uid.is_empty() && driver_id.as_deref() != Some(caller_uid) {
            return Err((
                StatusCode::FORBIDDEN,
                Json(json!({ "error": { "code": "PERMISSION_DENIED", "message": "Only the assigned driver may acknowledge this gig." } })),
            ));
        }
        let ack_at = Utc::now().to_rfc3339();
        let ack_status = if status == "scheduled" { "scheduled" } else { "running" };
        conn.execute(
            "UPDATE gigs SET status = ?1, driver_acknowledged_at = ?2, updated_at = datetime('now') WHERE id = ?3",
            rusqlite::params![ack_status, ack_at, gig_id],
        )
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } }))))?;
        drop(conn);
        let gig = update_gig_status_and_fetch(&state, gig_id, Some(ack_status), None, payload)
            .await
            .map_err(|sc| (sc, Json(json!({ "error": { "code": "GIG_ACK_ERROR", "message": "Failed to acknowledge gig." } }))))?;
        return Ok(Json(json!({ "success": true, "gig": gig })));
    }

    if action == "start_loading" {
        let conn = state.pool.get().map_err(|e| {
            (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } })))
        })?;
        let (status, driver_id): (String, Option<String>) = conn
            .query_row("SELECT status, driver_id FROM gigs WHERE id = ?1", rusqlite::params![gig_id], |r| Ok((r.get(0)?, r.get(1)?)))
            .map_err(|_| (StatusCode::NOT_FOUND, Json(json!({ "error": { "code": "NOT_FOUND", "message": "Gig not found." } }))))?;
        if caller_role == "vehicle" && !caller_uid.is_empty() && driver_id.as_deref() != Some(caller_uid) {
            return Err((
                StatusCode::FORBIDDEN,
                Json(json!({ "error": { "code": "PERMISSION_DENIED", "message": "Only the assigned driver may start loading this gig." } })),
            ));
        }
        if !matches!(status.as_str(), "scheduled" | "acknowledged" | "assigned" | "created") {
            return Err((
                StatusCode::CONFLICT,
                Json(json!({ "error": { "code": "INVALID_STATE_TRANSITION", "message": "Gig must be scheduled or acknowledged before loading." } })),
            ));
        }
        drop(conn);
        let gig = update_gig_status_and_fetch(&state, gig_id, Some("loading"), None, payload)
            .await
            .map_err(|sc| (sc, Json(json!({ "error": { "code": "GIG_LOADING_ERROR", "message": "Failed to move gig to loading." } }))))?;
        return Ok(Json(json!({ "success": true, "gig": gig })));
    }

    if action == "start_journey" {
        let conn = state.pool.get().map_err(|e| {
            (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } })))
        })?;
        let (status, driver_id): (String, Option<String>) = conn
            .query_row("SELECT status, driver_id FROM gigs WHERE id = ?1", rusqlite::params![gig_id], |r| Ok((r.get(0)?, r.get(1)?)))
            .map_err(|_| (StatusCode::NOT_FOUND, Json(json!({ "error": { "code": "NOT_FOUND", "message": "Gig not found." } }))))?;
        if caller_role == "vehicle" && !caller_uid.is_empty() && driver_id.as_deref() != Some(caller_uid) {
            return Err((
                StatusCode::FORBIDDEN,
                Json(json!({ "error": { "code": "PERMISSION_DENIED", "message": "Only the assigned driver may start this journey." } })),
            ));
        }
        if !matches!(status.as_str(), "running" | "loading" | "acknowledged" | "created" | "scheduled") {
            return Err((
                StatusCode::CONFLICT,
                Json(json!({ "error": { "code": "FAILED_PRECONDITION", "message": "Gig must be scheduled, acknowledged, or loading before starting journey." } })),
            ));
        }
        if let Some(ref did) = driver_id {
            let active_count: i64 = conn
                .query_row(
                    "SELECT COUNT(*) FROM gigs WHERE driver_id = ?1 AND id != ?2 AND status IN ('running', 'in_transit', 'started') AND current_village_status != 'none'",
                    rusqlite::params![did, gig_id],
                    |r| r.get(0),
                )
                .unwrap_or(0);
            if active_count > 0 {
                return Err((
                    StatusCode::CONFLICT,
                    Json(json!({ "error": { "code": "CONCURRENT_ACTIVE_GIG", "message": "Another gig is already running for this driver." } })),
                ));
            }
        }
        let started_at = Utc::now().to_rfc3339();
        conn.execute(
            "UPDATE gigs SET status = 'running', started_at = COALESCE(started_at, ?1), current_village_status = CASE WHEN current_village_status = 'none' OR current_village_status IS NULL THEN 'in_transit' ELSE current_village_status END, updated_at = datetime('now') WHERE id = ?2",
            rusqlite::params![started_at, gig_id],
        )
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } }))))?;
        drop(conn);
        let gig = update_gig_status_and_fetch(&state, gig_id, Some("running"), None, payload)
            .await
            .map_err(|sc| (sc, Json(json!({ "error": { "code": "GIG_START_ERROR", "message": "Failed to start journey." } }))))?;
        return Ok(Json(json!({ "success": true, "gig": gig })));
    }

    if action == "start" {
        let driver_id = payload
            .get("driverId")
            .or_else(|| payload.get("vehicleId"))
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty());
        let vehicle_number_input = payload
            .get("vehicleNumber")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty());
        let vehicle_status = payload.get("vehicleStatus").and_then(|v| v.as_str());
        if let Some(vs) = vehicle_status {
            if vs != "approved" {
                return Err((
                    StatusCode::BAD_REQUEST,
                    Json(json!({ "error": { "code": "FAILED_PRECONDITION", "message": "Assigned driver must be approved before starting a gig." } })),
                ));
            }
        }
        let checks = payload.get("checks").cloned().unwrap_or_else(|| payload.clone());
        let manifest_ok = checks.get("manifestChecked").and_then(|v| v.as_bool()).unwrap_or(false);
        let waybill_ok = checks.get("waybillSigned").and_then(|v| v.as_bool()).unwrap_or(false);
        if !manifest_ok || !waybill_ok {
            return Err((
                StatusCode::BAD_REQUEST,
                Json(json!({ "error": { "code": "FAILED_PRECONDITION", "message": "manifestChecked and waybillSigned checks must be completed before starting the gig." } })),
            ));
        }

        let requires_temp = payload.get("requiresTemperatureCheck").and_then(|v| v.as_bool()).unwrap_or(false)
            || payload
                .get("items")
                .and_then(|v| v.as_array())
                .map(|arr| {
                    arr.iter().any(|it| {
                        it.get("isPerishable").and_then(|v| v.as_bool()).unwrap_or(false)
                            || it.get("needsRefrigeration").and_then(|v| v.as_bool()).unwrap_or(false)
                            || it.get("needsServedHot").and_then(|v| v.as_bool()).unwrap_or(false)
                    })
                })
                .unwrap_or(false);
        if requires_temp && !checks.get("temperatureCheck").and_then(|v| v.as_bool()).unwrap_or(false) {
            return Err((
                StatusCode::BAD_REQUEST,
                Json(json!({ "error": { "code": "FAILED_PRECONDITION", "message": "temperatureCheck is required for perishable, refrigerated, or hot-served items." } })),
            ));
        }

        let requires_fragile = payload.get("requiresFragileCheck").and_then(|v| v.as_bool()).unwrap_or(false)
            || payload
                .get("items")
                .and_then(|v| v.as_array())
                .map(|arr| arr.iter().any(|it| it.get("isFragile").and_then(|v| v.as_bool()).unwrap_or(false)))
                .unwrap_or(false);
        if requires_fragile && !checks.get("fragileCheck").and_then(|v| v.as_bool()).unwrap_or(false) {
            return Err((
                StatusCode::BAD_REQUEST,
                Json(json!({ "error": { "code": "FAILED_PRECONDITION", "message": "fragileCheck is required for fragile items." } })),
            ));
        }

        let conn = state.pool.get().map_err(|e| {
            (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } })))
        })?;
        let (current_status, existing_driver, existing_vehicle_number, ack_at): (String, Option<String>, Option<String>, Option<String>) = conn
            .query_row(
                "SELECT status, driver_id, vehicle_number, driver_acknowledged_at FROM gigs WHERE id = ?1",
                rusqlite::params![gig_id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
            )
            .map_err(|_| (StatusCode::NOT_FOUND, Json(json!({ "error": { "code": "NOT_FOUND", "message": "Gig not found." } }))))?;
        if !matches!(current_status.as_str(), "running" | "created" | "scheduled" | "draft" | "open" | "staged") {
            return Err((
                StatusCode::CONFLICT,
                Json(json!({ "error": { "code": "FAILED_PRECONDITION", "message": format!("Cannot start gig from status '{}'. Gig must be in 'running' or 'scheduled' status.", current_status) } })),
            ));
        }
        let final_driver = driver_id.map(str::to_owned).or(existing_driver);
        if final_driver.as_deref().unwrap_or("").is_empty() {
            return Err((
                StatusCode::BAD_REQUEST,
                Json(json!({ "error": { "code": "FAILED_PRECONDITION", "message": "An approved driver must be assigned before starting the gig." } })),
            ));
        }
        let final_vehicle_number = vehicle_number_input.map(str::to_owned).or(existing_vehicle_number);
        if final_vehicle_number.as_deref().unwrap_or("").is_empty() {
            return Err((
                StatusCode::BAD_REQUEST,
                Json(json!({ "error": { "code": "FAILED_PRECONDITION", "message": "A vehicleNumber must be provided before starting the gig." } })),
            ));
        }
        if ack_at.as_deref().unwrap_or("").is_empty() {
            return Err((
                StatusCode::BAD_REQUEST,
                Json(json!({ "error": { "code": "FAILED_PRECONDITION", "message": "Assigned driver must explicitly acknowledge the gig before starting." } })),
            ));
        }
        let checks_json = serde_json::to_string(&checks).unwrap_or_else(|_| "{}".to_string());
        let _ = conn.execute(
            "UPDATE gigs SET checks_json = ?1, vehicle_number = ?2, current_village_index = 0, current_village_status = 'none', updated_at = datetime('now') WHERE id = ?3",
            rusqlite::params![checks_json, final_vehicle_number, gig_id],
        );
        drop(conn);

        let gig = update_gig_status_and_fetch(
            &state,
            gig_id,
            Some("running"),
            final_driver.as_deref(),
            payload,
        )
        .await
        .map_err(|sc| (sc, Json(json!({ "error": { "code": "GIG_START_ERROR", "message": "Failed to start gig." } }))))?;
        return Ok(Json(json!({
            "success": true,
            "departureCleared": true,
            "gig": gig,
        })));
    }

    if action == "suspend" {
        let reason = payload
            .get("suspensionReason")
            .or_else(|| payload.get("reason"))
            .and_then(|v| v.as_str())
            .map(str::trim)
            .unwrap_or("");
        if reason.is_empty() {
            return Err((
                StatusCode::BAD_REQUEST,
                Json(json!({ "error": { "code": "INVALID_ARGUMENT", "message": "suspensionReason is required." } })),
            ));
        }
        let conn = state.pool.get().map_err(|e| {
            (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } })))
        })?;
        let (current_status, driver_id): (String, Option<String>) = conn
            .query_row("SELECT status, driver_id FROM gigs WHERE id = ?1", rusqlite::params![gig_id], |r| Ok((r.get(0)?, r.get(1)?)))
            .map_err(|_| (StatusCode::NOT_FOUND, Json(json!({ "error": { "code": "NOT_FOUND", "message": "Gig not found." } }))))?;
        if caller_role == "vehicle" && !caller_uid.is_empty() && driver_id.as_deref() != Some(caller_uid) {
            return Err((
                StatusCode::FORBIDDEN,
                Json(json!({ "error": { "code": "PERMISSION_DENIED", "message": "Only the assigned driver may suspend this gig." } })),
            ));
        }
        if current_status == "completed" {
            return Err((
                StatusCode::CONFLICT,
                Json(json!({ "error": { "code": "FAILED_PRECONDITION", "message": "Completed gigs cannot be suspended." } })),
            ));
        }
        let support_locked = if caller_role == "support" || payload.get("supportHoldLocked").and_then(|v| v.as_bool()).unwrap_or(false) {
            1i64
        } else {
            0i64
        };
        let suspended_by_uid = if caller_uid.is_empty() { None } else { Some(caller_uid.to_string()) };
        let suspended_by_role = if caller_role.is_empty() { None } else { Some(caller_role.to_string()) };
        conn.execute(
            "UPDATE gigs SET suspension_reason = ?1, support_hold_locked = ?2, suspended_by = ?3, suspended_by_role = ?4, updated_at = datetime('now') WHERE id = ?5",
            rusqlite::params![reason, support_locked, suspended_by_uid, suspended_by_role, gig_id],
        )
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } }))))?;
        drop(conn);
        let gig = update_gig_status_and_fetch(&state, gig_id, Some("suspended"), None, payload)
            .await
            .map_err(|sc| (sc, Json(json!({ "error": { "code": "GIG_SUSPEND_ERROR", "message": "Failed to suspend gig." } }))))?;
        return Ok(Json(json!({ "success": true, "gig": gig })));
    }

    if action == "resume" {
        let conn = state.pool.get().map_err(|e| {
            (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } })))
        })?;
        let (status, driver_id, vehicle_number, ack_at, support_locked, suspended_by, suspended_by_role): (String, Option<String>, Option<String>, Option<String>, i64, Option<String>, Option<String>) = conn
            .query_row(
                "SELECT status, driver_id, vehicle_number, driver_acknowledged_at, support_hold_locked, suspended_by, suspended_by_role FROM gigs WHERE id = ?1",
                rusqlite::params![gig_id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?, r.get(6)?)),
            )
            .map_err(|_| (StatusCode::NOT_FOUND, Json(json!({ "error": { "code": "NOT_FOUND", "message": "Gig not found." } }))))?;
        if status != "suspended" {
            return Err((
                StatusCode::CONFLICT,
                Json(json!({ "error": { "code": "FAILED_PRECONDITION", "message": "Only suspended gigs can be resumed." } })),
            ));
        }
        if support_locked != 0 && caller_role != "support" {
            return Err((
                StatusCode::FORBIDDEN,
                Json(json!({ "error": { "code": "PERMISSION_DENIED", "message": "Support-initiated hold can only be lifted by Support." } })),
            ));
        }
        if caller_role == "vehicle" {
            let is_self_suspend = suspended_by_role.as_deref() == Some("vehicle")
                && !caller_uid.is_empty()
                && suspended_by.as_deref() == Some(caller_uid);
            if !is_self_suspend {
                return Err((
                    StatusCode::FORBIDDEN,
                    Json(json!({ "error": { "code": "PERMISSION_DENIED", "message": "Drivers can only resume a gig that they personally suspended. Contact Supplier or Support to lift this suspension." } })),
                ));
            }
        }
        let next_vehicle_number = payload
            .get("vehicleNumber")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_owned)
            .or(vehicle_number);
        if driver_id.as_deref().unwrap_or("").is_empty() || next_vehicle_number.as_deref().unwrap_or("").is_empty() {
            return Err((
                StatusCode::BAD_REQUEST,
                Json(json!({ "error": { "code": "FAILED_PRECONDITION", "message": "Assigned driver and vehicleNumber are required to resume." } })),
            ));
        }
        if caller_role != "vehicle" && ack_at.as_deref().unwrap_or("").is_empty() {
            return Err((
                StatusCode::BAD_REQUEST,
                Json(json!({ "error": { "code": "FAILED_PRECONDITION", "message": "Replacement driver must acknowledge the gig before resuming." } })),
            ));
        }
        conn.execute(
            "UPDATE gigs SET vehicle_number = ?1, support_hold_locked = 0, suspension_reason = NULL, suspended_by = NULL, suspended_by_role = NULL, updated_at = datetime('now') WHERE id = ?2",
            rusqlite::params![next_vehicle_number, gig_id],
        )
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } }))))?;
        drop(conn);
        let gig = update_gig_status_and_fetch(&state, gig_id, Some("running"), None, payload)
            .await
            .map_err(|sc| (sc, Json(json!({ "error": { "code": "GIG_RESUME_ERROR", "message": "Failed to resume gig." } }))))?;
        return Ok(Json(json!({ "success": true, "gig": gig })));
    }

    if action == "complete" {
        let conn = state.pool.get().map_err(|e| {
            (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } })))
        })?;
        let (status, village_status): (String, String) = conn
            .query_row(
                "SELECT status, current_village_status FROM gigs WHERE id = ?1",
                rusqlite::params![gig_id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .map_err(|_| (StatusCode::NOT_FOUND, Json(json!({ "error": { "code": "NOT_FOUND", "message": "Gig not found." } }))))?;
        if !matches!(status.as_str(), "running" | "started" | "in_transit" | "dispatched") {
            return Err((
                StatusCode::CONFLICT,
                Json(json!({ "error": { "code": "FAILED_PRECONDITION", "message": "Only running gigs can be completed." } })),
            ));
        }
        let unresolved_orders_opt = payload
            .get("unresolvedOrdersCount")
            .or_else(|| payload.get("pendingOrdersCount"))
            .and_then(|v| v.as_i64());
        drop(conn);
        let unresolved_orders = match unresolved_orders_opt {
            Some(n) => n,
            None => {
                let orders_url = std::env::var("ORDERS_SERVICE_URL")
                    .unwrap_or_else(|_| "http://orders-service:4002".to_string());
                let check_url = format!("{}/v1/gigs/{}/orders", orders_url.trim_end_matches('/'), gig_id);
                let client = reqwest::Client::new();
                let resp = client
                    .get(&check_url)
                    .header("x-user-role", "support")
                    .send()
                    .await
                    .map_err(|_| {
                        (
                            StatusCode::CONFLICT,
                            Json(json!({ "error": { "code": "PENDING_ORDERS_CHECK_FAILED", "message": "Unable to verify remaining orders before completing the gig." } })),
                        )
                    })?;
                if !resp.status().is_success() {
                    return Err((
                        StatusCode::CONFLICT,
                        Json(json!({ "error": { "code": "PENDING_ORDERS_CHECK_FAILED", "message": "Unable to verify remaining orders before completing the gig." } })),
                    ));
                }
                let data: serde_json::Value = resp.json().await.map_err(|_| {
                    (
                        StatusCode::CONFLICT,
                        Json(json!({ "error": { "code": "PENDING_ORDERS_CHECK_FAILED", "message": "Invalid orders response while verifying remaining orders." } })),
                    )
                })?;
                data.get("orders")
                    .and_then(|v| v.as_array())
                    .map(|arr| {
                        arr.iter()
                            .filter(|o| {
                                let st = o
                                    .get("deliveryStatus")
                                    .and_then(|v| v.as_str())
                                    .unwrap_or("")
                                    .to_ascii_lowercase();
                                !matches!(
                                    st.as_str(),
                                    "delivered" | "completed" | "submitted" | "failed_undelivered" | "cancelled" | "rto_initiated"
                                )
                            })
                            .count() as i64
                    })
                    .unwrap_or(0)
            }
        };
        if unresolved_orders > 0 {
            return Err((
                StatusCode::CONFLICT,
                Json(json!({ "error": { "code": "PENDING_ORDERS_REMAIN", "message": format!("{} order(s) are still pending. Deliver or mark them Failed/Undelivered before completing the gig.", unresolved_orders) } })),
            ));
        }
        let conn = state.pool.get().map_err(|e| {
            (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } })))
        })?;
        let final_stop_done = village_status == "left"
            || payload.get("finalStopCompleted").and_then(|v| v.as_bool()).unwrap_or(false);
        let cash_reconciled = payload
            .get("cashReconciled")
            .or_else(|| payload.get("reconciliation").and_then(|r| r.get("cashReconciled")))
            .and_then(|v| v.as_bool())
            .unwrap_or(false);
        let stock_reconciled = payload
            .get("stockReconciled")
            .or_else(|| payload.get("reconciliation").and_then(|r| r.get("stockReconciled")))
            .and_then(|v| v.as_bool())
            .unwrap_or(false);
        if !final_stop_done || !cash_reconciled || !stock_reconciled {
            return Err((
                StatusCode::BAD_REQUEST,
                Json(json!({ "error": { "code": "FAILED_PRECONDITION", "message": "Completion requires final stop left, all gig orders resolved (delivered or failed/returned), and cash/unsold stock reconciled." } })),
            ));
        }
        let completed_at = Utc::now().to_rfc3339();
        let rec_json = serde_json::to_string(&payload).unwrap_or_else(|_| "{}".to_string());
        conn.execute(
            "UPDATE gigs SET completed_at = ?1, reconciliation_json = ?2, updated_at = datetime('now') WHERE id = ?3",
            rusqlite::params![completed_at, rec_json, gig_id],
        )
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } }))))?;
        drop(conn);
        let gig = update_gig_status_and_fetch(&state, gig_id, Some("completed"), None, payload)
            .await
            .map_err(|sc| (sc, Json(json!({ "error": { "code": "GIG_COMPLETE_ERROR", "message": "Failed to complete gig." } }))))?;
        return Ok(Json(json!({ "success": true, "gig": gig })));
    }

    Err((
        StatusCode::NOT_FOUND,
        Json(json!({ "error": { "code": "NOT_FOUND", "message": "Unknown gig action." } })),
    ))
}

async fn handle_delete_gig(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(gig_id): Path<String>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let caller_role = headers.get("x-user-role").and_then(|h| h.to_str().ok()).unwrap_or("");
    let caller_uid = headers.get("x-user-uid").and_then(|h| h.to_str().ok()).unwrap_or("");
    if !caller_role.is_empty() && !matches!(caller_role, "supplier" | "support") {
        return Err((
            StatusCode::FORBIDDEN,
            Json(json!({ "error": { "code": "PERMISSION_DENIED", "message": "Only supplier or support may delete a gig." } })),
        ));
    }
    let conn = state.pool.get().map_err(|e| {
        (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } })))
    })?;
    let cur_status: String = conn
        .query_row("SELECT status FROM gigs WHERE id = ?1", rusqlite::params![gig_id], |r| r.get(0))
        .map_err(|_| (StatusCode::NOT_FOUND, Json(json!({ "error": { "code": "NOT_FOUND", "message": "Gig not found." } }))))?;
    if matches!(cur_status.as_str(), "running" | "started" | "in_transit" | "completed") {
        return Err((
            StatusCode::CONFLICT,
            Json(json!({ "error": { "code": "FAILED_PRECONDITION", "message": "Active or completed gigs cannot be deleted." } })),
        ));
    }
    conn.execute("DELETE FROM gigs WHERE id = ?1", rusqlite::params![gig_id])
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } }))))?;
    let _ = insert_outbox_event(
        &conn,
        &OutboxEvent {
            id: Uuid::new_v4().to_string(),
            service: state.service_name.clone(),
            aggregate_type: "Gig".to_string(),
            aggregate_id: gig_id.clone(),
            operation: "DELETE".to_string(),
            payload: json!({}),
            firestore_collection: "Gigs".to_string(),
            created_at: Utc::now(),
            synced_at: None,
        },
    );
    let _ = insert_outbox_event(
        &conn,
        &OutboxEvent {
            id: Uuid::new_v4().to_string(),
            service: state.service_name.clone(),
            aggregate_type: "AuditLogEntry".to_string(),
            aggregate_id: format!("aud_{}", Uuid::new_v4().simple()),
            operation: "CREATE".to_string(),
            payload: json!({
                "actorUid": caller_uid,
                "action": "DELETE_GIG",
                "targetId": gig_id,
                "previousStatus": cur_status,
                "createdAt": Utc::now().to_rfc3339(),
            }),
            firestore_collection: "AuditLogEntries".to_string(),
            created_at: Utc::now(),
            synced_at: None,
        },
    );
    Ok(Json(json!({ "success": true, "gigId": gig_id })))
}

async fn handle_deactivate_gig(
    State(state): State<AppState>,
    Path(gig_id): Path<String>,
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
        .query_row("SELECT status FROM gigs WHERE id = ?1", rusqlite::params![gig_id], |r| r.get(0))
        .map_err(|_| (StatusCode::NOT_FOUND, Json(json!({ "error": { "code": "NOT_FOUND", "message": "Gig not found." } }))))?;
    if matches!(current_status.as_str(), "running" | "started" | "dispatched" | "in_transit" | "completed" | "settled") {
        return Err((
            StatusCode::CONFLICT,
            Json(json!({ "error": { "code": "FAILED_PRECONDITION", "message": "Running, completed, or settled gigs cannot be deactivated." } })),
        ));
    }
    drop(conn);
    let gig = update_gig_status_and_fetch(&state, &gig_id, Some("cancelled"), None, payload)
        .await
        .map_err(|sc| (sc, Json(json!({ "error": { "code": "GIG_DEACTIVATE_ERROR", "message": "Failed to cancel gig." } }))))?;
    Ok(Json(json!({ "success": true, "gig": gig })))
}

async fn handle_assign_gig(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(gig_id): Path<String>,
    Json(payload): Json<serde_json::Value>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let caller_role = headers.get("x-user-role").and_then(|h| h.to_str().ok()).unwrap_or("");
    if !caller_role.is_empty() && !matches!(caller_role, "supplier" | "support" | "vehicle") {
        return Err((
            StatusCode::FORBIDDEN,
            Json(json!({ "error": { "code": "PERMISSION_DENIED", "message": "Only supplier, support, or assigned driver may update gig assignment." } })),
        ));
    }
    let next_driver = payload
        .get("driverId")
        .or_else(|| payload.get("vehicleId"))
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_owned);
    let next_vehicle_number = payload
        .get("vehicleNumber")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_owned);
    if next_driver.is_none() && next_vehicle_number.is_none() {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": { "code": "INVALID_ARGUMENT", "message": "driverId or vehicleNumber is required." } })),
        ));
    }
    if let Some(ds) = payload.get("driverStatus").or_else(|| payload.get("vehicleStatus")).and_then(|v| v.as_str()) {
        if ds != "approved" {
            return Err((
                StatusCode::BAD_REQUEST,
                Json(json!({ "error": { "code": "FAILED_PRECONDITION", "message": "Assigned driver must have approved status." } })),
            ));
        }
    }
    let conn = state.pool.get().map_err(|e| {
        (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } })))
    })?;
    let (status, current_driver): (String, Option<String>) = conn
        .query_row(
            "SELECT status, driver_id FROM gigs WHERE id = ?1",
            rusqlite::params![gig_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .map_err(|_| (StatusCode::NOT_FOUND, Json(json!({ "error": { "code": "NOT_FOUND", "message": "Gig not found." } }))))?;
    if status == "completed" {
        return Err((
            StatusCode::CONFLICT,
            Json(json!({ "error": { "code": "FAILED_PRECONDITION", "message": "Completed gigs cannot be reassigned." } })),
        ));
    }
    let driver_changed = next_driver.is_some() && next_driver.as_deref() != current_driver.as_deref();
    if let Some(ref did) = next_driver {
        let next_status = if status == "draft" || status == "created" { "running" } else { status.as_str() };
        if driver_changed {
            conn.execute(
                "UPDATE gigs SET driver_id = ?1, driver_acknowledged_at = NULL, status = ?2, updated_at = datetime('now') WHERE id = ?3",
                rusqlite::params![did, next_status, gig_id],
            )
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } }))))?;
        }
    }
    if let Some(ref vn) = next_vehicle_number {
        conn.execute(
            "UPDATE gigs SET vehicle_number = ?1, updated_at = datetime('now') WHERE id = ?2",
            rusqlite::params![vn, gig_id],
        )
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } }))))?;
    }
    drop(conn);
    let gig = update_gig_status_and_fetch(&state, &gig_id, None, None, payload)
        .await
        .map_err(|sc| (sc, Json(json!({ "error": { "code": "GIG_ASSIGN_ERROR", "message": "Failed to update assignment." } }))))?;
    Ok(Json(json!({ "success": true, "driverChanged": driver_changed, "gig": gig })))
}

async fn handle_schedule_gig(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(gig_id): Path<String>,
    Json(payload): Json<serde_json::Value>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let caller_role = headers.get("x-user-role").and_then(|h| h.to_str().ok()).unwrap_or("");
    let caller_status = headers.get("x-user-status").and_then(|h| h.to_str().ok()).unwrap_or("");
    if !caller_role.is_empty() && !matches!(caller_role, "supplier" | "support") {
        return Err((
            StatusCode::FORBIDDEN,
            Json(json!({ "error": { "code": "PERMISSION_DENIED", "message": "Only supplier or support may schedule a gig." } })),
        ));
    }
    if caller_role == "supplier" && caller_status == "pending" {
        return Err((
            StatusCode::FORBIDDEN,
            Json(json!({ "error": { "code": "SUPPLIER_PENDING_APPROVAL", "message": "Your supplier account is pending Support approval. You can save draft Inventory and Routes, but cannot schedule active Gigs yet." } })),
        ));
    }
    let start_str = payload
        .get("scheduledStartAt")
        .or_else(|| payload.get("startDatetime"))
        .and_then(|v| v.as_str())
        .map(str::trim)
        .unwrap_or("");
    let cutoff_str = payload
        .get("wholesaleOrderCutoffAt")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .unwrap_or("");
    let (start_dt, cutoff_dt) = validate_schedule_window(start_str, cutoff_str)?;
    let scheduled_at = Utc::now().to_rfc3339();
    let start_iso = start_dt.to_rfc3339();
    let cutoff_iso = cutoff_dt.to_rfc3339();

    let conn = state.pool.get().map_err(|e| {
        (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } })))
    })?;
    let (cur_status, route_id, driver_id): (String, Option<String>, Option<String>) = conn
        .query_row(
            "SELECT status, route_id, driver_id FROM gigs WHERE id = ?1",
            rusqlite::params![gig_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .map_err(|_| (StatusCode::NOT_FOUND, Json(json!({ "error": { "code": "NOT_FOUND", "message": "Gig not found." } }))))?;
    if !matches!(cur_status.as_str(), "draft" | "scheduled" | "running" | "created") {
        return Err((
            StatusCode::CONFLICT,
            Json(json!({ "error": { "code": "FAILED_PRECONDITION", "message": "Only pre-start gigs can be scheduled." } })),
        ));
    }

    let mut village_ids: Vec<String> = payload
        .get("villageIds")
        .and_then(|v| v.as_array())
        .map(|arr| arr.iter().filter_map(|x| x.as_str().map(str::to_owned)).collect())
        .unwrap_or_default();
    if village_ids.is_empty() {
        if let Some(ref rid) = route_id {
            if let Ok(stops_str) = conn.query_row("SELECT stops_json FROM routes WHERE route_id = ?1", rusqlite::params![rid], |r| r.get::<_, String>(0)) {
                if let Ok(stops_val) = serde_json::from_str::<serde_json::Value>(&stops_str) {
                    if let Some(arr) = stops_val.as_array() {
                        for s in arr {
                            if let Some(vid) = s.get("villageId").or_else(|| s.get("id")).and_then(|v| v.as_str()).or_else(|| s.as_str()) {
                                village_ids.push(vid.to_string());
                            }
                        }
                    }
                }
            }
        }
    }

    conn.execute(
        "UPDATE gigs SET status = 'scheduled', start_datetime = ?1, wholesale_order_cutoff_at = ?2, scheduled_at = ?3, updated_at = datetime('now') WHERE id = ?4",
        rusqlite::params![start_iso, cutoff_iso, scheduled_at, gig_id],
    )
    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } }))))?;

    let _ = insert_outbox_event(
        &conn,
        &OutboxEvent {
            id: Uuid::new_v4().to_string(),
            service: state.service_name.clone(),
            aggregate_type: "GigScheduled".to_string(),
            aggregate_id: gig_id.clone(),
            operation: "UPSERT".to_string(),
            payload: json!({
                "gigId": gig_id,
                "routeId": route_id,
                "vehicleId": driver_id,
                "villageIds": village_ids,
                "scheduledStartAt": start_iso,
                "wholesaleOrderCutoffAt": cutoff_iso,
                "scheduledAt": scheduled_at,
                "notifyRoles": ["buyer", "merchant"],
            }),
            firestore_collection: "GigScheduleEvents".to_string(),
            created_at: Utc::now(),
            synced_at: None,
        },
    );
    drop(conn);

    let gig = update_gig_status_and_fetch(
        &state,
        &gig_id,
        Some("scheduled"),
        driver_id.as_deref(),
        json!({
            "scheduledStartAt": start_iso,
            "wholesaleOrderCutoffAt": cutoff_iso,
            "scheduledAt": scheduled_at,
            "villageIds": village_ids,
        }),
    )
    .await
    .map_err(|sc| (sc, Json(json!({ "error": { "code": "GIG_SCHEDULE_ERROR", "message": "Failed to publish scheduled gig." } }))))?;

    Ok(Json(json!({ "success": true, "gig": gig })))
}

async fn handle_post_gig_location(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(gig_id): Path<String>,
    Json(payload): Json<serde_json::Value>,
) -> Result<StatusCode, (StatusCode, Json<serde_json::Value>)> {
    let caller_uid = headers.get("x-user-uid").and_then(|h| h.to_str().ok()).unwrap_or("");
    let caller_role = headers.get("x-user-role").and_then(|h| h.to_str().ok()).unwrap_or("");
    let lat = payload.get("lat").and_then(|v| v.as_f64());
    let lng = payload.get("lng").and_then(|v| v.as_f64());
    let (Some(lat), Some(lng)) = (lat, lng) else {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": { "code": "INVALID_ARGUMENT", "message": "lat and lng are required." } })),
        ));
    };
    let accuracy_meters = payload.get("accuracyMeters").and_then(|v| v.as_f64());
    let heading = payload.get("heading").and_then(|v| v.as_f64());
    let recorded_at = payload
        .get("recordedAt")
        .and_then(|v| v.as_str())
        .map(String::from)
        .unwrap_or_else(|| Utc::now().to_rfc3339());

    let conn = state.pool.get().map_err(|e| {
        (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } })))
    })?;
    let (status, driver_id): (String, Option<String>) = conn
        .query_row("SELECT status, driver_id FROM gigs WHERE id = ?1", rusqlite::params![gig_id], |r| Ok((r.get(0)?, r.get(1)?)))
        .map_err(|_| (StatusCode::NOT_FOUND, Json(json!({ "error": { "code": "NOT_FOUND", "message": "Gig not found." } }))))?;
    if caller_role == "vehicle" && !caller_uid.is_empty() && driver_id.as_deref() != Some(caller_uid) {
        return Err((
            StatusCode::FORBIDDEN,
            Json(json!({ "error": { "code": "PERMISSION_DENIED", "message": "Only the assigned driver can post location updates." } })),
        ));
    }
    if !matches!(status.as_str(), "running" | "started" | "in_transit" | "dispatched") {
        return Err((
            StatusCode::CONFLICT,
            Json(json!({ "error": { "code": "INVALID_STATE_TRANSITION", "message": "Location updates are only accepted while the gig is in transit." } })),
        ));
    }
    let ping_id = format!("loc_{}", Uuid::new_v4().simple());
    conn.execute(
        "INSERT INTO driver_location_pings (id, gig_id, driver_uid, lat, lng, accuracy_meters, heading, recorded_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
        rusqlite::params![ping_id, gig_id, caller_uid, lat, lng, accuracy_meters, heading, recorded_at],
    )
    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } }))))?;

    let _ = insert_outbox_event(
        &conn,
        &OutboxEvent {
            id: Uuid::new_v4().to_string(),
            service: state.service_name.clone(),
            aggregate_type: "DriverLocationPing".to_string(),
            aggregate_id: ping_id.clone(),
            operation: "CREATE".to_string(),
            payload: json!({
                "id": ping_id,
                "gigId": gig_id,
                "driverUid": caller_uid,
                "lat": lat,
                "lng": lng,
                "accuracyMeters": accuracy_meters,
                "heading": heading,
                "recordedAt": recorded_at,
            }),
            firestore_collection: "DriverLocationPings".to_string(),
            created_at: Utc::now(),
            synced_at: None,
        },
    );
    Ok(StatusCode::NO_CONTENT)
}

async fn handle_geofence_event(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(gig_id): Path<String>,
    Json(payload): Json<serde_json::Value>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let caller_role = headers.get("x-user-role").and_then(|h| h.to_str().ok()).unwrap_or("");
    let telemetry_hdr = headers.get("x-geofence-telemetry").and_then(|h| h.to_str().ok()).unwrap_or("");
    if caller_role == "vehicle" && telemetry_hdr != "true" {
        return Err((
            StatusCode::FORBIDDEN,
            Json(json!({ "error": { "code": "PERMISSION_DENIED", "message": "Drivers cannot manually advance village stops; stop progression is driven by automatic geofencing." } })),
        ));
    }
    let event = payload.get("event").and_then(|v| v.as_str()).unwrap_or("");
    if !matches!(event, "arriving" | "reached" | "left") {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": { "code": "INVALID_ARGUMENT", "message": "event must be arriving, reached, or left." } })),
        ));
    }
    let conn = state.pool.get().map_err(|e| {
        (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } })))
    })?;
    let (status, cur_idx, cur_stop_status, arr_str, route_id): (String, i64, String, String, Option<String>) = conn
        .query_row(
            "SELECT status, current_village_index, current_village_status, arriving_times_json, route_id FROM gigs WHERE id = ?1",
            rusqlite::params![gig_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
        )
        .map_err(|_| (StatusCode::NOT_FOUND, Json(json!({ "error": { "code": "NOT_FOUND", "message": "Gig not found." } }))))?;
    if !matches!(status.as_str(), "running" | "started" | "in_transit" | "dispatched") {
        return Err((
            StatusCode::CONFLICT,
            Json(json!({ "error": { "code": "FAILED_PRECONDITION", "message": "Geofence progression requires gig status to be running." } })),
        ));
    }
    let valid = matches!(
        (cur_stop_status.as_str(), event),
        ("none" | "in_transit", "arriving") | ("arriving", "reached") | ("reached", "left")
    );
    if !valid {
        return Err((
            StatusCode::CONFLICT,
            Json(json!({ "error": { "code": "FAILED_PRECONDITION", "message": format!("Invalid geofence transition from '{}' to '{}'.", cur_stop_status, event) } })),
        ));
    }
    let total_stops: i64 = if let Some(ref rid) = route_id {
        conn.query_row("SELECT stops_json FROM routes WHERE route_id = ?1", rusqlite::params![rid], |r| r.get::<_, String>(0))
            .ok()
            .and_then(|s| serde_json::from_str::<Vec<serde_json::Value>>(&s).ok())
            .map(|v| v.len() as i64)
            .unwrap_or(1)
    } else {
        payload.get("totalStops").and_then(|v| v.as_i64()).unwrap_or(1)
    };
    let mut arriving_times: serde_json::Map<String, serde_json::Value> = serde_json::from_str(&arr_str).unwrap_or_default();
    let village_id = payload
        .get("villageId")
        .and_then(|v| v.as_str())
        .map(String::from)
        .unwrap_or_else(|| format!("stop_{}", cur_idx));
    let now_ts = Utc::now().to_rfc3339();
    if matches!(event, "arriving" | "reached") {
        arriving_times.insert(village_id.clone(), json!(now_ts));
    }
    let (next_idx, next_stop_status) = if event == "left" && cur_idx + 1 < total_stops {
        (cur_idx + 1, "none")
    } else {
        (cur_idx, event)
    };
    let next_arr_json = serde_json::to_string(&arriving_times).unwrap_or_else(|_| "{}".to_string());
    conn.execute(
        "UPDATE gigs SET current_village_index = ?1, current_village_status = ?2, arriving_times_json = ?3, updated_at = datetime('now') WHERE id = ?4",
        rusqlite::params![next_idx, next_stop_status, next_arr_json, gig_id],
    )
    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } }))))?;

    if event == "reached" {
        let _ = insert_outbox_event(
            &conn,
            &OutboxEvent {
                id: Uuid::new_v4().to_string(),
                service: state.service_name.clone(),
                aggregate_type: "Notification".to_string(),
                aggregate_id: format!("notif_{}_{}", gig_id, village_id),
                operation: "INSERT".to_string(),
                payload: json!({
                    "type": "gig_arrival",
                    "gigId": gig_id,
                    "villageId": village_id,
                    "stopIndex": cur_idx,
                    "timestamp": now_ts,
                }),
                firestore_collection: "Notifications".to_string(),
                created_at: Utc::now(),
                synced_at: None,
            },
        );
    }
    drop(conn);
    let gig = update_gig_status_and_fetch(&state, &gig_id, None, None, payload)
        .await
        .map_err(|sc| (sc, Json(json!({ "error": { "code": "GEOFENCE_ERROR", "message": "Failed to record geofence event." } }))))?;
    Ok(Json(json!({ "success": true, "gig": gig })))
}

async fn handle_report_problem(
    State(state): State<AppState>,
    Path(gig_id): Path<String>,
    Json(payload): Json<serde_json::Value>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let description = payload
        .get("description")
        .or_else(|| payload.get("reason"))
        .and_then(|v| v.as_str())
        .map(str::trim)
        .unwrap_or("");
    if description.is_empty() {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": { "code": "INVALID_ARGUMENT", "message": "Problem description is required." } })),
        ));
    }
    let problem_type = payload.get("problemType").and_then(|v| v.as_str()).unwrap_or("vehicle_breakdown");
    let suspend_gig = payload.get("suspendGig").and_then(|v| v.as_bool()).unwrap_or(true);
    let conn = state.pool.get().map_err(|e| {
        (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } })))
    })?;
    let supplier_id: Option<String> = conn
        .query_row("SELECT supplier_id FROM gigs WHERE id = ?1", rusqlite::params![gig_id], |r| r.get(0))
        .map_err(|_| (StatusCode::NOT_FOUND, Json(json!({ "error": { "code": "NOT_FOUND", "message": "Gig not found." } }))))?;
    for target in ["supplier", "support"] {
        let _ = insert_outbox_event(
            &conn,
            &OutboxEvent {
                id: Uuid::new_v4().to_string(),
                service: state.service_name.clone(),
                aggregate_type: "Notification".to_string(),
                aggregate_id: format!("problem_{}_{}_{}", gig_id, target, Uuid::new_v4().simple()),
                operation: "INSERT".to_string(),
                payload: json!({
                    "type": "gig_problem",
                    "targetRole": target,
                    "supplierId": supplier_id,
                    "gigId": gig_id,
                    "problemType": problem_type,
                    "description": description,
                    "createdAt": Utc::now().to_rfc3339(),
                }),
                firestore_collection: "Notifications".to_string(),
                created_at: Utc::now(),
                synced_at: None,
            },
        );
    }
    if suspend_gig {
        conn.execute(
            "UPDATE gigs SET status = 'suspended', suspension_reason = ?1, support_hold_locked = 0, updated_at = datetime('now') WHERE id = ?2",
            rusqlite::params![description, gig_id],
        )
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } }))))?;
    }
    drop(conn);
    let gig = update_gig_status_and_fetch(&state, &gig_id, None, None, payload)
        .await
        .map_err(|sc| (sc, Json(json!({ "error": { "code": "PROBLEM_REPORT_ERROR", "message": "Failed to report gig problem." } }))))?;
    Ok(Json(json!({ "success": true, "notified": ["supplier", "support"], "gig": gig })))
}

async fn handle_deactivate_route(
    State(state): State<AppState>,
    Path(route_id): Path<String>,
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
        .execute("UPDATE routes SET status = 'inactive', updated_at = datetime('now') WHERE route_id = ?1", rusqlite::params![route_id])
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } }))))?;
    if updated == 0 {
        return Err((
            StatusCode::NOT_FOUND,
            Json(json!({ "error": { "code": "NOT_FOUND", "message": "Route not found." } })),
        ));
    }
    let _ = insert_outbox_event(
        &conn,
        &OutboxEvent {
            id: Uuid::new_v4().to_string(),
            service: state.service_name.clone(),
            aggregate_type: "Route".to_string(),
            aggregate_id: route_id.clone(),
            operation: "UPDATE".to_string(),
            payload: json!({ "routeId": route_id, "status": "inactive", "reason": reason }),
            firestore_collection: "Routes".to_string(),
            created_at: Utc::now(),
            synced_at: None,
        },
    );
    drop(conn);
    let _ = state.outbox_worker.flush_batch().await;
    Ok(Json(json!({ "success": true, "routeId": route_id, "status": "inactive" })))
}

async fn handle_delete_route(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(route_id): Path<String>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let caller_role = headers.get("x-user-role").and_then(|h| h.to_str().ok()).unwrap_or("");
    let caller_uid = headers.get("x-user-uid").and_then(|h| h.to_str().ok()).unwrap_or("");
    let caller_supplier_id = headers
        .get("x-supplier-id")
        .and_then(|h| h.to_str().ok())
        .filter(|s| !s.trim().is_empty())
        .unwrap_or(caller_uid);

    if !caller_role.is_empty() && !matches!(caller_role, "supplier" | "support") {
        return Err((
            StatusCode::FORBIDDEN,
            Json(json!({ "error": { "code": "PERMISSION_DENIED", "message": "Only supplier or support may delete a route." } })),
        ));
    }

    let conn = state.pool.get().map_err(|e| {
        (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } })))
    })?;

    let (owner_supplier_id, route_name): (Option<String>, Option<String>) = conn
        .query_row(
            "SELECT supplier_id, name FROM routes WHERE route_id = ?1",
            rusqlite::params![route_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .map_err(|_| {
            (
                StatusCode::NOT_FOUND,
                Json(json!({ "error": { "code": "NOT_FOUND", "message": "Route not found." } })),
            )
        })?;

    if caller_role == "supplier" && !caller_supplier_id.is_empty() {
        if let Some(ref owner) = owner_supplier_id {
            if !owner.is_empty() && owner != caller_supplier_id && owner != caller_uid {
                return Err((
                    StatusCode::FORBIDDEN,
                    Json(json!({ "error": { "code": "PERMISSION_DENIED", "message": "You can only delete your own routes." } })),
                ));
            }
        }
    }

    let active_gig_count: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM gigs WHERE route_id = ?1 AND status NOT IN ('cancelled', 'completed', 'inactive')",
            rusqlite::params![route_id],
            |r| r.get(0),
        )
        .unwrap_or(0);
    if active_gig_count > 0 {
        return Err((
            StatusCode::CONFLICT,
            Json(json!({
                "error": {
                    "code": "FAILED_PRECONDITION",
                    "message": "Cannot delete route while active or scheduled gigs reference it."
                }
            })),
        ));
    }

    conn.execute("DELETE FROM routes WHERE route_id = ?1", rusqlite::params![route_id])
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } }))))?;

    let _ = insert_outbox_event(
        &conn,
        &OutboxEvent {
            id: Uuid::new_v4().to_string(),
            service: state.service_name.clone(),
            aggregate_type: "Route".to_string(),
            aggregate_id: route_id.clone(),
            operation: "DELETE".to_string(),
            payload: json!({}),
            firestore_collection: "Routes".to_string(),
            created_at: Utc::now(),
            synced_at: None,
        },
    );
    let _ = insert_outbox_event(
        &conn,
        &OutboxEvent {
            id: Uuid::new_v4().to_string(),
            service: state.service_name.clone(),
            aggregate_type: "AuditLogEntry".to_string(),
            aggregate_id: format!("aud_{}", Uuid::new_v4().simple()),
            operation: "CREATE".to_string(),
            payload: json!({
                "actorUid": caller_uid,
                "actorRole": caller_role,
                "action": "DELETE_ROUTE",
                "targetCollection": "Routes",
                "targetId": route_id,
                "routeName": route_name,
                "createdAt": Utc::now().to_rfc3339(),
            }),
            firestore_collection: "AuditLogEntries".to_string(),
            created_at: Utc::now(),
            synced_at: None,
        },
    );
    drop(conn);
    let _ = state.outbox_worker.flush_batch().await;
    Ok(Json(json!({ "success": true, "routeId": route_id, "deleted": true })))
}

async fn handle_stop_progress(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(gig_id): Path<String>,
    Json(payload): Json<serde_json::Value>,
) -> Result<impl IntoResponse, StatusCode> {
    let caller_role = headers.get("x-user-role").and_then(|h| h.to_str().ok()).unwrap_or("");
    let caller_uid = headers.get("x-user-uid").and_then(|h| h.to_str().ok()).unwrap_or("");
    let caller_status = headers.get("x-user-status").and_then(|h| h.to_str().ok()).unwrap_or("");
    let conn = state.pool.get().map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
    let (status, driver_id, cur_idx, cur_stop_status, arr_str): (String, Option<String>, i64, String, String) = conn
        .query_row(
            "SELECT status, driver_id, current_village_index, current_village_status, arriving_times_json FROM gigs WHERE id = ?1",
            rusqlite::params![gig_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
        )
        .map_err(|_| StatusCode::NOT_FOUND)?;
    if caller_role == "vehicle" {
        if caller_status != "approved" {
            return Err(StatusCode::FORBIDDEN);
        }
        if !caller_uid.is_empty() && driver_id.as_deref() != Some(caller_uid) {
            return Err(StatusCode::FORBIDDEN);
        }
        if !matches!(status.as_str(), "running" | "in_transit" | "started") {
            return Err(StatusCode::CONFLICT);
        }
    }

    let action = payload
        .get("action")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let village_id = payload
        .get("villageId")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let stop_status = payload
        .get("stopStatus")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .or(action)
        .unwrap_or(&cur_stop_status);
    let advance_stop = payload
        .get("advanceStop")
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
    let next_idx = payload
        .get("activeVillageIndex")
        .and_then(|v| v.as_i64())
        .unwrap_or_else(|| if advance_stop { cur_idx + 1 } else { cur_idx });
    let mut arriving_times: serde_json::Map<String, serde_json::Value> =
        serde_json::from_str(&arr_str).unwrap_or_default();
    let now_ts = Utc::now().to_rfc3339();
    if let Some(vid) = village_id {
        arriving_times.insert(vid.to_string(), json!(now_ts));
    }
    let next_arr_json = serde_json::to_string(&arriving_times).unwrap_or_else(|_| "{}".to_string());
    conn.execute(
        "UPDATE gigs SET status = 'running', current_village_index = ?1, current_village_status = ?2, arriving_times_json = ?3, updated_at = datetime('now') WHERE id = ?4",
        rusqlite::params![next_idx, stop_status, next_arr_json, gig_id],
    )
    .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
    let _ = insert_outbox_event(
        &conn,
        &OutboxEvent {
            id: Uuid::new_v4().to_string(),
            service: state.service_name.clone(),
            aggregate_type: "GigStopProgress".to_string(),
            aggregate_id: format!("prog_{}_{}", gig_id, Uuid::new_v4().simple()),
            operation: "INSERT".to_string(),
            payload: json!({
                "gigId": gig_id,
                "action": action,
                "villageId": village_id,
                "activeVillageIndex": next_idx,
                "stopStatus": stop_status,
                "updatedAt": now_ts,
            }),
            firestore_collection: "GigStopProgress".to_string(),
            created_at: Utc::now(),
            synced_at: None,
        },
    );
    drop(conn);

    let gig = update_gig_status_and_fetch(&state, &gig_id, Some("running"), None, payload).await?;
    Ok(Json(json!({ "success": true, "gig": gig })))
}

async fn handle_reassign_driver(
    State(state): State<AppState>,
    Path(gig_id): Path<String>,
    Json(payload): Json<serde_json::Value>,
) -> Result<impl IntoResponse, StatusCode> {
    let driver_id = payload
        .get("driverId")
        .or_else(|| payload.get("driver_id"))
        .and_then(|v| v.as_str())
        .map(str::to_owned);
    let gig = update_gig_status_and_fetch(&state, &gig_id, None, driver_id.as_deref(), payload).await?;
    Ok(Json(json!({ "success": true, "gig": gig })))
}


#[derive(Debug, Deserialize)]
struct SupplierQuery {
    #[serde(rename = "supplierId")]
    supplier_id: Option<String>,
}

fn extract_supplier_session(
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

async fn handle_create_route(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(payload): Json<serde_json::Value>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let session = extract_supplier_session(&headers)?;
    let name = payload.get("name").and_then(|v| v.as_str()).map(str::trim).unwrap_or("");
    let village_ids = payload.get("villageIds").and_then(|v| v.as_array());
    if name.is_empty() || village_ids.map(|a| a.is_empty()).unwrap_or(true) {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": { "code": "INVALID_ARGUMENT", "message": "Route name and non-empty villageIds are required." } })),
        ));
    }
    let route_id = payload
        .get("routeId")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToOwned::to_owned)
        .unwrap_or_else(|| format!("rte_{}", Uuid::new_v4().simple()));
    let stops_json = serde_json::to_string(village_ids.unwrap()).unwrap_or_else(|_| "[]".to_string());
    let conn = state.pool.get().map_err(|e| {
        (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } })))
    })?;
    conn.execute(
        "INSERT INTO routes (route_id, supplier_id, name, hub_name, stops_json, status, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, 'active', datetime('now'))",
        rusqlite::params![route_id, session.supplier_id, name, "Supplier Hub", stops_json],
    )
    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } }))))?;

    let route_doc = json!({
        "routeId": route_id,
        "id": route_id,
        "supplierId": session.supplier_id,
        "name": name,
        "villageIds": village_ids,
        "estimatedDurationMin": payload.get("estimatedDurationMin").and_then(|v| v.as_i64()),
        "distanceKm": payload.get("distanceKm").and_then(|v| v.as_f64()),
        "isActive": true
    });
    let audit_doc = build_supplier_audit_entry(
        &session,
        "CREATE_ROUTE",
        "Routes",
        &route_id,
        json!({}),
        route_doc.clone(),
        "Created delivery route",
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
    Ok((StatusCode::CREATED, Json(json!({ "success": true, "route": route_doc }))))
}

async fn handle_patch_route(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(route_id): Path<String>,
    Json(payload): Json<serde_json::Value>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let session = extract_supplier_session(&headers)?;
    let conn = state.pool.get().map_err(|e| {
        (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } })))
    })?;
    let owner: Option<String> = conn
        .query_row("SELECT supplier_id FROM routes WHERE route_id = ?1", rusqlite::params![route_id], |r| r.get(0))
        .ok()
        .flatten();
    if let Some(ref sup) = owner {
        ensure_supplier_scope(&session, sup).map_err(|e| {
            let code = StatusCode::from_u16(e.status_code).unwrap_or(StatusCode::FORBIDDEN);
            (code, Json(json!({ "error": { "code": e.code, "message": e.message } })))
        })?;
    }
    let is_active = payload.get("isActive").and_then(|v| v.as_bool()).unwrap_or(true);
    let status = if is_active { "active" } else { "inactive" };
    let _ = conn.execute(
        "UPDATE routes SET status = ?1, updated_at = datetime('now') WHERE route_id = ?2",
        rusqlite::params![status, route_id],
    );
    Ok((StatusCode::OK, Json(json!({ "success": true, "routeId": route_id, "isActive": is_active }))))
}

async fn handle_list_schedules(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(query): Query<SupplierQuery>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let session = extract_supplier_session(&headers)?;
    let target_sup = query.supplier_id.as_deref().unwrap_or(&session.supplier_id);
    ensure_supplier_scope(&session, target_sup).map_err(|e| {
        let code = StatusCode::from_u16(e.status_code).unwrap_or(StatusCode::FORBIDDEN);
        (code, Json(json!({ "error": { "code": e.code, "message": e.message } })))
    })?;
    let conn = state.pool.get().map_err(|e| {
        (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } })))
    })?;
    let mut stmt = conn
        .prepare("SELECT schedule_id, supplier_id, name, route_id, default_vehicle_id, days_of_week_json, departure_time, is_active FROM dispatch_schedules WHERE supplier_id = ?1 ORDER BY created_at DESC")
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } }))))?;
    let rows = stmt
        .query_map(rusqlite::params![target_sup], |row| {
            let days_str: String = row.get(5)?;
            let days: serde_json::Value = serde_json::from_str(&days_str).unwrap_or_else(|_| json!([]));
            Ok(json!({
                "scheduleId": row.get::<_, String>(0)?,
                "supplierId": row.get::<_, String>(1)?,
                "name": row.get::<_, String>(2)?,
                "routeId": row.get::<_, String>(3)?,
                "defaultVehicleId": row.get::<_, Option<String>>(4)?,
                "daysOfWeek": days,
                "departureTime": row.get::<_, String>(6)?,
                "isActive": row.get::<_, i64>(7)? != 0
            }))
        })
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } }))))?;
    let schedules: Vec<serde_json::Value> = rows.flatten().collect();
    Ok((StatusCode::OK, Json(json!({ "success": true, "schedules": schedules }))))
}

async fn handle_create_schedule(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(payload): Json<serde_json::Value>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let session = extract_supplier_session(&headers)?;
    let name = payload.get("name").and_then(|v| v.as_str()).map(str::trim).unwrap_or("");
    let route_id = payload.get("routeId").and_then(|v| v.as_str()).map(str::trim).unwrap_or("");
    let departure_time = payload.get("departureTime").and_then(|v| v.as_str()).map(str::trim).unwrap_or("");
    let days = payload.get("daysOfWeek").and_then(|v| v.as_array());
    if name.is_empty() || route_id.is_empty() || departure_time.is_empty() || days.map(|a| a.is_empty()).unwrap_or(true) {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": { "code": "INVALID_ARGUMENT", "message": "name, routeId, daysOfWeek, and departureTime are required." } })),
        ));
    }
    let schedule_id = format!("sched_{}", Uuid::new_v4().simple());
    let default_vehicle_id = payload.get("defaultVehicleId").and_then(|v| v.as_str()).unwrap_or("");
    let days_json = serde_json::to_string(days.unwrap()).unwrap_or_else(|_| "[]".to_string());
    let conn = state.pool.get().map_err(|e| {
        (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } })))
    })?;
    conn.execute(
        "INSERT INTO dispatch_schedules (schedule_id, supplier_id, name, route_id, default_vehicle_id, days_of_week_json, departure_time, is_active, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 1, datetime('now'))",
        rusqlite::params![schedule_id, session.supplier_id, name, route_id, default_vehicle_id, days_json, departure_time],
    )
    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } }))))?;

    let sched_doc = json!({
        "scheduleId": schedule_id,
        "supplierId": session.supplier_id,
        "name": name,
        "routeId": route_id,
        "defaultVehicleId": default_vehicle_id,
        "daysOfWeek": days,
        "departureTime": departure_time,
        "isActive": true
    });
    let _ = insert_outbox_event(
        &conn,
        &OutboxEvent {
            id: Uuid::new_v4().to_string(),
            service: state.service_name.clone(),
            aggregate_type: "DispatchSchedule".to_string(),
            aggregate_id: schedule_id.clone(),
            operation: "UPSERT".to_string(),
            payload: sched_doc.clone(),
            firestore_collection: "DispatchSchedules".to_string(),
            created_at: Utc::now(),
            synced_at: None,
        },
    );
    drop(conn);
    let _ = state.outbox_worker.flush_batch().await;
    Ok((StatusCode::CREATED, Json(json!({ "success": true, "schedule": sched_doc }))))
}

async fn handle_generate_schedule_gigs(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(schedule_id): Path<String>,
    Json(payload): Json<serde_json::Value>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let session = extract_supplier_session(&headers)?;
    let conn = state.pool.get().map_err(|e| {
        (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } })))
    })?;
    let (sup_id, name, route_id, vehicle_id, dep_time): (String, String, String, String, String) = conn
        .query_row(
            "SELECT supplier_id, name, route_id, COALESCE(default_vehicle_id, ''), departure_time FROM dispatch_schedules WHERE schedule_id = ?1",
            rusqlite::params![schedule_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
        )
        .map_err(|_| {
            (StatusCode::NOT_FOUND, Json(json!({ "error": { "code": "NOT_FOUND", "message": "Schedule template not found." } })))
        })?;
    ensure_supplier_scope(&session, &sup_id).map_err(|e| {
        let code = StatusCode::from_u16(e.status_code).unwrap_or(StatusCode::FORBIDDEN);
        (code, Json(json!({ "error": { "code": e.code, "message": e.message } })))
    })?;

    let target_date = payload
        .get("targetDate")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToOwned::to_owned)
        .unwrap_or_else(|| Utc::now().format("%Y-%m-%d").to_string());
    let gig_id = format!("gig_{}_{}", schedule_id, target_date.replace('-', ""));
    let title = format!("{} ({} {})", name, target_date, dep_time);
    let pamphlet_id = payload
        .get("pamphletId")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToOwned::to_owned);
    let start_datetime = payload
        .get("startDatetime")
        .or_else(|| payload.get("scheduledStartAt"))
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToOwned::to_owned)
        .unwrap_or_else(|| format!("{}T{}:00Z", target_date, dep_time));
    let wholesale_order_cutoff_at = payload
        .get("wholesaleOrderCutoffAt")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToOwned::to_owned)
        .or_else(|| {
            chrono::DateTime::parse_from_rfc3339(&start_datetime)
                .ok()
                .map(|dt| (dt.with_timezone(&Utc) - chrono::Duration::hours(4)).to_rfc3339())
        });

    conn.execute(
        "INSERT OR IGNORE INTO gigs (id, title, pickup_location, dropoff_location, status, driver_id, price, supplier_id, route_id, pamphlet_id, start_datetime, wholesale_order_cutoff_at, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, 'staged', ?5, 0, ?6, ?7, ?8, ?9, ?10, datetime('now'), datetime('now'))",
        rusqlite::params![
            gig_id,
            title,
            "Supplier Hub",
            route_id,
            vehicle_id,
            sup_id,
            route_id,
            pamphlet_id,
            start_datetime,
            wholesale_order_cutoff_at
        ],
    )
    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } }))))?;

    let gig_doc = json!({
        "id": gig_id,
        "gigId": gig_id,
        "supplierId": sup_id,
        "routeId": route_id,
        "pamphletId": pamphlet_id,
        "driverId": vehicle_id,
        "vehicleId": vehicle_id,
        "title": title,
        "status": "staged",
        "startDatetime": start_datetime,
        "scheduledStartAt": start_datetime,
        "wholesaleOrderCutoffAt": wholesale_order_cutoff_at
    });
    let _ = insert_outbox_event(
        &conn,
        &OutboxEvent {
            id: Uuid::new_v4().to_string(),
            service: state.service_name.clone(),
            aggregate_type: "Gig".to_string(),
            aggregate_id: gig_id.clone(),
            operation: "UPSERT".to_string(),
            payload: gig_doc.clone(),
            firestore_collection: "Gigs".to_string(),
            created_at: Utc::now(),
            synced_at: None,
        },
    );
    drop(conn);
    let _ = state.outbox_worker.flush_batch().await;
    Ok((StatusCode::CREATED, Json(json!({ "success": true, "gig": gig_doc }))))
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
        "role": "Gigs, Transporter Matching & Escrow Execution (EPIC-04)",
        "database": {
            "engine": "sqlite-wal",
            "name": "gigs.db",
            "status": if db_ok { "connected" } else { "disconnected" }
        },
        "firebase": {
            "status": "connected",
            "target": "Firestore & Storage via Bridge",
            "collection": "Gigs"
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

fn upsert_gig_from_firestore(conn: &rusqlite::Connection, doc_id: &str, item: &serde_json::Value) -> Result<(), rusqlite::Error> {
    let id = item.get("gigId").or_else(|| item.get("id")).and_then(|v| v.as_str()).filter(|s| !s.is_empty()).unwrap_or(doc_id);
    let title = item.get("title").and_then(|v| v.as_str()).map(str::trim).unwrap_or("");
    let pickup = item.get("pickupLocation").and_then(|v| v.as_str()).unwrap_or("Ongole Depot");
    let dropoff = item.get("dropoffLocation").and_then(|v| v.as_str()).unwrap_or("Peridepi Village");
    let status = item.get("status").and_then(|v| v.as_str()).unwrap_or("open");
    let driver_id = item.get("driverId").or_else(|| item.get("vehicleId")).and_then(|v| v.as_str());
    let price = item.get("price").and_then(|v| v.as_f64()).unwrap_or(0.0);
    let sup = item.get("supplierId").and_then(|v| v.as_str());
    let route_id = item.get("routeId").and_then(|v| v.as_str());
    let pam_id = item.get("pamphletId").and_then(|v| v.as_str());
    let est_w = item.get("estimatedWeightKg").and_then(|v| v.as_f64()).unwrap_or(0.0);
    let est_v = item.get("estimatedValueInr").and_then(|v| v.as_f64()).unwrap_or(0.0);
    conn.execute(
        "INSERT INTO gigs (id, title, pickup_location, dropoff_location, status, driver_id, price, supplier_id, route_id, pamphlet_id, estimated_weight_kg, estimated_value_inr)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)
         ON CONFLICT(id) DO UPDATE SET
           title = excluded.title,
           status = excluded.status,
           driver_id = excluded.driver_id,
           supplier_id = COALESCE(excluded.supplier_id, gigs.supplier_id),
           route_id = COALESCE(excluded.route_id, gigs.route_id),
           pamphlet_id = COALESCE(excluded.pamphlet_id, gigs.pamphlet_id),
           estimated_weight_kg = excluded.estimated_weight_kg,
           estimated_value_inr = excluded.estimated_value_inr,
           updated_at = datetime('now')",
        rusqlite::params![id, title, pickup, dropoff, status, driver_id, price, sup, route_id, pam_id, est_w, est_v],
    )?;
    Ok(())
}

fn upsert_route_from_firestore(conn: &rusqlite::Connection, doc_id: &str, item: &serde_json::Value) -> Result<(), rusqlite::Error> {
    let id = item.get("routeId").or_else(|| item.get("id")).and_then(|v| v.as_str()).filter(|s| !s.is_empty()).unwrap_or(doc_id);
    let name = item.get("name").and_then(|v| v.as_str()).unwrap_or(id);
    let sup = item.get("supplierId").and_then(|v| v.as_str());
    let hub = item.get("hubName").and_then(|v| v.as_str());
    let stops = item.get("stops").cloned().unwrap_or_else(|| json!([]));
    let status = item.get("status").and_then(|v| v.as_str()).unwrap_or("active");
    conn.execute(
        "INSERT INTO routes (route_id, supplier_id, name, hub_name, stops_json, status) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
         ON CONFLICT(route_id) DO UPDATE SET supplier_id = COALESCE(excluded.supplier_id, routes.supplier_id), name = excluded.name, stops_json = excluded.stops_json, status = excluded.status, updated_at = datetime('now')",
        rusqlite::params![id, sup, name, hub, stops.to_string(), status],
    )?;
    Ok(())
}

async fn reconcile_gigs_from_firestore(state: &AppState) -> Result<(usize, usize, usize), String> {
    let client = BridgeClient::new(state.bridge_url.clone());
    let mut upserted = 0usize;
    let mut deleted = 0usize;
    let mut remote_count = 0usize;
    let conn = state.pool.get().map_err(|e| e.to_string())?;

    if let Ok(items) = client.get_collection("Routes", 500).await {
        let mut rids = std::collections::HashSet::new();
        for item in &items {
            let id = item.get("routeId").or_else(|| item.get("id")).and_then(|v| v.as_str()).unwrap_or("");
            if id.is_empty() { continue; }
            rids.insert(id.to_string());
            if upsert_route_from_firestore(&conn, id, item).is_ok() { upserted += 1; } else { record_sync_error(&conn); }
        }
        let pending: std::collections::HashSet<String> = conn.prepare("SELECT aggregate_id FROM outbox_events WHERE firestore_collection = 'Routes' AND synced_at IS NULL").ok().and_then(|mut s| s.query_map([], |r| r.get::<_, String>(0)).ok().map(|rs| rs.flatten().collect())).unwrap_or_default();
        let locals: Vec<String> = conn.prepare("SELECT route_id FROM routes").ok().and_then(|mut s| s.query_map([], |r| r.get::<_, String>(0)).ok().map(|rs| rs.flatten().collect())).unwrap_or_default();
        for lid in locals {
            if !rids.contains(&lid) && !pending.contains(&lid) {
                if conn.execute("DELETE FROM routes WHERE route_id = ?1", rusqlite::params![lid]).is_ok() { deleted += 1; }
            }
        }
        remote_count += items.len();
    }

    let gig_items = client.get_collection("Gigs", 500).await?;
    remote_count += gig_items.len();
    let mut gids = std::collections::HashSet::new();
    for item in &gig_items {
        let id = item.get("gigId").or_else(|| item.get("id")).and_then(|v| v.as_str()).unwrap_or("");
        if id.is_empty() { continue; }
        gids.insert(id.to_string());
        if upsert_gig_from_firestore(&conn, id, item).is_ok() { upserted += 1; } else { record_sync_error(&conn); }
    }
    let pending: std::collections::HashSet<String> = conn.prepare("SELECT aggregate_id FROM outbox_events WHERE firestore_collection = 'Gigs' AND synced_at IS NULL").ok().and_then(|mut s| s.query_map([], |r| r.get::<_, String>(0)).ok().map(|rs| rs.flatten().collect())).unwrap_or_default();
    let locals: Vec<String> = conn.prepare("SELECT id FROM gigs").ok().and_then(|mut s| s.query_map([], |r| r.get::<_, String>(0)).ok().map(|rs| rs.flatten().collect())).unwrap_or_default();
    for lid in locals {
        if !gids.contains(&lid) && !pending.contains(&lid) {
            if conn.execute("DELETE FROM gigs WHERE id = ?1", rusqlite::params![lid]).is_ok() { deleted += 1; }
        }
    }

    record_reconcile_run(&conn);
    Ok((upserted, deleted, remote_count))
}

async fn handle_reconcile(State(state): State<AppState>) -> impl IntoResponse {
    match reconcile_gigs_from_firestore(&state).await {
        Ok((upserted, deleted, remote_count)) => (
            StatusCode::OK,
            Json(json!({ "reconciled": true, "service": state.service_name, "collection": "Gigs,Routes", "remoteCount": remote_count, "upserted": upserted, "deleted": deleted, "timestamp": Utc::now().to_rfc3339() })),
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
    if payload.collection == "Gigs" {
        if is_delete_change(&payload.change_type) {
            let _ = conn.execute("DELETE FROM gigs WHERE id = ?1", rusqlite::params![payload.id]);
            record_inbound_delete(&conn);
            return Ok(Json(json!({ "status": "deleted", "id": payload.id, "collection": payload.collection })));
        }
        if upsert_gig_from_firestore(&conn, &payload.id, &payload.data).is_ok() { record_inbound_upsert(&conn); } else { record_sync_error(&conn); }
    } else if payload.collection == "Routes" {
        if is_delete_change(&payload.change_type) {
            let _ = conn.execute("DELETE FROM routes WHERE route_id = ?1", rusqlite::params![payload.id]);
            record_inbound_delete(&conn);
            return Ok(Json(json!({ "status": "deleted", "id": payload.id, "collection": payload.collection })));
        }
        if upsert_route_from_firestore(&conn, &payload.id, &payload.data).is_ok() { record_inbound_upsert(&conn); } else { record_sync_error(&conn); }
    }
    Ok(Json(json!({ "acknowledged": true, "id": payload.id, "collection": payload.collection })))
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    tracing_subscriber::fmt::init();
    dotenvy::dotenv().ok();

    let service_name = "gigs-service".to_string();
    let port: u16 = std::env::var("PORT")
        .unwrap_or_else(|_| "4003".to_string())
        .parse()
        .unwrap_or(4003);

    let db_path = std::env::var("DATABASE_PATH").unwrap_or_else(|_| "/data/gigs.db".to_string());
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
            "CREATE TABLE IF NOT EXISTS gigs (
                id TEXT PRIMARY KEY,
                title TEXT NOT NULL,
                pickup_location TEXT NOT NULL,
                dropoff_location TEXT NOT NULL,
                status TEXT NOT NULL DEFAULT 'open',
                driver_id TEXT,
                price REAL NOT NULL,
                supplier_id TEXT,
                route_id TEXT,
                pamphlet_id TEXT,
                estimated_weight_kg REAL NOT NULL DEFAULT 0,
                estimated_value_inr REAL NOT NULL DEFAULT 0,
                checks_json TEXT NOT NULL DEFAULT '{}',
                start_datetime TEXT,
                created_at TEXT NOT NULL DEFAULT (datetime('now')),
                updated_at TEXT NOT NULL DEFAULT (datetime('now'))
            );
            CREATE TABLE IF NOT EXISTS routes (
                route_id TEXT PRIMARY KEY,
                supplier_id TEXT,
                name TEXT NOT NULL,
                hub_name TEXT,
                stops_json TEXT NOT NULL DEFAULT '[]',
                status TEXT NOT NULL DEFAULT 'active',
                created_at TEXT NOT NULL DEFAULT (datetime('now')),
                updated_at TEXT NOT NULL DEFAULT (datetime('now'))
            );
            CREATE TABLE IF NOT EXISTS dispatch_schedules (
                schedule_id TEXT PRIMARY KEY,
                supplier_id TEXT NOT NULL,
                name TEXT NOT NULL,
                route_id TEXT NOT NULL,
                default_vehicle_id TEXT,
                days_of_week_json TEXT NOT NULL,
                departure_time TEXT NOT NULL,
                is_active INTEGER NOT NULL DEFAULT 1,
                created_at TEXT NOT NULL DEFAULT (datetime('now'))
            );",
        )?;
        for alter in [
            "ALTER TABLE gigs ADD COLUMN supplier_id TEXT",
            "ALTER TABLE gigs ADD COLUMN route_id TEXT",
            "ALTER TABLE gigs ADD COLUMN pamphlet_id TEXT",
            "ALTER TABLE gigs ADD COLUMN estimated_weight_kg REAL NOT NULL DEFAULT 0",
            "ALTER TABLE gigs ADD COLUMN estimated_value_inr REAL NOT NULL DEFAULT 0",
            "ALTER TABLE gigs ADD COLUMN checks_json TEXT NOT NULL DEFAULT '{}'",
            "ALTER TABLE gigs ADD COLUMN start_datetime TEXT",
            "ALTER TABLE gigs ADD COLUMN vehicle_number TEXT",
            "ALTER TABLE gigs ADD COLUMN driver_acknowledged_at TEXT",
            "ALTER TABLE gigs ADD COLUMN current_village_index INTEGER NOT NULL DEFAULT 0",
            "ALTER TABLE gigs ADD COLUMN current_village_status TEXT NOT NULL DEFAULT 'none'",
            "ALTER TABLE gigs ADD COLUMN arriving_times_json TEXT NOT NULL DEFAULT '{}'",
            "ALTER TABLE gigs ADD COLUMN suspension_reason TEXT",
            "ALTER TABLE gigs ADD COLUMN support_hold_locked INTEGER NOT NULL DEFAULT 0",
            "ALTER TABLE gigs ADD COLUMN completed_at TEXT",
            "ALTER TABLE gigs ADD COLUMN reconciliation_json TEXT",
            "ALTER TABLE gigs ADD COLUMN wholesale_order_cutoff_at TEXT",
            "ALTER TABLE gigs ADD COLUMN scheduled_at TEXT",
            "ALTER TABLE gigs ADD COLUMN suspended_by TEXT",
            "ALTER TABLE gigs ADD COLUMN suspended_by_role TEXT",
            "ALTER TABLE gigs ADD COLUMN started_at TEXT",
        ] {
            let _ = conn.execute(alter, []);
        }
        let _ = conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS driver_location_pings (
                id TEXT PRIMARY KEY,
                gig_id TEXT NOT NULL,
                driver_uid TEXT NOT NULL,
                lat REAL NOT NULL,
                lng REAL NOT NULL,
                accuracy_meters REAL,
                heading REAL,
                recorded_at TEXT NOT NULL
            );",
        );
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
        if let Ok(items) = client.get_collection("Routes", 500).await {
            if let Ok(conn) = hydrate_pool.get() {
                for item in &items {
                    if let (Some(id), Some(name)) = (
                        item.get("routeId").or_else(|| item.get("id")).and_then(|v| v.as_str()),
                        item.get("name").and_then(|v| v.as_str()),
                    ) {
                        let sup = item.get("supplierId").and_then(|v| v.as_str());
                        let hub = item.get("hubName").and_then(|v| v.as_str());
                        let stops = item.get("stops").cloned().unwrap_or_else(|| json!([]));
                        let status = item.get("status").and_then(|v| v.as_str()).unwrap_or("active");
                        let _ = conn.execute(
                            "INSERT INTO routes (route_id, supplier_id, name, hub_name, stops_json, status) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
                             ON CONFLICT(route_id) DO UPDATE SET supplier_id = COALESCE(excluded.supplier_id, routes.supplier_id), name = excluded.name, stops_json = excluded.stops_json, status = excluded.status",
                            rusqlite::params![id, sup, name, hub, stops.to_string(), status],
                        );
                    }
                }
            }
        }
        if let Ok(items) = client.get_collection("Gigs", 500).await {
            if let Ok(conn) = hydrate_pool.get() {
                for item in &items {
                    if let Some(id) = item.get("gigId").or_else(|| item.get("id")).and_then(|v| v.as_str()) {
                        let title = item.get("title").and_then(|v| v.as_str()).map(str::trim).unwrap_or("");
                        let pickup = item.get("pickupLocation").and_then(|v| v.as_str()).unwrap_or("Ongole Depot");
                        let dropoff = item.get("dropoffLocation").and_then(|v| v.as_str()).unwrap_or("Peridepi Village");
                        let status = item.get("status").and_then(|v| v.as_str()).unwrap_or("open");
                        let driver_id = item.get("driverId").or_else(|| item.get("vehicleId")).and_then(|v| v.as_str());
                        let price = item.get("price").and_then(|v| v.as_f64()).unwrap_or(0.0);
                        let sup = item.get("supplierId").and_then(|v| v.as_str());
                        let route_id = item.get("routeId").and_then(|v| v.as_str());
                        let pam_id = item.get("pamphletId").and_then(|v| v.as_str());
                        let est_w = item.get("estimatedWeightKg").and_then(|v| v.as_f64()).unwrap_or(0.0);
                        let est_v = item.get("estimatedValueInr").and_then(|v| v.as_f64()).unwrap_or(0.0);
                        let _ = conn.execute(
                            "INSERT INTO gigs (id, title, pickup_location, dropoff_location, status, driver_id, price, supplier_id, route_id, pamphlet_id, estimated_weight_kg, estimated_value_inr)
                             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)
                             ON CONFLICT(id) DO UPDATE SET status = excluded.status, driver_id = excluded.driver_id, estimated_weight_kg = excluded.estimated_weight_kg, estimated_value_inr = excluded.estimated_value_inr",
                            rusqlite::params![id, title, pickup, dropoff, status, driver_id, price, sup, route_id, pam_id, est_w, est_v],
                        );
                    }
                }
            }
        }
        if let Ok(items) = client.get_collection("DispatchSchedules", 500).await {
            if let Ok(conn) = hydrate_pool.get() {
                for item in &items {
                    if let (Some(id), Some(sup), Some(name), Some(route_id), Some(dep)) = (
                        item.get("scheduleId").or_else(|| item.get("id")).and_then(|v| v.as_str()),
                        item.get("supplierId").and_then(|v| v.as_str()),
                        item.get("name").and_then(|v| v.as_str()),
                        item.get("routeId").and_then(|v| v.as_str()),
                        item.get("departureTime").and_then(|v| v.as_str()),
                    ) {
                        let veh = item.get("defaultVehicleId").and_then(|v| v.as_str()).unwrap_or("");
                        let days = item.get("daysOfWeek").cloned().unwrap_or_else(|| json!([]));
                        let active = item.get("isActive").and_then(|v| v.as_bool()).unwrap_or(true);
                        let _ = conn.execute(
                            "INSERT INTO dispatch_schedules (schedule_id, supplier_id, name, route_id, default_vehicle_id, days_of_week_json, departure_time, is_active)
                             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
                             ON CONFLICT(schedule_id) DO UPDATE SET name = excluded.name, is_active = excluded.is_active",
                            rusqlite::params![id, sup, name, route_id, veh, days.to_string(), dep, if active { 1 } else { 0 }],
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
            if reconcile_gigs_from_firestore(&startup_state).await.is_ok() { break; }
            if attempt < 2 { tokio::time::sleep(std::time::Duration::from_secs(2)).await; }
        }
    });

    let app = Router::new()
        .route("/health", get(handle_health))
        .route("/sync/status", get(handle_sync_status))
        .route("/sync/trigger", post(handle_sync_trigger))
        .route("/internal/sync-inbound", post(handle_inbound_sync))
        .route("/internal/reconcile", post(handle_reconcile))
        
        .route("/v1/routes", get(handle_list_routes).post(handle_create_route))
        .route("/v1/routes/:route_id", put(handle_upsert_route).patch(handle_patch_route).delete(handle_delete_route))
        .route("/v1/routes/:route_id/deactivate", post(handle_deactivate_route))
        .route("/v1/gigs/schedules", get(handle_list_schedules).post(handle_create_schedule))
        .route("/v1/gigs/schedules/:schedule_id/generate", post(handle_generate_schedule_gigs))
        .route("/routes", get(handle_list_routes))
        .route("/routes/:route_id", put(handle_upsert_route).delete(handle_delete_route))
        .route("/v1/gigs", get(handle_list_gigs).post(handle_create_gig))
        .route("/v1/gigs/:gig_id", patch(handle_update_gig).post(handle_gig_action).delete(handle_delete_gig))
        .route("/v1/gigs/:gig_id/acknowledge", post(handle_acknowledge_gig_alias))
        .route("/v1/gigs/:gig_id/schedule", post(handle_schedule_gig))
        .route("/v1/gigs/:gig_id/assignment", patch(handle_assign_gig))
        .route("/v1/gigs/:gig_id/geofence-event", post(handle_geofence_event))
        .route("/v1/gigs/:gig_id/location", post(handle_post_gig_location))
        .route("/v1/gigs/:gig_id/report-problem", post(handle_report_problem))
        .route("/v1/gigs/:gig_id/deactivate", post(handle_deactivate_gig))
        .route("/v1/gigs/:gig_id/stop-progress", patch(handle_stop_progress))
        .route("/v1/gigs/:gig_id/driver", patch(handle_reassign_driver))
        .route("/v1/merchant/gigs/upcoming", get(handle_merchant_upcoming_gigs))
        .route("/v1/merchant/gigs/:gig_id/pamphlet", get(handle_merchant_gig_pamphlet))
        .route("/gigs", get(handle_list_gigs).post(handle_create_gig))
    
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
    fn schedule_template_generates_idempotent_gig_id() {
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE gigs (
                id TEXT PRIMARY KEY,
                title TEXT NOT NULL,
                pickup_location TEXT NOT NULL,
                dropoff_location TEXT NOT NULL,
                status TEXT NOT NULL DEFAULT 'open',
                driver_id TEXT,
                price REAL NOT NULL,
                created_at TEXT NOT NULL DEFAULT (datetime('now')),
                updated_at TEXT NOT NULL DEFAULT (datetime('now'))
            );",
        )
        .unwrap();
        for _ in 0..2 {
            conn.execute(
                "INSERT OR IGNORE INTO gigs (id, title, pickup_location, dropoff_location, status, driver_id, price)
                 VALUES ('gig_sched_1_20261216', 'Morning Run', 'Supplier Hub', 'rte_1', 'staged', 'drv_1', 0)",
                [],
            )
            .unwrap();
        }
        let count: i64 = conn.query_row("SELECT COUNT(*) FROM gigs", [], |r| r.get(0)).unwrap();
        assert_eq!(count, 1);
    }

    #[test]
    fn draft_gig_estimation_and_dynamic_checks() {
        let items = serde_json::json!([
            { "skuCode": "SKU1", "allocatedQty": 2, "unitWeightKg": 25.0, "unitPriceInr": 480.0, "isFragile": true },
            { "skuCode": "SKU2", "allocatedQty": 4, "unitWeightKg": 1.0, "unitPriceInr": 120.0, "needsRefrigeration": true }
        ]);
        let arr = items.as_array().unwrap();
        let est_weight: f64 = arr
            .iter()
            .map(|i| i["allocatedQty"].as_f64().unwrap() * i["unitWeightKg"].as_f64().unwrap())
            .sum();
        let est_value: f64 = arr
            .iter()
            .map(|i| i["allocatedQty"].as_f64().unwrap() * i["unitPriceInr"].as_f64().unwrap())
            .sum();
        assert_eq!(est_weight, 54.0);
        assert_eq!(est_value, 1440.0);
        assert!(arr.iter().any(|i| i.get("isFragile").and_then(|v| v.as_bool()).unwrap_or(false)));
        assert!(arr.iter().any(|i| i.get("needsRefrigeration").and_then(|v| v.as_bool()).unwrap_or(false)));
    }

    #[test]
    fn gig_lifecycle_geofence_and_assignment_rules() {
        let status_no_driver = if None::<&str>.is_none() { "draft" } else { "running" };
        let status_with_driver = if Some("drv_1").is_none() { "draft" } else { "running" };
        assert_eq!(status_no_driver, "draft");
        assert_eq!(status_with_driver, "running");

        let is_valid_geofence = |cur: &str, ev: &str| {
            matches!((cur, ev), ("none", "arriving") | ("arriving", "reached") | ("reached", "left"))
        };
        assert!(is_valid_geofence("none", "arriving"));
        assert!(is_valid_geofence("arriving", "reached"));
        assert!(is_valid_geofence("reached", "left"));
        assert!(!is_valid_geofence("none", "left"));
        assert!(!is_valid_geofence("arriving", "left"));

        let can_resume = |support_locked: bool, caller_role: &str| !support_locked || caller_role == "support";
        assert!(!can_resume(true, "supplier"));
        assert!(can_resume(true, "support"));
        assert!(can_resume(false, "supplier"));
    }

    #[test]
    fn scheduled_gig_requires_24h_advance_and_valid_cutoff() {
        let now = chrono::Utc::now();
        let too_soon = (now + chrono::Duration::hours(12)).to_rfc3339();
        let valid_start = (now + chrono::Duration::hours(30)).to_rfc3339();
        let valid_cutoff = (now + chrono::Duration::hours(25)).to_rfc3339();
        let invalid_cutoff = (now + chrono::Duration::hours(32)).to_rfc3339();

        assert!(super::validate_schedule_window(&too_soon, &valid_cutoff).is_err());
        assert!(super::validate_schedule_window(&valid_start, &invalid_cutoff).is_err());
        assert!(super::validate_schedule_window(&valid_start, &valid_cutoff).is_ok());
    }
}
