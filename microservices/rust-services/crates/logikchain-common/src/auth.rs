use chrono::Utc;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SupportAgentSession {
    pub uid: String,
    pub role: String,
    pub status: String,
    pub correlation_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AuthError {
    pub status_code: u16,
    pub code: &'static str,
    pub message: String,
}

/// Validates that the caller holds an approved `support` session.
///
/// Mirrors `data-model.md` (`SupportAgentSession.uid`, `SupportAgentSession.role`,
/// `SupportAgentSession.status`) and Constitution Principle III.
pub fn require_support_session(
    uid: Option<&str>,
    role: Option<&str>,
    status: Option<&str>,
    correlation_id: Option<&str>,
) -> Result<SupportAgentSession, AuthError> {
    let uid = uid.map(str::trim).filter(|s| !s.is_empty()).ok_or_else(|| AuthError {
        status_code: 401,
        code: "UNAUTHENTICATED",
        message: "Missing authenticated caller identity.".to_string(),
    })?;

    let role = role.map(str::trim).unwrap_or("");
    if role != "support" {
        return Err(AuthError {
            status_code: 403,
            code: "SUPPORT_ROLE_REQUIRED",
            message: "This operation requires an approved support role.".to_string(),
        });
    }

    let status = status.map(str::trim).filter(|s| !s.is_empty()).unwrap_or("approved");
    if status != "approved" {
        return Err(AuthError {
            status_code: 403,
            code: "USER_SUSPENDED",
            message: format!("Caller account is not approved (status: {status})."),
        });
    }

    let correlation_id = correlation_id
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToOwned::to_owned)
        .unwrap_or_else(|| format!("corr_{}", Uuid::new_v4().simple()));

    Ok(SupportAgentSession {
        uid: uid.to_string(),
        role: role.to_string(),
        status: status.to_string(),
        correlation_id,
    })
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SupplierSession {
    pub supplier_id: String,
    pub owner_uid: String,
    pub role: String,
    pub status: String,
    pub correlation_id: String,
}

/// Validates that the caller holds an approved `supplier` (or Support-proxied) session.
///
/// Mirrors `specs/003-supplier-portal/data-model.md` (`SupplierOrganization.supplierId`,
/// `SupplierOrganization.ownerUid`, `SupplierOrganization.role`, `SupplierOrganization.status`)
/// and Constitution Principle III.
pub fn require_supplier_session(
    uid: Option<&str>,
    role: Option<&str>,
    status: Option<&str>,
    supplier_id_header: Option<&str>,
    correlation_id: Option<&str>,
) -> Result<SupplierSession, AuthError> {
    let uid = uid.map(str::trim).filter(|s| !s.is_empty()).ok_or_else(|| AuthError {
        status_code: 401,
        code: "UNAUTHENTICATED",
        message: "Missing authenticated caller identity.".to_string(),
    })?;

    let role = role.map(str::trim).unwrap_or("");
    if role != "supplier" && role != "support" {
        return Err(AuthError {
            status_code: 403,
            code: "SUPPLIER_ROLE_REQUIRED",
            message: "This operation requires an approved supplier role.".to_string(),
        });
    }

    let status = status.map(str::trim).filter(|s| !s.is_empty()).unwrap_or("approved");
    if status != "approved" {
        return Err(AuthError {
            status_code: 403,
            code: "USER_SUSPENDED",
            message: format!("Caller account is not approved (status: {status})."),
        });
    }

    let resolved_supplier_id = supplier_id_header
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(uid);

    let correlation_id = correlation_id
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToOwned::to_owned)
        .unwrap_or_else(|| format!("corr_{}", Uuid::new_v4().simple()));

    Ok(SupplierSession {
        supplier_id: resolved_supplier_id.to_string(),
        owner_uid: uid.to_string(),
        role: role.to_string(),
        status: status.to_string(),
        correlation_id,
    })
}

/// Enforces strict `supplierId` isolation (`403 FORBIDDEN` on cross-supplier access).
pub fn ensure_supplier_scope(session: &SupplierSession, target_supplier_id: &str) -> Result<(), AuthError> {
    if session.role == "support" {
        return Ok(());
    }
    let target = target_supplier_id.trim();
    if target.is_empty() || target != session.supplier_id {
        return Err(AuthError {
            status_code: 403,
            code: "CROSS_SUPPLIER_FORBIDDEN",
            message: "Cannot access or mutate resources belonging to another supplier organization.".to_string(),
        });
    }
    Ok(())
}

/// Builds a canonical `AuditLogEntry` JSON payload with `supplierId` for Supplier Portal mutations.
pub fn build_supplier_audit_entry(
    session: &SupplierSession,
    action: &str,
    target_collection: &str,
    target_id: &str,
    before: serde_json::Value,
    after: serde_json::Value,
    reason: &str,
) -> serde_json::Value {
    let mut doc = build_audit_entry(AuditEntryInput {
        actor_uid: session.owner_uid.clone(),
        actor_role: session.role.clone(),
        correlation_id: session.correlation_id.clone(),
        on_behalf_of_id: Some(session.supplier_id.clone()),
        action: action.to_string(),
        target_collection: target_collection.to_string(),
        target_id: target_id.to_string(),
        before,
        after,
        reason: reason.to_string(),
    });
    if let Some(obj) = doc.as_object_mut() {
        obj.insert("supplierId".to_string(), serde_json::json!(session.supplier_id));
    }
    doc
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn supplier_session_validates_role_status_and_scope() {
        let session = require_supplier_session(
            Some("sup_1"),
            Some("supplier"),
            Some("approved"),
            Some("sup_org_1"),
            Some("corr_1"),
        )
        .expect("approved supplier should succeed");
        assert_eq!(session.supplier_id, "sup_org_1");
        assert!(ensure_supplier_scope(&session, "sup_org_1").is_ok());
        assert_eq!(
            ensure_supplier_scope(&session, "sup_org_2").unwrap_err().status_code,
            403
        );
    }

    #[test]
    fn supplier_session_rejects_suspended_or_wrong_role() {
        assert_eq!(
            require_supplier_session(Some("u1"), Some("buyer"), Some("approved"), None, None)
                .unwrap_err()
                .status_code,
            403
        );
        assert_eq!(
            require_supplier_session(Some("u1"), Some("supplier"), Some("suspended"), None, None)
                .unwrap_err()
                .status_code,
            403
        );
    }

    #[test]
    fn supplier_audit_entry_includes_supplier_id() {
        let session = require_supplier_session(
            Some("sup_1"),
            Some("supplier"),
            Some("approved"),
            Some("sup_org_1"),
            None,
        )
        .unwrap();
        let entry = build_supplier_audit_entry(
            &session,
            "CREATE_ROUTE",
            "Routes",
            "rte_1",
            serde_json::json!({}),
            serde_json::json!({ "name": "Loop" }),
            "Test",
        );
        assert_eq!(entry["supplierId"], "sup_org_1");
        assert_eq!(entry["actorRole"], "supplier");
        assert_eq!(entry["action"], "CREATE_ROUTE");
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AuditEntryInput {
    pub actor_uid: String,
    pub actor_role: String,
    pub correlation_id: String,
    pub on_behalf_of_id: Option<String>,
    pub action: String,
    pub target_collection: String,
    pub target_id: String,
    pub before: serde_json::Value,
    pub after: serde_json::Value,
    pub reason: String,
}

/// Builds a canonical `AuditLogEntry` JSON payload matching `data-model.md`.
pub fn build_audit_entry(input: AuditEntryInput) -> serde_json::Value {
    let audit_id = format!("aud_{}", Uuid::new_v4().simple());
    let created_at = Utc::now().to_rfc3339();
    serde_json::json!({
        "auditId": audit_id,
        "id": audit_id,
        "correlationId": input.correlation_id,
        "actorUid": input.actor_uid,
        "actorId": input.actor_uid,
        "actorRole": input.actor_role,
        "onBehalfOfId": input.on_behalf_of_id,
        "action": input.action,
        "targetCollection": input.target_collection,
        "entity": input.target_collection,
        "targetId": input.target_id,
        "subjectId": input.target_id,
        "before": input.before,
        "after": input.after,
        "reason": input.reason,
        "createdAt": created_at,
    })
}
