use axum::{
    extract::{Path, Query, State},
    http::{HeaderMap, StatusCode},
    response::IntoResponse,
    routing::{get, post},
    Json, Router,
};
use chrono::Utc;
use logikchain_common::{
    build_sync_status_json, ensure_outbox_schema, ensure_sync_meta_schema, init_sqlite_pool,
    insert_outbox_event, is_delete_change, record_inbound_delete, record_inbound_upsert,
    record_reconcile_run, record_sync_error, BridgeClient, DbPool, InboundSyncPayload,
    OutboxEvent, OutboxWorker, SyncCapabilities,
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

fn enqueue_outbox(
    conn: &rusqlite::Connection,
    service: &str,
    aggregate_type: &str,
    aggregate_id: &str,
    operation: &str,
    payload: &serde_json::Value,
    firestore_collection: &str,
) -> anyhow::Result<()> {
    let event = OutboxEvent {
        id: Uuid::new_v4().to_string(),
        service: service.to_string(),
        aggregate_type: aggregate_type.to_string(),
        aggregate_id: aggregate_id.to_string(),
        operation: operation.to_string(),
        payload: payload.clone(),
        firestore_collection: firestore_collection.to_string(),
        created_at: Utc::now(),
        synced_at: None,
    };
    insert_outbox_event(conn, &event)
}

#[derive(Debug, Serialize, Deserialize)]
struct CreateOrderRequest {
    #[serde(rename = "buyerId")]
    buyer_id: String,
    #[serde(rename = "merchantId")]
    merchant_id: Option<String>,
    #[serde(rename = "supplierId")]
    supplier_id: Option<String>,
    #[serde(rename = "gigId")]
    gig_id: Option<String>,
    items: serde_json::Value,
    #[serde(rename = "totalAmount")]
    total_amount: f64,
    #[serde(rename = "paymentType")]
    payment_type: String,
    #[serde(rename = "deliveryAddress")]
    delivery_address: Option<serde_json::Value>,
    #[serde(rename = "creditHoldId")]
    credit_hold_id: Option<String>,
    #[serde(rename = "paymentIntentId")]
    payment_intent_id: Option<String>,
    #[serde(rename = "idempotencyKey")]
    idempotency_key: Option<String>,
}

#[derive(Debug, Serialize, Deserialize)]
struct OrderRecord {
    order_id: String,
    buyer_id: String,
    merchant_id: Option<String>,
    supplier_id: Option<String>,
    gig_id: Option<String>,
    #[serde(skip_serializing)]
    driver_uid: Option<String>,
    #[serde(skip_serializing)]
    handover_otp: Option<String>,
    status: String,
    payment_type: String,
    total_amount: f64,
    items: serde_json::Value,
    delivery_address: serde_json::Value,
    captured_at: String,
}

fn constant_time_eq(a: &str, b: &str) -> bool {
    let ab = a.as_bytes();
    let bb = b.as_bytes();
    if ab.len() != bb.len() {
        return false;
    }
    let mut diff = 0u8;
    for (x, y) in ab.iter().zip(bb.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

fn order_visible_to_caller(
    rec: &OrderRecord,
    caller_role: &str,
    caller_uid: &str,
    caller_supplier_id: Option<&str>,
) -> bool {
    match caller_role.to_ascii_lowercase().as_str() {
        "support" => true,
        "buyer" => !caller_uid.is_empty() && rec.buyer_id == caller_uid,
        "merchant" => !caller_uid.is_empty() && rec.merchant_id.as_deref() == Some(caller_uid),
        "supplier" => {
            if let Some(sup_id) = caller_supplier_id {
                if rec.supplier_id.as_deref() == Some(sup_id) {
                    return true;
                }
            }
            !caller_uid.is_empty() && rec.supplier_id.as_deref() == Some(caller_uid)
        }
        "vehicle" => !caller_uid.is_empty() && rec.driver_uid.as_deref() == Some(caller_uid),
        _ => false,
    }
}

fn sanitize_order_for_role(mut rec: OrderRecord, caller_role: &str) -> serde_json::Value {
    let is_driver = caller_role.eq_ignore_ascii_case("vehicle");
    if is_driver && rec.status.eq_ignore_ascii_case("disputed") {
        rec.status = "submitted".to_string();
    }
    let mut val = json!(rec);
    if is_driver {
        if let Some(obj) = val.as_object_mut() {
            for k in [
                "disputeReason",
                "dispute_reason",
                "disputedAt",
                "disputed_at",
                "disputedByUid",
                "disputed_by_uid",
            ] {
                obj.remove(k);
            }
        }
    }
    val
}

#[derive(Debug, Serialize, Deserialize)]
struct InboundSyncRequest {
    id: String,
    collection: String,
    #[serde(rename = "type")]
    change_type: String,
    data: serde_json::Value,
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    tracing_subscriber::fmt::init();
    dotenvy::dotenv().ok();

    let service_name = "orders-service".to_string();
    let port: u16 = std::env::var("PORT")
        .unwrap_or_else(|_| "4002".to_string())
        .parse()
        .unwrap_or(4002);

    let db_path = std::env::var("DATABASE_PATH").unwrap_or_else(|_| "/data/orders.db".to_string());
    let bridge_url = std::env::var("FIREBASE_BRIDGE_URL")
        .unwrap_or_else(|_| "http://firebase-bridge:4050".to_string());
    let sync_interval_ms: u64 = std::env::var("SYNC_INTERVAL_MS")
        .unwrap_or_else(|_| "2000".to_string())
        .parse()
        .unwrap_or(2000);

    info!(db_path = %db_path, "Initializing embedded SQLite database");
    let pool = init_sqlite_pool(&db_path)?;

    // Setup SQLite schema
    {
        let conn = pool.get()?;
        ensure_outbox_schema(&conn)?;
        ensure_sync_meta_schema(&conn)?;
        conn.execute_batch(
            "
            CREATE TABLE IF NOT EXISTS orders (
                order_id TEXT PRIMARY KEY,
                buyer_id TEXT NOT NULL,
                merchant_id TEXT,
                supplier_id TEXT,
                gig_id TEXT,
                status TEXT NOT NULL,
                payment_type TEXT NOT NULL,
                total_amount REAL NOT NULL,
                items TEXT NOT NULL,
                delivery_address TEXT NOT NULL DEFAULT '{}',
                credit_hold_id TEXT,
                payment_intent_id TEXT,
                departure_manifest TEXT,
                dispatched_at TEXT,
                handover_otp TEXT,
                delivered_at TEXT,
                idempotency_key TEXT UNIQUE,
                captured_at TEXT NOT NULL DEFAULT (datetime('now')),
                updated_at TEXT NOT NULL DEFAULT (datetime('now'))
            );

            CREATE TABLE IF NOT EXISTS order_handovers (
                handover_id TEXT PRIMARY KEY,
                order_id TEXT NOT NULL,
                driver_id TEXT NOT NULL,
                otp_code TEXT NOT NULL,
                status TEXT NOT NULL DEFAULT 'PENDING',
                verified_at TEXT,
                signature_pod TEXT,
                created_at TEXT NOT NULL DEFAULT (datetime('now'))
            );

            CREATE TABLE IF NOT EXISTS merchant_delivery_submissions (
                id TEXT PRIMARY KEY,
                gig_id TEXT NOT NULL,
                village_id TEXT NOT NULL,
                merchant_id TEXT NOT NULL,
                driver_uid TEXT NOT NULL,
                supplier_id TEXT NOT NULL DEFAULT '',
                order_ids_json TEXT NOT NULL,
                idempotency_key TEXT UNIQUE NOT NULL,
                status TEXT NOT NULL DEFAULT 'submitted',
                submitted_at TEXT NOT NULL DEFAULT (datetime('now')),
                acknowledged_at TEXT,
                dispute_reason TEXT,
                disputed_at TEXT,
                disputed_by_uid TEXT
            );
            CREATE TABLE IF NOT EXISTS merchant_wholesale_orders (
                id TEXT PRIMARY KEY,
                gig_id TEXT NOT NULL,
                pamphlet_id TEXT,
                supplier_id TEXT NOT NULL DEFAULT '',
                merchant_id TEXT NOT NULL,
                village_id TEXT,
                items_json TEXT NOT NULL,
                total_amount REAL NOT NULL,
                payment_method TEXT NOT NULL DEFAULT 'cod',
                payment_status TEXT NOT NULL DEFAULT 'pending',
                status TEXT NOT NULL DEFAULT 'placed',
                returned_qty_json TEXT NOT NULL DEFAULT '{}',
                wholesale_order_cutoff_at TEXT,
                idempotency_key TEXT UNIQUE,
                created_at TEXT NOT NULL DEFAULT (datetime('now')),
                updated_at TEXT NOT NULL DEFAULT (datetime('now')),
                delivered_at TEXT
            );
            ",
        )?;
        for alter in [
            "ALTER TABLE orders ADD COLUMN undelivered_reason_code TEXT",
            "ALTER TABLE orders ADD COLUMN undelivered_reason_text TEXT",
            "ALTER TABLE orders ADD COLUMN pamphlet_id TEXT",
            "ALTER TABLE orders ADD COLUMN fulfillment_mode TEXT NOT NULL DEFAULT 'merchant_pickup'",
            "ALTER TABLE orders ADD COLUMN payment_status TEXT NOT NULL DEFAULT 'unpaid'",
            "ALTER TABLE orders ADD COLUMN gig_status TEXT NOT NULL DEFAULT 'scheduled'",
            "ALTER TABLE orders ADD COLUMN driver_uid TEXT",
            "ALTER TABLE orders ADD COLUMN reconciliation_required INTEGER NOT NULL DEFAULT 0",
            "ALTER TABLE orders ADD COLUMN cancellation_reason TEXT",
            "ALTER TABLE orders ADD COLUMN cancelled_by TEXT",
            "ALTER TABLE orders ADD COLUMN credit_note_number TEXT",
            "ALTER TABLE orders ADD COLUMN arrived_at_shop_at TEXT",
            "ALTER TABLE orders ADD COLUMN picked_up_at TEXT",
            "ALTER TABLE orders ADD COLUMN pickup_expiry_at TEXT",
            "ALTER TABLE orders ADD COLUMN return_eligible_until TEXT",
            "ALTER TABLE orders ADD COLUMN pickup_reminders_sent TEXT NOT NULL DEFAULT '[]'",
            "ALTER TABLE merchant_delivery_submissions ADD COLUMN collection_amount_due REAL NOT NULL DEFAULT 0",
            "ALTER TABLE merchant_delivery_submissions ADD COLUMN collection_status TEXT NOT NULL DEFAULT 'not_applicable'",
            "ALTER TABLE merchant_delivery_submissions ADD COLUMN collected_amount REAL NOT NULL DEFAULT 0",
            "ALTER TABLE merchant_delivery_submissions ADD COLUMN collection_note TEXT",
            "ALTER TABLE merchant_wholesale_orders ADD COLUMN wholesale_order_cutoff_at TEXT",
        ] {
            let _ = conn.execute(alter, []);
        }
        let _ = conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS order_returns (
                return_id TEXT PRIMARY KEY,
                order_id TEXT NOT NULL,
                buyer_id TEXT NOT NULL,
                reason TEXT NOT NULL,
                requested_amount REAL NOT NULL,
                line_items_json TEXT NOT NULL DEFAULT '[]',
                status TEXT NOT NULL DEFAULT 'submitted',
                created_at TEXT NOT NULL
            );",
        );
        info!("Orders SQLite tables verified");
    }

    // Launch the transactional outbox background worker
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
        service_name,
        bridge_url,
    };

    let startup_state = state.clone();
    tokio::spawn(async move {
        for attempt in 0..3 {
            match reconcile_orders_from_firestore(&startup_state).await {
                Ok((upserted, deleted, remote_count)) => {
                    info!(
                        upserted,
                        deleted,
                        remote_count,
                        "Startup Firestore -> SQLite Orders reconciliation completed"
                    );
                    break;
                }
                Err(e) => {
                    tracing::warn!(attempt, error = %e, "Startup Orders reconciliation attempt failed");
                    if attempt < 2 {
                        tokio::time::sleep(std::time::Duration::from_secs(2)).await;
                    }
                }
            }
        }
    });

    let app = Router::new()
        .route("/health", get(health_check))
        .route("/sync/status", get(sync_status))
        .route("/sync/trigger", post(sync_trigger))
        .route("/v1/orders", post(create_order).get(list_orders))
        .route("/v1/orders/serviceability/:village_id", get(handle_village_serviceability))
        .route("/v1/orders/gigs/:gig_id/stock-summary", get(handle_gig_stock_summary))
        .route("/v1/orders/:id", get(get_order))
        .route("/v1/orders/:id/pay-online", post(pay_online_order))
        .route("/v1/orders/:id/cancel", post(cancel_order))
        .route("/v1/orders/:id/returns", post(submit_order_return))
        .route("/internal/sweep-unclaimed-pickups", post(sweep_unclaimed_pickups))
        .route("/v1/gigs/:gig_id/orders", get(list_gig_orders))
        .route("/v1/gigs/:gig_id/orders/disposition", post(submit_order_disposition))
        .route("/v1/gigs/:gig_id/delivery-submissions", post(create_delivery_submission))
        .route("/v1/delivery-submissions/:submission_id/acknowledge", post(acknowledge_delivery_submission))
        .route("/v1/delivery-submissions/:submission_id/dispute", post(dispute_delivery_submission))
        .route("/v1/merchant/wholesale-orders", get(list_merchant_wholesale_orders).post(create_merchant_wholesale_order))
        .route("/v1/merchant/wholesale-orders/:merchant_order_id", axum::routing::patch(edit_merchant_wholesale_order))
        .route("/v1/merchant/retail-orders", get(list_merchant_retail_orders))
        .route("/v1/merchant/retail-orders/:order_id/resend-otp", post(resend_retail_order_otp))
        .route("/v1/merchant/retail-orders/:order_id/complete-pickup", post(complete_retail_order_pickup))
        .route("/internal/sync-inbound", post(handle_inbound_sync))
        .route("/internal/reconcile", post(handle_reconcile))
        .layer(CorsLayer::permissive())
        .with_state(state);

    let addr = SocketAddr::from(([0, 0, 0, 0], port));
    info!(addr = %addr, "Orders microservice (Rust + Axum + SQLite) listening");
    let listener = tokio::net::TcpListener::bind(addr).await?;
    axum::serve(listener, app).await?;

    Ok(())
}

async fn health_check(State(state): State<AppState>) -> impl IntoResponse {
    let db_status = match state.pool.get() {
        Ok(conn) => match conn.query_row("SELECT 1", [], |_| Ok(())) {
            Ok(_) => json!({ "status": "connected", "engine": "sqlite-wal" }),
            Err(e) => json!({ "status": "disconnected", "error": e.to_string() }),
        },
        Err(e) => json!({ "status": "disconnected", "error": e.to_string() }),
    };

    Json(json!({
        "status": "ok",
        "service": state.service_name,
        "runtime": "rust-axum",
        "timestamp": Utc::now().to_rfc3339(),
        "database": db_status,
        "sync": build_sync_status_json(&state.pool, SyncCapabilities::FULL_V2, true)
    }))
}

async fn sync_status(State(state): State<AppState>) -> impl IntoResponse {
    let mut payload = build_sync_status_json(&state.pool, SyncCapabilities::FULL_V2, true);
    if let Some(obj) = payload.as_object_mut() {
        obj.insert("service".to_string(), json!(state.service_name));
        obj.insert("timestamp".to_string(), json!(Utc::now().to_rfc3339()));
    }
    Json(payload)
}

async fn sync_trigger(State(state): State<AppState>) -> impl IntoResponse {
    match state.outbox_worker.flush_batch().await {
        Ok(synced) => (
            StatusCode::OK,
            Json(json!({ "triggered": true, "syncedCount": synced })),
        ),
        Err(e) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "triggered": false, "error": e.to_string() })),
        ),
    }
}

async fn create_order(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(payload): Json<CreateOrderRequest>,
) -> impl IntoResponse {
    let mut conn = match state.pool.get() {
        Ok(c) => c,
        Err(e) => {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(json!({ "error": "Database connection error", "details": e.to_string() })),
            )
        }
    };

    let caller_role = headers.get("x-user-role").and_then(|v| v.to_str().ok()).unwrap_or("");
    let caller_uid = headers.get("x-user-uid").and_then(|v| v.to_str().ok()).unwrap_or("");
    let caller_status = headers.get("x-user-status").and_then(|v| v.to_str().ok()).unwrap_or("");
    if caller_role == "buyer" && !caller_status.is_empty() && caller_status != "approved" {
        return (
            StatusCode::FORBIDDEN,
            Json(json!({ "error": { "code": "PERMISSION_DENIED", "message": "Approved buyer profile required." } })),
        );
    }

    let idempotency_key = headers
        .get("idempotency-key")
        .and_then(|v| v.to_str().ok())
        .map(|s| s.to_string())
        .or(payload.idempotency_key);

    // Idempotency replay: return existing order cleanly without duplicating
    if let Some(ref key) = idempotency_key {
        if !key.trim().is_empty() {
            if let Ok((existing_id, existing_buyer, existing_merchant, existing_supplier, existing_gig, existing_status, existing_payment, existing_total, existing_items, existing_addr, existing_otp, existing_at)) =
                conn.query_row(
                    "SELECT order_id, buyer_id, merchant_id, supplier_id, gig_id, status, payment_type, total_amount, items, delivery_address, handover_otp, captured_at FROM orders WHERE idempotency_key = ?1",
                    rusqlite::params![key],
                    |r| Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, Option<String>>(2)?,
                        r.get::<_, Option<String>>(3)?,
                        r.get::<_, Option<String>>(4)?,
                        r.get::<_, String>(5)?,
                        r.get::<_, String>(6)?,
                        r.get::<_, f64>(7)?,
                        r.get::<_, String>(8)?,
                        r.get::<_, String>(9)?,
                        r.get::<_, Option<String>>(10)?,
                        r.get::<_, String>(11)?,
                    )),
                )
            {
                return (
                    StatusCode::OK,
                    Json(json!({
                        "orderId": existing_id,
                        "buyerId": existing_buyer,
                        "merchantId": existing_merchant,
                        "supplierId": existing_supplier,
                        "gigId": existing_gig,
                        "status": existing_status,
                        "paymentType": existing_payment,
                        "totalAmount": existing_total,
                        "items": serde_json::from_str::<serde_json::Value>(&existing_items).unwrap_or(json!([])),
                        "deliveryAddress": serde_json::from_str::<serde_json::Value>(&existing_addr).unwrap_or(json!({})),
                        "handoverOtp": existing_otp,
                        "capturedAt": existing_at,
                        "idempotentReplay": true,
                    })),
                );
            }
        }
    }

    if !payload.total_amount.is_finite() || payload.total_amount < 0.0 {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": { "code": "INVALID_ARGUMENT", "message": "totalAmount must be a finite non-negative number." } })),
        );
    }
    let items_arr = match payload.items.as_array() {
        Some(arr) if !arr.is_empty() => arr,
        _ => {
            return (
                StatusCode::BAD_REQUEST,
                Json(json!({ "error": { "code": "INVALID_ARGUMENT", "message": "items must be a non-empty array." } })),
            );
        }
    };
    let mut computed_total = 0.0f64;
    let mut all_items_priced = true;
    for item in items_arr {
        let qty = item
            .get("qty")
            .or_else(|| item.get("quantity"))
            .and_then(|v| v.as_f64())
            .unwrap_or(0.0);
        if !qty.is_finite() || qty <= 0.0 {
            return (
                StatusCode::BAD_REQUEST,
                Json(json!({ "error": { "code": "INVALID_ARGUMENT", "message": "Each order item must have a positive finite quantity." } })),
            );
        }
        let price_opt = item
            .get("unitPrice")
            .or_else(|| item.get("unitPriceInr"))
            .or_else(|| item.get("retailInr"))
            .or_else(|| item.get("priceInr"))
            .or_else(|| item.get("price"))
            .and_then(|v| v.as_f64());
        if let Some(p) = price_opt {
            if !p.is_finite() || p < 0.0 {
                return (
                    StatusCode::BAD_REQUEST,
                    Json(json!({ "error": { "code": "INVALID_ARGUMENT", "message": "Item unit price must be a finite non-negative number." } })),
                );
            }
            computed_total += qty * p;
        } else {
            all_items_priced = false;
        }
    }
    let authoritative_total = if all_items_priced && computed_total > 0.0 {
        computed_total
    } else if payload.total_amount > 0.0 {
        payload.total_amount
    } else {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": { "code": "INVALID_ARGUMENT", "message": "Order total must be greater than 0." } })),
        );
    };

    let order_id = format!("ord_{}", Uuid::new_v4().simple());
    let now = Utc::now();
    let now_str = now.to_rfc3339();
    let status = "placed".to_string();
    let otp_num = (Uuid::new_v4().as_u128() % 900_000) + 100_000;
    let handover_otp = format!("{:06}", otp_num);
    let payment_status = if payload.payment_type == "online" { "pending_payment" } else { "unpaid" };
    let buyer_id = if caller_role == "buyer" && !caller_uid.is_empty() {
        caller_uid.to_string()
    } else {
        payload.buyer_id.clone()
    };

    let delivery_address = payload
        .delivery_address
        .unwrap_or_else(|| json!({ "village": "rural_default" }));

    let order_doc = json!({
        "orderId": order_id,
        "buyerId": buyer_id,
        "merchantId": payload.merchant_id,
        "supplierId": payload.supplier_id,
        "gigId": payload.gig_id,
        "fulfillmentMode": "merchant_pickup",
        "status": status,
        "paymentType": payload.payment_type,
        "paymentStatus": payment_status,
        "handoverOtp": handover_otp,
        "totalAmount": authoritative_total,
        "items": payload.items,
        "deliveryAddress": delivery_address,
        "capturedAt": now_str,
    });

    let outbox_event = OutboxEvent {
        id: Uuid::new_v4().to_string(),
        service: "orders-service".to_string(),
        aggregate_type: "Order".to_string(),
        aggregate_id: order_id.clone(),
        operation: "CREATE".to_string(),
        payload: order_doc.clone(),
        firestore_collection: "Orders".to_string(),
        created_at: now,
        synced_at: None,
    };

    // Atomic SQLite transaction: Order insert + Outbox event
    {
        let tx = match conn.transaction() {
            Ok(tx) => tx,
            Err(e) => {
                return (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    Json(json!({ "error": "Failed opening transaction", "details": e.to_string() })),
                );
            }
        };

        let res = tx.execute(
            "INSERT INTO orders (
                    order_id, buyer_id, merchant_id, supplier_id, gig_id,
                    status, payment_type, payment_status, handover_otp, fulfillment_mode,
                    total_amount, items, delivery_address,
                    credit_hold_id, payment_intent_id, idempotency_key, captured_at, updated_at
                ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, 'merchant_pickup', ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17)",
            rusqlite::params![
                order_id,
                buyer_id,
                payload.merchant_id,
                payload.supplier_id,
                payload.gig_id,
                status,
                payload.payment_type,
                payment_status,
                handover_otp,
                authoritative_total,
                payload.items.to_string(),
                delivery_address.to_string(),
                payload.credit_hold_id,
                payload.payment_intent_id,
                idempotency_key,
                now_str,
                now_str,
            ],
        );

        if let Err(e) = res {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(json!({ "error": "Failed inserting order", "details": e.to_string() })),
            );
        }

        if let Err(e) = insert_outbox_event(&tx, &outbox_event) {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(json!({ "error": "Failed recording outbox", "details": e.to_string() })),
            );
        }

        // Notify Supplier and Merchant of new retail order (order.placed)
        for (rec_uid, rec_role) in [
            (payload.supplier_id.as_deref().unwrap_or(""), "supplier"),
            (payload.merchant_id.as_deref().unwrap_or(""), "merchant"),
        ] {
            if !rec_uid.is_empty() {
                let nid = format!("notif_{}", Uuid::new_v4().simple());
                let _ = enqueue_outbox(
                    &tx,
                    "orders-service",
                    "Notification",
                    &nid,
                    "CREATE",
                    &json!({
                        "id": nid,
                        "recipientUid": rec_uid,
                        "recipientRole": rec_role,
                        "category": "order_placed",
                        "title": "New Buyer Retail Order",
                        "body": format!("Order {} placed for merchant shop pickup.", order_id),
                        "orderId": order_id,
                        "gigId": payload.gig_id,
                        "read": false,
                        "createdAt": now_str,
                    }),
                    "Notifications",
                );
            }
        }

        if let Err(e) = tx.commit() {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(json!({ "error": "Failed committing transaction", "details": e.to_string() })),
            );
        }
    }

    info!(order_id = %order_id, "Order created atomically in SQLite with outbox record");
    drop(conn);
    let _ = state.outbox_worker.flush_batch().await;
    (StatusCode::CREATED, Json(order_doc))
}

async fn get_order(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<String>,
) -> impl IntoResponse {
    let caller_role = headers.get("x-user-role").and_then(|v| v.to_str().ok()).unwrap_or("").trim();
    let caller_uid = headers.get("x-user-uid").and_then(|v| v.to_str().ok()).unwrap_or("").trim();
    let caller_supplier_id = headers
        .get("x-supplier-id")
        .or_else(|| headers.get("x-supplier-context"))
        .and_then(|v| v.to_str().ok())
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let conn = match state.pool.get() {
        Ok(c) => c,
        Err(e) => {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(json!({ "error": "Database error", "details": e.to_string() })),
            )
        }
    };

    let mut stmt = match conn.prepare(
        "SELECT order_id, buyer_id, merchant_id, supplier_id, gig_id, driver_uid, handover_otp, status, payment_type, total_amount, items, delivery_address, captured_at
         FROM orders WHERE order_id = ?1",
    ) {
        Ok(s) => s,
        Err(e) => {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(json!({ "error": "Statement error", "details": e.to_string() })),
            )
        }
    };

    let order = stmt.query_row([id], |row| {
        let items_str: String = row.get(10)?;
        let addr_str: String = row.get(11)?;
        Ok(OrderRecord {
            order_id: row.get(0)?,
            buyer_id: row.get(1)?,
            merchant_id: row.get(2)?,
            supplier_id: row.get(3)?,
            gig_id: row.get(4)?,
            driver_uid: row.get(5)?,
            handover_otp: row.get(6)?,
            status: row.get(7)?,
            payment_type: row.get(8)?,
            total_amount: row.get(9)?,
            items: serde_json::from_str(&items_str).unwrap_or(json!([])),
            delivery_address: serde_json::from_str(&addr_str).unwrap_or(json!({})),
            captured_at: row.get(12)?,
        })
    });

    match order {
        Ok(rec) => {
            if !order_visible_to_caller(&rec, caller_role, caller_uid, caller_supplier_id) {
                return (
                    StatusCode::FORBIDDEN,
                    Json(json!({ "error": { "code": "PERMISSION_DENIED", "message": "Access denied." } })),
                );
            }
            let expose_otp = caller_role.eq_ignore_ascii_case("buyer")
                && !caller_uid.is_empty()
                && rec.buyer_id == caller_uid;
            let otp_val = if expose_otp { rec.handover_otp.clone() } else { None };
            let mut body = sanitize_order_for_role(rec, caller_role);
            if let Some(otp) = otp_val {
                if let Some(obj) = body.as_object_mut() {
                    obj.insert("handoverOtp".to_string(), json!(otp));
                    obj.insert("handover_otp".to_string(), json!(otp));
                }
            }
            (StatusCode::OK, Json(body))
        }
        Err(rusqlite::Error::QueryReturnedNoRows) => (
            StatusCode::NOT_FOUND,
            Json(json!({ "error": "Order not found" })),
        ),
        Err(e) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": "Query failed", "details": e.to_string() })),
        ),
    }
}

async fn handle_gig_stock_summary(
    State(state): State<AppState>,
    Path(gig_id): Path<String>,
) -> impl IntoResponse {
    let conn = match state.pool.get() {
        Ok(c) => c,
        Err(e) => {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(json!({ "error": "Database error", "details": e.to_string() })),
            )
        }
    };

    let mut ordered_by_sku: std::collections::HashMap<String, i64> = std::collections::HashMap::new();
    let mut add_items = |raw_items: &str| {
        let parsed: serde_json::Value = serde_json::from_str(raw_items).unwrap_or_else(|_| json!([]));
        if let Some(arr) = parsed.as_array() {
            for item in arr {
                let sku_id = item
                    .get("skuId")
                    .or_else(|| item.get("sku_id"))
                    .or_else(|| item.get("skuCode"))
                    .or_else(|| item.get("productId"))
                    .and_then(|v| v.as_str())
                    .map(str::trim)
                    .unwrap_or("");
                let qty = item
                    .get("qty")
                    .or_else(|| item.get("quantity"))
                    .and_then(|v| v.as_i64())
                    .unwrap_or(0);
                if !sku_id.is_empty() && qty > 0 {
                    *ordered_by_sku.entry(sku_id.to_string()).or_insert(0) += qty;
                }
            }
        }
    };

    if let Ok(mut stmt) = conn.prepare(
        "SELECT items FROM orders WHERE gig_id = ?1 AND LOWER(status) NOT IN ('cancelled', 'rto_initiated', 'rejected')",
    ) {
        if let Ok(rows) = stmt.query_map(rusqlite::params![gig_id], |r| r.get::<_, String>(0)) {
            for raw in rows.flatten() {
                add_items(&raw);
            }
        }
    }

    if let Ok(mut stmt) = conn.prepare(
        "SELECT items_json FROM merchant_wholesale_orders WHERE gig_id = ?1 AND LOWER(status) NOT IN ('cancelled', 'rejected')",
    ) {
        if let Ok(rows) = stmt.query_map(rusqlite::params![gig_id], |r| r.get::<_, String>(0)) {
            for raw in rows.flatten() {
                add_items(&raw);
            }
        }
    }

    let total_ordered: i64 = ordered_by_sku.values().sum();
    (
        StatusCode::OK,
        Json(json!({
            "success": true,
            "gigId": gig_id,
            "orderedBySku": ordered_by_sku,
            "totalOrderedQty": total_ordered,
        })),
    )
}

async fn handle_village_serviceability(
    Path(village_id): Path<String>,
) -> impl IntoResponse {
    let target = village_id.trim();
    let bridge_url = std::env::var("FIREBASE_BRIDGE_URL")
        .unwrap_or_else(|_| "http://firebase-bridge:4050".to_string());
    let client = logikchain_common::BridgeClient::new(bridge_url);
    let users = client.get_collection("UserProfiles", 500).await.unwrap_or_default();
    let merchants: Vec<serde_json::Value> = users
        .into_iter()
        .filter(|u| {
            let role = u.get("role").and_then(|v| v.as_str()).unwrap_or("");
            let status = u.get("status").and_then(|v| v.as_str()).unwrap_or("");
            let is_merchant = role.eq_ignore_ascii_case("merchant");
            let is_active = status.eq_ignore_ascii_case("active") || status.eq_ignore_ascii_case("approved");
            let vid_camel = u.get("villageId").and_then(|v| v.as_str()).unwrap_or("");
            let vid_snake = u.get("village_id").and_then(|v| v.as_str()).unwrap_or("");
            is_merchant && is_active && (vid_camel == target || vid_snake == target)
        })
        .collect();
    let merchant_count = merchants.len();
    let serviceable = merchant_count > 0;
    let message = if serviceable {
        format!("{merchant_count} pickup shop(s) available in this village.")
    } else {
        "Service coming soon — No registered village merchant.".to_string()
    };
    (
        StatusCode::OK,
        Json(json!({
            "success": true,
            "villageId": target,
            "serviceable": serviceable,
            "merchantCount": merchant_count,
            "merchants": merchants,
            "message": message,
        })),
    )
}

async fn list_orders(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> impl IntoResponse {
    let caller_role = headers.get("x-user-role").and_then(|v| v.to_str().ok()).unwrap_or("").trim();
    let caller_uid = headers.get("x-user-uid").and_then(|v| v.to_str().ok()).unwrap_or("").trim();
    let caller_supplier_id = headers
        .get("x-supplier-id")
        .or_else(|| headers.get("x-supplier-context"))
        .and_then(|v| v.to_str().ok())
        .map(str::trim)
        .filter(|s| !s.is_empty());
    if !matches!(
        caller_role.to_ascii_lowercase().as_str(),
        "support" | "buyer" | "merchant" | "supplier" | "vehicle"
    ) {
        return (
            StatusCode::FORBIDDEN,
            Json(json!({ "error": { "code": "PERMISSION_DENIED", "message": "Valid caller role required." } })),
        );
    }
    let conn = match state.pool.get() {
        Ok(c) => c,
        Err(e) => {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(json!({ "error": "Database error", "details": e.to_string() })),
            )
        }
    };

    let mut stmt = match conn.prepare(
        "SELECT order_id, buyer_id, merchant_id, supplier_id, gig_id, driver_uid, status, payment_type, total_amount, items, delivery_address, captured_at
         FROM orders ORDER BY captured_at DESC LIMIT 200",
    ) {
        Ok(s) => s,
        Err(e) => {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(json!({ "error": "Statement error", "details": e.to_string() })),
            )
        }
    };

    let rows = stmt.query_map([], |row| {
        let items_str: String = row.get(9)?;
        let addr_str: String = row.get(10)?;
        Ok(OrderRecord {
            order_id: row.get(0)?,
            buyer_id: row.get(1)?,
            merchant_id: row.get(2)?,
            supplier_id: row.get(3)?,
            gig_id: row.get(4)?,
            driver_uid: row.get(5)?,
            handover_otp: None,
            status: row.get(6)?,
            payment_type: row.get(7)?,
            total_amount: row.get(8)?,
            items: serde_json::from_str(&items_str).unwrap_or(json!([])),
            delivery_address: serde_json::from_str(&addr_str).unwrap_or(json!({})),
            captured_at: row.get(11)?,
        })
    });

    let mut list = Vec::new();
    if let Ok(r_iter) = rows {
        for item in r_iter.flatten() {
            if !order_visible_to_caller(&item, caller_role, caller_uid, caller_supplier_id) {
                continue;
            }
            list.push(sanitize_order_for_role(item, caller_role));
            if list.len() >= 50 {
                break;
            }
        }
    }

    (StatusCode::OK, Json(json!(list)))
}

fn upsert_order_from_firestore(
    conn: &rusqlite::Connection,
    doc_id: &str,
    data: &serde_json::Value,
) -> Result<(), rusqlite::Error> {
    let order_id = data
        .get("orderId")
        .or_else(|| data.get("order_id"))
        .and_then(|v| v.as_str())
        .filter(|s| !s.trim().is_empty())
        .unwrap_or(doc_id);
    let buyer_id = data
        .get("buyerId")
        .or_else(|| data.get("buyer_id"))
        .and_then(|v| v.as_str())
        .unwrap_or("");
    let merchant_id = data
        .get("merchantId")
        .or_else(|| data.get("merchant_id"))
        .and_then(|v| v.as_str());
    let supplier_id = data
        .get("supplierId")
        .or_else(|| data.get("supplier_id"))
        .and_then(|v| v.as_str());
    let gig_id = data
        .get("gigId")
        .or_else(|| data.get("gig_id"))
        .and_then(|v| v.as_str());
    let driver_uid = data
        .get("driverUid")
        .or_else(|| data.get("driver_uid"))
        .or_else(|| data.get("driverId"))
        .and_then(|v| v.as_str());
    let status = data
        .get("status")
        .and_then(|v| v.as_str())
        .unwrap_or("placed");
    let payment_type = data
        .get("paymentType")
        .or_else(|| data.get("payment_type"))
        .and_then(|v| v.as_str())
        .unwrap_or("online");
    let payment_status = data
        .get("paymentStatus")
        .or_else(|| data.get("payment_status"))
        .and_then(|v| v.as_str())
        .unwrap_or(if payment_type == "online" { "pending_payment" } else { "unpaid" });
    let handover_otp = data
        .get("handoverOtp")
        .or_else(|| data.get("handover_otp"))
        .and_then(|v| v.as_str());
    let fulfillment_mode = data
        .get("fulfillmentMode")
        .or_else(|| data.get("fulfillment_mode"))
        .and_then(|v| v.as_str())
        .unwrap_or("merchant_pickup");
    let total_amount = data
        .get("totalAmount")
        .or_else(|| data.get("total_amount"))
        .and_then(|v| v.as_f64())
        .unwrap_or(0.0);
    let items_str = data
        .get("items")
        .map(|v| v.to_string())
        .unwrap_or_else(|| "[]".to_string());
    let addr_str = data
        .get("deliveryAddress")
        .or_else(|| data.get("delivery_address"))
        .map(|v| v.to_string())
        .unwrap_or_else(|| "{}".to_string());
    let captured_at = data
        .get("capturedAt")
        .or_else(|| data.get("captured_at"))
        .and_then(|v| v.as_str())
        .map(|s| s.to_string())
        .unwrap_or_else(|| Utc::now().to_rfc3339());
    let now_str = Utc::now().to_rfc3339();

    conn.execute(
        "INSERT INTO orders (
            order_id, buyer_id, merchant_id, supplier_id, gig_id, driver_uid,
            status, payment_type, payment_status, handover_otp, fulfillment_mode,
            total_amount, items, delivery_address, captured_at, updated_at
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16)
         ON CONFLICT(order_id) DO UPDATE SET
            buyer_id = CASE WHEN excluded.buyer_id != '' THEN excluded.buyer_id ELSE orders.buyer_id END,
            merchant_id = COALESCE(excluded.merchant_id, orders.merchant_id),
            supplier_id = COALESCE(excluded.supplier_id, orders.supplier_id),
            gig_id = COALESCE(excluded.gig_id, orders.gig_id),
            driver_uid = COALESCE(excluded.driver_uid, orders.driver_uid),
            status = excluded.status,
            payment_type = excluded.payment_type,
            payment_status = COALESCE(excluded.payment_status, orders.payment_status),
            handover_otp = COALESCE(excluded.handover_otp, orders.handover_otp),
            total_amount = excluded.total_amount,
            items = excluded.items,
            delivery_address = excluded.delivery_address,
            updated_at = excluded.updated_at",
        rusqlite::params![
            order_id,
            buyer_id,
            merchant_id,
            supplier_id,
            gig_id,
            driver_uid,
            status,
            payment_type,
            payment_status,
            handover_otp,
            fulfillment_mode,
            total_amount,
            items_str,
            addr_str,
            captured_at,
            now_str,
        ],
    )?;
    Ok(())
}

async fn reconcile_orders_from_firestore(state: &AppState) -> Result<(usize, usize, usize), String> {
    let client = BridgeClient::new(state.bridge_url.clone());
    let remote_docs = client.get_collection("Orders", 500).await?;
    let remote_count = remote_docs.len();
    let mut remote_ids: std::collections::HashSet<String> = std::collections::HashSet::new();

    let conn = state.pool.get().map_err(|e| e.to_string())?;
    let mut upserted: usize = 0;
    for doc in &remote_docs {
        let doc_id = doc
            .get("id")
            .or_else(|| doc.get("orderId"))
            .or_else(|| doc.get("order_id"))
            .and_then(|v| v.as_str())
            .unwrap_or("");
        if doc_id.is_empty() {
            continue;
        }
        remote_ids.insert(doc_id.to_string());
        if upsert_order_from_firestore(&conn, doc_id, doc).is_ok() {
            upserted += 1;
        } else {
            record_sync_error(&conn);
        }
    }

    // Prune local rows deleted in Firestore, preserving rows with unsynced pending outbox events
    let pending_ids: std::collections::HashSet<String> = conn
        .prepare("SELECT aggregate_id FROM outbox_events WHERE firestore_collection = 'Orders' AND synced_at IS NULL")
        .ok()
        .and_then(|mut stmt| {
            stmt.query_map([], |r| r.get::<_, String>(0))
                .ok()
                .map(|rows| rows.flatten().collect())
        })
        .unwrap_or_default();

    let local_ids: Vec<String> = conn
        .prepare("SELECT order_id FROM orders")
        .ok()
        .and_then(|mut stmt| {
            stmt.query_map([], |r| r.get::<_, String>(0))
                .ok()
                .map(|rows| rows.flatten().collect())
        })
        .unwrap_or_default();

    let mut deleted: usize = 0;
    for local_id in local_ids {
        if !remote_ids.contains(&local_id) && !pending_ids.contains(&local_id) {
            if conn.execute("DELETE FROM orders WHERE order_id = ?1", rusqlite::params![local_id]).is_ok() {
                deleted += 1;
            }
        }
    }

    record_reconcile_run(&conn);
    Ok((upserted, deleted, remote_count))
}

async fn handle_reconcile(State(state): State<AppState>) -> impl IntoResponse {
    match reconcile_orders_from_firestore(&state).await {
        Ok((upserted, deleted, remote_count)) => (
            StatusCode::OK,
            Json(json!({
                "reconciled": true,
                "service": state.service_name,
                "collection": "Orders",
                "remoteCount": remote_count,
                "upserted": upserted,
                "deleted": deleted,
                "timestamp": Utc::now().to_rfc3339(),
            })),
        ),
        Err(e) => {
            if let Ok(conn) = state.pool.get() {
                record_sync_error(&conn);
            }
            (
                StatusCode::BAD_GATEWAY,
                Json(json!({ "reconciled": false, "error": e })),
            )
        }
    }
}

async fn handle_inbound_sync(
    State(state): State<AppState>,
    Json(payload): Json<InboundSyncPayload>,
) -> impl IntoResponse {
    info!(
        doc_id = %payload.id,
        collection = %payload.collection,
        change_type = %payload.change_type,
        "Applying inbound mutation (Sync Contract v2) from Firebase Bridge into local SQLite"
    );

    let conn = match state.pool.get() {
        Ok(c) => c,
        Err(e) => {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(json!({ "error": "Database error", "details": e.to_string() })),
            )
        }
    };

    if payload.collection == "Orders" {
        if is_delete_change(&payload.change_type) {
            match conn.execute("DELETE FROM orders WHERE order_id = ?1", rusqlite::params![payload.id]) {
                Ok(rows) => {
                    record_inbound_delete(&conn);
                    return (
                        StatusCode::OK,
                        Json(json!({ "status": "deleted", "id": payload.id, "affected": rows })),
                    );
                }
                Err(e) => {
                    record_sync_error(&conn);
                    return (
                        StatusCode::INTERNAL_SERVER_ERROR,
                        Json(json!({ "error": "Delete failed", "details": e.to_string() })),
                    );
                }
            }
        }

        match upsert_order_from_firestore(&conn, &payload.id, &payload.data) {
            Ok(_) => {
                record_inbound_upsert(&conn);
                return (
                    StatusCode::OK,
                    Json(json!({ "status": "upserted", "id": payload.id })),
                );
            }
            Err(e) => {
                record_sync_error(&conn);
                return (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    Json(json!({ "error": "Upsert failed", "details": e.to_string() })),
                );
            }
        }
    }

    (StatusCode::OK, Json(json!({ "status": "acknowledged", "id": payload.id })))
}

#[derive(Debug, Deserialize)]
struct GigOrdersQuery {
    #[serde(rename = "villageId")]
    village_id: Option<String>,
    #[serde(rename = "merchantId")]
    merchant_id: Option<String>,
}

async fn list_gig_orders(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(gig_id): Path<String>,
    Query(query): Query<GigOrdersQuery>,
) -> impl IntoResponse {
    let caller_role = headers.get("x-user-role").and_then(|h| h.to_str().ok()).unwrap_or("");
    let is_driver = caller_role.eq_ignore_ascii_case("vehicle");
    let conn = match state.pool.get() {
        Ok(c) => c,
        Err(e) => return (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))),
    };
    let mut stmt = match conn.prepare(
        "SELECT order_id, buyer_id, merchant_id, supplier_id, status, payment_type, total_amount, items, delivery_address, undelivered_reason_code, undelivered_reason_text
         FROM orders WHERE gig_id = ?1 ORDER BY captured_at ASC",
    ) {
        Ok(s) => s,
        Err(e) => return (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))),
    };
    let rows = stmt.query_map(rusqlite::params![gig_id], |r| {
        let oid: String = r.get(0)?;
        let buyer_id: String = r.get(1)?;
        let merchant_id: Option<String> = r.get(2)?;
        let _supplier_id: Option<String> = r.get(3)?;
        let status: String = r.get(4)?;
        let payment_type: String = r.get(5)?;
        let total_amount: f64 = r.get(6)?;
        let items_raw: String = r.get(7)?;
        let addr_raw: String = r.get(8)?;
        let reason_code: Option<String> = r.get(9).unwrap_or(None);
        let reason_text: Option<String> = r.get(10).unwrap_or(None);
        let items: serde_json::Value = serde_json::from_str(&items_raw).unwrap_or_else(|_| json!([]));
        let addr: serde_json::Value = serde_json::from_str(&addr_raw).unwrap_or_else(|_| json!({}));
        let village_id = addr.get("villageId").and_then(|v| v.as_str()).unwrap_or("").to_string();
        let merchant_name = addr.get("merchantName").and_then(|v| v.as_str()).unwrap_or("Merchant").to_string();
        let recipient_name = addr.get("recipientName").and_then(|v| v.as_str()).unwrap_or(&buyer_id).to_string();
        let collection_amount = if payment_type.eq_ignore_ascii_case("cod")
            || payment_type.eq_ignore_ascii_case("cash")
            || payment_type.eq_ignore_ascii_case("cash_on_pickup")
        {
            total_amount
        } else {
            0.0
        };
        let raw_status = status.to_lowercase();
        let delivery_status = if is_driver && raw_status == "disputed" {
            "submitted".to_string()
        } else {
            raw_status
        };
        Ok(json!({
            "id": oid,
            "gigId": gig_id,
            "villageId": village_id,
            "merchantId": merchant_id.unwrap_or_default(),
            "merchantName": merchant_name,
            "recipientName": recipient_name,
            "items": items,
            "collectionAmount": collection_amount,
            "currency": "INR",
            "deliveryStatus": delivery_status,
            "undeliveredReasonCode": reason_code,
            "undeliveredReasonText": reason_text,
        }))
    });
    let mut orders = Vec::new();
    if let Ok(iter) = rows {
        for o in iter.flatten() {
            if let Some(ref vid) = query.village_id {
                if o.get("villageId").and_then(|v| v.as_str()) != Some(vid.as_str()) {
                    continue;
                }
            }
            if let Some(ref mid) = query.merchant_id {
                if o.get("merchantId").and_then(|v| v.as_str()) != Some(mid.as_str()) {
                    continue;
                }
            }
            orders.push(o);
        }
    }
    (StatusCode::OK, Json(json!({ "orders": orders })))
}

async fn create_delivery_submission(
    State(state): State<AppState>,
    headers: axum::http::HeaderMap,
    Path(gig_id): Path<String>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let caller_uid = headers.get("x-user-uid").and_then(|h| h.to_str().ok()).unwrap_or("");
    let caller_role = headers.get("x-user-role").and_then(|h| h.to_str().ok()).unwrap_or("");
    let caller_status = headers.get("x-user-status").and_then(|h| h.to_str().ok()).unwrap_or("");
    if caller_role == "vehicle" && caller_status != "approved" {
        return (StatusCode::FORBIDDEN, Json(json!({ "error": { "code": "PERMISSION_DENIED", "message": "Approved driver profile required." } })));
    }
    let village_id = payload.get("villageId").and_then(|v| v.as_str()).map(str::trim).unwrap_or("");
    let merchant_id = payload.get("merchantId").and_then(|v| v.as_str()).map(str::trim).unwrap_or("");
    let idempotency_key = payload.get("idempotencyKey").and_then(|v| v.as_str()).map(str::trim).unwrap_or("");
    let order_ids: Vec<String> = payload
        .get("orderIds")
        .and_then(|v| v.as_array())
        .map(|arr| arr.iter().filter_map(|x| x.as_str().map(String::from)).collect())
        .unwrap_or_default();
    if village_id.is_empty() || merchant_id.is_empty() || idempotency_key.is_empty() || order_ids.is_empty() {
        return (StatusCode::BAD_REQUEST, Json(json!({ "error": { "code": "INVALID_ARGUMENT", "message": "villageId, merchantId, non-empty orderIds, and idempotencyKey are required." } })));
    }

    let conn = match state.pool.get() {
        Ok(c) => c,
        Err(e) => return (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))),
    };
    let submission_id = format!("sub_{}", Uuid::new_v4().simple());
    let now = chrono::Utc::now().to_rfc3339();
    let order_ids_json = serde_json::to_string(&order_ids).unwrap_or_else(|_| "[]".to_string());
    let supplier_id: String = conn
        .query_row("SELECT COALESCE(supplier_id, '') FROM orders WHERE order_id = ?1", rusqlite::params![order_ids[0]], |r| r.get(0))
        .unwrap_or_default();

    let mut collection_amount_due: f64 = 0.0;
    for oid in &order_ids {
        let amt: f64 = conn
            .query_row(
                "SELECT CASE WHEN LOWER(payment_type) IN ('cod', 'cash', 'cash_on_pickup') THEN total_amount ELSE 0 END FROM orders WHERE order_id = ?1",
                rusqlite::params![oid],
                |r| r.get(0),
            )
            .unwrap_or(0.0);
        collection_amount_due += amt;
    }
    let collection_status = payload
        .get("collectionStatus")
        .and_then(|v| v.as_str())
        .unwrap_or(if collection_amount_due > 0.0 { "collected_full" } else { "not_applicable" });
    if !matches!(collection_status, "collected_full" | "partial" | "deferred" | "not_applicable") {
        return (StatusCode::BAD_REQUEST, Json(json!({ "error": { "code": "INVALID_ARGUMENT", "message": "Invalid collectionStatus." } })));
    }
    let collected_amount = payload
        .get("collectedAmount")
        .and_then(|v| v.as_f64())
        .unwrap_or(if collection_status == "collected_full" { collection_amount_due } else { 0.0 });
    if collected_amount < 0.0 {
        return (StatusCode::BAD_REQUEST, Json(json!({ "error": { "code": "INVALID_ARGUMENT", "message": "collectedAmount must be >= 0." } })));
    }
    let collection_note = payload.get("collectionNote").and_then(|v| v.as_str()).map(str::trim).filter(|s| !s.is_empty());

    if let Err(e) = conn.execute(
        "INSERT INTO merchant_delivery_submissions (id, gig_id, village_id, merchant_id, driver_uid, supplier_id, order_ids_json, idempotency_key, status, submitted_at, collection_amount_due, collection_status, collected_amount, collection_note)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 'submitted', ?9, ?10, ?11, ?12, ?13)",
        rusqlite::params![submission_id, gig_id, village_id, merchant_id, caller_uid, supplier_id, order_ids_json, idempotency_key, now, collection_amount_due, collection_status, collected_amount, collection_note],
    ) {
        return (StatusCode::CONFLICT, Json(json!({ "error": { "code": "DUPLICATE_OR_DB_ERROR", "message": e.to_string() } })));
    }
    for oid in &order_ids {
        let _ = conn.execute(
            "UPDATE orders SET status = 'submitted', delivered_at = ?1, updated_at = datetime('now') WHERE order_id = ?2 AND gig_id = ?3 AND merchant_id = ?4",
            rusqlite::params![now, oid, gig_id, merchant_id],
        );
    }

    let sub_doc = json!({
        "id": submission_id,
        "gigId": gig_id,
        "villageId": village_id,
        "merchantId": merchant_id,
        "driverUid": caller_uid,
        "supplierId": supplier_id,
        "orderIds": order_ids,
        "collectionAmountDue": collection_amount_due,
        "collectionStatus": collection_status,
        "collectedAmount": collected_amount,
        "collectionNote": collection_note,
        "idempotencyKey": idempotency_key,
        "status": "submitted",
        "submittedAt": now,
    });
    let _ = enqueue_outbox(&conn, "orders-service", "MerchantDeliverySubmission", &submission_id, "UPSERT", &sub_doc, "MerchantDeliverySubmissions");
    (StatusCode::CREATED, Json(json!({ "submission": sub_doc })))
}

async fn submit_order_disposition(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(gig_id): Path<String>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let caller_role = headers.get("x-user-role").and_then(|h| h.to_str().ok()).unwrap_or("");
    let caller_status = headers.get("x-user-status").and_then(|h| h.to_str().ok()).unwrap_or("");
    if caller_role == "vehicle" && caller_status != "approved" {
        return (StatusCode::FORBIDDEN, Json(json!({ "error": { "code": "PERMISSION_DENIED", "message": "Approved driver profile required." } })));
    }
    let village_id = payload.get("villageId").and_then(|v| v.as_str()).map(str::trim).unwrap_or("");
    let merchant_id = payload.get("merchantId").and_then(|v| v.as_str()).map(str::trim).unwrap_or("");
    let status = payload.get("status").and_then(|v| v.as_str()).unwrap_or("");
    let reason_code = payload.get("reasonCode").and_then(|v| v.as_str()).unwrap_or("");
    let reason_text = payload.get("reasonText").and_then(|v| v.as_str()).map(str::trim).filter(|s| !s.is_empty());
    let order_ids: Vec<String> = payload
        .get("orderIds")
        .and_then(|v| v.as_array())
        .map(|arr| arr.iter().filter_map(|x| x.as_str().map(String::from)).collect())
        .unwrap_or_default();

    if village_id.is_empty() || merchant_id.is_empty() || order_ids.is_empty() || status != "failed_undelivered" {
        return (StatusCode::BAD_REQUEST, Json(json!({ "error": { "code": "INVALID_ARGUMENT", "message": "villageId, merchantId, non-empty orderIds, and status='failed_undelivered' are required." } })));
    }
    if !matches!(reason_code, "shop_closed" | "recipient_unavailable" | "order_refused" | "damaged_item" | "address_issue" | "other") {
        return (StatusCode::BAD_REQUEST, Json(json!({ "error": { "code": "INVALID_ARGUMENT", "message": "Invalid reasonCode." } })));
    }
    if reason_code == "other" && reason_text.is_none() {
        return (StatusCode::BAD_REQUEST, Json(json!({ "error": { "code": "INVALID_ARGUMENT", "message": "reasonText is required when reasonCode is 'other'." } })));
    }

    let conn = match state.pool.get() {
        Ok(c) => c,
        Err(e) => return (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))),
    };
    let now = chrono::Utc::now().to_rfc3339();
    for oid in &order_ids {
        let _ = conn.execute(
            "UPDATE orders SET status = 'failed_undelivered', undelivered_reason_code = ?1, undelivered_reason_text = ?2, updated_at = datetime('now')
             WHERE order_id = ?3 AND gig_id = ?4 AND merchant_id = ?5",
            rusqlite::params![reason_code, reason_text, oid, gig_id, merchant_id],
        );
        let _ = enqueue_outbox(
            &conn,
            "orders-service",
            "Order",
            oid,
            "UPDATE",
            &json!({
                "deliveryStatus": "failed_undelivered",
                "undeliveredReasonCode": reason_code,
                "undeliveredReasonText": reason_text,
                "updatedAt": now,
            }),
            "Orders",
        );
    }
    (StatusCode::OK, Json(json!({ "success": true, "updatedOrderIds": order_ids, "status": "failed_undelivered", "reasonCode": reason_code, "reasonText": reason_text })))
}

async fn acknowledge_delivery_submission(
    State(state): State<AppState>,
    Path(submission_id): Path<String>,
) -> impl IntoResponse {
    let conn = match state.pool.get() {
        Ok(c) => c,
        Err(e) => return (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))),
    };
    let now = chrono::Utc::now().to_rfc3339();
    let updated = conn
        .execute(
            "UPDATE merchant_delivery_submissions SET status = 'acknowledged', acknowledged_at = ?1 WHERE id = ?2 AND status = 'submitted'",
            rusqlite::params![now, submission_id],
        )
        .unwrap_or(0);
    if updated == 0 {
        return (StatusCode::NOT_FOUND, Json(json!({ "error": { "code": "NOT_FOUND", "message": "Submitted delivery not found." } })));
    }
    let _ = enqueue_outbox(&conn, "orders-service", "MerchantDeliverySubmission", &submission_id, "UPDATE", &json!({ "status": "acknowledged", "acknowledgedAt": now }), "MerchantDeliverySubmissions");
    (StatusCode::OK, Json(json!({ "success": true, "status": "acknowledged", "acknowledgedAt": now })))
}

async fn dispute_delivery_submission(
    State(state): State<AppState>,
    headers: axum::http::HeaderMap,
    Path(submission_id): Path<String>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let caller_uid = headers.get("x-user-uid").and_then(|h| h.to_str().ok()).unwrap_or("");
    let reason = payload.get("reason").and_then(|v| v.as_str()).map(str::trim).unwrap_or("");
    if reason.is_empty() {
        return (StatusCode::BAD_REQUEST, Json(json!({ "error": { "code": "INVALID_ARGUMENT", "message": "Dispute reason is required." } })));
    }
    let conn = match state.pool.get() {
        Ok(c) => c,
        Err(e) => return (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))),
    };
    let row: Result<(String, String, String, String), _> = conn.query_row(
        "SELECT gig_id, driver_uid, supplier_id, order_ids_json FROM merchant_delivery_submissions WHERE id = ?1",
        rusqlite::params![submission_id],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
    );
    let (gig_id, driver_uid, supplier_id, order_ids_json) = match row {
        Ok(v) => v,
        Err(_) => return (StatusCode::NOT_FOUND, Json(json!({ "error": { "code": "NOT_FOUND", "message": "Delivery submission not found." } }))),
    };
    let now = chrono::Utc::now().to_rfc3339();
    let _ = conn.execute(
        "UPDATE merchant_delivery_submissions SET status = 'disputed', dispute_reason = ?1, disputed_at = ?2, disputed_by_uid = ?3 WHERE id = ?4",
        rusqlite::params![reason, now, caller_uid, submission_id],
    );
    let order_ids: Vec<String> = serde_json::from_str(&order_ids_json).unwrap_or_default();
    for oid in &order_ids {
        let _ = conn.execute("UPDATE orders SET status = 'disputed', updated_at = datetime('now') WHERE order_id = ?1", rusqlite::params![oid]);
    }
    let _ = enqueue_outbox(
        &conn,
        "orders-service",
        "MerchantDeliverySubmission",
        &submission_id,
        "UPDATE",
        &json!({ "status": "disputed", "disputeReason": reason, "disputedAt": now, "disputedByUid": caller_uid }),
        "MerchantDeliverySubmissions",
    );
    let audit_id = format!("aud_{}", Uuid::new_v4().simple());
    let _ = enqueue_outbox(
        &conn,
        "orders-service",
        "AuditLogEntry",
        &audit_id,
        "CREATE",
        &json!({ "id": audit_id, "actorUid": caller_uid, "action": "DISPUTE_DELIVERY_SUBMISSION", "targetId": submission_id, "reason": reason, "createdAt": now }),
        "AuditLogEntries",
    );
    // Drivers do NOT receive merchant dispute notifications; Supplier handles resolution (offline if needed).
    let _ = driver_uid;
    for (recipient_role, recipient_uid) in [("supplier", supplier_id.as_str()), ("support", "support")] {
        if recipient_uid.is_empty() {
            continue;
        }
        let nid = format!("notif_{}", Uuid::new_v4().simple());
        let _ = enqueue_outbox(
            &conn,
            "orders-service",
            "Notification",
            &nid,
            "CREATE",
            &json!({
                "id": nid,
                "recipientUid": recipient_uid,
                "recipientRole": recipient_role,
                "category": "delivery_disputed",
                "title": "Delivery Submission Disputed",
                "body": format!("Merchant disputed delivery submission {}: {}", submission_id, reason),
                "gigId": gig_id,
                "submissionId": submission_id,
                "read": false,
                "createdAt": now,
            }),
            "Notifications",
        );
    }
    (StatusCode::OK, Json(json!({ "success": true, "status": "disputed", "disputeReason": reason, "disputedAt": now })))
}

async fn list_merchant_wholesale_orders(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> impl IntoResponse {
    let caller_uid = headers.get("x-user-uid").and_then(|h| h.to_str().ok()).unwrap_or("").trim().to_string();
    let conn = match state.pool.get() {
        Ok(c) => c,
        Err(e) => return (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } }))),
    };
    let mut stmt = match conn.prepare(
        "SELECT id, gig_id, pamphlet_id, supplier_id, merchant_id, village_id, items_json, total_amount, payment_method, payment_status, status, returned_qty_json, created_at, updated_at, delivered_at
         FROM merchant_wholesale_orders
         WHERE (?1 = '' OR merchant_id = ?1)
         ORDER BY created_at DESC LIMIT 100",
    ) {
        Ok(s) => s,
        Err(e) => return (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } }))),
    };
    let orders: Vec<serde_json::Value> = stmt
        .query_map(rusqlite::params![caller_uid], |row| {
            let items: serde_json::Value = serde_json::from_str(&row.get::<_, String>(6).unwrap_or_else(|_| "[]".into())).unwrap_or(json!([]));
            let returned: serde_json::Value = serde_json::from_str(&row.get::<_, String>(11).unwrap_or_else(|_| "{}".into())).unwrap_or(json!({}));
            Ok(json!({
                "id": row.get::<_, String>(0)?,
                "gigId": row.get::<_, String>(1)?,
                "pamphletId": row.get::<_, Option<String>>(2).unwrap_or(None),
                "supplierId": row.get::<_, String>(3)?,
                "merchantId": row.get::<_, String>(4)?,
                "villageId": row.get::<_, Option<String>>(5).unwrap_or(None),
                "items": items,
                "totalAmount": row.get::<_, f64>(7)?,
                "paymentMethod": row.get::<_, String>(8)?,
                "paymentStatus": row.get::<_, String>(9)?,
                "status": row.get::<_, String>(10)?,
                "returnedQtyByProduct": returned,
                "createdAt": row.get::<_, String>(12)?,
                "updatedAt": row.get::<_, String>(13)?,
                "deliveredAt": row.get::<_, Option<String>>(14).unwrap_or(None),
            }))
        })
        .map(|rows| rows.filter_map(|r| r.ok()).collect())
        .unwrap_or_default();
    (StatusCode::OK, Json(json!({ "success": true, "orders": orders })))
}

async fn create_merchant_wholesale_order(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let caller_uid = headers.get("x-user-uid").and_then(|h| h.to_str().ok()).unwrap_or("merchant_demo").trim().to_string();
    let gig_id = payload.get("gigId").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
    let payment_method = payload.get("paymentMethod").and_then(|v| v.as_str()).unwrap_or("cod");
    if gig_id.is_empty() || !matches!(payment_method, "credit" | "cod" | "online") {
        return (StatusCode::BAD_REQUEST, Json(json!({ "error": { "code": "INVALID_ARGUMENT", "message": "Valid gigId and paymentMethod (credit|cod|online) are required." } })));
    }
    if let Some(cutoff_str) = payload.get("wholesaleOrderCutoffAt").and_then(|v| v.as_str()) {
        if let Ok(cutoff_dt) = chrono::DateTime::parse_from_rfc3339(cutoff_str) {
            if Utc::now() > cutoff_dt.with_timezone(&Utc) {
                return (StatusCode::CONFLICT, Json(json!({ "error": { "code": "ORDER_CUTOFF_PASSED", "message": "Wholesale order cutoff time has passed for this gig." } })));
            }
        }
    }
    let items_arr = payload.get("items").and_then(|v| v.as_array()).cloned().unwrap_or_default();
    if items_arr.is_empty() {
        return (StatusCode::BAD_REQUEST, Json(json!({ "error": { "code": "INVALID_ARGUMENT", "message": "At least one item is required." } })));
    }
    let mut total_amount = 0.0f64;
    let mut normalized_items = Vec::new();
    for it in items_arr {
        let qty = it.get("quantity").or_else(|| it.get("qty")).and_then(|v| v.as_f64()).unwrap_or(0.0);
        let unit_price = it.get("unitPrice").or_else(|| it.get("unitPriceInr")).and_then(|v| v.as_f64()).unwrap_or(0.0);
        if !qty.is_finite() || qty <= 0.0 || !unit_price.is_finite() || unit_price <= 0.0 {
            return (StatusCode::BAD_REQUEST, Json(json!({ "error": { "code": "INVALID_ARGUMENT", "message": "Each wholesale item requires positive finite quantity and unitPrice." } })));
        }
        let line_total = qty * unit_price;
        total_amount += line_total;
        normalized_items.push(json!({
            "productId": it.get("productId").and_then(|v| v.as_str()).unwrap_or(""),
            "name": it.get("name").and_then(|v| v.as_str()).unwrap_or("Wholesale Item"),
            "unit": it.get("unit").and_then(|v| v.as_str()).unwrap_or("unit"),
            "quantity": qty,
            "unitPrice": unit_price,
            "lineTotal": line_total,
        }));
    }
    let payment_status = match payment_method {
        "online" => "pending_payment",
        "credit" => "credit_debited",
        _ => "pending",
    };
    let cutoff_str_opt = payload.get("wholesaleOrderCutoffAt").and_then(|v| v.as_str()).map(str::to_owned);
    let supplier_id = payload.get("supplierId").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let order_id = format!("mwo_{}", Uuid::new_v4().simple());
    let now = Utc::now().to_rfc3339();
    let idem = payload.get("idempotencyKey").and_then(|v| v.as_str()).map(str::to_owned);
    let conn = match state.pool.get() {
        Ok(c) => c,
        Err(e) => return (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } }))),
    };
    if let Err(e) = conn.execute(
        "INSERT INTO merchant_wholesale_orders (id, gig_id, pamphlet_id, supplier_id, merchant_id, village_id, items_json, total_amount, payment_method, payment_status, status, wholesale_order_cutoff_at, idempotency_key, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, 'placed', ?11, ?12, ?13, ?13)",
        rusqlite::params![
            order_id,
            gig_id,
            payload.get("pamphletId").and_then(|v| v.as_str()),
            supplier_id,
            caller_uid,
            payload.get("villageId").and_then(|v| v.as_str()),
            serde_json::to_string(&normalized_items).unwrap_or_else(|_| "[]".into()),
            total_amount,
            payment_method,
            payment_status,
            cutoff_str_opt,
            idem,
            now
        ],
    ) {
        return (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } })));
    }
    let order_doc = json!({
        "id": order_id,
        "gigId": gig_id,
        "supplierId": supplier_id,
        "merchantId": caller_uid,
        "items": normalized_items,
        "totalAmount": total_amount,
        "paymentMethod": payment_method,
        "paymentStatus": payment_status,
        "status": "placed",
        "createdAt": now,
    });
    let _ = enqueue_outbox(&conn, "orders-service", "MerchantOrder", &order_id, "CREATE", &order_doc, "MerchantOrders");
    if !supplier_id.is_empty() {
        let nid = format!("notif_{}", Uuid::new_v4().simple());
        let _ = enqueue_outbox(
            &conn,
            "orders-service",
            "Notification",
            &nid,
            "CREATE",
            &json!({
                "id": nid,
                "recipientUid": supplier_id,
                "recipientRole": "supplier",
                "category": "wholesale_order_placed",
                "title": "New Merchant Wholesale Order",
                "body": format!("Merchant {} placed wholesale order {} for gig {}", caller_uid, order_id, gig_id),
                "gigId": gig_id,
                "read": false,
                "createdAt": now,
            }),
            "Notifications",
        );
    }
    (StatusCode::CREATED, Json(json!({ "success": true, "order": order_doc })))
}

async fn edit_merchant_wholesale_order(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(merchant_order_id): Path<String>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let caller_uid = headers.get("x-user-uid").and_then(|h| h.to_str().ok()).unwrap_or("").trim().to_string();
    let conn = match state.pool.get() {
        Ok(c) => c,
        Err(e) => return (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } }))),
    };
    let row = conn.query_row(
        "SELECT status, supplier_id, gig_id, items_json, wholesale_order_cutoff_at FROM merchant_wholesale_orders WHERE id = ?1",
        rusqlite::params![merchant_order_id],
        |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?, r.get::<_, String>(3)?, r.get::<_, Option<String>>(4)?)),
    );
    let (cur_status, supplier_id, gig_id, prev_items_json, stored_cutoff) = match row {
        Ok(v) => v,
        Err(_) => return (StatusCode::NOT_FOUND, Json(json!({ "error": { "code": "NOT_FOUND", "message": "Wholesale order not found." } }))),
    };
    if cur_status == "delivered" {
        return (StatusCode::CONFLICT, Json(json!({ "error": { "code": "ORDER_ALREADY_DELIVERED", "message": "Delivered wholesale orders cannot be edited." } })));
    }
    if let Some(cutoff_str) = stored_cutoff.as_deref().or_else(|| payload.get("wholesaleOrderCutoffAt").and_then(|v| v.as_str())) {
        if let Ok(cutoff_dt) = chrono::DateTime::parse_from_rfc3339(cutoff_str) {
            if Utc::now() > cutoff_dt.with_timezone(&Utc) {
                return (StatusCode::CONFLICT, Json(json!({ "error": { "code": "ORDER_CUTOFF_PASSED", "message": "Wholesale order cutoff time has passed for this gig." } })));
            }
        }
    }
    let items_arr = payload.get("items").and_then(|v| v.as_array()).cloned().unwrap_or_default();
    if items_arr.is_empty() {
        return (StatusCode::BAD_REQUEST, Json(json!({ "error": { "code": "INVALID_ARGUMENT", "message": "At least one item is required." } })));
    }
    let mut total_amount = 0.0f64;
    let mut normalized_items = Vec::new();
    for it in &items_arr {
        let qty = it.get("quantity").or_else(|| it.get("qty")).and_then(|v| v.as_f64()).unwrap_or(0.0);
        let unit_price = it.get("unitPrice").or_else(|| it.get("unitPriceInr")).and_then(|v| v.as_f64()).unwrap_or(0.0);
        if !qty.is_finite() || qty <= 0.0 || !unit_price.is_finite() || unit_price <= 0.0 {
            return (StatusCode::BAD_REQUEST, Json(json!({ "error": { "code": "INVALID_ARGUMENT", "message": "Each wholesale item requires positive finite quantity and unitPrice." } })));
        }
        let line_total = qty * unit_price;
        total_amount += line_total;
        normalized_items.push(json!({
            "productId": it.get("productId").and_then(|v| v.as_str()).unwrap_or(""),
            "name": it.get("name").and_then(|v| v.as_str()).unwrap_or("Wholesale Item"),
            "unit": it.get("unit").and_then(|v| v.as_str()).unwrap_or("unit"),
            "quantity": qty,
            "unitPrice": unit_price,
            "lineTotal": line_total,
        }));
    }
    let mut returned_qty = serde_json::Map::new();
    if let Ok(prev_items) = serde_json::from_str::<Vec<serde_json::Value>>(&prev_items_json) {
        for prev in prev_items {
            let pid = prev.get("productId").and_then(|v| v.as_str()).unwrap_or("");
            let prev_q = prev.get("quantity").and_then(|v| v.as_f64()).unwrap_or(0.0);
            let next_q = normalized_items
                .iter()
                .find(|n| n.get("productId").and_then(|v| v.as_str()) == Some(pid))
                .and_then(|n| n.get("quantity").and_then(|v| v.as_f64()))
                .unwrap_or(0.0);
            if prev_q > next_q && !pid.is_empty() {
                returned_qty.insert(pid.to_string(), json!(prev_q - next_q));
            }
        }
    }
    let now = Utc::now().to_rfc3339();
    let _ = conn.execute(
        "UPDATE merchant_wholesale_orders SET items_json = ?1, total_amount = ?2, status = 'edited', returned_qty_json = ?3, updated_at = ?4 WHERE id = ?5",
        rusqlite::params![
            serde_json::to_string(&normalized_items).unwrap_or_else(|_| "[]".into()),
            total_amount,
            serde_json::to_string(&returned_qty).unwrap_or_else(|_| "{}".into()),
            now,
            merchant_order_id
        ],
    );
    let updated_doc = json!({
        "id": merchant_order_id,
        "gigId": gig_id,
        "supplierId": supplier_id,
        "merchantId": caller_uid,
        "items": normalized_items,
        "totalAmount": total_amount,
        "status": "edited",
        "returnedQtyByProduct": returned_qty,
        "updatedAt": now,
    });
    let _ = enqueue_outbox(&conn, "orders-service", "MerchantOrder", &merchant_order_id, "UPDATE", &updated_doc, "MerchantOrders");
    if !supplier_id.is_empty() {
        let nid = format!("notif_{}", Uuid::new_v4().simple());
        let _ = enqueue_outbox(
            &conn,
            "orders-service",
            "Notification",
            &nid,
            "CREATE",
            &json!({
                "id": nid,
                "recipientUid": supplier_id,
                "recipientRole": "supplier",
                "category": "wholesale_order_edited",
                "title": "Merchant Wholesale Order Updated",
                "body": format!("Wholesale order {} for gig {} was updated before delivery.", merchant_order_id, gig_id),
                "gigId": gig_id,
                "read": false,
                "createdAt": now,
            }),
            "Notifications",
        );
    }
    (StatusCode::OK, Json(json!({ "success": true, "order": updated_doc })))
}

async fn list_merchant_retail_orders(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> impl IntoResponse {
    let caller_uid = headers.get("x-user-uid").and_then(|h| h.to_str().ok()).unwrap_or("").trim().to_string();
    let conn = match state.pool.get() {
        Ok(c) => c,
        Err(e) => return (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } }))),
    };
    let mut stmt = match conn.prepare(
        "SELECT order_id, buyer_id, merchant_id, supplier_id, gig_id, items, total_amount, payment_type, status, captured_at
         FROM orders
         WHERE (?1 = '' OR merchant_id = ?1)
         ORDER BY captured_at DESC LIMIT 100",
    ) {
        Ok(s) => s,
        Err(e) => return (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } }))),
    };
    let orders: Vec<serde_json::Value> = stmt
        .query_map(rusqlite::params![caller_uid], |row| {
            let items: serde_json::Value = serde_json::from_str(&row.get::<_, String>(5).unwrap_or_else(|_| "[]".into())).unwrap_or(json!([]));
            let ptype: String = row.get(7)?;
            let status: String = row.get(8)?;
            let oid: String = row.get(0)?;
            Ok(json!({
                "id": oid,
                "orderId": oid,
                "fulfillmentType": "shop_pickup",
                "buyerId": row.get::<_, String>(1)?,
                "merchantId": row.get::<_, Option<String>>(2).unwrap_or(None),
                "supplierId": row.get::<_, Option<String>>(3).unwrap_or(None),
                "gigId": row.get::<_, Option<String>>(4).unwrap_or(None),
                "items": items,
                "totalAmount": row.get::<_, f64>(6)?,
                "paymentStatus": if ptype == "online" || status == "completed" { "paid" } else { "unpaid" },
                "deliveryToShopStatus": if status == "delivered_to_shop" || status == "completed" { "delivered_to_shop" } else { "pending" },
                "pickupStatus": if status == "completed" { "completed" } else if status == "delivered_to_shop" { "ready_for_pickup" } else { "awaiting_arrival" },
                "createdAt": row.get::<_, String>(9)?,
            }))
        })
        .map(|rows| rows.filter_map(|r| r.ok()).collect())
        .unwrap_or_default();
    (StatusCode::OK, Json(json!({ "success": true, "orders": orders })))
}

async fn resend_retail_order_otp(
    State(state): State<AppState>,
    Path(order_id): Path<String>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let channel = payload.get("channel").and_then(|v| v.as_str()).unwrap_or("sms");
    if !matches!(channel, "sms" | "whatsapp") {
        return (StatusCode::BAD_REQUEST, Json(json!({ "error": { "code": "INVALID_ARGUMENT", "message": "channel must be sms or whatsapp." } })));
    }
    let conn = match state.pool.get() {
        Ok(c) => c,
        Err(e) => return (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } }))),
    };
    let eid = format!("otp_{}", Uuid::new_v4().simple());
    let _ = enqueue_outbox(
        &conn,
        "orders-service",
        "RetailOtpResend",
        &eid,
        "CREATE",
        &json!({ "orderId": order_id, "channel": channel, "requestedAt": Utc::now().to_rfc3339() }),
        "RetailOtpResends",
    );
    (StatusCode::OK, Json(json!({ "success": true, "orderId": order_id, "channel": channel })))
}

async fn complete_retail_order_pickup(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(order_id): Path<String>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let caller_uid = headers.get("x-user-uid").and_then(|h| h.to_str().ok()).unwrap_or("").trim().to_string();
    let otp = payload.get("otp").and_then(|v| v.as_str()).map(str::trim).unwrap_or("");
    if otp.is_empty() {
        return (StatusCode::BAD_REQUEST, Json(json!({ "error": { "code": "INVALID_PICKUP_OTP", "message": "Valid buyer order OTP is required before completing pickup." } })));
    }
    let conn = match state.pool.get() {
        Ok(c) => c,
        Err(e) => return (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } }))),
    };
    let row = conn.query_row(
        "SELECT status, payment_type, supplier_id, handover_otp FROM orders WHERE order_id = ?1",
        rusqlite::params![order_id],
        |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, Option<String>>(2)?, r.get::<_, Option<String>>(3)?)),
    );
    let (cur_status, payment_type, supplier_id, stored_otp) = match row {
        Ok(v) => v,
        Err(_) => return (StatusCode::NOT_FOUND, Json(json!({ "error": { "code": "NOT_FOUND", "message": "Retail order not found." } }))),
    };
    let expected_otp = match stored_otp.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(v) => v,
        None => {
            return (
                StatusCode::CONFLICT,
                Json(json!({ "error": { "code": "INVALID_PICKUP_OTP", "message": "Pickup OTP is not configured for this order." } })),
            );
        }
    };
    if !constant_time_eq(otp, expected_otp) {
        return (
            StatusCode::FORBIDDEN,
            Json(json!({ "error": { "code": "INVALID_PICKUP_OTP", "message": "Provided buyer pickup OTP does not match." } })),
        );
    }
    if payment_type != "online" && payment_type != "cash_collected" && cur_status != "paid" {
        return (StatusCode::CONFLICT, Json(json!({ "error": { "code": "PAYMENT_UNPAID", "message": "Collect cash for unpaid retail order before completing pickup." } })));
    }
    let now = Utc::now().to_rfc3339();
    let _ = conn.execute("UPDATE orders SET status = 'completed', updated_at = ?1 WHERE order_id = ?2", rusqlite::params![now, order_id]);
    let _ = enqueue_outbox(
        &conn,
        "orders-service",
        "Order",
        &order_id,
        "UPDATE",
        &json!({ "id": order_id, "pickupStatus": "completed", "status": "completed", "completedAt": now, "verifiedByMerchant": caller_uid }),
        "Orders",
    );
    let audit_id = format!("aud_{}", Uuid::new_v4().simple());
    let _ = enqueue_outbox(
        &conn,
        "orders-service",
        "AuditLogEntry",
        &audit_id,
        "CREATE",
        &json!({ "id": audit_id, "actorUid": caller_uid, "action": "COMPLETE_RETAIL_PICKUP", "targetId": order_id, "createdAt": now }),
        "AuditLogEntries",
    );
    if let Some(sup_id) = supplier_id.filter(|s| !s.is_empty()) {
        let nid = format!("notif_{}", Uuid::new_v4().simple());
        let _ = enqueue_outbox(
            &conn,
            "orders-service",
            "Notification",
            &nid,
            "CREATE",
            &json!({
                "id": nid,
                "recipientUid": sup_id,
                "recipientRole": "supplier",
                "category": "retail_pickup_completed",
                "title": "Retail Order Pickup Completed",
                "body": format!("Merchant {} completed buyer pickup for retail order {}.", caller_uid, order_id),
                "read": false,
                "createdAt": now,
            }),
            "Notifications",
        );
    }
    (StatusCode::OK, Json(json!({ "success": true, "order": { "id": order_id, "pickupStatus": "completed", "completedAt": now } })))
}

async fn pay_online_order(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(order_id): Path<String>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let caller_role = headers.get("x-user-role").and_then(|h| h.to_str().ok()).unwrap_or("");
    let caller_uid = headers.get("x-user-uid").and_then(|h| h.to_str().ok()).unwrap_or("");
    let caller_status = headers.get("x-user-status").and_then(|h| h.to_str().ok()).unwrap_or("");
    if caller_role == "buyer" && !caller_status.is_empty() && caller_status != "approved" {
        return (StatusCode::FORBIDDEN, Json(json!({ "error": { "code": "PERMISSION_DENIED", "message": "Approved buyer profile required." } })));
    }
    let conn = match state.pool.get() {
        Ok(c) => c,
        Err(e) => return (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } }))),
    };
    let row = conn.query_row(
        "SELECT buyer_id, status, payment_status, payment_intent_id, merchant_id, supplier_id FROM orders WHERE order_id = ?1",
        rusqlite::params![order_id],
        |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?, r.get::<_, Option<String>>(3)?, r.get::<_, Option<String>>(4)?, r.get::<_, Option<String>>(5)?)),
    );
    let (buyer_id, status, payment_status, stored_intent_id, merchant_id, supplier_id) = match row {
        Ok(v) => v,
        Err(_) => return (StatusCode::NOT_FOUND, Json(json!({ "error": { "code": "NOT_FOUND", "message": "Order not found." } }))),
    };
    if caller_role == "buyer" && !caller_uid.is_empty() && buyer_id != caller_uid {
        return (StatusCode::FORBIDDEN, Json(json!({ "error": { "code": "PERMISSION_DENIED", "message": "Access denied." } })));
    }
    if matches!(status.to_lowercase().as_str(), "completed" | "cancelled") {
        return (StatusCode::CONFLICT, Json(json!({ "error": { "code": "ORDER_TERMINAL", "message": "Cannot pay online for a completed or cancelled order." } })));
    }
    if payment_status == "paid" {
        return (StatusCode::OK, Json(json!({ "success": true, "orderId": order_id, "paymentMode": "online", "paymentStatus": "paid", "idempotentReplay": true })));
    }
    if let Some(ps) = payload.get("paymentStatus").and_then(|v| v.as_str()) {
        if matches!(ps.to_ascii_lowercase().as_str(), "failed" | "pending" | "unpaid" | "pending_payment") {
            return (StatusCode::BAD_REQUEST, Json(json!({ "error": { "code": "PAYMENT_NOT_CAPTURED", "message": "Payment must be captured before marking order paid." } })));
        }
    }
    let payment_ref = payload
        .get("paymentIntentId")
        .or_else(|| payload.get("paymentReference"))
        .or_else(|| payload.get("upiRef"))
        .or_else(|| payload.get("transactionId"))
        .or_else(|| payload.get("razorpayPaymentId"))
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(String::from)
        .or(stored_intent_id.filter(|s| !s.trim().is_empty()));
    let Some(verified_ref) = payment_ref else {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": { "code": "PAYMENT_VERIFICATION_REQUIRED", "message": "A verified payment reference (paymentIntentId/upiRef/transactionId) is required before marking order paid." } })),
        );
    };
    let now = Utc::now().to_rfc3339();
    let _ = conn.execute(
        "UPDATE orders SET payment_type = 'online', payment_status = 'paid', payment_intent_id = ?1, updated_at = ?2 WHERE order_id = ?3",
        rusqlite::params![verified_ref, now, order_id],
    );
    let audit_id = format!("aud_{}", Uuid::new_v4().simple());
    let _ = enqueue_outbox(
        &conn,
        "orders-service",
        "AuditLogEntry",
        &audit_id,
        "CREATE",
        &json!({
            "id": audit_id,
            "actorUid": caller_uid,
            "action": "BUYER_PAY_ONLINE",
            "targetId": order_id,
            "before": { "paymentStatus": payment_status },
            "after": { "paymentMode": "online", "paymentStatus": "paid" },
            "reasonCode": "upi_online_conversion",
            "correlationId": payload.get("idempotencyKey").cloned().unwrap_or(json!(null)),
            "createdAt": now,
        }),
        "AuditLogEntries",
    );
    for (rec_uid, rec_role) in [
        (merchant_id.as_deref().unwrap_or(""), "merchant"),
        (supplier_id.as_deref().unwrap_or(""), "supplier"),
    ] {
        if !rec_uid.is_empty() {
            let nid = format!("notif_{}", Uuid::new_v4().simple());
            let _ = enqueue_outbox(
                &conn,
                "orders-service",
                "Notification",
                &nid,
                "CREATE",
                &json!({
                    "id": nid,
                    "recipientUid": rec_uid,
                    "recipientRole": rec_role,
                    "category": "order_payment_updated",
                    "title": "Order Paid Online",
                    "body": format!("Order {} was paid online via UPI. Do not collect cash at pickup.", order_id),
                    "orderId": order_id,
                    "read": false,
                    "createdAt": now,
                }),
                "Notifications",
            );
        }
    }
    (StatusCode::OK, Json(json!({ "success": true, "orderId": order_id, "paymentMode": "online", "paymentStatus": "paid", "updatedAt": now })))
}

async fn cancel_order(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(order_id): Path<String>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let caller_role = headers.get("x-user-role").and_then(|h| h.to_str().ok()).unwrap_or("");
    let caller_uid = headers.get("x-user-uid").and_then(|h| h.to_str().ok()).unwrap_or("");
    let caller_status = headers.get("x-user-status").and_then(|h| h.to_str().ok()).unwrap_or("");
    if caller_role == "buyer" && !caller_status.is_empty() && caller_status != "approved" {
        return (StatusCode::FORBIDDEN, Json(json!({ "error": { "code": "PERMISSION_DENIED", "message": "Approved buyer profile required." } })));
    }
    let conn = match state.pool.get() {
        Ok(c) => c,
        Err(e) => return (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } }))),
    };
    let row = conn.query_row(
        "SELECT buyer_id, status, payment_status, gig_id, gig_status, merchant_id, supplier_id, driver_uid FROM orders WHERE order_id = ?1",
        rusqlite::params![order_id],
        |r| Ok((
            r.get::<_, String>(0)?,
            r.get::<_, String>(1)?,
            r.get::<_, String>(2)?,
            r.get::<_, Option<String>>(3)?,
            r.get::<_, String>(4)?,
            r.get::<_, Option<String>>(5)?,
            r.get::<_, Option<String>>(6)?,
            r.get::<_, Option<String>>(7)?,
        )),
    );
    let (buyer_id, status, payment_status, gig_id, gig_status, merchant_id, supplier_id, driver_uid) = match row {
        Ok(v) => v,
        Err(_) => return (StatusCode::NOT_FOUND, Json(json!({ "error": { "code": "NOT_FOUND", "message": "Order not found." } }))),
    };
    if caller_role == "buyer" && !caller_uid.is_empty() && buyer_id != caller_uid {
        return (StatusCode::FORBIDDEN, Json(json!({ "error": { "code": "PERMISSION_DENIED", "message": "Access denied." } })));
    }
    if status.to_lowercase() == "completed" {
        return (StatusCode::CONFLICT, Json(json!({ "error": { "code": "ALREADY_COMPLETED", "message": "Cannot cancel an order after Pickup OTP verification." } })));
    }
    if status.to_lowercase() == "cancelled" {
        return (StatusCode::OK, Json(json!({ "success": true, "orderId": order_id, "status": "cancelled", "idempotentReplay": true })));
    }
    let effective_gig_status = gig_status.to_lowercase();
    let is_post_dispatch = matches!(effective_gig_status.as_str(), "running" | "in_transit")
        || status.to_lowercase() == "ready_for_pickup"
        || status.to_lowercase() == "in_transit";
    let is_loading = effective_gig_status == "loading";
    let reconciliation_required = if is_post_dispatch { 1i64 } else { 0i64 };
    let reason = payload.get("reason").and_then(|v| v.as_str()).map(str::trim).unwrap_or("buyer_cancelled");
    let now = Utc::now().to_rfc3339();
    let credit_note = if payment_status == "paid" {
        Some(format!("CN-{}", Uuid::new_v4().simple().to_string().chars().take(8).collect::<String>().to_uppercase()))
    } else {
        None
    };
    let next_payment_status = if payment_status == "paid" { "refund_pending" } else { &payment_status };
    let _ = conn.execute(
        "UPDATE orders SET status = 'cancelled', payment_status = ?1, reconciliation_required = ?2, cancellation_reason = ?3, cancelled_by = 'buyer', credit_note_number = ?4, updated_at = ?5 WHERE order_id = ?6",
        rusqlite::params![next_payment_status, reconciliation_required, reason, credit_note, now, order_id],
    );
    let audit_id = format!("aud_{}", Uuid::new_v4().simple());
    let _ = enqueue_outbox(
        &conn,
        "orders-service",
        "AuditLogEntry",
        &audit_id,
        "CREATE",
        &json!({
            "id": audit_id,
            "actorUid": caller_uid,
            "action": "BUYER_CANCEL_ORDER",
            "targetId": order_id,
            "before": { "status": status, "paymentStatus": payment_status },
            "after": { "status": "cancelled", "paymentStatus": next_payment_status, "reconciliationRequired": reconciliation_required != 0, "creditNoteNumber": credit_note },
            "reasonCode": reason,
            "correlationId": payload.get("idempotencyKey").cloned().unwrap_or(json!(null)),
            "createdAt": now,
        }),
        "AuditLogEntries",
    );
    let mut recipients: Vec<(&str, &str, &str)> = vec![
        (supplier_id.as_deref().unwrap_or(""), "supplier", if is_loading { "Buyer cancelled during loading — remove items from load & stock restored." } else { "Buyer cancelled retail order." }),
        (merchant_id.as_deref().unwrap_or(""), "merchant", "Buyer cancelled retail order."),
    ];
    if is_loading || is_post_dispatch {
        if let Some(ref d_uid) = driver_uid {
            recipients.push((d_uid.as_str(), "vehicle", if is_loading { "Order cancelled during loading — pull items off the load." } else { "Order cancelled while in transit — stop list and collection due updated." }));
        }
    }
    for (rec_uid, rec_role, body) in recipients {
        if !rec_uid.is_empty() {
            let nid = format!("notif_{}", Uuid::new_v4().simple());
            let _ = enqueue_outbox(
                &conn,
                "orders-service",
                "Notification",
                &nid,
                "CREATE",
                &json!({
                    "id": nid,
                    "recipientUid": rec_uid,
                    "recipientRole": rec_role,
                    "category": "order_cancelled",
                    "title": "Buyer Order Cancelled",
                    "body": format!("Order {}: {}", order_id, body),
                    "orderId": order_id,
                    "gigId": gig_id,
                    "read": false,
                    "createdAt": now,
                }),
                "Notifications",
            );
        }
    }
    (StatusCode::OK, Json(json!({
        "success": true,
        "orderId": order_id,
        "status": "cancelled",
        "stockRestored": !is_post_dispatch,
        "reconciliationRequired": reconciliation_required != 0,
        "paymentStatus": next_payment_status,
        "creditNoteNumber": credit_note,
        "cancelledBy": "buyer",
    })))
}

async fn submit_order_return(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(order_id): Path<String>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let caller_role = headers.get("x-user-role").and_then(|h| h.to_str().ok()).unwrap_or("");
    let caller_uid = headers.get("x-user-uid").and_then(|h| h.to_str().ok()).unwrap_or("");
    let caller_status = headers.get("x-user-status").and_then(|h| h.to_str().ok()).unwrap_or("");
    if caller_role == "buyer" && !caller_status.is_empty() && caller_status != "approved" {
        return (StatusCode::FORBIDDEN, Json(json!({ "error": { "code": "PERMISSION_DENIED", "message": "Approved buyer profile required." } })));
    }
    let conn = match state.pool.get() {
        Ok(c) => c,
        Err(e) => return (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } }))),
    };
    let row = conn.query_row(
        "SELECT buyer_id, picked_up_at, return_eligible_until FROM orders WHERE order_id = ?1",
        rusqlite::params![order_id],
        |r| Ok((r.get::<_, String>(0)?, r.get::<_, Option<String>>(1)?, r.get::<_, Option<String>>(2)?)),
    );
    let (buyer_id, picked_up_at, return_eligible_until) = match row {
        Ok(v) => v,
        Err(_) => return (StatusCode::NOT_FOUND, Json(json!({ "error": { "code": "NOT_FOUND", "message": "Order not found." } }))),
    };
    if caller_role == "buyer" && !caller_uid.is_empty() && buyer_id != caller_uid {
        return (StatusCode::FORBIDDEN, Json(json!({ "error": { "code": "PERMISSION_DENIED", "message": "Access denied." } })));
    }
    let now = Utc::now();
    if let Some(deadline_str) = return_eligible_until.or_else(|| {
        picked_up_at.as_deref().and_then(|s| chrono::DateTime::parse_from_rfc3339(s).ok().map(|dt| (dt + chrono::Duration::hours(24)).to_rfc3339()))
    }) {
        if let Ok(deadline) = chrono::DateTime::parse_from_rfc3339(&deadline_str) {
            if now > deadline.with_timezone(&Utc) {
                return (StatusCode::CONFLICT, Json(json!({ "error": { "code": "RETURN_WINDOW_EXPIRED", "message": "The 24-hour self-service return/dispute window has expired. Please contact Support." } })));
            }
        }
    }
    let reason = payload.get("reason").and_then(|v| v.as_str()).map(str::trim).unwrap_or("");
    if reason.is_empty() {
        return (StatusCode::BAD_REQUEST, Json(json!({ "error": { "code": "INVALID_ARGUMENT", "message": "Return reason is required." } })));
    }
    let requested_amount = payload
        .get("requestedAmount")
        .or_else(|| payload.get("refundAmount"))
        .and_then(|v| v.as_f64())
        .unwrap_or(0.0);
    let line_items = payload.get("lineItems").cloned().unwrap_or_else(|| json!([]));
    let return_id = format!("ret_{}", Uuid::new_v4().simple());
    let now_str = now.to_rfc3339();
    let _ = conn.execute(
        "INSERT INTO order_returns (return_id, order_id, buyer_id, reason, requested_amount, line_items_json, status, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'submitted', ?7)",
        rusqlite::params![return_id, order_id, buyer_id, reason, requested_amount, line_items.to_string(), now_str],
    );
    let audit_id = format!("aud_{}", Uuid::new_v4().simple());
    let _ = enqueue_outbox(
        &conn,
        "orders-service",
        "AuditLogEntry",
        &audit_id,
        "CREATE",
        &json!({
            "id": audit_id,
            "actorUid": caller_uid,
            "action": "BUYER_SUBMIT_RETURN",
            "targetId": order_id,
            "after": { "returnId": return_id, "requestedAmount": requested_amount, "status": "submitted" },
            "reasonCode": reason,
            "correlationId": payload.get("idempotencyKey").cloned().unwrap_or(json!(null)),
            "createdAt": now_str,
        }),
        "AuditLogEntries",
    );
    (StatusCode::CREATED, Json(json!({
        "success": true,
        "returnRequest": {
            "returnId": return_id,
            "orderId": order_id,
            "buyerId": buyer_id,
            "reason": reason,
            "requestedAmount": requested_amount,
            "lineItems": line_items,
            "status": "submitted",
            "createdAt": now_str,
        }
    })))
}

async fn sweep_unclaimed_pickups(State(state): State<AppState>) -> impl IntoResponse {
    let conn = match state.pool.get() {
        Ok(c) => c,
        Err(e) => return (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": { "code": "DB_ERROR", "message": e.to_string() } }))),
    };
    let now = Utc::now();
    let now_str = now.to_rfc3339();
    let mut reminders_sent = 0usize;
    let mut auto_cancelled = 0usize;
    let mut stmt = match conn.prepare(
        "SELECT order_id, buyer_id, payment_status, arrived_at_shop_at, pickup_expiry_at, pickup_reminders_sent FROM orders WHERE status = 'ready_for_pickup'",
    ) {
        Ok(s) => s,
        Err(_) => return (StatusCode::OK, Json(json!({ "success": true, "remindersSent": 0, "autoCancelled": 0 }))),
    };
    let rows: Vec<(String, String, String, Option<String>, Option<String>, String)> = stmt
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?)))
        .ok()
        .into_iter()
        .flatten()
        .filter_map(|r| r.ok())
        .collect();
    drop(stmt);

    for (order_id, buyer_id, payment_status, arrived_opt, expiry_opt, sent_json) in rows {
        let expiry_dt = expiry_opt
            .as_deref()
            .and_then(|s| chrono::DateTime::parse_from_rfc3339(s).ok().map(|d| d.with_timezone(&Utc)))
            .or_else(|| {
                arrived_opt.as_deref().and_then(|s| {
                    chrono::DateTime::parse_from_rfc3339(s).ok().map(|d| (d + chrono::Duration::hours(48)).with_timezone(&Utc))
                })
            });
        let Some(expiry) = expiry_dt else { continue };
        let hours_left = (expiry - now).num_hours();
        if now >= expiry {
            let credit_note = if payment_status == "paid" {
                Some(format!("CN-{}", Uuid::new_v4().simple().to_string().chars().take(8).collect::<String>().to_uppercase()))
            } else {
                None
            };
            let next_pay = if payment_status == "paid" { "refund_pending" } else { &payment_status };
            let _ = conn.execute(
                "UPDATE orders SET status = 'cancelled', payment_status = ?1, reconciliation_required = 1, cancelled_by = 'system_expiry', cancellation_reason = 'unclaimed_48h_expiry', credit_note_number = ?2, updated_at = ?3 WHERE order_id = ?4",
                rusqlite::params![next_pay, credit_note, now_str, order_id],
            );
            let audit_id = format!("aud_{}", Uuid::new_v4().simple());
            let _ = enqueue_outbox(
                &conn,
                "orders-service",
                "AuditLogEntry",
                &audit_id,
                "CREATE",
                &json!({ "id": audit_id, "actorUid": "system", "action": "AUTO_CANCEL_UNCLAIMED_48H", "targetId": order_id, "after": { "status": "cancelled", "cancelledBy": "system_expiry", "reconciliationRequired": true, "creditNoteNumber": credit_note }, "createdAt": now_str }),
                "AuditLogEntries",
            );
            auto_cancelled += 1;
        } else {
            let mut sent: Vec<i64> = serde_json::from_str(&sent_json).unwrap_or_default();
            for mark in [24i64, 12i64, 6i64] {
                if hours_left <= mark && !sent.contains(&mark) {
                    sent.push(mark);
                    let nid = format!("notif_{}", Uuid::new_v4().simple());
                    let _ = enqueue_outbox(
                        &conn,
                        "orders-service",
                        "Notification",
                        &nid,
                        "CREATE",
                        &json!({
                            "id": nid,
                            "recipientUid": buyer_id,
                            "recipientRole": "buyer",
                            "category": "order_pickup_expiring_soon",
                            "title": format!("Pickup Reminder ({}h left)", mark),
                            "body": format!("Your unclaimed order {} will auto-cancel in {} hours. Please collect it at the shop.", order_id, mark),
                            "orderId": order_id,
                            "read": false,
                            "createdAt": now_str,
                        }),
                        "Notifications",
                    );
                    reminders_sent += 1;
                }
            }
            let _ = conn.execute(
                "UPDATE orders SET pickup_reminders_sent = ?1 WHERE order_id = ?2",
                rusqlite::params![serde_json::to_string(&sent).unwrap_or_else(|_| "[]".into()), order_id],
            );
        }
    }
    (StatusCode::OK, Json(json!({ "success": true, "remindersSent": reminders_sent, "autoCancelled": auto_cancelled })))
}

