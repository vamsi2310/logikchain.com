# Logikchain

Rural commerce, PUDO credit, and fleet logistics platform built as a mobile-first Web PWA (`app/`) backed by Cloud Run microservices (`microservices/`) and Firebase.

## Start Here

- **Engineering Constitution:** [`.specify/memory/constitution.md`](./.specify/memory/constitution.md) — non-negotiable architecture, security, financial, and UI principles.
- **Feature Specs & Contracts:** [`specs/README.md`](./specs/README.md) — domain-capability Spec-Kit specs (`001`–`018`), the single source of truth for requirements, data models, and `/v1` API contracts.
- **Operations & Runbooks:** [`docs/README.md`](./docs/README.md) — SOPs, runbooks, and compliance policies.
- **Archived History:** [`_archive/README.md`](./_archive/README.md) — frozen legacy docs (`constitution/`, `work-management/`, stale `docs/`, and portal-sliced `specs/_archive/`).

## Repository Layout

| Path | Description |
| :--- | :--- |
| `app/` | Single Vite + React 19 + TypeScript + Tailwind v4 Web PWA (all roles) |
| `microservices/services/gateway/` | Node.js API gateway (`/v1/**`, `/health/**`) |
| `microservices/services/firebase-bridge/` | Node.js `firebase-admin` bridge to Cloud Firestore & Storage |
| `microservices/rust-services/` | Rust (Axum/Tokio) domain microservices & `logikchain-common` |
| `firestore.rules`, `storage.rules` | Firebase Security Rules |
| `specs/` | Active Spec-Kit specifications (`001`–`018`) |
| `docs/` | Operational SOPs, runbooks, and compliance docs |
| `seed/` | Seed scripts and sample data |