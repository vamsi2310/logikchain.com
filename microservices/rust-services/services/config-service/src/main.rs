use axum::{
    extract::{Path, Query, State},
    http::{HeaderMap, StatusCode},
    response::IntoResponse,
    routing::{delete, get, patch, post, put},
    Json, Router,
};
use chrono::Utc;
use logikchain_common::{
    build_audit_entry, build_supplier_audit_entry, ensure_outbox_schema,
    firestore_direct_sync_status_json, init_sqlite_pool, require_supplier_session,
    require_support_session, trigger_response_json, AuditEntryInput, BridgeClient, DbPool,
    InboundSyncPayload, OutboxWorker,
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
    bridge: BridgeClient,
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

#[derive(Debug, Deserialize)]
struct PlansQuery {
    #[serde(rename = "targetRole")]
    target_role: Option<String>,
}

#[derive(Debug, Deserialize)]
struct CategoriesQuery {
    #[serde(rename = "activeOnly")]
    active_only: Option<bool>,
    #[serde(rename = "unitType")]
    unit_type: Option<String>,
}

fn bridge_err(err: String) -> (StatusCode, Json<serde_json::Value>) {
    (
        StatusCode::BAD_GATEWAY,
        Json(json!({ "error": { "code": "FIREBASE_BRIDGE_ERROR", "message": err } })),
    )
}

async fn write_audit_direct(bridge: &BridgeClient, mut audit_doc: serde_json::Value) {
    let audit_id = audit_doc
        .get("auditId")
        .and_then(|v| v.as_str())
        .unwrap_or("aud_unknown")
        .to_string();
    audit_doc["id"] = json!(audit_id);
    if let Err(e) = bridge.upsert_doc("AuditLogEntries", audit_doc).await {
        error!(error = %e, "Failed to persist AuditLogEntry directly to Firestore");
    }
}

fn validate_geofence_polygon(
    raw: Option<&serde_json::Value>,
) -> Result<Option<serde_json::Value>, (StatusCode, Json<serde_json::Value>)> {
    let val = match raw {
        None | Some(serde_json::Value::Null) => return Ok(None),
        Some(serde_json::Value::String(s)) => {
            let trimmed = s.trim();
            if trimmed.is_empty() {
                return Ok(None);
            }
            serde_json::from_str::<serde_json::Value>(trimmed).map_err(|_| {
                (
                    StatusCode::BAD_REQUEST,
                    Json(json!({ "error": { "code": "INVALID_ARGUMENT", "message": "geofencePolygon must be valid GeoJSON Polygon JSON." } })),
                )
            })?
        }
        Some(v) => v.clone(),
    };
    let poly_type = val.get("type").and_then(|t| t.as_str()).unwrap_or("");
    let outer_ring = val
        .get("coordinates")
        .and_then(|c| c.as_array())
        .and_then(|rings| rings.first())
        .and_then(|ring| ring.as_array())
        .ok_or_else(|| {
            (
                StatusCode::BAD_REQUEST,
                Json(json!({ "error": { "code": "INVALID_ARGUMENT", "message": "geofencePolygon must have type 'Polygon' and a non-empty outer coordinate ring." } })),
            )
        })?;
    if poly_type != "Polygon" || outer_ring.len() < 4 {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": { "code": "INVALID_ARGUMENT", "message": "geofencePolygon must be a GeoJSON Polygon with a closed ring of at least 4 coordinates (3 distinct vertices)." } })),
        ));
    }
    let mut parsed_pts: Vec<(f64, f64)> = Vec::with_capacity(outer_ring.len());
    for pt in outer_ring {
        let coords = pt.as_array().filter(|a| a.len() >= 2).ok_or_else(|| {
            (
                StatusCode::BAD_REQUEST,
                Json(json!({ "error": { "code": "INVALID_ARGUMENT", "message": "Each geofencePolygon coordinate must be [longitude, latitude]." } })),
            )
        })?;
        let lng = coords[0].as_f64().unwrap_or(f64::NAN);
        let lat = coords[1].as_f64().unwrap_or(f64::NAN);
        if !lat.is_finite() || !lng.is_finite() || !(-90.0..=90.0).contains(&lat) || !(-180.0..=180.0).contains(&lng) {
            return Err((
                StatusCode::BAD_REQUEST,
                Json(json!({ "error": { "code": "INVALID_ARGUMENT", "message": "geofencePolygon coordinates must be within valid latitude (-90..90) and longitude (-180..180) bounds." } })),
            ));
        }
        parsed_pts.push((lng, lat));
    }
    let first = parsed_pts.first().unwrap();
    let last = parsed_pts.last().unwrap();
    if (first.0 - last.0).abs() > 1e-6 || (first.1 - last.1).abs() > 1e-6 {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": { "code": "INVALID_ARGUMENT", "message": "geofencePolygon outer ring must be closed (first and last coordinate must match)." } })),
        ));
    }
    let mut distinct = Vec::new();
    for p in &parsed_pts[..parsed_pts.len() - 1] {
        if !distinct.iter().any(|d: &(f64, f64)| (d.0 - p.0).abs() <= 1e-7 && (d.1 - p.1).abs() <= 1e-7) {
            distinct.push(*p);
        }
    }
    if distinct.len() < 3 {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": { "code": "INVALID_ARGUMENT", "message": "geofencePolygon must contain at least 3 distinct vertices." } })),
        ));
    }
    Ok(Some(val))
}

async fn propagate_geo_to_active_gigs(
    bridge: &BridgeClient,
    village_id: &str,
    lat: f64,
    lng: f64,
    geofence_polygon: Option<&serde_json::Value>,
) {
    let gigs = bridge.get_collection("Gigs", 500).await.unwrap_or_default();
    for mut gig in gigs {
        let status = gig.get("status").and_then(|v| v.as_str()).unwrap_or("");
        if !matches!(status, "assigned" | "acknowledged" | "in_transit" | "created" | "started") {
            continue;
        }
        let Some(gig_id) = gig.get("id").and_then(|v| v.as_str()).map(String::from) else {
            continue;
        };
        let mut changed = false;
        if let Some(stops) = gig.get_mut("stops").and_then(|v| v.as_array_mut()) {
            for stop in stops.iter_mut() {
                if stop.get("villageId").and_then(|v| v.as_str()) == Some(village_id) {
                    if let Some(obj) = stop.as_object_mut() {
                        obj.insert("location".to_string(), json!({ "lat": lat, "lng": lng }));
                        if let Some(poly) = geofence_polygon {
                            if let Ok(poly_json) = serde_json::to_string(poly) {
                                obj.insert("geofencePolygon".to_string(), json!(poly_json));
                            }
                        }
                        changed = true;
                    }
                }
            }
        }
        if changed {
            let _ = bridge.patch_doc("Gigs", &gig_id, json!({ "stops": gig.get("stops").cloned().unwrap_or_else(|| json!([])) })).await;
        }
    }
}

async fn check_config_not_referenced(
    bridge: &BridgeClient,
    kind: &str,
    id: &str,
    label: Option<&str>,
) -> Result<(), (StatusCode, Json<serde_json::Value>)> {
    match kind {
        "category" | "unit" => {
            let products = bridge.get_collection("Products", 500).await.unwrap_or_default();
            for p in products {
                let status = p.get("status").and_then(|v| v.as_str()).unwrap_or("active");
                if matches!(status, "inactive" | "archived") {
                    continue;
                }
                if kind == "category" {
                    let cat_id_match = p.get("categoryId").and_then(|v| v.as_str()) == Some(id);
                    let cat_name_match = label.is_some() && p.get("category").and_then(|v| v.as_str()) == label;
                    if cat_id_match || cat_name_match {
                        return Err((
                            StatusCode::CONFLICT,
                            Json(json!({ "error": { "code": "CONFIG_REFERENCED", "message": "Cannot deactivate category while active SKUs reference it." } })),
                        ));
                    }
                } else {
                    let unit_id_match = p.get("unitId").and_then(|v| v.as_str()) == Some(id);
                    let unit_val = p.get("unit").and_then(|v| v.as_str()).unwrap_or("");
                    let symbol_match = label
                        .map(|sym| unit_val == sym || unit_val.ends_with(&format!(" {}", sym)))
                        .unwrap_or(false);
                    if unit_id_match || symbol_match {
                        return Err((
                            StatusCode::CONFLICT,
                            Json(json!({ "error": { "code": "CONFIG_REFERENCED", "message": "Cannot deactivate unit while active SKUs reference it." } })),
                        ));
                    }
                }
            }
        }
        "village" => {
            let routes = bridge.get_collection("Routes", 500).await.unwrap_or_default();
            for r in routes {
                if r.get("status").and_then(|v| v.as_str()) == Some("inactive") {
                    continue;
                }
                let in_village_ids = r
                    .get("villageIds")
                    .and_then(|v| v.as_array())
                    .map(|arr| arr.iter().any(|x| x.as_str() == Some(id)))
                    .unwrap_or(false);
                if in_village_ids {
                    return Err((
                        StatusCode::CONFLICT,
                        Json(json!({ "error": { "code": "CONFIG_REFERENCED", "message": "Cannot deactivate village while active routes reference it." } })),
                    ));
                }
            }
            let users = bridge.get_collection("UserProfiles", 500).await.unwrap_or_default();
            if users.iter().any(|u| {
                u.get("status").and_then(|v| v.as_str()) != Some("suspended")
                    && u.get("villageId").and_then(|v| v.as_str()) == Some(id)
            }) {
                return Err((
                    StatusCode::CONFLICT,
                    Json(json!({ "error": { "code": "CONFIG_REFERENCED", "message": "Cannot deactivate village while active users/suppliers reference it." } })),
                ));
            }
        }
        "plan" => {
            let users = bridge.get_collection("UserProfiles", 500).await.unwrap_or_default();
            if users.iter().any(|u| {
                u.get("status").and_then(|v| v.as_str()) != Some("suspended")
                    && u.get("activeSubscriptionId").and_then(|v| v.as_str()) == Some(id)
            }) {
                return Err((
                    StatusCode::CONFLICT,
                    Json(json!({ "error": { "code": "CONFIG_REFERENCED", "message": "Cannot deactivate subscription plan while active suppliers use it." } })),
                ));
            }
        }
        _ => {}
    }
    Ok(())
}

async fn ensure_default_plans(bridge: &BridgeClient) -> Result<Vec<serde_json::Value>, (StatusCode, Json<serde_json::Value>)> {
    let mut items = bridge.get_collection("SubscriptionPlans", 200).await.map_err(bridge_err)?;
    if items.is_empty() {
        let defaults = vec![
            json!({ "id": "plan_starter_supplier", "planId": "plan_starter_supplier", "name": "Starter Corridor", "targetRole": "supplier", "priceInr": 999.0, "billingCycle": "monthly", "limits": { "maxSkus": 100, "maxGigsPerMonth": 40, "maxRoutes": 3 }, "active": true }),
            json!({ "id": "plan_growth_supplier", "planId": "plan_growth_supplier", "name": "Growth Network", "targetRole": "supplier", "priceInr": 2499.0, "billingCycle": "monthly", "limits": { "maxSkus": 1000, "maxGigsPerMonth": 250, "maxRoutes": 15 }, "active": true }),
            json!({ "id": "plan_enterprise_supplier", "planId": "plan_enterprise_supplier", "name": "District Enterprise", "targetRole": "supplier", "priceInr": 6999.0, "billingCycle": "monthly", "limits": { "maxSkus": 10000, "maxGigsPerMonth": 2000, "maxRoutes": 100 }, "active": true }),
        ];
        for doc in &defaults {
            let _ = bridge.upsert_doc("SubscriptionPlans", doc.clone()).await;
        }
        items = defaults;
    }
    Ok(items)
}

async fn ensure_default_geo(bridge: &BridgeClient) -> Result<Vec<serde_json::Value>, (StatusCode, Json<serde_json::Value>)> {
    let mut items = bridge.get_collection("GeoHierarchy", 500).await.map_err(bridge_err)?;
    if items.is_empty() {
        let defaults = vec![
            json!({ "id": "vil_peridepi", "villageId": "vil_peridepi", "country": "India", "state": "Andhra Pradesh", "district": "Prakasam", "village": "Peridepi", "name": "Peridepi", "pincode": "523273", "latitude": 15.2167, "longitude": 79.9000, "active": true, "isActive": true }),
            json!({ "id": "vil_kandukur", "villageId": "vil_kandukur", "country": "India", "state": "Andhra Pradesh", "district": "Prakasam", "village": "Kandukur Town", "name": "Kandukur Town", "pincode": "523105", "latitude": 15.2165, "longitude": 79.9042, "active": true, "isActive": true }),
        ];
        for doc in &defaults {
            let _ = bridge.upsert_doc("GeoHierarchy", doc.clone()).await;
        }
        items = defaults;
    }
    Ok(items)
}

async fn ensure_default_categories(bridge: &BridgeClient) -> Result<Vec<serde_json::Value>, (StatusCode, Json<serde_json::Value>)> {
    let mut items = bridge.get_collection("ProductCategories", 500).await.map_err(bridge_err)?;
    if items.is_empty() {
        let defaults = vec![
            json!({ "id": "cat_grains", "categoryId": "cat_grains", "name": "Grains & Pulses", "defaultGstRate": 0.0, "active": true }),
            json!({ "id": "cat_oil", "categoryId": "cat_oil", "name": "Cooking Oil", "defaultGstRate": 5.0, "active": true }),
            json!({ "id": "cat_dairy", "categoryId": "cat_dairy", "name": "Dairy & Staples", "defaultGstRate": 5.0, "active": true }),
            json!({ "id": "cat_beverages", "categoryId": "cat_beverages", "name": "Beverages & Snacks", "defaultGstRate": 12.0, "active": true }),
        ];
        for doc in &defaults {
            let _ = bridge.upsert_doc("ProductCategories", doc.clone()).await;
        }
        items = defaults;
    }
    Ok(items)
}

async fn ensure_default_units(bridge: &BridgeClient) -> Result<Vec<serde_json::Value>, (StatusCode, Json<serde_json::Value>)> {
    let mut items = bridge.get_collection("ProductUnits", 500).await.map_err(bridge_err)?;
    if items.is_empty() {
        let defaults = vec![
            json!({ "id": "unit_g", "unitId": "unit_g", "label": "Grams (g)", "symbol": "g", "unitType": "weight", "conversionToBase": 0.001, "weightKg": 0.001, "active": true }),
            json!({ "id": "unit_kg", "unitId": "unit_kg", "label": "Kilograms (kg)", "symbol": "kg", "unitType": "weight", "conversionToBase": 1.0, "weightKg": 1.0, "active": true }),
            json!({ "id": "unit_qtl", "unitId": "unit_qtl", "label": "Quintals (qtl)", "symbol": "qtl", "unitType": "weight", "conversionToBase": 100.0, "weightKg": 100.0, "active": true }),
            json!({ "id": "unit_ml", "unitId": "unit_ml", "label": "Milliliters (mL)", "symbol": "mL", "unitType": "volume", "conversionToBase": 0.001, "weightKg": 0.001, "active": true }),
            json!({ "id": "unit_l", "unitId": "unit_l", "label": "Liters (L)", "symbol": "L", "unitType": "volume", "conversionToBase": 1.0, "weightKg": 1.0, "active": true }),
            json!({ "id": "unit_gal", "unitId": "unit_gal", "label": "Gallons (gal)", "symbol": "gal", "unitType": "volume", "conversionToBase": 3.78541, "weightKg": 3.78541, "active": true }),
            json!({ "id": "unit_mm", "unitId": "unit_mm", "label": "Millimeters (mm)", "symbol": "mm", "unitType": "length", "conversionToBase": 0.1, "weightKg": 0.0, "active": true }),
            json!({ "id": "unit_cm", "unitId": "unit_cm", "label": "Centimeters (cm)", "symbol": "cm", "unitType": "length", "conversionToBase": 1.0, "weightKg": 0.0, "active": true }),
            json!({ "id": "unit_in", "unitId": "unit_in", "label": "Inches (in)", "symbol": "in", "unitType": "length", "conversionToBase": 2.54, "weightKg": 0.0, "active": true }),
            json!({ "id": "unit_m", "unitId": "unit_m", "label": "Meters (m)", "symbol": "m", "unitType": "length", "conversionToBase": 100.0, "weightKg": 0.0, "active": true }),
            json!({ "id": "unit_ft", "unitId": "unit_ft", "label": "Feet (ft)", "symbol": "ft", "unitType": "length", "conversionToBase": 30.48, "weightKg": 0.0, "active": true }),
        ];
        for doc in &defaults {
            let _ = bridge.upsert_doc("ProductUnits", doc.clone()).await;
        }
        items = defaults;
    }
    Ok(items)
}

async fn handle_get_entitlements(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let uid = headers
        .get("x-user-uid")
        .and_then(|h| h.to_str().ok())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| {
            (
                StatusCode::UNAUTHORIZED,
                Json(json!({ "error": { "code": "UNAUTHENTICATED", "message": "Missing authenticated caller identity." } })),
            )
        })?;
    let supplier_id = headers
        .get("x-supplier-id")
        .and_then(|h| h.to_str().ok())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(uid);

    let subs = state.bridge.get_collection("Subscriptions", 200).await.unwrap_or_default();
    let subscription = subs.into_iter().find(|s| {
        let match_id = s.get("supplierId").or_else(|| s.get("userId")).or_else(|| s.get("id")).and_then(|v| v.as_str());
        let is_active = s.get("status").and_then(|v| v.as_str()).map(|st| st == "active" || st == "approved").unwrap_or(true);
        (match_id == Some(supplier_id) || match_id == Some(uid)) && is_active
    });

    let plans = ensure_default_plans(&state.bridge).await.unwrap_or_default();
    let plan_id = subscription
        .as_ref()
        .and_then(|s| s.get("planId").or_else(|| s.get("plan_id")).and_then(|v| v.as_str()));
    let plan = plan_id.and_then(|pid| {
        plans
            .into_iter()
            .find(|p| p.get("planId").or_else(|| p.get("id")).and_then(|v| v.as_str()) == Some(pid))
    });

    Ok((
        StatusCode::OK,
        Json(json!({ "success": true, "subscription": subscription, "plan": plan })),
    ))
}

async fn handle_list_plans(
    State(state): State<AppState>,
    Query(query): Query<PlansQuery>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let items = ensure_default_plans(&state.bridge).await?;
    let target_filter = query.target_role.as_deref().map(str::trim).filter(|s| !s.is_empty());
    let plans: Vec<serde_json::Value> = items
        .into_iter()
        .filter(|p| p.get("active").and_then(|v| v.as_bool()).unwrap_or(true))
        .filter(|p| target_filter.map(|role| p.get("targetRole").and_then(|v| v.as_str()) == Some(role)).unwrap_or(true))
        .collect();
    Ok((StatusCode::OK, Json(json!({ "success": true, "plans": plans }))))
}

async fn handle_request_upgrade(
    State(state): State<AppState>,
    headers: HeaderMap,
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

    let target_plan_id = payload.get("targetPlanId").and_then(|v| v.as_str()).map(str::trim).unwrap_or("");
    if target_plan_id.is_empty() {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": { "code": "INVALID_ARGUMENT", "message": "targetPlanId is required." } })),
        ));
    }
    let plans = ensure_default_plans(&state.bridge).await?;
    let plan_exists = plans.iter().any(|p| {
        (p.get("planId").or_else(|| p.get("id")).and_then(|v| v.as_str()) == Some(target_plan_id))
            && p.get("active").and_then(|v| v.as_bool()).unwrap_or(true)
    });
    if !plan_exists {
        return Err((
            StatusCode::NOT_FOUND,
            Json(json!({ "error": { "code": "PLAN_NOT_FOUND", "message": "Requested subscription plan does not exist." } })),
        ));
    }

    let current_plan_id = payload.get("currentPlanId").and_then(|v| v.as_str()).map(str::trim).unwrap_or("");
    let reason = payload.get("reason").and_then(|v| v.as_str()).map(str::trim).filter(|s| !s.is_empty()).unwrap_or("Supplier plan upgrade request");
    let request_id = format!("upreq_{}", Uuid::new_v4().simple());
    let created_at = Utc::now().to_rfc3339();
    let req_doc = json!({
        "id": request_id,
        "requestId": request_id,
        "supplierId": session.supplier_id,
        "requesterUid": session.owner_uid,
        "currentPlanId": current_plan_id,
        "targetPlanId": target_plan_id,
        "status": "pending",
        "reason": reason,
        "createdAt": created_at,
    });
    state.bridge.upsert_doc("SubscriptionUpgradeRequests", req_doc.clone()).await.map_err(bridge_err)?;
    let audit_doc = build_supplier_audit_entry(
        &session,
        "REQUEST_SUBSCRIPTION_UPGRADE",
        "SubscriptionUpgradeRequests",
        &request_id,
        json!({ "currentPlanId": current_plan_id }),
        req_doc.clone(),
        reason,
    );
    write_audit_direct(&state.bridge, audit_doc).await;
    Ok((StatusCode::CREATED, Json(json!({ "success": true, "upgradeRequest": req_doc }))))
}

fn validate_geo_coords(lat: Option<f64>, lng: Option<f64>) -> Result<(f64, f64), (StatusCode, Json<serde_json::Value>)> {
    let Some(lat_v) = lat.filter(|v| (-90.0..=90.0).contains(v)) else {
        return Err((
            StatusCode::UNPROCESSABLE_ENTITY,
            Json(json!({ "error": { "code": "INVALID_COORDINATES", "message": "latitude must be between -90 and 90." } })),
        ));
    };
    let Some(lng_v) = lng.filter(|v| (-180.0..=180.0).contains(v)) else {
        return Err((
            StatusCode::UNPROCESSABLE_ENTITY,
            Json(json!({ "error": { "code": "INVALID_COORDINATES", "message": "longitude must be between -180 and 180." } })),
        ));
    };
    Ok((lat_v, lng_v))
}

async fn handle_list_geo(State(state): State<AppState>) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let villages = ensure_default_geo(&state.bridge).await?;
    Ok((StatusCode::OK, Json(json!({ "success": true, "villages": villages }))))
}

async fn handle_upsert_geo(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(village_id): Path<String>,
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

    let country = payload.get("country").and_then(|v| v.as_str()).map(str::trim).unwrap_or("India");
    let st = payload.get("state").and_then(|v| v.as_str()).map(str::trim).unwrap_or("");
    let district = payload.get("district").and_then(|v| v.as_str()).map(str::trim).unwrap_or("");
    let name = payload.get("village").or_else(|| payload.get("name")).and_then(|v| v.as_str()).map(str::trim).unwrap_or("");
    let pincode = payload.get("pincode").and_then(|v| v.as_str()).map(str::trim).unwrap_or("");
    if st.is_empty() || district.is_empty() || name.is_empty() || pincode.is_empty() {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": { "code": "INVALID_ARGUMENT", "message": "country, state, district, village/name, and pincode are required." } })),
        ));
    }
    let (lat, lng) = validate_geo_coords(
        payload.get("latitude").and_then(|v| v.as_f64()),
        payload.get("longitude").and_then(|v| v.as_f64()),
    )?;
    let geofence_polygon = validate_geofence_polygon(payload.get("geofencePolygon"))?;
    let status_str = payload.get("status").and_then(|v| v.as_str()).map(|s| s.trim().to_lowercase());
    let active = if let Some(ref st) = status_str {
        st != "inactive"
    } else {
        payload.get("active").or_else(|| payload.get("isActive")).and_then(|v| v.as_bool()).unwrap_or(true)
    };
    if !active {
        check_config_not_referenced(&state.bridge, "village", &village_id, Some(name)).await?;
    }
    let reason = payload.get("reason").and_then(|v| v.as_str()).map(str::trim).filter(|s| !s.is_empty()).unwrap_or("Support geo configuration update");

    let mandal = payload.get("mandal").and_then(|v| v.as_str()).map(str::trim).unwrap_or("");
    let lgd_code = payload.get("lgdCode").and_then(|v| {
        v.as_str()
            .map(String::from)
            .or_else(|| v.as_i64().map(|n| n.to_string()))
    }).unwrap_or_default();

    let mut geo_doc = json!({
        "id": village_id,
        "villageId": village_id,
        "country": country,
        "state": st,
        "district": district,
        "village": name,
        "name": name,
        "pincode": pincode,
        "latitude": lat,
        "longitude": lng,
        "status": if active { "active" } else { "inactive" },
        "active": active,
        "isActive": active,
        "serviceable": active,
    });
    if let Some(obj) = geo_doc.as_object_mut() {
        if !mandal.is_empty() {
            obj.insert("mandal".to_string(), json!(mandal));
        }
        if !lgd_code.trim().is_empty() {
            obj.insert("lgdCode".to_string(), json!(lgd_code.trim()));
        }
        if let Some(ref poly) = geofence_polygon {
            if let Ok(poly_json) = serde_json::to_string(poly) {
                obj.insert("geofencePolygon".to_string(), json!(poly_json));
            }
        }
    }
    state.bridge.upsert_doc("GeoHierarchy", geo_doc.clone()).await.map_err(bridge_err)?;
    propagate_geo_to_active_gigs(&state.bridge, &village_id, lat, lng, geofence_polygon.as_ref()).await;
    let audit_doc = build_audit_entry(AuditEntryInput {
        actor_uid: session.uid,
        actor_role: session.role,
        correlation_id: session.correlation_id,
        on_behalf_of_id: None,
        action: "UPSERT_GEO_HIERARCHY".to_string(),
        target_collection: "GeoHierarchy".to_string(),
        target_id: village_id,
        before: json!({}),
        after: geo_doc.clone(),
        reason: reason.to_string(),
    });
    write_audit_direct(&state.bridge, audit_doc).await;
    Ok((StatusCode::OK, Json(json!({ "success": true, "village": geo_doc }))))
}

async fn handle_create_village(
    state: State<AppState>,
    headers: HeaderMap,
    Json(payload): Json<serde_json::Value>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let vid = payload
        .get("villageId")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToOwned::to_owned)
        .unwrap_or_else(|| format!("vil_{}", Uuid::new_v4().simple()));
    handle_upsert_geo(state, headers, Path(vid), Json(payload)).await
}

async fn handle_patch_village(
    state: State<AppState>,
    headers: HeaderMap,
    Path(village_id): Path<String>,
    Json(payload): Json<serde_json::Value>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    handle_upsert_geo(state, headers, Path(village_id), Json(payload)).await
}

async fn handle_deactivate_village(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(village_id): Path<String>,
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
    let reason = payload.get("reason").and_then(|v| v.as_str()).map(str::trim).unwrap_or("");
    if reason.is_empty() {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": { "code": "INVALID_ARGUMENT", "message": "Audit reason is required." } })),
        ));
    }
    check_config_not_referenced(&state.bridge, "village", &village_id, None).await?;
    let updated = state
        .bridge
        .patch_doc(
            "GeoHierarchy",
            &village_id,
            json!({ "status": "inactive", "active": false, "isActive": false, "serviceable": false }),
        )
        .await
        .map_err(bridge_err)?;
    if updated.is_none() {
        return Err((
            StatusCode::NOT_FOUND,
            Json(json!({ "error": { "code": "NOT_FOUND", "message": "Village not found." } })),
        ));
    }
    let audit_doc = build_audit_entry(AuditEntryInput {
        actor_uid: session.uid,
        actor_role: session.role,
        correlation_id: session.correlation_id,
        on_behalf_of_id: None,
        action: "DEACTIVATE_VILLAGE".to_string(),
        target_collection: "GeoHierarchy".to_string(),
        target_id: village_id.clone(),
        before: json!({ "isActive": true }),
        after: json!({ "isActive": false }),
        reason: reason.to_string(),
    });
    write_audit_direct(&state.bridge, audit_doc).await;
    Ok((StatusCode::OK, Json(json!({ "success": true, "villageId": village_id, "isActive": false }))))
}

async fn handle_delete_village(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(village_id): Path<String>,
    body: axum::body::Bytes,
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
    let payload: Option<serde_json::Value> = if body.is_empty() {
        None
    } else {
        serde_json::from_slice(&body).ok()
    };
    let reason = payload
        .as_ref()
        .and_then(|p| p.get("reason"))
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("Support deleted village record");
    check_config_not_referenced(&state.bridge, "village", &village_id, None).await?;
    let existing = state.bridge.get_doc("GeoHierarchy", &village_id).await.map_err(bridge_err)?;
    let deleted = state.bridge.delete_doc("GeoHierarchy", &village_id).await.map_err(bridge_err)?;
    if !deleted {
        return Err((
            StatusCode::NOT_FOUND,
            Json(json!({ "error": { "code": "NOT_FOUND", "message": "Village not found in config-service." } })),
        ));
    }
    let audit_doc = build_audit_entry(AuditEntryInput {
        actor_uid: session.uid,
        actor_role: session.role,
        correlation_id: session.correlation_id,
        on_behalf_of_id: None,
        action: "DELETE_VILLAGE".to_string(),
        target_collection: "GeoHierarchy".to_string(),
        target_id: village_id.clone(),
        before: existing.unwrap_or_else(|| json!({})),
        after: json!({ "deleted": true }),
        reason: reason.to_string(),
    });
    write_audit_direct(&state.bridge, audit_doc).await;
    Ok((StatusCode::OK, Json(json!({ "success": true, "villageId": village_id, "deleted": true }))))
}

async fn handle_upsert_plan(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(plan_id): Path<String>,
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

    let name = payload.get("name").and_then(|v| v.as_str()).map(str::trim).unwrap_or("");
    let target_role = payload.get("targetRole").and_then(|v| v.as_str()).unwrap_or("supplier");
    let price_inr = payload.get("priceInr").and_then(|v| v.as_f64());
    let billing_cycle = payload.get("billingCycle").and_then(|v| v.as_str()).unwrap_or("monthly");
    let active = payload.get("active").and_then(|v| v.as_bool()).unwrap_or(true);
    let reason = payload.get("reason").and_then(|v| v.as_str()).map(str::trim).unwrap_or("");
    if name.is_empty() || price_inr.map(|p| p < 0.0).unwrap_or(true) || reason.is_empty() {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": { "code": "INVALID_ARGUMENT", "message": "name, priceInr >= 0, and reason are required." } })),
        ));
    }
    if !active {
        check_config_not_referenced(&state.bridge, "plan", &plan_id, Some(name)).await?;
    }
    let limits = payload.get("limits").cloned().unwrap_or_else(|| json!({}));
    let plan_doc = json!({
        "id": plan_id,
        "planId": plan_id,
        "name": name,
        "targetRole": target_role,
        "priceInr": price_inr.unwrap(),
        "billingCycle": billing_cycle,
        "limits": limits,
        "active": active,
    });
    state.bridge.upsert_doc("SubscriptionPlans", plan_doc.clone()).await.map_err(bridge_err)?;
    let audit_doc = build_audit_entry(AuditEntryInput {
        actor_uid: session.uid,
        actor_role: session.role,
        correlation_id: session.correlation_id,
        on_behalf_of_id: None,
        action: "UPSERT_SUBSCRIPTION_PLAN".to_string(),
        target_collection: "SubscriptionPlans".to_string(),
        target_id: plan_id,
        before: json!({}),
        after: plan_doc.clone(),
        reason: reason.to_string(),
    });
    write_audit_direct(&state.bridge, audit_doc).await;
    Ok((StatusCode::OK, Json(json!({ "success": true, "plan": plan_doc }))))
}

fn parse_csv_rows(csv_text: &str) -> Result<Vec<serde_json::Value>, String> {
    let mut lines = csv_text.lines().map(str::trim).filter(|l| !l.is_empty());
    let header_line = lines.next().ok_or_else(|| "CSV header row is required.".to_string())?;
    let headers: Vec<&str> = header_line.split(',').map(str::trim).collect();
    if headers.is_empty() {
        return Err("CSV header row is empty.".to_string());
    }
    let mut out = Vec::new();
    for line in lines {
        let cols: Vec<&str> = line.split(',').map(str::trim).collect();
        let mut obj = serde_json::Map::new();
        for (i, h) in headers.iter().enumerate() {
            let val = cols.get(i).copied().unwrap_or("");
            if let Ok(num) = val.parse::<f64>() {
                if matches!(*h, "latitude" | "longitude" | "defaultGstRate" | "conversionToBase" | "weightKg" | "estimatedDurationMin" | "distanceKm") {
                    obj.insert((*h).to_string(), json!(num));
                    continue;
                }
            }
            if matches!(*h, "villageIds" | "daysOfWeek") {
                let parts: Vec<String> = val.split('|').map(str::trim).filter(|s| !s.is_empty()).map(String::from).collect();
                obj.insert((*h).to_string(), json!(parts));
                continue;
            }
            obj.insert((*h).to_string(), json!(val));
        }
        out.push(serde_json::Value::Object(obj));
    }
    Ok(out)
}

async fn handle_bulk_config(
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

    let scope = payload
        .get("configScope")
        .or_else(|| payload.get("scope"))
        .and_then(|v| v.as_str())
        .unwrap_or("geo");
    if !matches!(scope, "geo" | "routes" | "schedules" | "categories" | "units") {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": { "code": "INVALID_ARGUMENT", "message": "configScope must be geo, routes, schedules, categories, or units." } })),
        ));
    }
    let supplier_id = payload.get("supplierId").and_then(|v| v.as_str()).map(str::trim).filter(|s| !s.is_empty());
    if matches!(scope, "routes" | "schedules") && supplier_id.is_none() {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": { "code": "INVALID_ARGUMENT", "message": "supplierId is required for supplier-scoped routes/schedules bulk config." } })),
        ));
    }

    let rows: Vec<serde_json::Value> = if let Some(csv_str) = payload.get("csv").and_then(|v| v.as_str()) {
        parse_csv_rows(csv_str).map_err(|msg| {
            (StatusCode::BAD_REQUEST, Json(json!({ "error": { "code": "INVALID_ARGUMENT", "message": msg } })))
        })?
    } else {
        payload.get("rows").and_then(|v| v.as_array()).cloned().ok_or_else(|| {
            (StatusCode::BAD_REQUEST, Json(json!({ "error": { "code": "INVALID_ARGUMENT", "message": "rows array or csv string is required." } })))
        })?
    };

    let mut errors = Vec::new();
    for (idx, row) in rows.iter().enumerate() {
        let row_num = idx + 1;
        match scope {
            "geo" => {
                let name = row.get("village").or_else(|| row.get("name")).and_then(|v| v.as_str()).unwrap_or("");
                let state_v = row.get("state").and_then(|v| v.as_str()).unwrap_or("");
                let district = row.get("district").and_then(|v| v.as_str()).unwrap_or("");
                let pincode = row.get("pincode").and_then(|v| v.as_str()).unwrap_or("");
                if name.trim().is_empty() || state_v.trim().is_empty() || district.trim().is_empty() || pincode.trim().is_empty() {
                    errors.push(json!({ "rowNumber": row_num, "identifier": name, "field": "hierarchy", "message": "state, district, village/name, and pincode are required" }));
                    continue;
                }
                if validate_geo_coords(row.get("latitude").and_then(|v| v.as_f64()), row.get("longitude").and_then(|v| v.as_f64())).is_err() {
                    errors.push(json!({ "rowNumber": row_num, "identifier": name, "field": "coordinates", "message": "latitude/longitude out of bounds" }));
                }
                if validate_geofence_polygon(row.get("geofencePolygon")).is_err() {
                    errors.push(json!({ "rowNumber": row_num, "identifier": name, "field": "geofencePolygon", "message": "invalid GeoJSON Polygon closed ring" }));
                }
            }
            "routes" => {
                let name = row.get("name").and_then(|v| v.as_str()).unwrap_or("");
                let villages = row.get("villageIds").and_then(|v| v.as_array()).map(|a| !a.is_empty()).unwrap_or(false);
                if name.trim().is_empty() || !villages {
                    errors.push(json!({ "rowNumber": row_num, "identifier": name, "field": "route", "message": "name and non-empty villageIds are required" }));
                }
            }
            "schedules" => {
                let name = row.get("name").and_then(|v| v.as_str()).unwrap_or("");
                let route_id = row.get("routeId").and_then(|v| v.as_str()).unwrap_or("");
                let days = row.get("daysOfWeek").and_then(|v| v.as_array()).map(|a| !a.is_empty()).unwrap_or(false);
                let dep = row.get("departureTime").and_then(|v| v.as_str()).unwrap_or("");
                if name.trim().is_empty() || route_id.trim().is_empty() || !days || dep.trim().is_empty() {
                    errors.push(json!({ "rowNumber": row_num, "identifier": name, "field": "schedule", "message": "name, routeId, daysOfWeek, and departureTime are required" }));
                }
            }
            "categories" => {
                let name = row.get("name").and_then(|v| v.as_str()).unwrap_or("");
                if name.trim().is_empty() {
                    errors.push(json!({ "rowNumber": row_num, "identifier": name, "field": "name", "message": "category name is required" }));
                }
            }
            "units" => {
                let label = row.get("label").and_then(|v| v.as_str()).unwrap_or("");
                let symbol = row.get("symbol").and_then(|v| v.as_str()).unwrap_or("");
                let conv = row.get("conversionToBase").and_then(|v| v.as_f64()).unwrap_or(0.0);
                if label.trim().is_empty() || symbol.trim().is_empty() || conv <= 0.0 {
                    errors.push(json!({ "rowNumber": row_num, "identifier": label, "field": "unit", "message": "label, symbol, and conversionToBase > 0 are required" }));
                }
            }
            _ => {}
        }
    }
    if !errors.is_empty() {
        return Err((
            StatusCode::UNPROCESSABLE_ENTITY,
            Json(json!({
                "error": { "code": "BULK_CONFIG_VALIDATION_FAILED", "message": "Atomic bulk config rejected due to validation errors." },
                "errors": errors
            })),
        ));
    }

    let collection = match scope {
        "routes" => "Routes",
        "schedules" => "DispatchSchedules",
        "categories" => "ProductCategories",
        "units" => "ProductUnits",
        _ => "GeoHierarchy",
    };
    for row in &rows {
        let doc = match scope {
            "routes" => {
                let rid = row.get("routeId").and_then(|v| v.as_str()).map(String::from).unwrap_or_else(|| format!("rte_{}", Uuid::new_v4().simple()));
                json!({
                    "id": rid, "routeId": rid, "supplierId": supplier_id,
                    "name": row.get("name").and_then(|v| v.as_str()).unwrap_or(""),
                    "villageIds": row.get("villageIds").cloned().unwrap_or_else(|| json!([])),
                    "estimatedDurationMin": row.get("estimatedDurationMin").and_then(|v| v.as_i64()).unwrap_or(60),
                    "distanceKm": row.get("distanceKm").and_then(|v| v.as_f64()).unwrap_or(10.0),
                    "isActive": true,
                })
            }
            "schedules" => {
                let sid = row.get("scheduleId").and_then(|v| v.as_str()).map(String::from).unwrap_or_else(|| format!("sched_{}", Uuid::new_v4().simple()));
                json!({
                    "id": sid, "scheduleId": sid, "supplierId": supplier_id,
                    "name": row.get("name").and_then(|v| v.as_str()).unwrap_or(""),
                    "routeId": row.get("routeId").and_then(|v| v.as_str()).unwrap_or(""),
                    "daysOfWeek": row.get("daysOfWeek").cloned().unwrap_or_else(|| json!([])),
                    "departureTime": row.get("departureTime").and_then(|v| v.as_str()).unwrap_or("08:00"),
                    "isActive": true,
                })
            }
            "categories" => {
                let cid = row.get("categoryId").and_then(|v| v.as_str()).map(String::from).unwrap_or_else(|| format!("cat_{}", Uuid::new_v4().simple()));
                json!({
                    "id": cid, "categoryId": cid,
                    "name": row.get("name").and_then(|v| v.as_str()).unwrap_or(""),
                    "defaultGstRate": row.get("defaultGstRate").and_then(|v| v.as_f64()).unwrap_or(5.0),
                    "active": true,
                })
            }
            "units" => {
                let uid = row.get("unitId").and_then(|v| v.as_str()).map(String::from).unwrap_or_else(|| format!("unit_{}", Uuid::new_v4().simple()));
                json!({
                    "id": uid, "unitId": uid,
                    "label": row.get("label").and_then(|v| v.as_str()).unwrap_or(""),
                    "symbol": row.get("symbol").and_then(|v| v.as_str()).unwrap_or(""),
                    "unitType": row.get("unitType").and_then(|v| v.as_str()).unwrap_or("weight"),
                    "conversionToBase": row.get("conversionToBase").and_then(|v| v.as_f64()).unwrap_or(1.0),
                    "weightKg": row.get("weightKg").and_then(|v| v.as_f64()).unwrap_or(1.0),
                    "active": true,
                })
            }
            _ => {
                let vid = row.get("villageId").and_then(|v| v.as_str()).map(String::from).unwrap_or_else(|| format!("vil_{}", Uuid::new_v4().simple()));
                let name = row.get("village").or_else(|| row.get("name")).and_then(|v| v.as_str()).unwrap_or("");
                let lat = row.get("latitude").and_then(|v| v.as_f64()).unwrap_or(0.0);
                let lng = row.get("longitude").and_then(|v| v.as_f64()).unwrap_or(0.0);
                let poly = validate_geofence_polygon(row.get("geofencePolygon")).ok().flatten();
                let mut doc = json!({
                    "id": vid, "villageId": vid,
                    "country": row.get("country").and_then(|v| v.as_str()).unwrap_or("India"),
                    "state": row.get("state").and_then(|v| v.as_str()).unwrap_or(""),
                    "district": row.get("district").and_then(|v| v.as_str()).unwrap_or(""),
                    "village": name, "name": name,
                    "pincode": row.get("pincode").and_then(|v| v.as_str()).unwrap_or(""),
                    "latitude": lat,
                    "longitude": lng,
                    "active": true, "isActive": true,
                });
                if let Some(ref p) = poly {
                    if let Some(obj) = doc.as_object_mut() {
                        if let Ok(poly_json) = serde_json::to_string(p) {
                            obj.insert("geofencePolygon".to_string(), json!(poly_json));
                        }
                    }
                }
                propagate_geo_to_active_gigs(&state.bridge, &vid, lat, lng, poly.as_ref()).await;
                doc
            }
        };
        state.bridge.upsert_doc(collection, doc).await.map_err(bridge_err)?;
    }
    let batch_id = format!("cfgbatch_{}", Uuid::new_v4().simple());
    let audit_doc = build_audit_entry(AuditEntryInput {
        actor_uid: session.uid,
        actor_role: session.role,
        correlation_id: session.correlation_id,
        on_behalf_of_id: supplier_id.map(String::from),
        action: "BULK_CONFIG_IMPORT".to_string(),
        target_collection: collection.to_string(),
        target_id: batch_id.clone(),
        before: json!({}),
        after: json!({ "configScope": scope, "committedRows": rows.len() }),
        reason: "Support bulk configuration load".to_string(),
    });
    write_audit_direct(&state.bridge, audit_doc).await;
    Ok((StatusCode::OK, Json(json!({ "success": true, "batchId": batch_id, "configScope": scope, "committedRows": rows.len(), "propagatedLive": true }))))
}

async fn handle_list_categories(
    State(state): State<AppState>,
    Query(query): Query<CategoriesQuery>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let items = ensure_default_categories(&state.bridge).await?;
    let active_only = query.active_only.unwrap_or(false);
    let categories: Vec<serde_json::Value> = items
        .into_iter()
        .filter(|c| !active_only || c.get("active").and_then(|v| v.as_bool()).unwrap_or(false))
        .collect();
    Ok((StatusCode::OK, Json(json!({ "success": true, "categories": categories }))))
}

async fn handle_upsert_category(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(category_id): Path<String>,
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

    let name = payload.get("name").and_then(|v| v.as_str()).map(str::trim).unwrap_or("");
    let gst = payload.get("defaultGstRate").and_then(|v| v.as_f64()).unwrap_or(0.0);
    let active = payload.get("active").and_then(|v| v.as_bool()).unwrap_or(true);
    let reason = payload.get("reason").and_then(|v| v.as_str()).map(str::trim).filter(|s| !s.is_empty()).unwrap_or("Support category configuration");
    if name.is_empty() || !(0.0..=28.0).contains(&gst) {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": { "code": "INVALID_ARGUMENT", "message": "name is required and defaultGstRate must be between 0 and 28." } })),
        ));
    }
    if !active {
        check_config_not_referenced(&state.bridge, "category", &category_id, Some(name)).await?;
    }

    let cat_doc = json!({
        "id": category_id,
        "categoryId": category_id,
        "name": name,
        "defaultGstRate": gst,
        "active": active,
    });
    state.bridge.upsert_doc("ProductCategories", cat_doc.clone()).await.map_err(bridge_err)?;
    let audit_doc = build_audit_entry(AuditEntryInput {
        actor_uid: session.uid,
        actor_role: session.role,
        correlation_id: session.correlation_id,
        on_behalf_of_id: None,
        action: "UPSERT_PRODUCT_CATEGORY".to_string(),
        target_collection: "ProductCategories".to_string(),
        target_id: category_id,
        before: json!({}),
        after: cat_doc.clone(),
        reason: reason.to_string(),
    });
    write_audit_direct(&state.bridge, audit_doc).await;
    Ok((StatusCode::OK, Json(json!({ "success": true, "category": cat_doc }))))
}

async fn handle_list_units(
    State(state): State<AppState>,
    Query(query): Query<CategoriesQuery>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let items = ensure_default_units(&state.bridge).await?;
    let active_only = query.active_only.unwrap_or(false);
    let unit_type_filter = query.unit_type.as_deref().map(str::trim).filter(|s| !s.is_empty());
    let units: Vec<serde_json::Value> = items
        .into_iter()
        .filter(|u| !active_only || u.get("active").and_then(|v| v.as_bool()).unwrap_or(false))
        .filter(|u| unit_type_filter.map(|ut| u.get("unitType").and_then(|v| v.as_str()) == Some(ut)).unwrap_or(true))
        .collect();
    Ok((StatusCode::OK, Json(json!({ "success": true, "units": units }))))
}

async fn handle_upsert_unit(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(unit_id): Path<String>,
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

    let label = payload.get("label").and_then(|v| v.as_str()).map(str::trim).unwrap_or("");
    let symbol = payload.get("symbol").and_then(|v| v.as_str()).map(str::trim).filter(|s| !s.is_empty()).unwrap_or(label);
    let unit_type = payload.get("unitType").and_then(|v| v.as_str()).map(str::trim).unwrap_or("weight");
    let conv = payload
        .get("conversionToBase")
        .or_else(|| payload.get("weightKg"))
        .and_then(|v| v.as_f64())
        .unwrap_or(1.0);
    let weight_kg = if unit_type == "weight" { conv } else { payload.get("weightKg").and_then(|v| v.as_f64()).unwrap_or(0.0) };
    let active = payload.get("active").and_then(|v| v.as_bool()).unwrap_or(true);
    let reason = payload.get("reason").and_then(|v| v.as_str()).map(str::trim).filter(|s| !s.is_empty()).unwrap_or("Support unit configuration");
    if label.is_empty() || symbol.is_empty() || !matches!(unit_type, "weight" | "volume" | "length") || !conv.is_finite() || conv <= 0.0 {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": { "code": "INVALID_ARGUMENT", "message": "label, symbol, unitType (weight|volume|length), and conversionToBase > 0 are required." } })),
        ));
    }
    if !active {
        check_config_not_referenced(&state.bridge, "unit", &unit_id, Some(symbol)).await?;
    }

    let unit_doc = json!({
        "id": unit_id,
        "unitId": unit_id,
        "label": label,
        "symbol": symbol,
        "unitType": unit_type,
        "conversionToBase": conv,
        "weightKg": weight_kg,
        "active": active,
    });
    state.bridge.upsert_doc("ProductUnits", unit_doc.clone()).await.map_err(bridge_err)?;
    let audit_doc = build_audit_entry(AuditEntryInput {
        actor_uid: session.uid,
        actor_role: session.role,
        correlation_id: session.correlation_id,
        on_behalf_of_id: None,
        action: "UPSERT_PRODUCT_UNIT".to_string(),
        target_collection: "ProductUnits".to_string(),
        target_id: unit_id,
        before: json!({}),
        after: unit_doc.clone(),
        reason: reason.to_string(),
    });
    write_audit_direct(&state.bridge, audit_doc).await;
    Ok((StatusCode::OK, Json(json!({ "success": true, "unit": unit_doc }))))
}

async fn handle_get_hierarchy(State(state): State<AppState>) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let villages = ensure_default_geo(&state.bridge).await?;
    Ok((
        StatusCode::OK,
        Json(json!({
            "success": true,
            "state": "Andhra Pradesh",
            "district": "Prakasam",
            "mandal": "Kandukur",
            "villages": villages,
        })),
    ))
}

async fn handle_health(State(state): State<AppState>) -> impl IntoResponse {
    Json(json!({
        "status": "ok",
        "service": state.service_name,
        "runtime": "rust-axum",
        "role": "Direct-Firebase Configuration & Master Data (EPIC-10)",
        "database": {
            "engine": "firestore-direct",
            "name": "firebase-bridge",
            "status": "connected"
        },
        "firebase": {
            "status": "connected",
            "target": "Cloud Firestore via Bridge",
            "collections": ["ProductCategories", "ProductUnits", "GeoHierarchy", "SubscriptionPlans"]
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

async fn handle_sync_trigger(State(state): State<AppState>) -> impl IntoResponse {
    match state.outbox_worker.flush_batch().await {
        Ok(count) => (StatusCode::OK, Json(trigger_response_json(count))),
        Err(e) => (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "triggered": false, "error": e.to_string() }))),
    }
}

async fn handle_inbound_sync(Json(payload): Json<InboundSyncPayload>) -> Result<impl IntoResponse, StatusCode> {
    Ok(Json(json!({ "success": true, "mode": "firestore-direct", "event": payload.id, "collection": payload.collection })))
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

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    tracing_subscriber::fmt::init();
    dotenvy::dotenv().ok();

    let service_name = "config-service".to_string();
    let port: u16 = std::env::var("PORT").unwrap_or_else(|_| "4010".to_string()).parse().unwrap_or(4010);
    let db_path = std::env::var("DATABASE_PATH").unwrap_or_else(|_| "/data/config.db".to_string());
    let bridge_url = std::env::var("FIREBASE_BRIDGE_URL").unwrap_or_else(|_| "http://firebase-bridge:4050".to_string());
    let sync_interval_ms: u64 = std::env::var("SYNC_INTERVAL_MS").unwrap_or_else(|_| "2000".to_string()).parse().unwrap_or(2000);

    info!(bridge_url = %bridge_url, "Initializing direct-Firebase config-service");
    let pool = init_sqlite_pool(&db_path)?;
    {
        let conn = pool.get()?;
        ensure_outbox_schema(&conn)?;
    }

    let outbox_worker = Arc::new(OutboxWorker::new(pool.clone(), bridge_url.clone(), sync_interval_ms, 50));
    outbox_worker.clone().start();
    let bridge = BridgeClient::new(bridge_url);

    let state = AppState {
        pool,
        outbox_worker,
        bridge,
        service_name: service_name.clone(),
    };

    let app = Router::new()
        .route("/health", get(handle_health))
        .route("/sync/status", get(handle_sync_status))
        .route("/sync/trigger", post(handle_sync_trigger))
        .route("/internal/sync-inbound", post(handle_inbound_sync))
        .route("/internal/reconcile", post(handle_reconcile))
        .route("/v1/config/hierarchy", get(handle_get_hierarchy))
        .route("/config/hierarchy", get(handle_get_hierarchy))
        .route("/v1/config/plans", get(handle_list_plans))
        .route("/v1/config/plans/:plan_id", put(handle_upsert_plan))
        .route("/v1/config/geo", get(handle_list_geo))
        .route("/v1/config/geo/:village_id", put(handle_upsert_geo))
        .route("/v1/config/categories", get(handle_list_categories))
        .route("/v1/config/categories/:category_id", put(handle_upsert_category))
        .route("/v1/config/units", get(handle_list_units))
        .route("/v1/config/units/:unit_id", put(handle_upsert_unit))
        .route("/v1/villages", post(handle_create_village))
        .route("/v1/villages/:village_id", patch(handle_patch_village))
        .route("/v1/villages/:village_id", delete(handle_delete_village))
        .route("/v1/villages/:village_id/deactivate", post(handle_deactivate_village))
        .route("/v1/config/bulk", post(handle_bulk_config))
        .route("/v1/entitlements", get(handle_get_entitlements))
        .route("/v1/subscriptions/upgrade-requests", post(handle_request_upgrade))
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
    use super::validate_geo_coords;

    #[test]
    fn geo_coords_validation_rejects_out_of_bounds() {
        assert!(validate_geo_coords(Some(15.2167), Some(79.9000)).is_ok());
        assert!(validate_geo_coords(Some(95.0), Some(79.9000)).is_err());
        assert!(validate_geo_coords(Some(15.2167), Some(185.0)).is_err());
    }
}
