# Research: Beneficiaries, Payouts & Dual-Approval SoD (`013-payouts-beneficiaries`)

## Decision 1: Enforce Two Distinct Authenticated Sessions for Dual Approval
- **Decision**: Remove caller-supplied `secondApproverUid` from `POST /v1/payouts/:id/review`. Require the first authenticated Support session to transition `PENDING_APPROVAL → FIRST_APPROVED` (when `amountInr > 50,000`), and a second **distinct authenticated** Support session (`session.uid != first_approver_uid && session.uid != requester_uid`) to transition `FIRST_APPROVED → APPROVED`. Also block flipping already `APPROVED` or `REJECTED` payouts (`409`).
- **Rationale**: Closes the critical SoD bypass verified in `payouts-service/src/main.rs:673-696` (Constitution Principle IV).
- **Alternatives considered**: Keeping `secondApproverUid` as a convenience field (rejected — defeats dual approval completely).

## Decision 2: KMS-Encrypted Secret Storage & Masked Labels
- **Decision**: Encrypt raw bank account numbers, IFSC codes, and VPAs via Cloud KMS (storing only `kmsCipherRef` + `maskedLabel` on `BeneficiaryAccounts`, zero plaintext in Firestore/audit logs), and destroy encrypted secrets 24 months post-relationship per `003-audit-governance`.
- **Rationale**: Matches UI expectations and statutory/security controls without exposing sensitive banking PII.
- **Alternatives considered**: Storing plaintext account strings in SQLite (rejected — Principle III/IV violation).

## Decision 3: Clarify Driver (`vehicle`) Beneficiary Self-Service Access
- **Decision**: Explicitly allow approved `vehicle` users to register/read their own personal beneficiary and request withdrawals (scoped strictly to `ownerUid == session.uid`), while keeping Supplier fleet payouts scoped to `supplierId`.
- **Rationale**: Resolves the `403 SUPPLIER_ROLE_REQUIRED` mismatch breaking `DriverEarningsPage`.
- **Alternatives considered**: Forcing Support/Supplier to manually register every Driver's bank account (rejected — slows onboarding).
