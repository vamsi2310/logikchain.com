use std::collections::HashMap;
use axum::{
    extract::{Path, Query, State},
    http::{HeaderMap, StatusCode},
    response::IntoResponse,
    routing::{get, patch, post},
    Json, Router,
};
use chrono::Utc;
use logikchain_common::{
    build_audit_entry, build_sync_status_json, ensure_outbox_schema, ensure_supplier_scope,
    ensure_sync_meta_schema, init_sqlite_pool, insert_outbox_event, is_delete_change,
    record_inbound_delete, record_inbound_upsert, record_reconcile_run, record_sync_error,
    require_supplier_session, require_support_session, trigger_response_json, AuditEntryInput,
    BridgeClient, DbPool, InboundSyncPayload, OutboxEvent, OutboxWorker, SupportAgentSession,
    SyncCapabilities,
};
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::{net::SocketAddr, sync::Arc, time::Duration};
use tower_http::cors::CorsLayer;
use tracing::{error, info};
use uuid::Uuid;

#[derive(Clone)]
struct AppState {
    pool: DbPool,
    outbox_worker: Arc<OutboxWorker>,
    service_name: String,
    bridge_url: String,
    http_client: reqwest::Client,
}

#[derive(Debug, Serialize, Deserialize)]
struct InboundSyncRequest {
    id: String,
    collection: String,
    #[serde(rename = "type")]
    change_type: String,
    data: serde_json::Value,
}

async fn get_cloud_run_id_token(client: &reqwest::Client, target_url: &str) -> Option<String> {
    if !target_url.starts_with("https://") {
        return None;
    }
    let parsed = reqwest::Url::parse(target_url).ok()?;
    let origin = format!("{}://{}", parsed.scheme(), parsed.host_str()?);
    let metadata_url = format!(
        "http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/identity?audience={}",
        origin
    );
    let resp = client
        .get(&metadata_url)
        .header("Metadata-Flavor", "Google")
        .timeout(Duration::from_secs(2))
        .send()
        .await
        .ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let token = resp.text().await.ok()?.trim().to_string();
    if token.is_empty() { None } else { Some(token) }
}

fn require_caller(headers: &HeaderMap) -> Result<(String, String), (StatusCode, Json<serde_json::Value>)> {
    let uid = headers
        .get("x-user-uid")
        .and_then(|h| h.to_str().ok())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .ok_or_else(|| {
            (
                StatusCode::UNAUTHORIZED,
                Json(json!({
                    "error": {
                        "code": "UNAUTHENTICATED",
                        "message": "Verified Firebase user identity (x-user-uid) is required."
                    }
                })),
            )
        })?;
    let role = headers
        .get("x-user-role")
        .and_then(|h| h.to_str().ok())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("buyer")
        .to_string();
    Ok((uid, role))
}

async fn bridge_request(
    state: &AppState,
    method: reqwest::Method,
    path: &str,
    body: Option<serde_json::Value>,
) -> Result<(StatusCode, serde_json::Value), (StatusCode, Json<serde_json::Value>)> {
    let url = format!("{}{}", state.bridge_url.trim_end_matches('/'), path);
    let mut req = state.http_client.request(method, &url);
    if let Some(id_token) = get_cloud_run_id_token(&state.http_client, &state.bridge_url).await {
        req = req.bearer_auth(id_token);
    }
    if let Some(json_body) = body {
        req = req.json(&json_body);
    }

    let resp = req.send().await.map_err(|err| {
        error!(error = %err, url = %url, "Failed calling firebase-bridge");
        (
            StatusCode::BAD_GATEWAY,
            Json(json!({
                "error": {
                    "code": "FIREBASE_BRIDGE_UNAVAILABLE",
                    "message": "Unable to reach Firebase identity bridge."
                }
            })),
        )
    })?;

    let status = StatusCode::from_u16(resp.status().as_u16()).unwrap_or(StatusCode::BAD_GATEWAY);
    let data: serde_json::Value = resp.json().await.unwrap_or_else(|_| json!({}));
    Ok((status, data))
}

fn cache_user_in_sqlite(state: &AppState, user: &serde_json::Value) {
    let uid = match user.get("user_id").and_then(|v| v.as_str()) {
        Some(u) if !u.is_empty() => u,
        _ => return,
    };
    let phone = user.get("phone_number").and_then(|v| v.as_str()).unwrap_or("");
    let display_name = user.get("display_name").and_then(|v| v.as_str()).unwrap_or("Logikchain User");
    let role = user.get("role").and_then(|v| v.as_str()).unwrap_or("buyer");
    let status = user.get("status").and_then(|v| v.as_str()).unwrap_or("active");
    let village_id = user.get("village_id").and_then(|v| v.as_str()).unwrap_or("");

    if let Ok(conn) = state.pool.get() {
        let _ = conn.execute(
            "INSERT INTO user_profiles (user_id, phone_number, display_name, role, status, official_client, village_id, setup_incomplete, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, 'pwa', ?6, 0, datetime('now'), datetime('now'))
             ON CONFLICT(user_id) DO UPDATE SET
               phone_number = excluded.phone_number,
               display_name = excluded.display_name,
               role = excluded.role,
               status = excluded.status,
               village_id = excluded.village_id,
               updated_at = datetime('now')",
            rusqlite::params![uid, phone, display_name, role, status, village_id],
        );
    }
}

async fn handle_mark_notification_read(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(notification_id): Path<String>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let caller_uid = headers.get("x-user-uid").and_then(|h| h.to_str().ok()).unwrap_or("").trim().to_string();
    if caller_uid.is_empty() {
        return Err((
            StatusCode::UNAUTHORIZED,
            Json(json!({ "error": { "code": "UNAUTHENTICATED", "message": "Authenticated user required." } })),
        ));
    }
    let conn = state.pool.get().map_err(|e| {
        (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } })))
    })?;
    let _ = insert_outbox_event(
        &conn,
        &OutboxEvent {
            id: Uuid::new_v4().to_string(),
            service: state.service_name.clone(),
            aggregate_type: "Notification".to_string(),
            aggregate_id: notification_id.clone(),
            operation: "UPSERT".to_string(),
            payload: json!({
                "notificationId": notification_id,
                "recipientUid": caller_uid,
                "read": true,
                "readAt": Utc::now().to_rfc3339(),
            }),
            firestore_collection: "Notifications".to_string(),
            created_at: Utc::now(),
            synced_at: None,
        },
    );
    Ok(Json(json!({ "success": true, "notificationId": notification_id, "read": true })))
}

async fn handle_get_merchant_calendar(
    headers: HeaderMap,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let caller_uid = headers.get("x-user-uid").and_then(|h| h.to_str().ok()).unwrap_or("").trim().to_string();
    let bridge_url = std::env::var("FIREBASE_BRIDGE_URL").unwrap_or_else(|_| "http://firebase-bridge:4050".to_string());
    let client = logikchain_common::BridgeClient::new(bridge_url);
    let docs = client.get_collection("ShopCalendars", 200).await.unwrap_or_default();
    let cal = docs
        .into_iter()
        .find(|d| d.get("merchantId").or_else(|| d.get("id")).and_then(|v| v.as_str()) == Some(caller_uid.as_str()))
        .unwrap_or_else(|| json!({ "merchantId": caller_uid, "weekdayHours": {}, "dateOverrides": {} }));
    Ok(Json(json!({ "success": true, "calendar": cal })))
}

async fn handle_put_merchant_calendar(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(payload): Json<serde_json::Value>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let caller_uid = headers.get("x-user-uid").and_then(|h| h.to_str().ok()).unwrap_or("merchant_demo").trim().to_string();
    let weekday_hours = payload.get("weekdayHours").cloned().unwrap_or_else(|| json!({}));
    let date_overrides = payload.get("dateOverrides").cloned().unwrap_or_else(|| json!({}));
    if let Some(obj) = weekday_hours.as_object() {
        for (_day, cfg) in obj {
            if cfg.get("isOpen").and_then(|v| v.as_bool()).unwrap_or(false) {
                let open_t = cfg.get("openTime").and_then(|v| v.as_str()).unwrap_or("");
                let close_t = cfg.get("closeTime").and_then(|v| v.as_str()).unwrap_or("");
                if open_t.is_empty() || close_t.is_empty() || open_t >= close_t {
                    return Err((
                        StatusCode::BAD_REQUEST,
                        Json(json!({ "error": { "code": "INVALID_SHOP_HOURS", "message": "Opening time must be strictly before closing time on open days." } })),
                    ));
                }
            }
        }
    }
    if let Some(obj) = date_overrides.as_object() {
        for (_date, cfg) in obj {
            if cfg.get("isOpen").and_then(|v| v.as_bool()).unwrap_or(false) {
                let open_t = cfg.get("openTime").and_then(|v| v.as_str()).unwrap_or("");
                let close_t = cfg.get("closeTime").and_then(|v| v.as_str()).unwrap_or("");
                if open_t.is_empty() || close_t.is_empty() || open_t >= close_t {
                    return Err((
                        StatusCode::BAD_REQUEST,
                        Json(json!({ "error": { "code": "INVALID_SHOP_HOURS", "message": "Opening time must be strictly before closing time on open date overrides." } })),
                    ));
                }
            }
        }
    }
    let now = Utc::now().to_rfc3339();
    let cal_doc = json!({
        "merchantId": caller_uid,
        "weekdayHours": weekday_hours,
        "dateOverrides": date_overrides,
        "updatedAt": now,
    });
    let conn = state.pool.get().map_err(|e| {
        (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } })))
    })?;
    let _ = insert_outbox_event(
        &conn,
        &OutboxEvent {
            id: Uuid::new_v4().to_string(),
            service: state.service_name.clone(),
            aggregate_type: "ShopCalendar".to_string(),
            aggregate_id: caller_uid.clone(),
            operation: "UPSERT".to_string(),
            payload: cal_doc.clone(),
            firestore_collection: "ShopCalendars".to_string(),
            created_at: Utc::now(),
            synced_at: None,
        },
    );
    Ok(Json(json!({ "success": true, "calendar": cal_doc, "warnings": [] })))
}

async fn handle_bootstrap(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(payload): Json<serde_json::Value>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let (uid, _) = require_caller(&headers)?;
    let phone = payload
        .get("phone")
        .or_else(|| payload.get("phoneNumber"))
        .and_then(|v| v.as_str());
    let display_name = payload
        .get("displayName")
        .or_else(|| payload.get("name"))
        .and_then(|v| v.as_str());
    let email = payload.get("email").and_then(|v| v.as_str());

    let (status, data) = bridge_request(
        &state,
        reqwest::Method::POST,
        "/v1/bridge/identity/bootstrap",
        Some(json!({
            "uid": uid,
            "phone": phone,
            "displayName": display_name,
            "email": email,
        })),
    )
    .await?;

    if !status.is_success() {
        return Err((status, Json(data)));
    }

    if let Some(user) = data.get("user") {
        cache_user_in_sqlite(&state, user);
    }

    Ok((StatusCode::OK, Json(data)))
}

#[derive(Debug, Deserialize)]
struct ListUsersQuery {
    role: Option<String>,
    #[serde(rename = "villageId")]
    village_id: Option<String>,
    status: Option<String>,
    q: Option<String>,
    #[serde(rename = "supplierId")]
    supplier_id: Option<String>,
}

async fn handle_list_users(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(query): Query<ListUsersQuery>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let (_caller_uid, caller_role) = require_caller(&headers)?;
    let requested_role = query.role.as_deref().unwrap_or("");
    let is_public_directory = requested_role == "merchant" || requested_role == "supplier";

    if caller_role != "support" && !is_public_directory {
        return Err((
            StatusCode::FORBIDDEN,
            Json(json!({
                "error": {
                    "code": "PERMISSION_DENIED",
                    "message": "Only support operators can list all users."
                }
            })),
        ));
    }

    let mut params: Vec<String> = Vec::new();
    if let Some(r) = query.role.filter(|s| !s.is_empty()) {
        params.push(format!("role={}", r));
    }
    if let Some(v) = query.village_id.filter(|s| !s.is_empty()) {
        params.push(format!("villageId={}", v));
    }
    if let Some(s) = query.status.filter(|s| !s.is_empty()) {
        params.push(format!("status={}", s));
    }
    let path = if params.is_empty() {
        "/v1/bridge/identity/users".to_string()
    } else {
        format!("/v1/bridge/identity/users?{}", params.join("&"))
    };

    let (status, mut data) = bridge_request(&state, reqwest::Method::GET, &path, None).await?;
    if !status.is_success() {
        return Err((status, Json(data)));
    }
    if let Some(arr) = data.get("users").and_then(|v| v.as_array()) {
        let q_lower = query
            .q
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_lowercase);
        let sup_filter = query
            .supplier_id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty());

        let filtered: Vec<serde_json::Value> = arr
            .iter()
            .map(normalize_partner)
            .filter(|u| {
                if let Some(sup) = sup_filter {
                    if !user_matches_supplier(u, sup) {
                        return false;
                    }
                }
                if let Some(ref q) = q_lower {
                    let haystack = [
                        u.get("user_id").and_then(|v| v.as_str()).unwrap_or(""),
                        u.get("display_name").and_then(|v| v.as_str()).unwrap_or(""),
                        u.get("phone_masked").and_then(|v| v.as_str()).unwrap_or(""),
                        u.get("vehicle_number").and_then(|v| v.as_str()).unwrap_or(""),
                        u.get("gstin").and_then(|v| v.as_str()).unwrap_or(""),
                        u.get("role").and_then(|v| v.as_str()).unwrap_or(""),
                    ]
                    .join(" ")
                    .to_lowercase();
                    if !haystack.contains(q) {
                        return false;
                    }
                }
                true
            })
            .collect();
        data["users"] = json!(filtered);
    }
    Ok((StatusCode::OK, Json(data)))
}

async fn handle_get_me(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let (uid, _) = require_caller(&headers)?;
    let path = format!("/v1/bridge/identity/users/{}", uid);
    let (status, data) = bridge_request(&state, reqwest::Method::GET, &path, None).await?;
    if !status.is_success() {
        return Err((status, Json(data)));
    }
    if let Some(user) = data.get("user") {
        cache_user_in_sqlite(&state, user);
    }
    Ok((StatusCode::OK, Json(data)))
}

fn require_support_headers(
    headers: &HeaderMap,
) -> Result<SupportAgentSession, (StatusCode, Json<serde_json::Value>)> {
    let uid = headers.get("x-user-uid").and_then(|h| h.to_str().ok());
    let role = headers.get("x-user-role").and_then(|h| h.to_str().ok());
    let status = headers.get("x-user-status").and_then(|h| h.to_str().ok());
    let corr = headers.get("x-correlation-id").and_then(|h| h.to_str().ok());
    require_support_session(uid, role, status, corr).map_err(|e| {
        let code = StatusCode::from_u16(e.status_code).unwrap_or(StatusCode::FORBIDDEN);
        (code, Json(json!({ "error": { "code": e.code, "message": e.message } })))
    })
}

fn record_support_audit_outbox(
    state: &AppState,
    session: &SupportAgentSession,
    action: &str,
    target_id: &str,
    before: serde_json::Value,
    after: serde_json::Value,
    reason: &str,
) {
    let audit_doc = build_audit_entry(AuditEntryInput {
        actor_uid: session.uid.clone(),
        actor_role: session.role.clone(),
        correlation_id: session.correlation_id.clone(),
        on_behalf_of_id: Some(target_id.to_string()),
        action: action.to_string(),
        target_collection: "UserProfiles".to_string(),
        target_id: target_id.to_string(),
        before,
        after,
        reason: reason.to_string(),
    });
    let audit_id = audit_doc
        .get("auditId")
        .and_then(|v| v.as_str())
        .unwrap_or("aud_unknown")
        .to_string();
    if let Ok(conn) = state.pool.get() {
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
    }
}

async fn handle_create_user(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(payload): Json<serde_json::Value>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let session = require_support_headers(&headers)?;
    let role = payload.get("role").and_then(|v| v.as_str()).unwrap_or("").trim();
    if role == "support" {
        return Err((
            StatusCode::FORBIDDEN,
            Json(json!({
                "error": {
                    "code": "PERMISSION_DENIED",
                    "message": "Support accounts cannot be created via the portal."
                }
            })),
        ));
    }
    if !matches!(role, "buyer" | "merchant" | "vehicle" | "supplier") {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({
                "error": {
                    "code": "INVALID_ARGUMENT",
                    "message": "Role must be one of: buyer, merchant, vehicle, supplier."
                }
            })),
        ));
    }

    let name = payload
        .get("name")
        .or_else(|| payload.get("displayName"))
        .and_then(|v| v.as_str())
        .map(str::trim)
        .unwrap_or("");
    let phone = payload
        .get("phone")
        .or_else(|| payload.get("phoneNumber"))
        .and_then(|v| v.as_str())
        .map(str::trim)
        .unwrap_or("");
    if name.is_empty() || phone.is_empty() {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({
                "error": {
                    "code": "INVALID_ARGUMENT",
                    "message": "User name and phone number are required."
                }
            })),
        ));
    }

    if payload.get("password").or_else(|| payload.get("rawPassword")).is_some() {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({
                "error": {
                    "code": "INVALID_ARGUMENT",
                    "message": "Raw passwords cannot be set in the Support portal; users sign in via Firebase phone OTP or invite link."
                }
            })),
        ));
    }

    let initial_status = payload
        .get("status")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("approved");
    if !matches!(initial_status, "approved" | "pending") {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({
                "error": {
                    "code": "INVALID_ARGUMENT",
                    "message": "Initial status on create must be 'approved' or 'pending'."
                }
            })),
        ));
    }

    let digits: String = phone.chars().filter(|c| c.is_ascii_digit()).collect();
    let user_id = format!("usr_{}_{}", role, if digits.is_empty() { Uuid::new_v4().simple().to_string() } else { digits });
    let now = Utc::now().to_rfc3339();
    let mut doc = json!({
        "id": user_id,
        "user_id": user_id,
        "role": role,
        "status": initial_status,
        "authProvisioning": "otp_or_invite",
        "display_name": name,
        "name": name,
        "phone_number": phone,
        "phone": phone,
        "phone_masked": mask_phone(phone),
        "created_at": now,
        "updated_at": now,
    });
    for (src, dst) in [
        ("supplierId", "supplier_id"),
        ("villageId", "village_id"),
        ("vehicleNumber", "vehicle_number"),
        ("shopDetails", "shop_details"),
    ] {
        if let Some(val) = payload.get(src).or_else(|| payload.get(dst)).filter(|v| !v.is_null()) {
            doc[src] = val.clone();
            doc[dst] = val.clone();
        }
    }

    let (status, data) = bridge_request(&state, reqwest::Method::POST, "/v1/bridge/firestore/UserProfiles", Some(doc)).await?;
    if !status.is_success() {
        return Err((status, Json(data)));
    }
    let created = data.get("item").cloned().unwrap_or(data);
    cache_user_in_sqlite(&state, &created);
    record_support_audit_outbox(
        &state,
        &session,
        "CREATE_ACCOUNT",
        &user_id,
        json!({}),
        created.clone(),
        "Support account creation",
    );
    let _ = state.outbox_worker.flush_batch().await;
    Ok((
        StatusCode::CREATED,
        Json(json!({ "success": true, "userId": user_id, "user": normalize_partner(&created), "status": initial_status })),
    ))
}

async fn handle_suspend_user(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(target_uid): Path<String>,
    Json(payload): Json<serde_json::Value>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let session = require_support_headers(&headers)?;
    if session.uid == target_uid {
        return Err((
            StatusCode::FORBIDDEN,
            Json(json!({ "error": { "code": "PERMISSION_DENIED", "message": "Support agents cannot suspend themselves." } })),
        ));
    }
    let reason = payload.get("reason").and_then(|v| v.as_str()).map(str::trim).unwrap_or("");
    if reason.is_empty() {
        return Err((
            StatusCode::UNPROCESSABLE_ENTITY,
            Json(json!({ "error": { "code": "REASON_REQUIRED", "message": "A suspension reason is required." } })),
        ));
    }
    let get_path = format!("/v1/bridge/identity/users/{}", target_uid);
    let (get_status, get_data) = bridge_request(&state, reqwest::Method::GET, &get_path, None).await?;
    if !get_status.is_success() {
        return Err((get_status, Json(get_data)));
    }
    let target_role = get_data.get("user").and_then(|u| u.get("role")).and_then(|r| r.as_str()).unwrap_or("");
    if target_role == "support" {
        return Err((
            StatusCode::FORBIDDEN,
            Json(json!({ "error": { "code": "PERMISSION_DENIED", "message": "Support accounts cannot be suspended from the portal." } })),
        ));
    }
    let (status, data) = bridge_request(
        &state,
        reqwest::Method::PATCH,
        &get_path,
        Some(json!({ "status": "suspended", "suspensionReason": reason })),
    ).await?;
    if !status.is_success() {
        return Err((status, Json(data)));
    }
    if let Some(user) = data.get("user") {
        cache_user_in_sqlite(&state, user);
    }
    record_support_audit_outbox(
        &state,
        &session,
        "SUSPEND_USER",
        &target_uid,
        get_data.get("user").cloned().unwrap_or_else(|| json!({})),
        data.get("user").cloned().unwrap_or_else(|| json!({ "status": "suspended" })),
        reason,
    );
    let _ = state.outbox_worker.flush_batch().await;
    Ok((StatusCode::OK, Json(data)))
}

async fn handle_restore_user(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(target_uid): Path<String>,
    payload: Option<Json<serde_json::Value>>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let session = require_support_headers(&headers)?;
    let reason = payload
        .as_ref()
        .and_then(|Json(v)| v.get("reason"))
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("Restored by Support Ops")
        .to_string();
    let get_path = format!("/v1/bridge/identity/users/{}", target_uid);
    let (get_status, get_data) = bridge_request(&state, reqwest::Method::GET, &get_path, None).await?;
    if !get_status.is_success() {
        return Err((get_status, Json(get_data)));
    }
    let target_role = get_data.get("user").and_then(|u| u.get("role")).and_then(|r| r.as_str()).unwrap_or("");
    if target_role == "support" {
        return Err((
            StatusCode::FORBIDDEN,
            Json(json!({ "error": { "code": "PERMISSION_DENIED", "message": "Support accounts cannot be modified from the portal." } })),
        ));
    }
    let (status, data) = bridge_request(
        &state,
        reqwest::Method::PATCH,
        &get_path,
        Some(json!({ "status": "approved" })),
    ).await?;
    if !status.is_success() {
        return Err((status, Json(data)));
    }
    if let Some(user) = data.get("user") {
        cache_user_in_sqlite(&state, user);
    }
    record_support_audit_outbox(
        &state,
        &session,
        "RESTORE_USER",
        &target_uid,
        get_data.get("user").cloned().unwrap_or_else(|| json!({})),
        data.get("user").cloned().unwrap_or_else(|| json!({ "status": "approved" })),
        &reason,
    );
    let _ = state.outbox_worker.flush_batch().await;
    Ok((StatusCode::OK, Json(data)))
}

async fn handle_approve_user(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(target_uid): Path<String>,
    payload: Option<Json<serde_json::Value>>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let session = require_support_headers(&headers)?;
    let reason = payload
        .as_ref()
        .and_then(|Json(v)| v.get("reason"))
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("Approved by Support Ops")
        .to_string();
    let get_path = format!("/v1/bridge/identity/users/{}", target_uid);
    let (get_status, get_data) = bridge_request(&state, reqwest::Method::GET, &get_path, None).await?;
    if !get_status.is_success() {
        return Err((get_status, Json(get_data)));
    }
    let target_role = get_data.get("user").and_then(|u| u.get("role")).and_then(|r| r.as_str()).unwrap_or("");
    if target_role == "support" {
        return Err((
            StatusCode::FORBIDDEN,
            Json(json!({ "error": { "code": "PERMISSION_DENIED", "message": "Support accounts cannot be modified from the portal." } })),
        ));
    }
    let now = Utc::now().to_rfc3339();
    let (status, data) = bridge_request(
        &state,
        reqwest::Method::PATCH,
        &get_path,
        Some(json!({
            "status": "approved",
            "approvedBy": session.uid,
            "approvedAt": now,
        })),
    ).await?;
    if !status.is_success() {
        return Err((status, Json(data)));
    }
    if let Some(user) = data.get("user") {
        cache_user_in_sqlite(&state, user);
    }
    record_support_audit_outbox(
        &state,
        &session,
        "APPROVE_USER",
        &target_uid,
        get_data.get("user").cloned().unwrap_or_else(|| json!({})),
        data.get("user").cloned().unwrap_or_else(|| json!({ "status": "approved" })),
        &reason,
    );
    if let Ok(conn) = state.pool.get() {
        let notif_id = format!("notif_approve_{}_{}", target_uid, Uuid::new_v4().simple());
        let _ = insert_outbox_event(
            &conn,
            &OutboxEvent {
                id: Uuid::new_v4().to_string(),
                service: state.service_name.clone(),
                aggregate_type: "Notification".to_string(),
                aggregate_id: notif_id.clone(),
                operation: "UPSERT".to_string(),
                payload: json!({
                    "notificationId": notif_id,
                    "recipientUid": target_uid,
                    "type": "ACCOUNT_APPROVED",
                    "title": "Account Approved",
                    "message": "Your Logikchain account has been approved by Support. You now have full access.",
                    "reason": reason,
                    "read": false,
                    "createdAt": Utc::now().to_rfc3339(),
                }),
                firestore_collection: "Notifications".to_string(),
                created_at: Utc::now(),
                synced_at: None,
            },
        );
    }
    let _ = state.outbox_worker.flush_batch().await;
    Ok((StatusCode::OK, Json(data)))
}

async fn handle_reject_user(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(target_uid): Path<String>,
    Json(payload): Json<serde_json::Value>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let session = require_support_headers(&headers)?;
    let reason = payload.get("reason").and_then(|v| v.as_str()).map(str::trim).unwrap_or("");
    if reason.is_empty() {
        return Err((
            StatusCode::UNPROCESSABLE_ENTITY,
            Json(json!({ "error": { "code": "REASON_REQUIRED", "message": "A rejection reason is required." } })),
        ));
    }
    let get_path = format!("/v1/bridge/identity/users/{}", target_uid);
    let (get_status, get_data) = bridge_request(&state, reqwest::Method::GET, &get_path, None).await?;
    if !get_status.is_success() {
        return Err((get_status, Json(get_data)));
    }
    let target_role = get_data.get("user").and_then(|u| u.get("role")).and_then(|r| r.as_str()).unwrap_or("");
    if target_role == "support" {
        return Err((
            StatusCode::FORBIDDEN,
            Json(json!({ "error": { "code": "PERMISSION_DENIED", "message": "Support accounts cannot be modified from the portal." } })),
        ));
    }
    let now = Utc::now().to_rfc3339();
    let (status, data) = bridge_request(
        &state,
        reqwest::Method::PATCH,
        &get_path,
        Some(json!({
            "status": "rejected",
            "rejectionReason": reason,
            "rejectedBy": session.uid,
            "rejectedAt": now,
        })),
    ).await?;
    if !status.is_success() {
        return Err((status, Json(data)));
    }
    if let Some(user) = data.get("user") {
        cache_user_in_sqlite(&state, user);
    }
    record_support_audit_outbox(
        &state,
        &session,
        "REJECT_USER",
        &target_uid,
        get_data.get("user").cloned().unwrap_or_else(|| json!({})),
        data.get("user").cloned().unwrap_or_else(|| json!({ "status": "rejected", "rejectionReason": reason })),
        reason,
    );
    if let Ok(conn) = state.pool.get() {
        let notif_id = format!("notif_reject_{}_{}", target_uid, Uuid::new_v4().simple());
        let _ = insert_outbox_event(
            &conn,
            &OutboxEvent {
                id: Uuid::new_v4().to_string(),
                service: state.service_name.clone(),
                aggregate_type: "Notification".to_string(),
                aggregate_id: notif_id.clone(),
                operation: "UPSERT".to_string(),
                payload: json!({
                    "notificationId": notif_id,
                    "recipientUid": target_uid,
                    "type": "ACCOUNT_REJECTED",
                    "title": "Account Application Rejected",
                    "message": format!("Your Logikchain account application was not approved: {}", reason),
                    "reason": reason,
                    "read": false,
                    "createdAt": Utc::now().to_rfc3339(),
                }),
                firestore_collection: "Notifications".to_string(),
                created_at: Utc::now(),
                synced_at: None,
            },
        );
    }
    let _ = state.outbox_worker.flush_batch().await;
    Ok((StatusCode::OK, Json(data)))
}

async fn handle_get_user(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(target_uid): Path<String>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let (caller_uid, caller_role) = require_caller(&headers)?;
    if caller_uid != target_uid && caller_role != "support" {
        return Err((
            StatusCode::FORBIDDEN,
            Json(json!({
                "error": {
                    "code": "PERMISSION_DENIED",
                    "message": "Cannot read another user's profile."
                }
            })),
        ));
    }

    let path = format!("/v1/bridge/identity/users/{}", target_uid);
    let (status, data) = bridge_request(&state, reqwest::Method::GET, &path, None).await?;
    if !status.is_success() {
        return Err((status, Json(data)));
    }
    if let Some(user) = data.get("user") {
        cache_user_in_sqlite(&state, user);
    }
    Ok((StatusCode::OK, Json(data)))
}


async fn handle_update_user(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(target_uid): Path<String>,
    Json(payload): Json<serde_json::Value>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let (caller_uid, caller_role) = require_caller(&headers)?;
    if caller_uid != target_uid && caller_role != "support" {
        return Err((
            StatusCode::FORBIDDEN,
            Json(json!({
                "error": {
                    "code": "PERMISSION_DENIED",
                    "message": "Cannot modify another user's profile."
                }
            })),
        ));
    }

    let mut before_user = json!({});
    if caller_uid != target_uid {
        let get_path = format!("/v1/bridge/identity/users/{}", target_uid);
        let (get_status, get_data) = bridge_request(&state, reqwest::Method::GET, &get_path, None).await?;
        if get_status.is_success() {
            let target_role = get_data
                .get("user")
                .and_then(|u| u.get("role"))
                .and_then(|r| r.as_str())
                .unwrap_or("");
            if target_role == "support" {
                return Err((
                    StatusCode::FORBIDDEN,
                    Json(json!({
                        "error": {
                            "code": "PERMISSION_DENIED",
                            "message": "Support accounts are view-only and cannot be edited from the portal."
                        }
                    })),
                ));
            }
            before_user = get_data.get("user").cloned().unwrap_or_else(|| json!({}));
        }
    }

    if let Some(vc) = payload.get("vehicleCount") {
        if !vc.is_null() && vc.as_i64().map(|n| n < 0).unwrap_or(true) {
            return Err((
                StatusCode::UNPROCESSABLE_ENTITY,
                Json(json!({
                    "error": {
                        "code": "INVALID_VEHICLE_COUNT",
                        "message": "vehicleCount must be a non-negative integer."
                    }
                })),
            ));
        }
    }

    if let Some(cats) = payload.get("productCategories") {
        if !cats.is_null() && !cats.is_array() {
            return Err((
                StatusCode::UNPROCESSABLE_ENTITY,
                Json(json!({
                    "error": {
                        "code": "INVALID_PRODUCT_CATEGORIES",
                        "message": "productCategories must be an array of strings."
                    }
                })),
            ));
        }
    }

    const PRIVILEGED_KEYS: &[&str] = &[
        "role",
        "status",
        "supplierId",
        "supplier_id",
        "activeSubscriptionId",
        "isAdmin",
        "otpLocked",
        "otpFailedAttempts",
        "otpLastSentAt",
        "deviceTokens",
        "permissions",
        "panNumber",
        "activeBeneficiaryId",
        "payoutMethod",
    ];
    if caller_role != "support" {
        if let Some(obj) = payload.as_object() {
            if let Some(forbidden_key) = PRIVILEGED_KEYS.iter().find(|k| obj.contains_key(**k)) {
                return Err((
                    StatusCode::FORBIDDEN,
                    Json(json!({
                        "error": {
                            "code": "PERMISSION_DENIED",
                            "message": format!("Only support operations can modify privileged field '{}'.", forbidden_key)
                        }
                    })),
                ));
            }
        }
    }

    let path = format!("/v1/bridge/identity/users/{}", target_uid);
    let (status, data) =
        bridge_request(&state, reqwest::Method::PATCH, &path, Some(payload)).await?;
    if !status.is_success() {
        return Err((status, Json(data)));
    }
    if let Some(user) = data.get("user") {
        cache_user_in_sqlite(&state, user);
    }
    if caller_role == "support" {
        if let Ok(session) = require_support_headers(&headers) {
            record_support_audit_outbox(
                &state,
                &session,
                "UPDATE_USER_PROFILE",
                &target_uid,
                before_user,
                data.get("user").cloned().unwrap_or_else(|| json!({})),
                "Support profile update",
            );
        }
    }
    let _ = state.outbox_worker.flush_batch().await;
    Ok((StatusCode::OK, Json(data)))
}


fn normalize_phone(raw: &str) -> String {
    let digits: String = raw.chars().filter(|c| c.is_ascii_digit()).collect();
    if digits.is_empty() {
        return String::new();
    }
    if digits.len() == 10 {
        format!("+91{}", digits)
    } else if digits.len() == 11 && digits.starts_with('0') {
        format!("+91{}", &digits[1..])
    } else if digits.len() == 12 && digits.starts_with("91") {
        format!("+{}", digits)
    } else {
        format!("+{}", digits)
    }
}

fn mask_phone(phone: &str) -> String {
    let trimmed = phone.trim();
    if trimmed.len() <= 4 {
        return trimmed.to_string();
    }
    let tail = &trimmed[trimmed.len() - 4..];
    format!("••••••{}", tail)
}

fn user_matches_supplier(u: &serde_json::Value, supplier_id: &str) -> bool {
    u.get("supplier_id")
        .or_else(|| u.get("supplierId"))
        .and_then(|v| v.as_str())
        .map(|s| s == supplier_id)
        .unwrap_or(false)
}

fn normalize_partner(u: &serde_json::Value) -> serde_json::Value {
    let mut obj = u.as_object().cloned().unwrap_or_default();
    let uid = obj
        .get("user_id")
        .or_else(|| obj.get("id"))
        .or_else(|| obj.get("uid"))
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    if !uid.is_empty() {
        obj.entry("user_id".to_string()).or_insert_with(|| json!(uid));
    }
    if !obj.contains_key("display_name") {
        if let Some(name) = obj.get("name").cloned() {
            obj.insert("display_name".to_string(), name);
        }
    }
    if !obj.contains_key("phone_masked") {
        let raw_phone = obj
            .get("phone_number")
            .or_else(|| obj.get("phone"))
            .and_then(|v| v.as_str())
            .unwrap_or("");
        if !raw_phone.is_empty() {
            obj.insert("phone_masked".to_string(), json!(mask_phone(raw_phone)));
        }
    }
    if !obj.contains_key("village_id") {
        if let Some(v) = obj.get("villageId").cloned() {
            obj.insert("village_id".to_string(), v);
        }
    }
    if !obj.contains_key("route_id") {
        if let Some(v) = obj.get("routeId").or_else(|| obj.get("assignedRouteId")).cloned() {
            obj.insert("route_id".to_string(), v);
        }
    }
    if !obj.contains_key("vehicle_number") {
        if let Some(v) = obj.get("vehicleNumber").cloned() {
            obj.insert("vehicle_number".to_string(), v);
        }
    }
    if !obj.contains_key("shop_details") {
        if let Some(v) = obj.get("shopDetails").cloned() {
            obj.insert("shop_details".to_string(), v);
        }
    }
    serde_json::Value::Object(obj)
}

async fn handle_get_delegated_access(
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

    let client = BridgeClient::new(state.bridge_url.clone());
    let grants: Vec<serde_json::Value> = client
        .get_collection("DelegatedAccessGrants", 200)
        .await
        .unwrap_or_default()
        .into_iter()
        .filter(|g| g.get("supplierId").and_then(|v| v.as_str()) == Some(supplier_id.as_str()))
        .collect();

    Ok((
        StatusCode::OK,
        Json(json!({ "success": true, "supplierId": supplier_id, "grants": grants })),
    ))
}

async fn handle_grant_delegated_access(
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

    let hours = payload
        .get("durationHours")
        .and_then(|v| v.as_i64())
        .unwrap_or(8)
        .clamp(1, 72);
    let now = Utc::now();
    let expires_at = (now + chrono::Duration::hours(hours)).to_rfc3339();
    let grant_id = format!("dlg_{}", Uuid::new_v4().simple());
    let grant = json!({
        "id": grant_id,
        "grantId": grant_id,
        "supplierId": supplier_id,
        "grantedBy": session.owner_uid,
        "durationHours": hours,
        "status": "active",
        "createdAt": now.to_rfc3339(),
        "expiresAt": expires_at,
    });
    let client = BridgeClient::new(state.bridge_url.clone());
    let _ = client.upsert_doc("DelegatedAccessGrants", grant.clone()).await;

    Ok((
        StatusCode::CREATED,
        Json(json!({ "success": true, "grant": grant })),
    ))
}

async fn handle_revoke_delegated_access(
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

    let client = BridgeClient::new(state.bridge_url.clone());
    let existing = client
        .get_collection("DelegatedAccessGrants", 200)
        .await
        .unwrap_or_default();
    let now = Utc::now().to_rfc3339();
    for g in existing {
        let matches_sup = g.get("supplierId").and_then(|v| v.as_str()) == Some(supplier_id.as_str());
        let is_active = g.get("status").and_then(|v| v.as_str()) == Some("active");
        if matches_sup && is_active {
            if let Some(id) = g.get("id").or_else(|| g.get("grantId")).and_then(|v| v.as_str()) {
                let _ = client
                    .patch_doc(
                        "DelegatedAccessGrants",
                        id,
                        json!({ "status": "revoked", "revokedBy": session.owner_uid, "revokedAt": now }),
                    )
                    .await;
            }
        }
    }

    Ok((
        StatusCode::OK,
        Json(json!({ "success": true, "supplierId": supplier_id, "status": "revoked" })),
    ))
}

async fn handle_list_role_requests(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let _ = require_support_headers(&headers)?;
    let client = BridgeClient::new(state.bridge_url.clone());
    let requests = client
        .get_collection("RoleRequests", 200)
        .await
        .unwrap_or_default();
    Ok((
        StatusCode::OK,
        Json(json!({ "success": true, "requests": requests })),
    ))
}

async fn handle_list_suppliers(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let (_caller_uid, _caller_role) = require_caller(&headers)?;
    let (status, data) = bridge_request(
        &state,
        reqwest::Method::GET,
        "/v1/bridge/identity/users?role=supplier",
        None,
    )
    .await?;
    if !status.is_success() {
        return Err((status, Json(data)));
    }
    let suppliers = data
        .get("users")
        .and_then(|v| v.as_array())
        .cloned()
        .unwrap_or_default()
        .into_iter()
        .map(|u| {
            let mut obj = u.as_object().cloned().unwrap_or_default();
            let sid = obj
                .get("supplier_id")
                .or_else(|| obj.get("supplierId"))
                .or_else(|| obj.get("user_id"))
                .or_else(|| obj.get("id"))
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            obj.entry("supplier_id".to_string()).or_insert_with(|| json!(sid));
            obj.entry("id".to_string()).or_insert_with(|| json!(sid));
            if !obj.contains_key("business_name") {
                if let Some(name) = obj.get("display_name").or_else(|| obj.get("name")).cloned() {
                    obj.insert("business_name".to_string(), name);
                }
            }
            serde_json::Value::Object(obj)
        })
        .collect::<Vec<_>>();
    Ok((StatusCode::OK, Json(json!({ "success": true, "suppliers": suppliers }))))
}

async fn handle_list_supplier_partners(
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

    let (d_res, m_res) = tokio::join!(
        bridge_request(&state, reqwest::Method::GET, "/v1/bridge/identity/users?role=vehicle", None),
        bridge_request(&state, reqwest::Method::GET, "/v1/bridge/identity/users?role=merchant", None),
    );

    let (d_status, d_data) = d_res?;
    if !d_status.is_success() {
        return Err((d_status, Json(d_data)));
    }
    let (m_status, m_data) = m_res?;
    if !m_status.is_success() {
        return Err((m_status, Json(m_data)));
    }

    let drivers: Vec<serde_json::Value> = d_data
        .get("users")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter(|u| user_matches_supplier(u, &supplier_id))
                .map(normalize_partner)
                .collect()
        })
        .unwrap_or_default();

    let merchants: Vec<serde_json::Value> = m_data
        .get("users")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter(|u| user_matches_supplier(u, &supplier_id))
                .map(normalize_partner)
                .collect()
        })
        .unwrap_or_default();

    Ok((
        StatusCode::OK,
        Json(json!({
            "success": true,
            "supplierId": supplier_id,
            "drivers": drivers,
            "merchants": merchants,
        })),
    ))
}

async fn handle_create_supplier_partner(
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
    let caller_role = session.role.as_str();

    let role = payload.get("role").and_then(|v| v.as_str()).unwrap_or("");
    if role != "vehicle" && role != "merchant" {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({
                "error": {
                    "code": "INVALID_ARGUMENT",
                    "message": "Partner role must be 'vehicle' or 'merchant'."
                }
            })),
        ));
    }

    let name = payload
        .get("name")
        .or_else(|| payload.get("displayName"))
        .and_then(|v| v.as_str())
        .map(str::trim)
        .unwrap_or("");
    let phone = payload
        .get("phone")
        .or_else(|| payload.get("phoneNumber"))
        .and_then(|v| v.as_str())
        .map(str::trim)
        .unwrap_or("");
    if name.is_empty() || phone.is_empty() {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({
                "error": {
                    "code": "INVALID_ARGUMENT",
                    "message": "Partner name and phone are required."
                }
            })),
        ));
    }

    let village_id = payload
        .get("villageId")
        .or_else(|| payload.get("village_id"))
        .and_then(|v| v.as_str());
    let route_id = payload
        .get("routeId")
        .or_else(|| payload.get("route_id"))
        .or_else(|| payload.get("assignedRouteId"))
        .and_then(|v| v.as_str());
    let vehicle_number = payload.get("vehicleNumber").and_then(|v| v.as_str());
    let shop_details = payload.get("shopDetails").and_then(|v| v.as_str());

    let digits: String = phone.chars().filter(|c| c.is_ascii_digit()).collect();
    let doc_id = format!("partner_{}_{}", role, digits);
    let now = Utc::now().to_rfc3339();

    let initial_status = if caller_role == "support" { "approved" } else { "pending" };
    let mut doc = json!({
        "id": doc_id,
        "user_id": doc_id,
        "role": role,
        "status": initial_status,
        "display_name": name,
        "name": name,
        "phone_number": phone,
        "phone": phone,
        "phone_masked": mask_phone(phone),
        "supplier_id": supplier_id,
        "supplierId": supplier_id,
        "created_at": now,
        "updated_at": now,
    });
    if let Some(vid) = village_id {
        doc["village_id"] = json!(vid);
        doc["villageId"] = json!(vid);
    }
    if let Some(rid) = route_id {
        doc["route_id"] = json!(rid);
        doc["routeId"] = json!(rid);
    }
    if let Some(vn) = vehicle_number {
        doc["vehicle_number"] = json!(vn);
        doc["vehicleNumber"] = json!(vn);
    }
    if let Some(sd) = shop_details {
        doc["shop_details"] = json!(sd);
        doc["shopDetails"] = json!(sd);
    }

    let (status, data) = bridge_request(
        &state,
        reqwest::Method::POST,
        "/v1/bridge/firestore/UserProfiles",
        Some(doc),
    )
    .await?;
    if !status.is_success() {
        return Err((status, Json(data)));
    }

    let partner = data.get("item").cloned().unwrap_or(data);
    cache_user_in_sqlite(&state, &partner);
    Ok((
        StatusCode::CREATED,
        Json(json!({
            "success": true,
            "supplierId": supplier_id,
            "partner": partner,
        })),
    ))
}

async fn handle_update_supplier_partner(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path((supplier_id, partner_id)): Path<(String, String)>,
    Json(payload): Json<serde_json::Value>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let (_caller_uid, caller_role) = require_caller(&headers)?;

    if caller_role != "support" && caller_role != "supplier" {
        return Err((
            StatusCode::FORBIDDEN,
            Json(json!({
                "error": {
                    "code": "PERMISSION_DENIED",
                    "message": "Only supplier or support accounts can edit supplier partners."
                }
            })),
        ));
    }
    if caller_role == "supplier" {
        let caller_sup = headers.get("x-supplier-id").and_then(|h| h.to_str().ok()).unwrap_or("");
        if !caller_sup.is_empty() && caller_sup != supplier_id {
            return Err((
                StatusCode::FORBIDDEN,
                Json(json!({
                    "error": {
                        "code": "CROSS_SUPPLIER_FORBIDDEN",
                        "message": "Cannot modify partners belonging to another supplier organization."
                    }
                })),
            ));
        }
        if payload.get("role").is_some() {
            return Err((
                StatusCode::FORBIDDEN,
                Json(json!({
                    "error": {
                        "code": "PERMISSION_DENIED",
                        "message": "Suppliers cannot elevate partner roles."
                    }
                })),
            ));
        }
        if let Some(next_status) = payload.get("status").and_then(|v| v.as_str()).map(|s| s.trim().to_lowercase()) {
            if !matches!(next_status.as_str(), "pending" | "approved" | "suspended" | "rejected") {
                return Err((
                    StatusCode::BAD_REQUEST,
                    Json(json!({
                        "error": {
                            "code": "INVALID_STATUS",
                            "message": "Status must be one of: pending, approved, suspended, rejected."
                        }
                    })),
                ));
            }
        }
        // Verify partner belongs to this supplier org before allowing status/profile mutation.
        let check_path = format!("/v1/bridge/identity/users/{}", partner_id);
        let (check_status, check_data) = bridge_request(&state, reqwest::Method::GET, &check_path, None).await?;
        if check_status.is_success() {
            let existing_sup = check_data
                .get("user")
                .and_then(|u| u.get("supplierId").or_else(|| u.get("supplier_id")))
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim();
            if !existing_sup.is_empty() && existing_sup != supplier_id {
                return Err((
                    StatusCode::FORBIDDEN,
                    Json(json!({
                        "error": {
                            "code": "CROSS_SUPPLIER_FORBIDDEN",
                            "message": "Cannot modify partners belonging to another supplier organization."
                        }
                    })),
                ));
            }
        }
    }

    let mut patch = payload.as_object().cloned().unwrap_or_default();
    if let Some(name) = patch.get("name").cloned() {
        patch.entry("display_name".to_string()).or_insert(name);
    }
    if let Some(vn) = patch.get("vehicleNumber").cloned() {
        patch.entry("vehicle_number".to_string()).or_insert(vn);
    }
    if let Some(vid) = patch.get("villageId").cloned() {
        patch.entry("village_id".to_string()).or_insert(vid);
    }
    if let Some(rid) = patch.get("routeId").or_else(|| patch.get("assignedRouteId")).cloned() {
        patch.entry("route_id".to_string()).or_insert(rid);
    }
    if let Some(sd) = patch.get("shopDetails").cloned() {
        patch.entry("shop_details".to_string()).or_insert(sd);
    }
    if patch.get("disassociate").and_then(|v| v.as_bool()) == Some(true) {
        patch.insert("supplier_id".to_string(), json!(""));
        patch.insert("supplierId".to_string(), json!(""));
    } else if !patch.contains_key("supplierId") && !patch.contains_key("supplier_id") {
        patch.insert("supplier_id".to_string(), json!(supplier_id));
        patch.insert("supplierId".to_string(), json!(supplier_id));
    }
    patch.insert("updated_at".to_string(), json!(Utc::now().to_rfc3339()));

    let path = format!("/v1/bridge/identity/users/{}", partner_id);
    let (status, data) = bridge_request(
        &state,
        reqwest::Method::PATCH,
        &path,
        Some(serde_json::Value::Object(patch)),
    )
    .await?;
    if !status.is_success() {
        return Err((status, Json(data)));
    }
    if let Some(user) = data.get("user") {
        cache_user_in_sqlite(&state, user);
    }
    Ok((
        StatusCode::OK,
        Json(json!({
            "success": true,
            "supplierId": supplier_id,
            "partner": data.get("user").cloned().unwrap_or(data),
        })),
    ))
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
        "role": "Identity, Authentication & Role Governance (EPIC-01)",
        "database": {
            "engine": "sqlite-wal",
            "name": "identity.db",
            "status": if db_ok { "connected" } else { "disconnected" }
        },
        "firebase": {
            "status": "connected",
            "target": "Firebase Auth & Firestore via Bridge",
            "collection": "UserProfiles"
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

fn upsert_user_profile_from_firestore(
    conn: &rusqlite::Connection,
    doc_id: &str,
    data: &serde_json::Value,
) -> Result<(), rusqlite::Error> {
    let uid = data
        .get("user_id")
        .or_else(|| data.get("uid"))
        .or_else(|| data.get("id"))
        .and_then(|v| v.as_str())
        .filter(|s| !s.trim().is_empty())
        .unwrap_or(doc_id);
    let phone = data.get("phone_number").or_else(|| data.get("phone")).and_then(|v| v.as_str());
    let name = data.get("display_name").or_else(|| data.get("name")).and_then(|v| v.as_str()).unwrap_or("Logikchain User");
    let role = data.get("role").and_then(|v| v.as_str()).unwrap_or("buyer");
    let status = data.get("status").and_then(|v| v.as_str()).unwrap_or("active");
    let village = data.get("village_id").or_else(|| data.get("villageId")).and_then(|v| v.as_str());
    let kyc = data.get("kyc_status").or_else(|| data.get("kycStatus")).and_then(|v| v.as_str()).unwrap_or("pending");
    conn.execute(
        "INSERT INTO user_profiles (user_id, phone_number, display_name, role, status, village_id, kyc_status, setup_incomplete, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 0, datetime('now'))
         ON CONFLICT(user_id) DO UPDATE SET
           phone_number = COALESCE(excluded.phone_number, user_profiles.phone_number),
           display_name = excluded.display_name,
           role = excluded.role,
           status = excluded.status,
           village_id = COALESCE(excluded.village_id, user_profiles.village_id),
           kyc_status = excluded.kyc_status,
           updated_at = datetime('now')",
        rusqlite::params![uid, phone, name, role, status, village, kyc],
    )?;
    Ok(())
}

async fn reconcile_users_from_firestore(state: &AppState) -> Result<(usize, usize, usize), String> {
    let client = BridgeClient::new(state.bridge_url.clone());
    let remote_docs = client.get_collection("UserProfiles", 500).await?;
    let remote_count = remote_docs.len();
    let mut remote_ids = std::collections::HashSet::new();
    let conn = state.pool.get().map_err(|e| e.to_string())?;
    let mut upserted = 0usize;
    for doc in &remote_docs {
        let doc_id = doc.get("user_id").or_else(|| doc.get("uid")).or_else(|| doc.get("id")).and_then(|v| v.as_str()).unwrap_or("");
        if doc_id.is_empty() { continue; }
        remote_ids.insert(doc_id.to_string());
        if upsert_user_profile_from_firestore(&conn, doc_id, doc).is_ok() { upserted += 1; } else { record_sync_error(&conn); }
    }
    let pending_ids: std::collections::HashSet<String> = conn
        .prepare("SELECT aggregate_id FROM outbox_events WHERE firestore_collection = 'UserProfiles' AND synced_at IS NULL")
        .ok().and_then(|mut s| s.query_map([], |r| r.get::<_, String>(0)).ok().map(|rs| rs.flatten().collect())).unwrap_or_default();
    let local_ids: Vec<String> = conn
        .prepare("SELECT user_id FROM user_profiles")
        .ok().and_then(|mut s| s.query_map([], |r| r.get::<_, String>(0)).ok().map(|rs| rs.flatten().collect())).unwrap_or_default();
    let mut deleted = 0usize;
    for lid in local_ids {
        if !remote_ids.contains(&lid) && !pending_ids.contains(&lid) {
            if conn.execute("DELETE FROM user_profiles WHERE user_id = ?1", rusqlite::params![lid]).is_ok() { deleted += 1; }
        }
    }
    record_reconcile_run(&conn);
    Ok((upserted, deleted, remote_count))
}

async fn handle_reconcile(State(state): State<AppState>) -> impl IntoResponse {
    match reconcile_users_from_firestore(&state).await {
        Ok((upserted, deleted, remote_count)) => (
            StatusCode::OK,
            Json(json!({ "reconciled": true, "service": state.service_name, "collection": "UserProfiles", "remoteCount": remote_count, "upserted": upserted, "deleted": deleted, "timestamp": Utc::now().to_rfc3339() })),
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
    if payload.collection == "UserProfiles" {
        if is_delete_change(&payload.change_type) {
            let _ = conn.execute("DELETE FROM user_profiles WHERE user_id = ?1", rusqlite::params![payload.id]);
            record_inbound_delete(&conn);
            return Ok(Json(json!({ "status": "deleted", "id": payload.id, "collection": payload.collection })));
        }
        if upsert_user_profile_from_firestore(&conn, &payload.id, &payload.data).is_ok() {
            record_inbound_upsert(&conn);
        } else {
            record_sync_error(&conn);
        }
    }
    Ok(Json(json!({ "acknowledged": true, "id": payload.id, "collection": payload.collection })))
}

fn unwrap_bridge_doc(val: serde_json::Value) -> serde_json::Value {
    val.get("item")
        .or_else(|| val.get("doc"))
        .cloned()
        .unwrap_or(val)
}

async fn clear_other_primary_docs(state: &AppState, collection: &str, owner_uid: &str, keep_id: &str) {
    let query_path = format!("/v1/bridge/firestore/{}?ownerUid={}&limit=100", collection, owner_uid);
    if let Ok((status, data)) = bridge_request(state, reqwest::Method::GET, &query_path, None).await {
        if !status.is_success() {
            return;
        }
        if let Some(items) = data.get("items").and_then(|v| v.as_array()) {
            for item in items {
                let item_id = item
                    .get("id")
                    .or_else(|| item.get("shopId"))
                    .or_else(|| item.get("vehicleId"))
                    .and_then(|v| v.as_str())
                    .unwrap_or("");
                let is_primary = item.get("isPrimary").and_then(|v| v.as_bool()).unwrap_or(false);
                if !item_id.is_empty() && item_id != keep_id && is_primary {
                    let patch_path = format!("/v1/bridge/firestore/{}/{}", collection, item_id);
                    let _ = bridge_request(
                        state,
                        reqwest::Method::PATCH,
                        &patch_path,
                        Some(json!({ "isPrimary": false, "updatedAt": Utc::now().to_rfc3339() })),
                    )
                    .await;
                }
            }
        }
    }
}

async fn handle_list_shops(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(params): Query<HashMap<String, String>>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let (caller_uid, _caller_role) = require_caller(&headers)?;
    let mut query_parts: Vec<String> = vec!["limit=200".to_string()];
    if params.get("mine").map(|s| s == "true").unwrap_or(false) {
        query_parts.push(format!("ownerUid={}", caller_uid));
    } else if let Some(owner) = params.get("ownerUid").filter(|s| !s.is_empty()) {
        query_parts.push(format!("ownerUid={}", owner));
    }
    if let Some(vid) = params.get("villageId").filter(|s| !s.is_empty()) {
        query_parts.push(format!("villageId={}", vid));
    }
    let path = format!("/v1/bridge/firestore/Shops?{}", query_parts.join("&"));
    let (status, data) = bridge_request(&state, reqwest::Method::GET, &path, None).await?;
    if !status.is_success() {
        return Err((status, Json(data)));
    }
    let active_only = params.get("activeOnly").map(|s| s == "true").unwrap_or(false);
    let shops: Vec<serde_json::Value> = data
        .get("items")
        .and_then(|v| v.as_array())
        .cloned()
        .unwrap_or_default()
        .into_iter()
        .filter(|item| {
            if !active_only {
                return true;
            }
            item.get("isActive").and_then(|v| v.as_bool()).unwrap_or(true)
        })
        .collect();
    Ok((StatusCode::OK, Json(json!({ "success": true, "shops": shops }))))
}

async fn handle_create_shop(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(payload): Json<serde_json::Value>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let (caller_uid, caller_role) = require_caller(&headers)?;
    let is_support = caller_role == "support";
    if !is_support && caller_role != "merchant" {
        return Err((
            StatusCode::FORBIDDEN,
            Json(json!({ "error": { "code": "FORBIDDEN", "message": "Only Merchants or Support can create shops." } })),
        ));
    }
    let owner_uid = if is_support {
        payload.get("ownerUid").and_then(|v| v.as_str()).map(str::trim).unwrap_or("").to_string()
    } else {
        caller_uid.clone()
    };
    let village_id = payload.get("villageId").and_then(|v| v.as_str()).map(str::trim).unwrap_or("");
    let shop_name = payload.get("shopName").and_then(|v| v.as_str()).map(str::trim).unwrap_or("");
    if owner_uid.is_empty() || village_id.is_empty() || shop_name.is_empty() {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": { "code": "INVALID_ARGUMENT", "message": "ownerUid, villageId, and shopName are required." } })),
        ));
    }
    let shop_id = format!("shop_{}", Uuid::new_v4().simple());
    let is_primary = payload.get("isPrimary").and_then(|v| v.as_bool()).unwrap_or(false);
    let now = Utc::now().to_rfc3339();
    let shop_doc = json!({
        "id": shop_id,
        "shopId": shop_id,
        "ownerUid": owner_uid,
        "supplierId": payload.get("supplierId").and_then(|v| v.as_str()).map(str::trim).filter(|s| !s.is_empty()),
        "villageId": village_id,
        "shopName": shop_name,
        "address": payload.get("address").and_then(|v| v.as_str()).map(str::trim),
        "landmark": payload.get("landmark").and_then(|v| v.as_str()).map(str::trim),
        "pincode": payload.get("pincode").and_then(|v| v.as_str()).map(str::trim),
        "gstin": payload.get("gstin").and_then(|v| v.as_str()).map(str::trim),
        "openingHours": payload.get("openingHours").and_then(|v| v.as_str()).map(str::trim),
        "isPrimary": is_primary,
        "isActive": true,
        "createdAt": now,
        "updatedAt": now,
    });
    if is_primary {
        clear_other_primary_docs(&state, "Shops", &owner_uid, &shop_id).await;
    }
    let (status, res_body) = bridge_request(&state, reqwest::Method::POST, "/v1/bridge/firestore/Shops", Some(shop_doc.clone())).await?;
    if !status.is_success() {
        return Err((status, Json(res_body)));
    }
    if is_support {
        if let Ok(session) = require_support_headers(&headers) {
            record_support_audit_outbox(&state, &session, "CREATE_SHOP", &shop_id, json!({}), shop_doc.clone(), "Support shop creation");
            let _ = state.outbox_worker.flush_batch().await;
        }
    }
    Ok((StatusCode::CREATED, Json(json!({ "success": true, "shop": shop_doc }))))
}

async fn handle_update_shop(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(shop_id): Path<String>,
    Json(payload): Json<serde_json::Value>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let (caller_uid, caller_role) = require_caller(&headers)?;
    let is_support = caller_role == "support";
    let path = format!("/v1/bridge/firestore/Shops/{}", shop_id);
    let (get_status, raw_existing) = bridge_request(&state, reqwest::Method::GET, &path, None).await?;
    if !get_status.is_success() {
        return Err((StatusCode::NOT_FOUND, Json(json!({ "error": { "code": "NOT_FOUND", "message": "Shop not found." } }))));
    }
    let existing = unwrap_bridge_doc(raw_existing);
    let owner_uid = existing.get("ownerUid").and_then(|v| v.as_str()).unwrap_or("").to_string();
    if !is_support && owner_uid != caller_uid {
        return Err((
            StatusCode::FORBIDDEN,
            Json(json!({ "error": { "code": "FORBIDDEN", "message": "You can only update your own shops." } })),
        ));
    }
    let reason = payload.get("reason").and_then(|v| v.as_str()).map(str::trim).unwrap_or("");
    if is_support && reason.is_empty() {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": { "code": "INVALID_ARGUMENT", "message": "Audit reason is required." } })),
        ));
    }
    let mut updates = serde_json::Map::new();
    for key in ["shopName", "address", "landmark", "pincode", "gstin", "openingHours", "villageId", "isPrimary", "isActive"] {
        if let Some(val) = payload.get(key) {
            updates.insert(key.to_string(), val.clone());
        }
    }
    updates.insert("updatedAt".to_string(), json!(Utc::now().to_rfc3339()));
    if updates.get("isPrimary").and_then(|v| v.as_bool()).unwrap_or(false) {
        clear_other_primary_docs(&state, "Shops", &owner_uid, &shop_id).await;
    }
    let (patch_status, res_body) = bridge_request(&state, reqwest::Method::PATCH, &path, Some(serde_json::Value::Object(updates.clone()))).await?;
    if !patch_status.is_success() {
        return Err((patch_status, Json(res_body)));
    }
    if is_support {
        if let Ok(session) = require_support_headers(&headers) {
            record_support_audit_outbox(&state, &session, "UPDATE_SHOP", &shop_id, existing, serde_json::Value::Object(updates.clone()), reason);
            let _ = state.outbox_worker.flush_batch().await;
        }
    }
    Ok((StatusCode::OK, Json(json!({ "success": true, "shopId": shop_id, "shop": res_body.get("item").or_else(|| res_body.get("doc")).cloned().unwrap_or(serde_json::Value::Object(updates)) }))))
}

async fn handle_deactivate_shop(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(shop_id): Path<String>,
    Json(payload): Json<serde_json::Value>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let (caller_uid, caller_role) = require_caller(&headers)?;
    let is_support = caller_role == "support";
    let path = format!("/v1/bridge/firestore/Shops/{}", shop_id);
    let (get_status, raw_existing) = bridge_request(&state, reqwest::Method::GET, &path, None).await?;
    if !get_status.is_success() {
        return Err((StatusCode::NOT_FOUND, Json(json!({ "error": { "code": "NOT_FOUND", "message": "Shop not found." } }))));
    }
    let existing = unwrap_bridge_doc(raw_existing);
    let owner_uid = existing.get("ownerUid").and_then(|v| v.as_str()).unwrap_or("");
    if !is_support && owner_uid != caller_uid {
        return Err((
            StatusCode::FORBIDDEN,
            Json(json!({ "error": { "code": "FORBIDDEN", "message": "You can only deactivate your own shops." } })),
        ));
    }
    let reason = payload.get("reason").and_then(|v| v.as_str()).map(str::trim).unwrap_or("");
    if reason.is_empty() {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": { "code": "INVALID_ARGUMENT", "message": "Deactivation reason is required." } })),
        ));
    }
    let updates = json!({
        "isActive": false,
        "isPrimary": false,
        "status": "inactive",
        "deactivatedReason": reason,
        "deactivatedAt": Utc::now().to_rfc3339(),
        "updatedAt": Utc::now().to_rfc3339(),
    });
    let _ = bridge_request(&state, reqwest::Method::PATCH, &path, Some(updates.clone())).await;
    if is_support {
        if let Ok(session) = require_support_headers(&headers) {
            record_support_audit_outbox(&state, &session, "DEACTIVATE_SHOP", &shop_id, existing, updates, reason);
            let _ = state.outbox_worker.flush_batch().await;
        }
    }
    Ok((StatusCode::OK, Json(json!({ "success": true, "shopId": shop_id, "status": "inactive" }))))
}

// ---------------------------------------------------------------------------
// Driver Vehicle Profiles (1:N per ownerUid) -> `Vehicles/{vehicleId}`
// ---------------------------------------------------------------------------

async fn handle_list_vehicles(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(params): Query<HashMap<String, String>>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let (caller_uid, _caller_role) = require_caller(&headers)?;
    let mut query_parts: Vec<String> = vec!["limit=200".to_string()];
    if params.get("mine").map(|s| s == "true").unwrap_or(false) {
        query_parts.push(format!("ownerUid={}", caller_uid));
    } else if let Some(owner) = params.get("ownerUid").filter(|s| !s.is_empty()) {
        query_parts.push(format!("ownerUid={}", owner));
    }
    let path = format!("/v1/bridge/firestore/Vehicles?{}", query_parts.join("&"));
    let (status, data) = bridge_request(&state, reqwest::Method::GET, &path, None).await?;
    if !status.is_success() {
        return Err((status, Json(data)));
    }
    let active_only = params.get("activeOnly").map(|s| s == "true").unwrap_or(false);
    let vehicles: Vec<serde_json::Value> = data
        .get("items")
        .and_then(|v| v.as_array())
        .cloned()
        .unwrap_or_default()
        .into_iter()
        .filter(|item| {
            if !active_only {
                return true;
            }
            item.get("isActive").and_then(|v| v.as_bool()).unwrap_or(true)
        })
        .collect();
    Ok((StatusCode::OK, Json(json!({ "success": true, "vehicles": vehicles }))))
}

async fn handle_create_vehicle(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(payload): Json<serde_json::Value>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let (caller_uid, caller_role) = require_caller(&headers)?;
    let is_support = caller_role == "support";
    if !is_support && caller_role != "vehicle" {
        return Err((
            StatusCode::FORBIDDEN,
            Json(json!({ "error": { "code": "FORBIDDEN", "message": "Only Drivers or Support can create vehicles." } })),
        ));
    }
    let owner_uid = if is_support {
        payload.get("ownerUid").and_then(|v| v.as_str()).map(str::trim).unwrap_or("").to_string()
    } else {
        caller_uid.clone()
    };
    let vehicle_number = payload.get("vehicleNumber").and_then(|v| v.as_str()).map(str::trim).unwrap_or("");
    let vehicle_type = payload.get("vehicleType").and_then(|v| v.as_str()).map(str::trim).unwrap_or("");
    if owner_uid.is_empty() || vehicle_number.is_empty() || vehicle_type.is_empty() {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": { "code": "INVALID_ARGUMENT", "message": "ownerUid, vehicleNumber, and vehicleType are required." } })),
        ));
    }
    let vehicle_id = format!("veh_{}", Uuid::new_v4().simple());
    let is_primary = payload.get("isPrimary").and_then(|v| v.as_bool()).unwrap_or(false);
    let now = Utc::now().to_rfc3339();
    let doc = json!({
        "id": vehicle_id,
        "vehicleId": vehicle_id,
        "ownerUid": owner_uid,
        "supplierId": payload.get("supplierId").and_then(|v| v.as_str()).map(str::trim).filter(|s| !s.is_empty()),
        "vehicleNumber": vehicle_number.to_uppercase(),
        "vehicleType": vehicle_type,
        "capacityKg": payload.get("capacityKg").and_then(|v| v.as_f64()),
        "capacityVolumeL": payload.get("capacityVolumeL").and_then(|v| v.as_f64()),
        "refrigerated": payload.get("refrigerated").and_then(|v| v.as_bool()).unwrap_or(false),
        "rcNumber": payload.get("rcNumber").and_then(|v| v.as_str()).map(str::trim),
        "insuranceValidTill": payload.get("insuranceValidTill").and_then(|v| v.as_str()).map(str::trim),
        "isPrimary": is_primary,
        "isActive": true,
        "createdAt": now,
        "updatedAt": now,
    });
    if is_primary {
        clear_other_primary_docs(&state, "Vehicles", &owner_uid, &vehicle_id).await;
    }
    let (status, res_body) = bridge_request(&state, reqwest::Method::POST, "/v1/bridge/firestore/Vehicles", Some(doc.clone())).await?;
    if !status.is_success() {
        return Err((status, Json(res_body)));
    }
    if is_support {
        if let Ok(session) = require_support_headers(&headers) {
            record_support_audit_outbox(&state, &session, "CREATE_VEHICLE", &vehicle_id, json!({}), doc.clone(), "Support vehicle creation");
            let _ = state.outbox_worker.flush_batch().await;
        }
    }
    Ok((StatusCode::CREATED, Json(json!({ "success": true, "vehicle": doc }))))
}

async fn handle_update_vehicle(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(vehicle_id): Path<String>,
    Json(payload): Json<serde_json::Value>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let (caller_uid, caller_role) = require_caller(&headers)?;
    let is_support = caller_role == "support";
    let path = format!("/v1/bridge/firestore/Vehicles/{}", vehicle_id);
    let (get_status, raw_existing) = bridge_request(&state, reqwest::Method::GET, &path, None).await?;
    if !get_status.is_success() {
        return Err((StatusCode::NOT_FOUND, Json(json!({ "error": { "code": "NOT_FOUND", "message": "Vehicle not found." } }))));
    }
    let existing = unwrap_bridge_doc(raw_existing);
    let owner_uid = existing.get("ownerUid").and_then(|v| v.as_str()).unwrap_or("").to_string();
    if !is_support && owner_uid != caller_uid {
        return Err((
            StatusCode::FORBIDDEN,
            Json(json!({ "error": { "code": "FORBIDDEN", "message": "You can only update your own vehicles." } })),
        ));
    }
    let mut updates = serde_json::Map::new();
    for key in ["vehicleNumber", "vehicleType", "capacityKg", "capacityVolumeL", "refrigerated", "rcNumber", "insuranceValidTill", "isPrimary", "isActive"] {
        if let Some(val) = payload.get(key) {
            if key == "vehicleNumber" {
                if let Some(s) = val.as_str() {
                    updates.insert(key.to_string(), json!(s.trim().to_uppercase()));
                    continue;
                }
            }
            updates.insert(key.to_string(), val.clone());
        }
    }
    updates.insert("updatedAt".to_string(), json!(Utc::now().to_rfc3339()));
    if updates.get("isPrimary").and_then(|v| v.as_bool()).unwrap_or(false) {
        clear_other_primary_docs(&state, "Vehicles", &owner_uid, &vehicle_id).await;
    }
    let (patch_status, res_body) = bridge_request(&state, reqwest::Method::PATCH, &path, Some(serde_json::Value::Object(updates.clone()))).await?;
    if !patch_status.is_success() {
        return Err((patch_status, Json(res_body)));
    }
    Ok((StatusCode::OK, Json(json!({ "success": true, "vehicleId": vehicle_id, "vehicle": res_body.get("item").or_else(|| res_body.get("doc")).cloned().unwrap_or(serde_json::Value::Object(updates)) }))))
}

async fn handle_deactivate_vehicle(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(vehicle_id): Path<String>,
    Json(payload): Json<serde_json::Value>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let (caller_uid, caller_role) = require_caller(&headers)?;
    let is_support = caller_role == "support";
    let path = format!("/v1/bridge/firestore/Vehicles/{}", vehicle_id);
    let (get_status, raw_existing) = bridge_request(&state, reqwest::Method::GET, &path, None).await?;
    if !get_status.is_success() {
        return Err((StatusCode::NOT_FOUND, Json(json!({ "error": { "code": "NOT_FOUND", "message": "Vehicle not found." } }))));
    }
    let existing = unwrap_bridge_doc(raw_existing);
    let owner_uid = existing.get("ownerUid").and_then(|v| v.as_str()).unwrap_or("");
    if !is_support && owner_uid != caller_uid {
        return Err((
            StatusCode::FORBIDDEN,
            Json(json!({ "error": { "code": "FORBIDDEN", "message": "You can only deactivate your own vehicles." } })),
        ));
    }
    let reason = payload.get("reason").and_then(|v| v.as_str()).map(str::trim).unwrap_or("");
    if reason.is_empty() {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": { "code": "INVALID_ARGUMENT", "message": "Deactivation reason is required." } })),
        ));
    }
    let updates = json!({
        "isActive": false,
        "isPrimary": false,
        "status": "inactive",
        "deactivatedReason": reason,
        "deactivatedAt": Utc::now().to_rfc3339(),
        "updatedAt": Utc::now().to_rfc3339(),
    });
    let _ = bridge_request(&state, reqwest::Method::PATCH, &path, Some(updates)).await;
    Ok((StatusCode::OK, Json(json!({ "success": true, "vehicleId": vehicle_id, "status": "inactive" }))))
}

// ---------------------------------------------------------------------------
// Supplier Company Profile -> `SupplierProfiles/{supplierId}`
// ---------------------------------------------------------------------------

async fn handle_get_supplier_company_profile(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(supplier_id): Path<String>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let _ = require_caller(&headers)?;
    let path = format!("/v1/bridge/firestore/SupplierProfiles/{}", supplier_id);
    let (status, data) = bridge_request(&state, reqwest::Method::GET, &path, None).await?;
    if status == StatusCode::NOT_FOUND {
        return Ok((StatusCode::OK, Json(json!({ "success": true, "companyProfile": serde_json::Value::Null }))));
    }
    if !status.is_success() {
        return Err((status, Json(data)));
    }
    let doc = unwrap_bridge_doc(data);
    Ok((StatusCode::OK, Json(json!({ "success": true, "companyProfile": doc }))))
}

async fn handle_upsert_supplier_company_profile(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(supplier_id): Path<String>,
    Json(payload): Json<serde_json::Value>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let (caller_uid, caller_role) = require_caller(&headers)?;
    let is_support = caller_role == "support";
    if !is_support && caller_role != "supplier" {
        return Err((
            StatusCode::FORBIDDEN,
            Json(json!({ "error": { "code": "FORBIDDEN", "message": "Only Suppliers or Support can update company profiles." } })),
        ));
    }
    if !is_support {
        let caller_supplier = headers.get("x-supplier-id").and_then(|v| v.to_str().ok()).unwrap_or("").trim();
        if !caller_supplier.is_empty() && caller_supplier != supplier_id && caller_uid != supplier_id {
            return Err((
                StatusCode::FORBIDDEN,
                Json(json!({ "error": { "code": "FORBIDDEN", "message": "Cannot edit another Supplier's company profile." } })),
            ));
        }
    }
    let company_name = payload.get("companyName").and_then(|v| v.as_str()).map(str::trim).unwrap_or("");
    if company_name.is_empty() {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": { "code": "INVALID_ARGUMENT", "message": "companyName is required." } })),
        ));
    }
    let now = Utc::now().to_rfc3339();
    let get_path = format!("/v1/bridge/firestore/SupplierProfiles/{}", supplier_id);
    let existing = match bridge_request(&state, reqwest::Method::GET, &get_path, None).await {
        Ok((s, d)) if s.is_success() => unwrap_bridge_doc(d),
        _ => json!({}),
    };
    let mut doc = serde_json::Map::new();
    doc.insert("id".to_string(), json!(supplier_id));
    doc.insert("supplierId".to_string(), json!(supplier_id));
    doc.insert(
        "ownerUid".to_string(),
        json!(existing.get("ownerUid").and_then(|v| v.as_str()).unwrap_or(&caller_uid)),
    );
    doc.insert("companyName".to_string(), json!(company_name));
    for key in ["legalName", "gstNumber", "fssaiNumber", "depotAddress", "villageId", "regionServed", "contactEmail", "vehicleCount", "productCategories"] {
        if let Some(val) = payload.get(key) {
            doc.insert(key.to_string(), val.clone());
        } else if let Some(prev) = existing.get(key) {
            doc.insert(key.to_string(), prev.clone());
        }
    }
    let kyc_status = if is_support {
        payload.get("kycStatus").and_then(|v| v.as_str())
    } else {
        None
    }
    .or_else(|| existing.get("kycStatus").and_then(|v| v.as_str()))
    .unwrap_or("pending");
    doc.insert("kycStatus".to_string(), json!(kyc_status));
    doc.insert("isActive".to_string(), json!(true));
    doc.insert(
        "createdAt".to_string(),
        json!(existing.get("createdAt").and_then(|v| v.as_str()).unwrap_or(&now)),
    );
    doc.insert("updatedAt".to_string(), json!(now));

    let body = serde_json::Value::Object(doc.clone());
    let (status, res_body) = if existing.get("supplierId").is_some() {
        bridge_request(&state, reqwest::Method::PATCH, &get_path, Some(body.clone())).await?
    } else {
        bridge_request(&state, reqwest::Method::POST, "/v1/bridge/firestore/SupplierProfiles", Some(body.clone())).await?
    };
    if !status.is_success() {
        return Err((status, Json(res_body)));
    }
    if is_support {
        if let Ok(session) = require_support_headers(&headers) {
            record_support_audit_outbox(&state, &session, "UPSERT_SUPPLIER_COMPANY_PROFILE", &supplier_id, existing, body.clone(), "Support company profile update");
            let _ = state.outbox_worker.flush_batch().await;
        }
    }
    Ok((StatusCode::OK, Json(json!({ "success": true, "companyProfile": body }))))
}

async fn handle_supplier_signup(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(payload): Json<serde_json::Value>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let caller_uid = headers
        .get("x-user-uid")
        .and_then(|h| h.to_str().ok())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| {
            (
                StatusCode::UNAUTHORIZED,
                Json(json!({ "error": { "code": "UNAUTHENTICATED", "message": "Phone OTP authentication is required before creating a supplier account." } })),
            )
        })?
        .to_string();
    let caller_role = headers.get("x-user-role").and_then(|h| h.to_str().ok()).unwrap_or("");
    if caller_role == "support" {
        return Err((
            StatusCode::FORBIDDEN,
            Json(json!({ "error": { "code": "PERMISSION_DENIED", "message": "Support accounts cannot convert into supplier accounts via self-signup." } })),
        ));
    }

    let company_name = payload
        .get("companyName")
        .or_else(|| payload.get("name"))
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| {
            (
                StatusCode::BAD_REQUEST,
                Json(json!({ "error": { "code": "INVALID_ARGUMENT", "message": "Company / Supplier Name is required." } })),
            )
        })?;
    if company_name.len() > 120 {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": { "code": "INVALID_ARGUMENT", "message": "Company / Supplier Name must be 120 characters or fewer." } })),
        ));
    }
    let phone = payload
        .get("phone")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| {
            (
                StatusCode::BAD_REQUEST,
                Json(json!({ "error": { "code": "INVALID_ARGUMENT", "message": "Verified phone number is required." } })),
            )
        })?;
    let normalized_body_phone = normalize_phone(phone);

    // Reject if an account/profile with a non-empty role already exists for this uid
    let get_existing_path = format!("/v1/bridge/identity/users/{}", caller_uid);
    let mut trusted_phone: Option<String> = headers
        .get("x-user-phone")
        .or_else(|| headers.get("x-firebase-phone"))
        .and_then(|h| h.to_str().ok())
        .map(normalize_phone)
        .filter(|s| !s.is_empty());

    if let Ok((existing_status, existing_data)) =
        bridge_request(&state, reqwest::Method::GET, &get_existing_path, None).await
    {
        if existing_status.is_success() {
            if let Some(existing_user) = existing_data.get("user") {
                let existing_role = existing_user
                    .get("role")
                    .and_then(|v| v.as_str())
                    .map(str::trim)
                    .unwrap_or("");
                if !existing_role.is_empty() {
                    return Err((
                        StatusCode::CONFLICT,
                        Json(json!({
                            "error": {
                                "code": "ALREADY_EXISTS",
                                "message": "An account already exists for this user."
                            }
                        })),
                    ));
                }
                if trusted_phone.is_none() {
                    trusted_phone = existing_user
                        .get("phone_number")
                        .or_else(|| existing_user.get("phone"))
                        .and_then(|v| v.as_str())
                        .map(normalize_phone)
                        .filter(|s| !s.is_empty());
                }
            }
        }
    }
    if let Ok(conn) = state.pool.get() {
        let local_existing: Option<(String, Option<String>)> = conn
            .query_row(
                "SELECT role, phone_number FROM user_profiles WHERE user_id = ?1",
                rusqlite::params![caller_uid],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .ok();
        if let Some((local_role, local_phone)) = local_existing {
            if !local_role.trim().is_empty() {
                return Err((
                    StatusCode::CONFLICT,
                    Json(json!({
                        "error": {
                            "code": "ALREADY_EXISTS",
                            "message": "An account already exists for this user."
                        }
                    })),
                ));
            }
            if trusted_phone.is_none() {
                trusted_phone = local_phone
                    .as_deref()
                    .map(normalize_phone)
                    .filter(|s| !s.is_empty());
            }
        }
    }
    if let Some(ref tp) = trusted_phone {
        if !normalized_body_phone.is_empty() && tp != &normalized_body_phone {
            return Err((
                StatusCode::FORBIDDEN,
                Json(json!({
                    "error": {
                        "code": "PHONE_MISMATCH",
                        "message": "Submitted phone number does not match the authenticated account."
                    }
                })),
            ));
        }
    }
    let phone = if let Some(ref tp) = trusted_phone {
        tp.as_str()
    } else if !normalized_body_phone.is_empty() {
        normalized_body_phone.as_str()
    } else {
        phone
    };
    let gst_number = payload.get("gstNumber").and_then(|v| v.as_str()).map(str::trim).filter(|s| !s.is_empty());
    if let Some(gst) = gst_number {
        if gst.len() > 20 {
            return Err((
                StatusCode::BAD_REQUEST,
                Json(json!({ "error": { "code": "INVALID_ARGUMENT", "message": "GST number must be 20 characters or fewer." } })),
            ));
        }
    }
    let email = payload.get("email").and_then(|v| v.as_str()).map(str::trim).filter(|s| !s.is_empty());
    let vehicle_count = payload.get("vehicleCount").and_then(|v| v.as_i64()).filter(|n| *n >= 0);
    let region_served = payload.get("regionServed").and_then(|v| v.as_str()).map(str::trim).filter(|s| !s.is_empty());
    let product_categories = payload
        .get("productCategories")
        .and_then(|v| v.as_array())
        .cloned()
        .unwrap_or_default();
    let selected_plan_id = payload
        .get("selectedPlanId")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty());

    let short_id = caller_uid.chars().take(8).collect::<String>();
    let supplier_id = format!("sup_{}", short_id.to_lowercase());
    let now = Utc::now().to_rfc3339();

    let profile = json!({
        "id": caller_uid,
        "uid": caller_uid,
        "supplierId": supplier_id,
        "role": "supplier",
        "status": "pending",
        "name": company_name,
        "displayName": company_name,
        "companyName": company_name,
        "phone": phone,
        "gstNumber": gst_number,
        "gstin": gst_number,
        "email": email,
        "vehicleCount": vehicle_count,
        "regionServed": region_served,
        "productCategories": product_categories,
        "selectedPlanId": selected_plan_id,
        "kycStatus": "pending",
        "updatedAt": now,
    });

    let conn = state.pool.get().map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } })),
        )
    })?;
    conn.execute(
        "INSERT INTO user_profiles (user_id, phone_number, display_name, role, status, kyc_status, setup_incomplete, created_at, updated_at)
         VALUES (?1, ?2, ?3, 'supplier', 'pending', 'pending', 0, datetime('now'), datetime('now'))
         ON CONFLICT(user_id) DO UPDATE SET
           phone_number = excluded.phone_number,
           display_name = excluded.display_name,
           role = 'supplier',
           status = 'pending',
           kyc_status = 'pending',
           setup_incomplete = 0,
           updated_at = datetime('now')",
        rusqlite::params![caller_uid, phone, company_name],
    )
    .map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } })),
        )
    })?;

    let _ = insert_outbox_event(
        &conn,
        &OutboxEvent {
            id: Uuid::new_v4().to_string(),
            service: state.service_name.clone(),
            aggregate_type: "UserProfile".to_string(),
            aggregate_id: caller_uid.clone(),
            operation: "UPSERT".to_string(),
            payload: profile.clone(),
            firestore_collection: "UserProfiles".to_string(),
            created_at: Utc::now(),
            synced_at: None,
        },
    );
    drop(conn);

    // Synchronously update Firestore UserProfiles & Firebase Auth custom claims
    // so immediate token refresh / bootstrap sees role: "supplier" & status: "pending".
    let patch_path = format!("/v1/bridge/identity/users/{}", caller_uid);
    let _ = bridge_request(&state, reqwest::Method::PATCH, &patch_path, Some(profile.clone())).await;
    let _ = state.outbox_worker.flush_batch().await;

    Ok((StatusCode::CREATED, Json(json!({ "success": true, "profile": profile }))))
}

async fn handle_otp_check(
    State(state): State<AppState>,
    Json(payload): Json<serde_json::Value>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let raw_phone = payload
        .get("phone")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .unwrap_or("");
    let phone = normalize_phone(raw_phone);
    if phone.is_empty() {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": { "code": "INVALID_ARGUMENT", "message": "Phone number is required." } })),
        ));
    }
    let now = Utc::now().timestamp();
    let conn = state.pool.get().map_err(|e| {
        (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } })))
    })?;
    let row: Option<(i64, i64, i64)> = conn
        .query_row(
            "SELECT failed_attempts, locked, last_sent_at FROM otp_throttle WHERE phone = ?1",
            rusqlite::params![phone],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .ok();
    if let Some((_attempts, locked, last_sent_at)) = row {
        if locked != 0 {
            return Ok((
                StatusCode::OK,
                Json(json!({
                    "allowed": false,
                    "locked": true,
                    "cooldownRemainingSec": 0,
                    "reason": "OTP_LOCKED_SUPPORT_REQUIRED"
                })),
            ));
        }
        let elapsed = now - last_sent_at;
        if last_sent_at > 0 && elapsed < 60 {
            return Ok((
                StatusCode::OK,
                Json(json!({
                    "allowed": false,
                    "locked": false,
                    "cooldownRemainingSec": 60 - elapsed,
                    "reason": "OTP_COOLDOWN"
                })),
            ));
        }
    }
    let _ = conn.execute(
        "INSERT INTO otp_throttle (phone, failed_attempts, locked, last_sent_at, updated_at)
         VALUES (?1, 0, 0, ?2, datetime('now'))
         ON CONFLICT(phone) DO UPDATE SET last_sent_at = excluded.last_sent_at, updated_at = datetime('now')",
        rusqlite::params![phone, now],
    );
    Ok((
        StatusCode::OK,
        Json(json!({ "allowed": true, "locked": false, "cooldownRemainingSec": 0 })),
    ))
}

async fn handle_otp_attempt(
    State(state): State<AppState>,
    Json(payload): Json<serde_json::Value>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let raw_phone = payload
        .get("phone")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .unwrap_or("");
    let phone = normalize_phone(raw_phone);
    if phone.is_empty() {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": { "code": "INVALID_ARGUMENT", "message": "Phone number is required." } })),
        ));
    }
    let is_success = payload.get("success").and_then(|v| v.as_bool()) == Some(true)
        || payload
            .get("outcome")
            .and_then(|v| v.as_str())
            .map(|s| s.eq_ignore_ascii_case("success"))
            .unwrap_or(false);
    let conn = state.pool.get().map_err(|e| {
        (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } })))
    })?;
    let existing: Option<(i64, i64, i64)> = conn
        .query_row(
            "SELECT failed_attempts, locked, last_sent_at FROM otp_throttle WHERE phone = ?1",
            rusqlite::params![phone],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .ok();
    let (current_attempts, current_locked, current_last_sent) = existing.unwrap_or((0, 0, 0));
    if is_success {
        if current_locked != 0 {
            return Ok((
                StatusCode::OK,
                Json(json!({ "failedAttempts": current_attempts, "locked": true })),
            ));
        }
        let _ = conn.execute(
            "UPDATE otp_throttle SET failed_attempts = 0, updated_at = datetime('now') WHERE phone = ?1",
            rusqlite::params![phone],
        );
        return Ok((
            StatusCode::OK,
            Json(json!({ "failedAttempts": 0, "locked": false })),
        ));
    }
    let next_attempts = current_attempts + 1;
    let locked = current_locked != 0 || next_attempts >= 3;
    let insert_last_sent = if current_last_sent > 0 { current_last_sent } else { Utc::now().timestamp() };
    let _ = conn.execute(
        "INSERT INTO otp_throttle (phone, failed_attempts, locked, last_sent_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, datetime('now'))
         ON CONFLICT(phone) DO UPDATE SET failed_attempts = excluded.failed_attempts, locked = excluded.locked, updated_at = datetime('now')",
        rusqlite::params![phone, next_attempts, if locked { 1 } else { 0 }, insert_last_sent],
    );
    Ok((
        StatusCode::OK,
        Json(json!({ "failedAttempts": next_attempts, "locked": locked })),
    ))
}

async fn handle_buyer_onboarding(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(payload): Json<serde_json::Value>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let (uid, caller_role) = require_caller(&headers)?;
    if matches!(caller_role.as_str(), "support" | "supplier" | "merchant" | "vehicle") {
        return Err((
            StatusCode::FORBIDDEN,
            Json(json!({ "error": { "code": "PERMISSION_DENIED", "message": "Buyer onboarding is only allowed for buyer accounts." } })),
        ));
    }
    let name = payload
        .get("name")
        .or_else(|| payload.get("displayName"))
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| {
            (StatusCode::BAD_REQUEST, Json(json!({ "error": { "code": "INVALID_ARGUMENT", "message": "Buyer name is required." } })))
        })?;
    let village_id = payload
        .get("villageId")
        .or_else(|| payload.get("village_id"))
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| {
            (StatusCode::BAD_REQUEST, Json(json!({ "error": { "code": "INVALID_ARGUMENT", "message": "villageId is required." } })))
        })?;
    let now = Utc::now().to_rfc3339();
    let user_doc = json!({
        "id": uid,
        "user_id": uid,
        "role": "buyer",
        "status": "approved",
        "display_name": name,
        "name": name,
        "village_id": village_id,
        "villageId": village_id,
        "setup_incomplete": false,
        "updated_at": now,
    });
    if let Ok(conn) = state.pool.get() {
        let _ = conn.execute(
            "INSERT INTO user_profiles (user_id, display_name, role, status, official_client, village_id, setup_incomplete, created_at, updated_at)
             VALUES (?1, ?2, 'buyer', 'approved', 'pwa', ?3, 0, datetime('now'), datetime('now'))
             ON CONFLICT(user_id) DO UPDATE SET display_name = excluded.display_name, role = 'buyer', status = 'approved', village_id = excluded.village_id, setup_incomplete = 0, updated_at = datetime('now')",
            rusqlite::params![uid, name, village_id],
        );
        let _ = insert_outbox_event(
            &conn,
            &OutboxEvent {
                id: Uuid::new_v4().to_string(),
                service: state.service_name.clone(),
                aggregate_type: "UserProfile".to_string(),
                aggregate_id: uid.clone(),
                operation: "UPSERT".to_string(),
                payload: user_doc.clone(),
                firestore_collection: "UserProfiles".to_string(),
                created_at: Utc::now(),
                synced_at: None,
            },
        );
    }
    let patch_path = format!("/v1/bridge/identity/users/{}", uid);
    let _ = bridge_request(&state, reqwest::Method::PATCH, &patch_path, Some(user_doc.clone())).await;
    let _ = state.outbox_worker.flush_batch().await;
    Ok((StatusCode::OK, Json(json!({ "success": true, "user": user_doc }))))
}

async fn handle_create_supplier(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(payload): Json<serde_json::Value>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let session = require_support_headers(&headers)?;
    if payload.get("password").or_else(|| payload.get("rawPassword")).is_some() {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": { "code": "INVALID_ARGUMENT", "message": "Raw passwords cannot be set; suppliers sign in via OTP or invite." } })),
        ));
    }
    let name = payload
        .get("name")
        .or_else(|| payload.get("companyName"))
        .or_else(|| payload.get("displayName"))
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| {
            (StatusCode::BAD_REQUEST, Json(json!({ "error": { "code": "INVALID_ARGUMENT", "message": "Supplier name is required." } })))
        })?;
    let phone = payload
        .get("phone")
        .or_else(|| payload.get("phoneNumber"))
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| {
            (StatusCode::BAD_REQUEST, Json(json!({ "error": { "code": "INVALID_ARGUMENT", "message": "Supplier phone number is required." } })))
        })?;
    let initial_status = payload
        .get("status")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("approved");
    if !matches!(initial_status, "approved" | "pending") {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": { "code": "INVALID_ARGUMENT", "message": "Initial status must be 'approved' or 'pending'." } })),
        ));
    }
    let norm_phone = normalize_phone(phone);
    let digits: String = norm_phone.chars().filter(|c| c.is_ascii_digit()).collect();
    let user_id = format!("usr_supplier_{}", if digits.is_empty() { Uuid::new_v4().simple().to_string() } else { digits });
    let supplier_id = format!("sup_{}", Uuid::new_v4().simple().to_string().chars().take(8).collect::<String>());
    let now = Utc::now().to_rfc3339();
    let mut doc = json!({
        "id": user_id,
        "user_id": user_id,
        "supplierId": supplier_id,
        "supplier_id": supplier_id,
        "role": "supplier",
        "status": initial_status,
        "authProvisioning": "otp_or_invite",
        "display_name": name,
        "name": name,
        "companyName": name,
        "phone_number": norm_phone,
        "phone": norm_phone,
        "phone_masked": mask_phone(&norm_phone),
        "created_at": now,
        "updated_at": now,
    });
    for (src, dst) in [("gstin", "gstin"), ("gstNumber", "gstin"), ("villageId", "village_id"), ("regionServed", "region_served")] {
        if let Some(v) = payload.get(src).filter(|x| !x.is_null()) {
            doc[src] = v.clone();
            doc[dst] = v.clone();
        }
    }
    let (status, data) = bridge_request(&state, reqwest::Method::POST, "/v1/bridge/firestore/UserProfiles", Some(doc)).await?;
    if !status.is_success() {
        return Err((status, Json(data)));
    }
    let created = data.get("item").cloned().unwrap_or(data);
    cache_user_in_sqlite(&state, &created);
    record_support_audit_outbox(
        &state,
        &session,
        "CREATE_SUPPLIER",
        &user_id,
        json!({}),
        created.clone(),
        "Support passwordless supplier creation",
    );
    let _ = state.outbox_worker.flush_batch().await;
    Ok((
        StatusCode::CREATED,
        Json(json!({ "success": true, "userId": user_id, "supplierId": supplier_id, "supplier": normalize_partner(&created), "status": initial_status })),
    ))
}

async fn handle_unlock_user_otp(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(target_uid): Path<String>,
    Json(payload): Json<serde_json::Value>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let session = require_support_headers(&headers)?;
    let reason = payload.get("reason").and_then(|v| v.as_str()).map(str::trim).unwrap_or("");
    if reason.is_empty() {
        return Err((
            StatusCode::UNPROCESSABLE_ENTITY,
            Json(json!({ "error": { "code": "REASON_REQUIRED", "message": "An audit reason is required to unlock OTP." } })),
        ));
    }
    let mut raw_phone = payload
        .get("phone")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(String::from);
    if raw_phone.is_none() {
        let get_path = format!("/v1/bridge/identity/users/{}", target_uid);
        if let Ok((st, data)) = bridge_request(&state, reqwest::Method::GET, &get_path, None).await {
            if st.is_success() {
                raw_phone = data
                    .get("user")
                    .and_then(|u| u.get("phone_number").or_else(|| u.get("phone")))
                    .and_then(|v| v.as_str())
                    .map(String::from);
            }
        }
    }
    let conn = state.pool.get().map_err(|e| {
        (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } })))
    })?;
    if raw_phone.is_none() {
        raw_phone = conn
            .query_row(
                "SELECT phone_number FROM user_profiles WHERE user_id = ?1",
                rusqlite::params![target_uid],
                |r| r.get::<_, Option<String>>(0),
            )
            .ok()
            .flatten();
    }
    if let Some(ref rp) = raw_phone {
        let norm = normalize_phone(rp);
        if !norm.is_empty() {
            let _ = conn.execute(
                "INSERT INTO otp_throttle (phone, failed_attempts, locked, last_sent_at, updated_at)
                 VALUES (?1, 0, 0, 0, datetime('now'))
                 ON CONFLICT(phone) DO UPDATE SET failed_attempts = 0, locked = 0, updated_at = datetime('now')",
                rusqlite::params![norm],
            );
        }
    }
    drop(conn);
    let patch_path = format!("/v1/bridge/identity/users/{}", target_uid);
    let _ = bridge_request(
        &state,
        reqwest::Method::PATCH,
        &patch_path,
        Some(json!({ "otpLocked": false, "otpFailedAttempts": 0 })),
    )
    .await;
    record_support_audit_outbox(
        &state,
        &session,
        "UNLOCK_OTP",
        &target_uid,
        json!({ "otpLocked": true }),
        json!({ "otpLocked": false, "otpFailedAttempts": 0 }),
        reason,
    );
    let _ = state.outbox_worker.flush_batch().await;
    Ok((StatusCode::OK, Json(json!({ "success": true, "userId": target_uid, "unlocked": true }))))
}

async fn handle_delete_account(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let (uid, caller_role) = require_caller(&headers)?;
    if caller_role != "buyer" {
        return Err((
            StatusCode::FORBIDDEN,
            Json(json!({ "error": { "code": "PERMISSION_DENIED", "message": "Only buyer accounts can self-deactivate." } })),
        ));
    }
    let get_path = format!("/v1/bridge/identity/users/{}", uid);
    if let Ok((st, data)) = bridge_request(&state, reqwest::Method::GET, &get_path, None).await {
        if st.is_success() {
            let stored_role = data
                .get("user")
                .and_then(|u| u.get("role"))
                .and_then(|v| v.as_str())
                .unwrap_or("buyer");
            if stored_role != "buyer" {
                return Err((
                    StatusCode::FORBIDDEN,
                    Json(json!({ "error": { "code": "PERMISSION_DENIED", "message": "Only buyer accounts can self-deactivate." } })),
                ));
            }
        }
    }
    let now = Utc::now().to_rfc3339();
    let scrubbed = json!({
        "status": "deactivated",
        "display_name": "Deactivated User",
        "name": "Deactivated User",
        "phone_number": "",
        "phone": "",
        "phone_masked": "",
        "email": "",
        "village_id": "",
        "villageId": "",
        "deactivatedAt": now,
        "updated_at": now,
    });
    if let Ok(conn) = state.pool.get() {
        let _ = conn.execute(
            "UPDATE user_profiles SET status = 'deactivated', display_name = 'Deactivated User', phone_number = NULL, village_id = NULL, updated_at = datetime('now') WHERE user_id = ?1",
            rusqlite::params![uid],
        );
        let _ = insert_outbox_event(
            &conn,
            &OutboxEvent {
                id: Uuid::new_v4().to_string(),
                service: state.service_name.clone(),
                aggregate_type: "UserProfile".to_string(),
                aggregate_id: uid.clone(),
                operation: "UPDATE".to_string(),
                payload: scrubbed.clone(),
                firestore_collection: "UserProfiles".to_string(),
                created_at: Utc::now(),
                synced_at: None,
            },
        );
    }
    let _ = bridge_request(&state, reqwest::Method::PATCH, &get_path, Some(scrubbed)).await;
    let _ = state.outbox_worker.flush_batch().await;
    Ok((StatusCode::OK, Json(json!({ "success": true, "userId": uid, "status": "deactivated" }))))
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    tracing_subscriber::fmt::init();
    dotenvy::dotenv().ok();

    let service_name = "identity-service".to_string();
    let port: u16 = std::env::var("PORT")
        .unwrap_or_else(|_| "4001".to_string())
        .parse()
        .unwrap_or(4001);

    let db_path = std::env::var("DATABASE_PATH").unwrap_or_else(|_| "/data/identity.db".to_string());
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
            "CREATE TABLE IF NOT EXISTS user_profiles (
               user_id TEXT PRIMARY KEY,
               phone_number TEXT,
               display_name TEXT,
               role TEXT NOT NULL DEFAULT 'buyer',
               status TEXT NOT NULL DEFAULT 'active',
               official_client TEXT NOT NULL DEFAULT 'pwa',
               village_id TEXT,
               kyc_status TEXT NOT NULL DEFAULT 'pending',
               setup_incomplete BOOLEAN NOT NULL DEFAULT 1,
               created_at TEXT NOT NULL DEFAULT (datetime('now')),
               updated_at TEXT NOT NULL DEFAULT (datetime('now'))
             );
             CREATE TABLE IF NOT EXISTS otp_throttle (
               phone TEXT PRIMARY KEY,
               failed_attempts INTEGER NOT NULL DEFAULT 0,
               locked INTEGER NOT NULL DEFAULT 0,
               last_sent_at INTEGER NOT NULL DEFAULT 0,
               updated_at TEXT NOT NULL DEFAULT (datetime('now'))
             );",
        )?;
    }

    let outbox_worker = Arc::new(OutboxWorker::new(
        pool.clone(),
        bridge_url.clone(),
        sync_interval_ms,
        50,
    ));

    outbox_worker.clone().start();

    let http_client = reqwest::Client::builder()
        .timeout(Duration::from_secs(10))
        .build()?;

    let state = AppState {
        pool,
        outbox_worker,
        service_name: service_name.clone(),
        bridge_url,
        http_client,
    };

    let startup_state = state.clone();
    tokio::spawn(async move {
        for attempt in 0..3 {
            if reconcile_users_from_firestore(&startup_state).await.is_ok() { break; }
            if attempt < 2 { tokio::time::sleep(Duration::from_secs(2)).await; }
        }
    });

    let app = Router::new()
        .route("/health", get(handle_health))
        .route("/sync/status", get(handle_sync_status))
        .route("/sync/trigger", post(handle_sync_trigger))
        .route("/internal/sync-inbound", post(handle_inbound_sync))
        .route("/internal/reconcile", post(handle_reconcile))
        .route("/v1/auth/bootstrap", post(handle_bootstrap))
        .route("/v1/auth/onboarding/buyer", post(handle_buyer_onboarding))
        .route("/v1/auth/account", axum::routing::delete(handle_delete_account))
        .route("/v1/auth/otp/check", post(handle_otp_check))
        .route("/v1/auth/otp/attempt", post(handle_otp_attempt))
        .route("/auth/bootstrap", post(handle_bootstrap))
        .route("/bootstrap", post(handle_bootstrap))
        .route("/v1/users/me", get(handle_get_me))
        .route("/users/me", get(handle_get_me))
        .route("/v1/users", get(handle_list_users).post(handle_create_user))
        .route("/v1/users/role-requests", get(handle_list_role_requests))
        .route("/v1/users/:uid", get(handle_get_user).patch(handle_update_user))
        .route("/v1/users/:uid/suspend", post(handle_suspend_user))
        .route("/v1/users/:uid/restore", post(handle_restore_user))
        .route("/v1/users/:uid/approve", post(handle_approve_user))
        .route("/v1/users/:uid/reject", post(handle_reject_user))
        .route("/v1/users/:uid/suspension", post(handle_suspend_user).delete(handle_restore_user))
        .route("/v1/support/users/:uid/unlock-otp", post(handle_unlock_user_otp))
        .route("/v1/suppliers", get(handle_list_suppliers).post(handle_create_supplier))
        .route("/v1/suppliers/signup", post(handle_supplier_signup))
        .route(
            "/v1/suppliers/:supplier_id/delegated-access",
            get(handle_get_delegated_access)
                .post(handle_grant_delegated_access)
                .delete(handle_revoke_delegated_access),
        )
        .route(
            "/v1/suppliers/:supplier_id/partners",
            get(handle_list_supplier_partners).post(handle_create_supplier_partner),
        )
        .route(
            "/v1/suppliers/:supplier_id/partners/:partner_id",
            patch(handle_update_supplier_partner),
        )
        .route("/v1/shops", get(handle_list_shops).post(handle_create_shop))
        .route("/v1/shops/:shop_id", patch(handle_update_shop))
        .route("/v1/shops/:shop_id/deactivate", post(handle_deactivate_shop))
        .route("/v1/vehicles", get(handle_list_vehicles).post(handle_create_vehicle))
        .route("/v1/vehicles/:vehicle_id", patch(handle_update_vehicle))
        .route("/v1/vehicles/:vehicle_id/deactivate", post(handle_deactivate_vehicle))
        .route(
            "/v1/suppliers/:supplier_id/company-profile",
            get(handle_get_supplier_company_profile).put(handle_upsert_supplier_company_profile),
        )
        .route("/v1/notifications/:notification_id/read", patch(handle_mark_notification_read))
        .route("/v1/merchant/calendar", get(handle_get_merchant_calendar).put(handle_put_merchant_calendar))
        .layer(CorsLayer::permissive())
        .with_state(state);

    let addr = SocketAddr::from(([0, 0, 0, 0], port));
    info!(service = %service_name, port = port, "Starting Rust Axum microservice");

    let listener = tokio::net::TcpListener::bind(addr).await?;
    axum::serve(listener, app).await?;

    Ok(())
}
