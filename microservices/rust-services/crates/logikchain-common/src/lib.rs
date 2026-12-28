pub mod auth;
pub mod bridge_client;
pub mod db;
pub mod models;
pub mod outbox;
pub mod sync;

pub use auth::{
    build_audit_entry, build_supplier_audit_entry, ensure_supplier_scope, require_supplier_session,
    require_support_session, AuditEntryInput, AuthError, SupplierSession, SupportAgentSession,
};
pub use bridge_client::BridgeClient;
pub use db::{ensure_outbox_schema, init_sqlite_pool, insert_outbox_event, DbPool};
pub use models::{ClientContext, OutboxEvent};
pub use outbox::OutboxWorker;
pub use sync::{
    build_sync_status_json, ensure_sync_meta_schema, firestore_direct_sync_status_json,
    is_delete_change, record_inbound_delete, record_inbound_upsert, record_reconcile_run,
    record_sync_error, trigger_response_json, InboundSyncPayload, SyncCapabilities,
    SYNC_CONTRACT_VERSION,
};
