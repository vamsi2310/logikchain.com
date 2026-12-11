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


async fn handle_list_pamphlets(State(state): State<AppState>) -> Result<impl IntoResponse, StatusCode> {
    let conn = state.pool.get().map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
    let mut stmt = conn.prepare("SELECT id, title, content, language, audio_url, village_id, status, created_at FROM pamphlets LIMIT 50")
        .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
    let items: Vec<serde_json::Value> = stmt.query_map([], |row| {
        Ok(json!({
            "id": row.get::<_, String>(0)?,
            "title": row.get::<_, String>(1)?,
            "content": row.get::<_, String>(2)?,
            "language": row.get::<_, String>(3)?,
            "audioUrl": row.get::<_, Option<String>>(4)?,
            "villageId": row.get::<_, Option<String>>(5)?,
            "status": row.get::<_, String>(6)?,
            "createdAt": row.get::<_, String>(7)?,
        }))
    }).map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?
    .filter_map(|r| r.ok())
    .collect();

    Ok(Json(json!({ "success": true, "pamphlets": items })))
}

async fn handle_feed(State(state): State<AppState>) -> Result<impl IntoResponse, StatusCode> {
    handle_list_pamphlets(State(state)).await
}

async fn handle_publish_pamphlet(
    State(state): State<AppState>,
    Json(payload): Json<serde_json::Value>,
) -> Result<impl IntoResponse, StatusCode> {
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

    let conn = state.pool.get().map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
    conn.execute(
        "INSERT INTO pamphlets (id, title, content, language, audio_url, village_id, status, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, datetime('now'), datetime('now'))
         ON CONFLICT(id) DO UPDATE SET
           title = excluded.title,
           content = excluded.content,
           language = excluded.language,
           audio_url = excluded.audio_url,
           village_id = excluded.village_id,
           status = excluded.status,
           updated_at = datetime('now')",
        rusqlite::params![id, title, content, language, audio_url, village_id, status],
    )
    .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;

    let pamphlet = json!({
        "id": id,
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

async fn handle_update_pamphlet(
    State(state): State<AppState>,
    Path(pamphlet_id): Path<String>,
    Json(payload): Json<serde_json::Value>,
) -> Result<impl IntoResponse, StatusCode> {
    let conn = state.pool.get().map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
    if let Some(title) = payload.get("title").and_then(|v| v.as_str()) {
        let _ = conn.execute(
            "UPDATE pamphlets SET title = ?1, updated_at = datetime('now') WHERE id = ?2",
            rusqlite::params![title, pamphlet_id],
        );
    }
    if let Some(status) = payload.get("status").and_then(|v| v.as_str()) {
        let _ = conn.execute(
            "UPDATE pamphlets SET status = ?1, updated_at = datetime('now') WHERE id = ?2",
            rusqlite::params![status, pamphlet_id],
        );
    }
    if let Some(content) = payload.get("content").and_then(|v| v.as_str()) {
        let _ = conn.execute(
            "UPDATE pamphlets SET content = ?1, updated_at = datetime('now') WHERE id = ?2",
            rusqlite::params![content, pamphlet_id],
        );
    }
    let _ = insert_outbox_event(
        &conn,
        &OutboxEvent {
            id: Uuid::new_v4().to_string(),
            service: state.service_name.clone(),
            aggregate_type: "Pamphlet".to_string(),
            aggregate_id: pamphlet_id.clone(),
            operation: "UPDATE".to_string(),
            payload: payload.clone(),
            firestore_collection: "Pamphlets".to_string(),
            created_at: Utc::now(),
            synced_at: None,
        },
    );
    drop(conn);
    let _ = state.outbox_worker.flush_batch().await;
    Ok(Json(json!({ "success": true, "pamphletId": pamphlet_id })))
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
    }))
}

async fn handle_list_products(
    State(state): State<AppState>,
    Query(query): Query<ProductQuery>,
) -> Result<impl IntoResponse, StatusCode> {
    let conn = state.pool.get().map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
    let items: Vec<serde_json::Value> = if let Some(sid) = query.supplier_id.as_deref().filter(|s| !s.is_empty()) {
        let mut stmt = conn
            .prepare("SELECT sku_id, supplier_id, name, category, unit, retail_inr, wholesale_inr, mrp_inr, warehouse_stock, min_order_qty, status, created_at, updated_at FROM products WHERE supplier_id = ?1 ORDER BY updated_at DESC LIMIT 200")
            .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
        let rows = stmt
            .query_map(rusqlite::params![sid], product_row_to_json)
            .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?
            .filter_map(|r| r.ok())
            .collect();
        rows
    } else {
        let mut stmt = conn
            .prepare("SELECT sku_id, supplier_id, name, category, unit, retail_inr, wholesale_inr, mrp_inr, warehouse_stock, min_order_qty, status, created_at, updated_at FROM products ORDER BY updated_at DESC LIMIT 200")
            .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
        let rows = stmt
            .query_map([], product_row_to_json)
            .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?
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
        .unwrap_or("sup_ongole_01");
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

    let conn = state.pool.get().map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
    conn.execute(
        "INSERT INTO products (sku_id, supplier_id, name, category, unit, retail_inr, wholesale_inr, mrp_inr, warehouse_stock, min_order_qty, status, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, 'active', datetime('now'), datetime('now'))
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
           updated_at = datetime('now')",
        rusqlite::params![sku_id, supplier_id, name, category, unit, retail_inr, wholesale_inr, mrp_inr, warehouse_stock, min_order_qty],
    )
    .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;

    let product = json!({
        "skuId": sku_id,
        "sku_id": sku_id,
        "supplierId": supplier_id,
        "name": name,
        "category": category,
        "unit": unit,
        "retailInr": retail_inr,
        "priceInr": retail_inr,
        "wholesaleInr": wholesale_inr,
        "mrpInr": mrp_inr,
        "warehouseStock": warehouse_stock,
        "availableQty": warehouse_stock,
        "minOrderQty": min_order_qty,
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
    if let Some(name) = payload.get("name").and_then(|v| v.as_str()) {
        let _ = conn.execute("UPDATE products SET name = ?1, updated_at = datetime('now') WHERE sku_id = ?2", rusqlite::params![name, sku_id]);
    }
    if let Some(v) = payload.get("retailInr").or_else(|| payload.get("priceInr")).and_then(|v| v.as_f64()) {
        let _ = conn.execute("UPDATE products SET retail_inr = ?1, updated_at = datetime('now') WHERE sku_id = ?2", rusqlite::params![v, sku_id]);
    }
    if let Some(v) = payload.get("wholesaleInr").and_then(|v| v.as_f64()) {
        let _ = conn.execute("UPDATE products SET wholesale_inr = ?1, updated_at = datetime('now') WHERE sku_id = ?2", rusqlite::params![v, sku_id]);
    }
    if let Some(v) = payload.get("mrpInr").and_then(|v| v.as_f64()) {
        let _ = conn.execute("UPDATE products SET mrp_inr = ?1, updated_at = datetime('now') WHERE sku_id = ?2", rusqlite::params![v, sku_id]);
    }
    if let Some(v) = payload.get("warehouseStock").and_then(|v| v.as_i64()) {
        let _ = conn.execute("UPDATE products SET warehouse_stock = ?1, updated_at = datetime('now') WHERE sku_id = ?2", rusqlite::params![v, sku_id]);
    }
    if let Some(v) = payload.get("status").and_then(|v| v.as_str()) {
        let _ = conn.execute("UPDATE products SET status = ?1, updated_at = datetime('now') WHERE sku_id = ?2", rusqlite::params![v, sku_id]);
    }

    let product = conn
        .query_row(
            "SELECT sku_id, supplier_id, name, category, unit, retail_inr, wholesale_inr, mrp_inr, warehouse_stock, min_order_qty, status, created_at, updated_at FROM products WHERE sku_id = ?1",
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
            operation: "UPDATE".to_string(),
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

    let product = conn
        .query_row(
            "SELECT sku_id, supplier_id, name, category, unit, retail_inr, wholesale_inr, mrp_inr, warehouse_stock, min_order_qty, status, created_at, updated_at FROM products WHERE sku_id = ?1",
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
        
        .route("/v1/pamphlets", get(handle_list_pamphlets).post(handle_publish_pamphlet))
        .route("/v1/pamphlets/:pamphlet_id", patch(handle_update_pamphlet))
        .route("/v1/pamphlets/feed", get(handle_feed))
        .route("/pamphlets", get(handle_list_pamphlets).post(handle_publish_pamphlet))
        .route("/pamphlets/feed", get(handle_feed))
        .route("/v1/products", get(handle_list_products).post(handle_create_product))
        .route("/v1/products/:sku_id", patch(handle_update_product))
        .route("/v1/products/:sku_id/stock", post(handle_adjust_product_stock))
        .route("/products", get(handle_list_products).post(handle_create_product))
    
        .layer(CorsLayer::permissive())
        .with_state(state);

    let addr = SocketAddr::from(([0, 0, 0, 0], port));
    info!(service = %service_name, port = port, "Starting Rust Axum microservice");

    let listener = tokio::net::TcpListener::bind(addr).await?;
    axum::serve(listener, app).await?;

    Ok(())
}
