use axum::{
    extract::{Path, Query, State},
    http::{HeaderMap, StatusCode},
    response::IntoResponse,
    routing::{get, patch, post},
    Json, Router,
};
use chrono::Utc;
use logikchain_common::{
    ensure_outbox_schema, init_sqlite_pool, insert_outbox_event, DbPool, OutboxEvent, OutboxWorker,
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
    let village_id = user.get("village_id").and_then(|v| v.as_str()).unwrap_or("vil_ongole_01");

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

    let (status, data) = bridge_request(&state, reqwest::Method::GET, &path, None).await?;
    if !status.is_success() {
        return Err((status, Json(data)));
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

    if caller_role != "support"
        && payload
            .as_object()
            .map(|m| m.contains_key("supplierId") || m.contains_key("supplier_id"))
            .unwrap_or(false)
    {
        return Err((
            StatusCode::FORBIDDEN,
            Json(json!({
                "error": {
                    "code": "PERMISSION_DENIED",
                    "message": "Only support operations can assign or change an associated supplier."
                }
            })),
        ));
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
    Ok((StatusCode::OK, Json(data)))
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
    let (_caller_uid, caller_role) = require_caller(&headers)?;
    if caller_role != "support" && caller_role != "supplier" {
        return Err((
            StatusCode::FORBIDDEN,
            Json(json!({
                "error": {
                    "code": "PERMISSION_DENIED",
                    "message": "Only supplier or support accounts can view supplier partners."
                }
            })),
        ));
    }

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
    let (_caller_uid, caller_role) = require_caller(&headers)?;
    if caller_role != "support" && caller_role != "supplier" {
        return Err((
            StatusCode::FORBIDDEN,
            Json(json!({
                "error": {
                    "code": "PERMISSION_DENIED",
                    "message": "Only supplier or support accounts can add supplier partners."
                }
            })),
        ));
    }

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

    let mut doc = json!({
        "id": doc_id,
        "user_id": doc_id,
        "role": role,
        "status": "approved",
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
        "timestamp": Utc::now().to_rfc3339()
    }))
}

async fn handle_sync_status(State(state): State<AppState>) -> impl IntoResponse {
    let pending: i64 = match state.pool.get() {
        Ok(conn) => conn
            .query_row(
                "SELECT COUNT(*) FROM outbox_events WHERE synced_at IS NULL",
                [],
                |r| r.get(0),
            )
            .unwrap_or(0),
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

    let app = Router::new()
        .route("/health", get(handle_health))
        .route("/sync/status", get(handle_sync_status))
        .route("/sync/trigger", post(handle_sync_trigger))
        .route("/internal/sync-inbound", post(handle_inbound_sync))
        .route("/v1/auth/bootstrap", post(handle_bootstrap))
        .route("/auth/bootstrap", post(handle_bootstrap))
        .route("/bootstrap", post(handle_bootstrap))
        .route("/v1/users/me", get(handle_get_me))
        .route("/users/me", get(handle_get_me))
        .route("/v1/users", get(handle_list_users))
        .route("/v1/users/:uid", get(handle_get_user))
        .route("/v1/users/:uid", patch(handle_update_user))
        .route("/v1/suppliers", get(handle_list_suppliers))
        .route(
            "/v1/suppliers/:supplier_id/partners",
            get(handle_list_supplier_partners).post(handle_create_supplier_partner),
        )
        .route(
            "/v1/suppliers/:supplier_id/partners/:partner_id",
            patch(handle_update_supplier_partner),
        )
        .layer(CorsLayer::permissive())
        .with_state(state);

    let addr = SocketAddr::from(([0, 0, 0, 0], port));
    info!(service = %service_name, port = port, "Starting Rust Axum microservice");

    let listener = tokio::net::TcpListener::bind(addr).await?;
    axum::serve(listener, app).await?;

    Ok(())
}
