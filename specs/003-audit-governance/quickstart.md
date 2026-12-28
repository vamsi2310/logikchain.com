# Quickstart Validation: Audit Trail & Governance (`003-audit-governance`)

## Prerequisites
- `app/` dev server, `api-gateway`, `governance-service` (`:4011`), `firebase-bridge` (`:4050`), Firestore emulator or `dev` project, and a seeded **Support** account (`status: "approved"`).

## Validation Scenarios
1. **Append-Only & Anti-Spoofing**: Submit a test mutation with a spoofed `actorUid` in payload → confirm `AuditLogEntries` records the verified server UID, shares `X-Correlation-Id`, and redacts secrets (`phoneNumber`, `panNumber`, `vpa`, `otp`). Attempt client update/delete on `AuditLogEntries` → confirm denied by Firestore rules.
2. **Audit Viewer (`360–430 px`)**: Open Support Audit screen → verify actor (`actorId`), role, `onBehalfOfId`, target, reason, `correlationId`, and formatted `createdAt` render cleanly (no `undefined`). Attempt read as non-Support → confirm `403`.
3. **Policy Re-Consent Commercial Gate**: Publish a newer mandatory policy version → verify user can still sign in and read orders/Pickup OTP, while checkout/wholesale order/payout is blocked until `POST /v1/governance/consents/accept` completes (recording `PolicyConsent` + `AuditLogEntries`).
4. **Dispute SLA & 18h Escalation**: Create a dispute SLA record → verify 24h deadline displays. Advance past 18h unresolved → verify escalation alert triggers (`004`) and wholesale disputes remain hidden from Drivers. Resolve with mandatory note → confirm `resolved` + audit entry.
5. **Lean VPA & AML Checks**: Test malformed & blacklisted VPA (rejected with masked audit only). Run AML check exceeding threshold (`>= 80`) → confirm `AmlEvent` created with `REJECT_AND_FREEZE`, Support alerted, and freeze request sent to `001`.
6. **Automated Checks**: `npm --prefix app run build`, `cargo check && cargo test` in `governance-service`, Firestore rules tests, new Bruno `11-governance` suite, and Playwright `360–430 px` Audit Viewer E2E.
