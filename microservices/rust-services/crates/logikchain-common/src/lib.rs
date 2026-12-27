pub mod auth;
pub mod bridge_client;
pub mod db;
pub mod models;
pub mod outbox;

pub use auth::{
    build_audit_entry, build_supplier_audit_entry, ensure_supplier_scope, require_supplier_session,
    require_support_session, AuditEntryInput, AuthError, SupplierSession, SupportAgentSession,
};
pub use bridge_client::BridgeClient;
pub use db::{ensure_outbox_schema, init_sqlite_pool, insert_outbox_event, DbPool};
pub use models::{ClientContext, OutboxEvent};
pub use outbox::OutboxWorker;
