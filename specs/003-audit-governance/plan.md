# Implementation Plan: Audit Trail & Governance (Lean v1)

**Branch**: `003-audit-governance` | **Date**: 2026-12-28 | **Spec**: [spec.md](./spec.md)

## Summary

Establish a lean, tamper-proof **Audit Trail & Governance** foundation in `governance-service` (`:4011`), `firebase-bridge`, `gateway`, `firestore.rules`, and `app/`. Fixes critical current defects: unify `"AuditLogs"` → **`"AuditLogEntries"`** everywhere; eliminate mutable SQLite `audit_logs` (write/read directly against Cloud Firestore via `firebase-bridge` with zero `UPDATE`/`DELETE` paths); add handler-level auth & ignore client-spoofed actor fields; redact PII/secrets before persistence; add audit emission to `cash-service`, `payments-service`, and `finance-service`; implement missing lean v1 endpoints (versioned `PlatformPolicies`/`PolicyConsents` gating **mutating commercial actions only**, Firestore-backed 24h T+1 dispute SLA tracking with 18h escalation, basic VPA syntax/PSP-handle/blacklist validation, deterministic rule-based AML alerts, and `GET /v1/ops/health`); and fix `SupportAuditPage` camelCase rendering + client `X-Correlation-Id` minting. Live PSP penny-drop, Redis-backed distributed AML engines, and automated NPCI SFTP filing are deferred beyond lean v1.

## Technical Context

**Language/Version**: Rust 2021 (Axum, Tokio in `governance-service`), TypeScript 5.7 (React 19, Vite 6), Node.js `>=22` (`gateway`, `firebase-bridge`)

**Primary Dependencies**: `firebase-bridge` (`BridgeClient`), Cloud Firestore, `logikchain-common` (`auth.rs` `build_audit_entry` + new redaction helper), `004-notifications` internal dispatch (18h escalation & AML alerts), `001-identity-access` (AML freeze request target)

**Storage**: **Cloud Firestore exclusively** for `AuditLogEntries` (append-only), `Disputes`, `PlatformPolicies`, `PolicyConsents`, `VpaBlacklist`, `VerifiedVPAs`, and `AmlEvents` (remove SQLite `audit_logs` from `governance-service` per Constitution v2.2.0 Principles IV & V)

**Testing**: `tsc -b`, `vite build`, `cargo check`/`cargo test` in `governance-service` (redaction, spoof rejection, VPA syntax/blacklist, AML rule scoring, SLA countdown), Firestore security rules tests (deny update/delete on `AuditLogEntries` & `PolicyConsents`), new Bruno `11-governance` suite, Playwright mobile E2E (`360–430 px`)

**Target Platform**: Web PWA (`app/`, `360–430 px` primary viewport) + Cloud Run (`asia-south1`: `governance-service`, `firebase-bridge`, `api-gateway`)

**Project Type**: Full-stack web application (`app/` + `microservices/` + `firestore.rules`)

**Performance Goals**: Audit writes complete alongside mutations without leaking secrets; correlation ID propagates end-to-end; SLA checks trigger 18h escalation before 24h breach; zero horizontal overflow at `360–430 px`

**Constraints**: Web PWA only (no native Android/iOS); strictly append-only `AuditLogEntries` (no update/delete for any principal); Support-only platform audit reads; skip general read auditing to avoid write amplification; policy re-consent blocks **mutating commercial actions only** (not session bootstrap); no live PSP/NPCI SFTP or Redis clustering in lean v1

**Scale/Scope**: `governance-service`, `logikchain-common` redaction + shared schema, audit hooks in `cash`/`payments`/`finance`, `firebase-bridge` listener fix, `firestore.rules`, `SupportAuditPage`, `SupportOpsPage`, commercial consent gate, `app/src/api/client.ts` correlation header

## Constitution Check (Honest Baseline vs Planned State)

| Principle | Current Code | Planned State | Notes / Remediation |
| :--- | :---: | :---: | :--- |
| I. Contract-First & Single Source of Truth | **FAIL** | PASS | Collection name split (`AuditLogs` vs `AuditLogEntries` vs `AuditLogEntry`); 7 of 10 frontend calls 404. Unify on `AuditLogEntries` + `contracts/governance-api.md`. |
| II. Thin Clients & Official-Client Boundary | **WARN** | PASS | `SupportUsersPage` fires best-effort client `POST /v1/governance/audit-logs`. Remove client-authoritative audit calls; emit server-side only. |
| III. Server-Authoritative Security & App Check | **FAIL** | PASS | `GET/POST /v1/governance/audit-logs` have zero handler auth checks and trust spoofed body actor fields. Enforce verified headers & Support-only reads. |
| IV. Financial Integrity & Audit Immutability | **FAIL** | PASS | SQLite `audit_logs` permits `UPDATE`/`DELETE`; `cash`/`payments`/`finance` emit zero audit entries; no secret redaction before logging. Remediated via append-only Firestore writes, redaction helper, and cross-service hooks. |
| V. Service Isolation & Direct Firebase Persistence | **FAIL** | PASS | `governance-service` writes/reads `audit_logs` in local SQLite (`governance.db`). Switch completely to Cloud Firestore via `firebase-bridge` (no interim SQLite). |
| VI. Verification, Type Safety & Env Isolation | **WARN** | PASS | No Bruno `11-governance` suite; `14-ops/getSystemHealth` allows `404`. Add `11-governance` tests + Firestore rules tests. |
| VII. Mobile-Centric UI for All Roles | **WARN** | PASS | `SupportAuditPage` renders `undefined` for `actor_id`/`created_at` (snake_case bug). Fix camelCase rendering with stacked mobile cards (`360–430 px`, `>= 44×44 px`). |

## Project Structure

### Documentation (this feature)

```text
specs/003-audit-governance/
├── spec.md
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── checklists/requirements.md
└── contracts/governance-api.md
```

### Target Source Files

```text
microservices/
├── services/firebase-bridge/src/index.ts                      # Fix listener: "AuditLogs" -> "AuditLogEntries" (no delete/overwrite inbound path)
├── services/gateway/src/index.ts                              # Propagate X-Correlation-Id; keep /v1/governance & /v1/ops routed to :4011
├── rust-services/crates/logikchain-common/src/auth.rs         # Add secret/PII redaction helper & complete canonical AuditLogEntry fields
├── rust-services/services/governance-service/src/main.rs      # Drop SQLite audit_logs; direct Firestore via BridgeClient; add handler auth; implement consents, dispute SLA (+18h/24h), basic VPA syntax/blacklist, rule-based AML alerts, /v1/ops/health
└── rust-services/services/{cash,payments,finance}-service/    # Add atomic AuditLogEntries emission on financial mutations
firestore.rules                                                # Support-only read on AuditLogEntries (write: false); explicit rules for Disputes, PlatformPolicies, PolicyConsents, VerifiedVPAs, VpaBlacklist, AmlEvents (delegate to firestore-rules-author)
app/src/
├── api/client.ts & microservices.ts                           # Mint/forward X-Correlation-Id; align governance endpoints
├── types/domain.ts & data/collections.ts                      # Add AuditLogEntry, Dispute, PlatformPolicy, PolicyConsent, AmlEvent types & collection names
├── pages/support/SupportPages.tsx                             # Fix SupportAuditPage actorId/createdAt fields, remove client-side audit writes, wire dispute SLA & AML views
└── pages/auth/AuthPages.tsx + commercial checkout hooks       # Surface non-blocking banner on /profile & enforce blocking consent check on commercial mutations only
```

## Complexity Tracking

No unjustified Constitution exceptions. Lean v1 intentionally defers live PSP penny-drop, Redis-backed AML clustering, and automated NPCI SFTP filing per user decision on 2026-12-28.
