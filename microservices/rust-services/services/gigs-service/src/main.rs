use axum::{
    extract::{Path, State},
    http::StatusCode,
    response::IntoResponse,
    routing::{get, patch, post, put},
    Json, Router,
};
use chrono::Utc;
use logikchain_common::{
    ensure_outbox_schema, init_sqlite_pool, insert_outbox_event, DbPool, OutboxEvent, OutboxWorker,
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
}

#[derive(Debug, Serialize, Deserialize)]
struct InboundSyncRequest {
    id: String,
    collection: String,
    #[serde(rename = "type")]
    change_type: String,
    data: serde_json::Value,
}


async fn handle_list_gigs(State(state): State<AppState>) -> Result<impl IntoResponse, StatusCode> {
    let conn = state.pool.get().map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
    let mut stmt = conn.prepare("SELECT id, title, pickup_location, dropoff_location, status, driver_id, price, created_at FROM gigs ORDER BY created_at DESC LIMIT 50")
        .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
    let gigs: Vec<serde_json::Value> = stmt.query_map([], |row| {
        Ok(json!({
            "id": row.get::<_, String>(0)?,
            "title": row.get::<_, String>(1)?,
            "pickupLocation": row.get::<_, String>(2)?,
            "dropoffLocation": row.get::<_, String>(3)?,
            "status": row.get::<_, String>(4)?,
            "driverId": row.get::<_, Option<String>>(5)?,
            "price": row.get::<_, f64>(6)?,
            "createdAt": row.get::<_, String>(7)?,
        }))
    }).map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?
    .filter_map(|r| r.ok())
    .collect();

    Ok(Json(json!({ "success": true, "gigs": gigs })))
}

async fn handle_create_gig(
    State(state): State<AppState>,
    Json(payload): Json<serde_json::Value>,
) -> Result<impl IntoResponse, StatusCode> {
    let id = format!("gig_{}", Uuid::new_v4().simple());
    let title = payload.get("title").and_then(|v| v.as_str()).unwrap_or("Logistics Courier Delivery");
    let pickup = payload.get("pickupLocation").and_then(|v| v.as_str()).unwrap_or("Ongole Depot");
    let dropoff = payload.get("dropoffLocation").and_then(|v| v.as_str()).unwrap_or("Peridepi Village");
    let price = payload.get("price").and_then(|v| v.as_f64()).unwrap_or(250.0);

    let conn = state.pool.get().map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
    conn.execute(
        "INSERT INTO gigs (id, title, pickup_location, dropoff_location, status, price, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, 'open', ?5, datetime('now'), datetime('now'))",
        rusqlite::params![id, title, pickup, dropoff, price],
    ).map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;

    let outbox = OutboxEvent {
        id: Uuid::new_v4().to_string(),
        service: state.service_name.clone(),
        aggregate_type: "Gig".to_string(),
        aggregate_id: id.clone(),
        operation: "INSERT".to_string(),
        payload: json!({ "id": id, "title": title, "pickupLocation": pickup, "dropoffLocation": dropoff, "price": price, "status": "open" }),
        firestore_collection: "Gigs".to_string(),
        created_at: Utc::now(),
        synced_at: None,
    };
    let _ = insert_outbox_event(&conn, &outbox);
    drop(conn);
    let _ = state.outbox_worker.flush_batch().await;

    Ok(Json(json!({ "success": true, "gig": { "id": id, "title": title, "status": "open", "price": price } })))
}

async fn handle_list_routes(State(state): State<AppState>) -> Result<impl IntoResponse, StatusCode> {
    let conn = state.pool.get().map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
    let mut stmt = conn
        .prepare("SELECT route_id, supplier_id, name, hub_name, stops_json, status, created_at, updated_at FROM routes ORDER BY updated_at DESC LIMIT 100")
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

    let route = json!({
        "id": route_id,
        "routeId": route_id,
        "supplierId": supplier_id,
        "name": name,
        "hubName": hub_name,
        "stops": stops,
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
    let gig = conn
        .query_row(
            "SELECT id, title, pickup_location, dropoff_location, status, driver_id, price, created_at FROM gigs WHERE id = ?1",
            rusqlite::params![gig_id],
            |row| {
                Ok(json!({
                    "id": row.get::<_, String>(0)?,
                    "title": row.get::<_, String>(1)?,
                    "pickupLocation": row.get::<_, String>(2)?,
                    "dropoffLocation": row.get::<_, String>(3)?,
                    "status": row.get::<_, String>(4)?,
                    "driverId": row.get::<_, Option<String>>(5)?,
                    "price": row.get::<_, f64>(6)?,
                    "createdAt": row.get::<_, String>(7)?,
                }))
            },
        )
        .map_err(|_| StatusCode::NOT_FOUND)?;

    let _ = insert_outbox_event(
        &conn,
        &OutboxEvent {
            id: Uuid::new_v4().to_string(),
            service: state.service_name.clone(),
            aggregate_type: "Gig".to_string(),
            aggregate_id: gig_id.to_string(),
            operation: "UPDATE".to_string(),
            payload: json!({ "gig": gig, "extra": extra }),
            firestore_collection: "Gigs".to_string(),
            created_at: Utc::now(),
            synced_at: None,
        },
    );
    drop(conn);
    let _ = state.outbox_worker.flush_batch().await;
    Ok(gig)
}

async fn handle_update_gig(
    State(state): State<AppState>,
    Path(gig_id): Path<String>,
    Json(payload): Json<serde_json::Value>,
) -> Result<impl IntoResponse, StatusCode> {
    let status = payload.get("status").and_then(|v| v.as_str()).map(str::to_owned);
    let driver_id = payload
        .get("driverId")
        .or_else(|| payload.get("driver_id"))
        .and_then(|v| v.as_str())
        .map(str::to_owned);
    let gig = update_gig_status_and_fetch(
        &state,
        &gig_id,
        status.as_deref(),
        driver_id.as_deref(),
        payload,
    )
    .await?;
    Ok(Json(json!({ "success": true, "gig": gig })))
}

async fn handle_gig_action(
    State(state): State<AppState>,
    Path(gig_action): Path<String>,
    Json(payload): Json<serde_json::Value>,
) -> Result<impl IntoResponse, StatusCode> {
    let (gig_id, action) = match gig_action.rsplit_once(':') {
        Some((id, act)) => (id, act),
        None => return Err(StatusCode::NOT_FOUND),
    };
    let next_status = match action {
        "acknowledge" => "acknowledged",
        "start" => "in_transit",
        "complete" => "completed",
        "suspend" => "suspended",
        _ => return Err(StatusCode::NOT_FOUND),
    };
    let gig = update_gig_status_and_fetch(&state, gig_id, Some(next_status), None, payload).await?;
    Ok(Json(json!({
        "success": true,
        "departureCleared": action == "start",
        "gig": gig,
    })))
}

async fn handle_stop_progress(
    State(state): State<AppState>,
    Path(gig_id): Path<String>,
    Json(payload): Json<serde_json::Value>,
) -> Result<impl IntoResponse, StatusCode> {
    let gig = update_gig_status_and_fetch(&state, &gig_id, Some("in_transit"), None, payload).await?;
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
        conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS gigs (
                id TEXT PRIMARY KEY,
                title TEXT NOT NULL,
                pickup_location TEXT NOT NULL,
                dropoff_location TEXT NOT NULL,
                status TEXT NOT NULL DEFAULT 'open',
                driver_id TEXT,
                price REAL NOT NULL,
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
        
        .route("/v1/routes", get(handle_list_routes))
        .route("/v1/routes/:route_id", put(handle_upsert_route))
        .route("/routes", get(handle_list_routes))
        .route("/routes/:route_id", put(handle_upsert_route))
        .route("/v1/gigs", get(handle_list_gigs).post(handle_create_gig))
        .route("/v1/gigs/:gig_id", patch(handle_update_gig).post(handle_gig_action))
        .route("/v1/gigs/:gig_id/stop-progress", patch(handle_stop_progress))
        .route("/v1/gigs/:gig_id/driver", patch(handle_reassign_driver))
        .route("/gigs", get(handle_list_gigs).post(handle_create_gig))
    
        .layer(CorsLayer::permissive())
        .with_state(state);

    let addr = SocketAddr::from(([0, 0, 0, 0], port));
    info!(service = %service_name, port = port, "Starting Rust Axum microservice");

    let listener = tokio::net::TcpListener::bind(addr).await?;
    axum::serve(listener, app).await?;

    Ok(())
}
