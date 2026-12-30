use axum::{
    extract::{Path, State},
    http::{HeaderMap, StatusCode},
    response::IntoResponse,
    routing::{get, patch, post},
    Json, Router,
};
use chrono::{Duration, Utc};
use logikchain_common::{
    auth::require_support_session, firestore_direct_sync_status_json, trigger_response_json,
    BridgeClient, InboundSyncPayload,
};
use serde_json::{json, Value};
use std::net::SocketAddr;
use tower_http::cors::CorsLayer;
use tracing::info;
use uuid::Uuid;

#[derive(Clone)]
struct AppState {
    bridge: BridgeClient,
    service_name: String,
}

#[derive(Clone)]
struct Caller {
    uid: String,
    role: String,
}

fn header_str<'a>(headers: &'a HeaderMap, key: &str) -> Option<&'a str> {
    headers.get(key).and_then(|v| v.to_str().ok()).map(str::trim).filter(|s| !s.is_empty())
}

fn require_caller(headers: &HeaderMap) -> Result<Caller, (StatusCode, Json<Value>)> {
    let uid = header_str(headers, "x-user-uid").ok_or_else(|| {
        (
            StatusCode::UNAUTHORIZED,
            Json(json!({ "error": { "code": "UNAUTHENTICATED", "message": "Missing authenticated caller identity." } })),
        )
    })?;
    let role = header_str(headers, "x-user-role").unwrap_or("buyer");
    Ok(Caller {
        uid: uid.to_string(),
        role: role.to_string(),
    })
}

fn require_support(headers: &HeaderMap) -> Result<Caller, (StatusCode, Json<Value>)> {
    let session = require_support_session(
        header_str(headers, "x-user-uid"),
        header_str(headers, "x-user-role"),
        header_str(headers, "x-user-status"),
        header_str(headers, "x-correlation-id"),
    )
    .map_err(|e| {
        let status = StatusCode::from_u16(e.status_code).unwrap_or(StatusCode::FORBIDDEN);
        (status, Json(json!({ "error": { "code": e.code, "message": e.message } })))
    })?;
    Ok(Caller {
        uid: session.uid,
        role: session.role,
    })
}

async fn handle_health(State(state): State<AppState>) -> impl IntoResponse {
    Json(json!({
        "status": "ok",
        "service": state.service_name,
        "runtime": "rust-axum",
        "role": "Multi-Channel Notifications, Channel Controls & Mass Campaigns (008-notifications)",
        "persistence": {
            "engine": "cloud-firestore-via-bridge",
            "interimSqlite": false,
            "collections": [
                "NotificationPreferences",
                "NotificationChannelConfig",
                "NotificationRecords",
                "NotificationCampaigns"
            ]
        },
        "database": {
            "engine": "cloud-firestore",
            "name": "firebase-bridge",
            "status": "connected"
        },
        "sync": firestore_direct_sync_status_json(),
        "timestamp": Utc::now().to_rfc3339()
    }))
}

async fn handle_sync_status(State(state): State<AppState>) -> impl IntoResponse {
    let mut payload = firestore_direct_sync_status_json();
    if let Some(obj) = payload.as_object_mut() {
        obj.insert("service".to_string(), json!(state.service_name));
        obj.insert("mode".to_string(), json!("firestore-direct"));
        obj.insert("timestamp".to_string(), json!(Utc::now().to_rfc3339()));
    }
    Json(payload)
}

async fn handle_sync_trigger() -> impl IntoResponse {
    (StatusCode::OK, Json(trigger_response_json(0)))
}

async fn handle_inbound_sync(Json(payload): Json<InboundSyncPayload>) -> impl IntoResponse {
    (StatusCode::OK, Json(json!({ "acknowledged": true, "mode": "firestore-direct", "id": payload.id, "collection": payload.collection })))
}

async fn handle_reconcile(State(state): State<AppState>) -> impl IntoResponse {
    (
        StatusCode::OK,
        Json(json!({
            "reconciled": true,
            "mode": "firestore-direct",
            "service": state.service_name,
            "remoteCount": 0,
            "upserted": 0,
            "deleted": 0,
            "timestamp": Utc::now().to_rfc3339(),
        })),
    )
}

async fn handle_list_conversations() -> impl IntoResponse {
    Json(json!({
        "success": true,
        "conversations": []
    }))
}

// --- User Notification Center (last 30 days, Cloud Firestore) ---

async fn handle_list_notifications(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<impl IntoResponse, (StatusCode, Json<Value>)> {
    let caller = require_caller(&headers)?;
    let cutoff = (Utc::now() - Duration::days(30)).to_rfc3339();
    let docs = state
        .bridge
        .list_collection("NotificationRecords", None)
        .await
        .unwrap_or_default();

    let notifications: Vec<Value> = docs
        .into_iter()
        .filter(|d| {
            let recipient_ok = d.get("recipientId").and_then(|v| v.as_str()) == Some(caller.uid.as_str());
            let created_ok = d
                .get("createdAt")
                .and_then(|v| v.as_str())
                .map(|c| c >= cutoff.as_str())
                .unwrap_or(true);
            // Hard dispute privacy guard (004/008): never expose merchant delivery disputes to drivers
            let is_dispute = d.get("category").and_then(|v| v.as_str()) == Some("dispute")
                || d.get("sourceType").and_then(|v| v.as_str()) == Some("merchant.delivery_dispute");
            let role_ok = !(caller.role == "vehicle" && is_dispute);
            recipient_ok && created_ok && role_ok
        })
        .collect();

    let unread_count = notifications
        .iter()
        .filter(|d| d.get("clickedAt").is_none() && d.get("status").and_then(|v| v.as_str()) != Some("clicked"))
        .count();

    Ok(Json(json!({
        "notifications": notifications,
        "unreadCount": unread_count
    })))
}

async fn handle_mark_viewed(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<String>,
) -> Result<impl IntoResponse, (StatusCode, Json<Value>)> {
    let caller = require_caller(&headers)?;
    if let Ok(Some(doc)) = state.bridge.get_doc("NotificationRecords", &id).await {
        if doc.get("recipientId").and_then(|v| v.as_str()) == Some(caller.uid.as_str())
            && doc.get("viewedAt").is_none()
        {
            let now = Utc::now().to_rfc3339();
            let _ = state
                .bridge
                .patch_doc(
                    "NotificationRecords",
                    &id,
                    json!({ "viewedAt": now, "status": "viewed" }),
                )
                .await;
        }
    }
    Ok(Json(json!({ "success": true })))
}

async fn handle_mark_clicked(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<String>,
) -> Result<impl IntoResponse, (StatusCode, Json<Value>)> {
    let caller = require_caller(&headers)?;
    if let Ok(Some(doc)) = state.bridge.get_doc("NotificationRecords", &id).await {
        if doc.get("recipientId").and_then(|v| v.as_str()) == Some(caller.uid.as_str()) {
            let now = Utc::now().to_rfc3339();
            let updates = if doc.get("viewedAt").is_none() {
                json!({ "viewedAt": now, "clickedAt": now, "status": "clicked" })
            } else {
                json!({ "clickedAt": now, "status": "clicked" })
            };
            let _ = state.bridge.patch_doc("NotificationRecords", &id, updates).await;
        }
    }
    Ok(Json(json!({ "success": true })))
}

async fn handle_read_all(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<impl IntoResponse, (StatusCode, Json<Value>)> {
    let caller = require_caller(&headers)?;
    let docs = state
        .bridge
        .list_collection("NotificationRecords", None)
        .await
        .unwrap_or_default();
    let now = Utc::now().to_rfc3339();
    for doc in docs {
        if doc.get("recipientId").and_then(|v| v.as_str()) == Some(caller.uid.as_str())
            && doc.get("clickedAt").is_none()
        {
            if let Some(id) = doc
                .get("notificationId")
                .or_else(|| doc.get("id"))
                .and_then(|v| v.as_str())
            {
                let _ = state
                    .bridge
                    .patch_doc(
                        "NotificationRecords",
                        id,
                        json!({ "clickedAt": now, "status": "clicked" }),
                    )
                    .await;
            }
        }
    }
    Ok(Json(json!({ "success": true })))
}

// --- User Preferences (Cloud Firestore) ---

async fn handle_get_preferences(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<impl IntoResponse, (StatusCode, Json<Value>)> {
    let caller = require_caller(&headers)?;
    let prefs = state
        .bridge
        .get_doc("NotificationPreferences", &caller.uid)
        .await
        .ok()
        .flatten()
        .unwrap_or_else(|| {
            json!({
                "id": caller.uid,
                "userId": caller.uid,
                "push": true,
                "sms": true,
                "whatsapp": true,
                "locale": "en"
            })
        });
    Ok(Json(json!({ "preferences": prefs })))
}

async fn handle_update_preferences(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> Result<impl IntoResponse, (StatusCode, Json<Value>)> {
    let caller = require_caller(&headers)?;
    let prefs = json!({
        "id": caller.uid,
        "userId": caller.uid,
        "push": body.get("push").and_then(|v| v.as_bool()).unwrap_or(true),
        "sms": body.get("sms").and_then(|v| v.as_bool()).unwrap_or(true),
        "whatsapp": body.get("whatsapp").and_then(|v| v.as_bool()).unwrap_or(true),
        "locale": body.get("locale").and_then(|v| v.as_str()).unwrap_or("en"),
        "updatedAt": Utc::now().to_rfc3339()
    });
    let _ = state
        .bridge
        .upsert_doc("NotificationPreferences", prefs.clone())
        .await;
    Ok(Json(json!({ "success": true, "preferences": prefs })))
}

// --- Support Global Channel Controls (Online-Only, Cloud Firestore) ---

async fn handle_list_channels(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<impl IntoResponse, (StatusCode, Json<Value>)> {
    let _ = require_support(&headers)?;
    let docs = state
        .bridge
        .list_collection("NotificationChannelConfig", None)
        .await
        .unwrap_or_default();
    let channels = if docs.is_empty() {
        vec![
            json!({ "channelId": "inApp", "enabled": true, "isTransactionalCapable": true }),
            json!({ "channelId": "webPush", "enabled": true, "isTransactionalCapable": false }),
            json!({ "channelId": "sms", "enabled": true, "isTransactionalCapable": true }),
            json!({ "channelId": "whatsapp", "enabled": true, "isTransactionalCapable": true }),
        ]
    } else {
        docs
    };
    Ok(Json(json!({ "channels": channels })))
}

async fn handle_toggle_channel(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(channel_id): Path<String>,
    Json(body): Json<Value>,
) -> Result<impl IntoResponse, (StatusCode, Json<Value>)> {
    let caller = require_support(&headers)?;
    let reason = body
        .get("reason")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_string();
    if reason.is_empty() {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": { "code": "REASON_REQUIRED", "message": "Audit reason is mandatory." } })),
        ));
    }
    let enabled = body.get("enabled").and_then(|v| v.as_bool()).unwrap_or(true);
    let now = Utc::now().to_rfc3339();
    let is_tx = matches!(channel_id.as_str(), "sms" | "whatsapp" | "inApp");
    let cfg = json!({
        "id": channel_id,
        "channelId": channel_id,
        "enabled": enabled,
        "isTransactionalCapable": is_tx,
        "updatedBy": caller.uid,
        "updatedAt": now,
        "reason": reason
    });
    let _ = state
        .bridge
        .upsert_doc("NotificationChannelConfig", cfg.clone())
        .await;

    let audit_id = format!("aud_{}", Uuid::new_v4().simple());
    let _ = state
        .bridge
        .upsert_doc(
            "AuditLogEntries",
            json!({
                "id": audit_id,
                "actorUid": caller.uid,
                "action": "TOGGLE_NOTIFICATION_CHANNEL",
                "targetId": channel_id,
                "enabled": enabled,
                "reason": reason,
                "createdAt": now
            }),
        )
        .await;

    // Auto-pause scheduled campaigns using this channel when turned OFF (clarification Q2)
    let mut paused_count = 0usize;
    if !enabled {
        let campaigns = state
            .bridge
            .list_collection("NotificationCampaigns", None)
            .await
            .unwrap_or_default();
        for c in campaigns {
            let is_scheduled = c.get("status").and_then(|v| v.as_str()) == Some("scheduled");
            let uses_channel = c
                .get("channels")
                .and_then(|v| v.as_array())
                .map(|arr| arr.iter().any(|x| x.as_str() == Some(channel_id.as_str())))
                .unwrap_or(false);
            if is_scheduled && uses_channel {
                if let Some(cid) = c
                    .get("campaignId")
                    .or_else(|| c.get("id"))
                    .and_then(|v| v.as_str())
                {
                    let _ = state
                        .bridge
                        .patch_doc(
                            "NotificationCampaigns",
                            cid,
                            json!({
                                "status": "paused",
                                "pausedReason": format!("Channel '{}' was disabled globally: {}", channel_id, reason)
                            }),
                        )
                        .await;
                    paused_count += 1;
                }
            }
        }
    }

    Ok(Json(json!({
        "success": true,
        "channel": cfg,
        "pausedCampaigns": paused_count
    })))
}

// --- Support Mass Campaigns (Direct Send/Schedule, Indefinite Aggregates) ---

async fn handle_preview_campaign(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> Result<impl IntoResponse, (StatusCode, Json<Value>)> {
    let _ = require_support(&headers)?;
    let profiles = state
        .bridge
        .list_collection("UserProfiles", None)
        .await
        .unwrap_or_default();
    let filters = body.get("filters").cloned().unwrap_or_else(|| json!({}));
    let role_filter = filters
        .get("roles")
        .and_then(|v| v.as_array())
        .map(|a| a.iter().filter_map(|x| x.as_str()).collect::<Vec<_>>());
    let status_filter = filters.get("accountStatus").and_then(|v| v.as_str());
    let locale_filter = filters
        .get("locales")
        .and_then(|v| v.as_array())
        .map(|a| a.iter().filter_map(|x| x.as_str()).collect::<Vec<_>>());

    let count = profiles
        .iter()
        .filter(|p| {
            let role_ok = match &role_filter {
                Some(rs) if !rs.is_empty() => p.get("role").and_then(|v| v.as_str()).map(|r| rs.contains(&r)).unwrap_or(false),
                _ => true,
            };
            let status_ok = match status_filter {
                Some(st) if !st.is_empty() => p.get("status").and_then(|v| v.as_str()) == Some(st),
                _ => true,
            };
            let locale_ok = match &locale_filter {
                Some(ls) if !ls.is_empty() => p.get("locale").and_then(|v| v.as_str()).map(|l| ls.contains(&l)).unwrap_or(false),
                _ => true,
            };
            role_ok && status_ok && locale_ok
        })
        .count();

    Ok(Json(json!({ "estimatedCount": count })))
}

async fn handle_create_campaign(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> Result<impl IntoResponse, (StatusCode, Json<Value>)> {
    let caller = require_support(&headers)?;
    let campaign_id = format!("cmp_{}", Uuid::new_v4().simple());
    let now = Utc::now().to_rfc3339();
    let scheduled_for = body.get("scheduledFor").and_then(|v| v.as_str()).filter(|s| !s.is_empty());
    let status = if scheduled_for.is_some() { "scheduled" } else { "sent" };
    let campaign = json!({
        "id": campaign_id,
        "campaignId": campaign_id,
        "titleEn": body.get("titleEn").and_then(|v| v.as_str()).unwrap_or(""),
        "bodyEn": body.get("bodyEn").and_then(|v| v.as_str()).unwrap_or(""),
        "titleTe": body.get("titleTe").cloned().unwrap_or(Value::Null),
        "bodyTe": body.get("bodyTe").cloned().unwrap_or(Value::Null),
        "deepLink": body.get("deepLink").cloned().unwrap_or(Value::Null),
        "channels": body.get("channels").cloned().unwrap_or_else(|| json!(["inApp"])),
        "filters": body.get("filters").cloned().unwrap_or_else(|| json!({})),
        "scheduledFor": scheduled_for,
        "status": status,
        "metrics": { "sent": 0, "delivered": 0, "viewed": 0, "clicked": 0, "skipped": 0, "failed": 0 },
        "createdBy": caller.uid,
        "createdAt": now
    });
    let _ = state
        .bridge
        .upsert_doc("NotificationCampaigns", campaign.clone())
        .await;
    Ok(Json(json!({ "success": true, "campaign": campaign })))
}

async fn handle_list_campaigns(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<impl IntoResponse, (StatusCode, Json<Value>)> {
    let _ = require_support(&headers)?;
    let campaigns = state
        .bridge
        .list_collection("NotificationCampaigns", None)
        .await
        .unwrap_or_default();
    Ok(Json(json!({ "campaigns": campaigns })))
}

async fn handle_resume_campaign(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<String>,
    Json(body): Json<Value>,
) -> Result<impl IntoResponse, (StatusCode, Json<Value>)> {
    let _ = require_support(&headers)?;
    let mut updates = json!({ "status": "scheduled", "pausedReason": Value::Null });
    if let Some(chs) = body.get("channels") {
        updates["channels"] = chs.clone();
    }
    if let Ok(Some(updated)) = state.bridge.patch_doc("NotificationCampaigns", &id, updates).await {
        return Ok(Json(json!({ "success": true, "campaign": updated })));
    }
    Err((
        StatusCode::NOT_FOUND,
        Json(json!({ "error": { "code": "NOT_FOUND", "message": "Campaign not found." } })),
    ))
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    tracing_subscriber::fmt::init();
    dotenvy::dotenv().ok();

    let service_name = "social-connect-service".to_string();
    let port: u16 = std::env::var("PORT")
        .unwrap_or_else(|_| "4012".to_string())
        .parse()
        .unwrap_or(4012);
    let bridge_url = std::env::var("FIREBASE_BRIDGE_URL")
        .unwrap_or_else(|_| "http://firebase-bridge:4050".to_string());

    let state = AppState {
        bridge: BridgeClient::new(bridge_url),
        service_name: service_name.clone(),
    };

    let app = Router::new()
        .route("/health", get(handle_health))
        .route("/sync/status", get(handle_sync_status))
        .route("/sync/trigger", post(handle_sync_trigger))
        .route("/internal/sync-inbound", post(handle_inbound_sync))
        .route("/internal/reconcile", post(handle_reconcile))
        .route("/v1/social/conversations", get(handle_list_conversations))
        .route("/social/conversations", get(handle_list_conversations))
        .route("/v1/notifications", get(handle_list_notifications))
        .route("/v1/notifications/:id/viewed", post(handle_mark_viewed))
        .route("/v1/notifications/:id/clicked", post(handle_mark_clicked))
        .route("/v1/notifications/:id/read", patch(handle_mark_clicked))
        .route("/v1/notifications/read-all", post(handle_read_all))
        .route("/v1/notifications/preferences", get(handle_get_preferences).put(handle_update_preferences))
        .route("/v1/support/notifications/channels", get(handle_list_channels))
        .route("/v1/support/notifications/channels/:channel_id", patch(handle_toggle_channel))
        .route("/v1/support/notifications/campaigns/preview", post(handle_preview_campaign))
        .route("/v1/support/notifications/campaigns", get(handle_list_campaigns).post(handle_create_campaign))
        .route("/v1/support/notifications/campaigns/:id/resume", post(handle_resume_campaign))
        .layer(CorsLayer::permissive())
        .with_state(state);

    let addr = SocketAddr::from(([0, 0, 0, 0], port));
    info!(service = %service_name, port = port, "Starting Firestore-backed notifications service");

    let listener = tokio::net::TcpListener::bind(addr).await?;
    axum::serve(listener, app).await?;
    Ok(())
}
