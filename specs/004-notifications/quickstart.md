# Quickstart Validation: Multi-Channel Notifications (`004-notifications`)

## Prerequisites
- `app/` dev server, `api-gateway` (with `/v1/support/notifications/**` routed to `:4012`), `social-connect-service` (`:4012`), `firebase-bridge` (`:4050`), Firestore emulator or `dev` project.
- Seeded accounts across all 5 roles (spanning multiple app locales: `en`, `te`, `hi`, `kn`, `ta`, `mr`) and a **Support** agent (`status: "approved"`).

## Validation Scenarios
1. **Navigation, In-App Center & Engagement Tracking (`360–430 px`)**: Confirm Notification Center, Preferences, and Support Notifications are reachable via standard app navigation. Dispatch a test alert → verify bell badge updates → open inbox (last **30 days** only, no Corridor Chat panel) → confirm `viewedAt` writes as Firestore `Timestamp` and increments campaign `metrics.viewed` → tap item → confirm deep link, read state, and `clickedAt`.
2. **Global Channel Switch (`inApp` Promo-Only & Auto-Pause)**: Toggle **WhatsApp** OFF with mandatory reason via Support UI (through gateway) → verify `NotificationChannelConfig/whatsapp` + `AuditLogEntries` written, conflicting `scheduled` campaign moves to `paused`, and resuming while still OFF is blocked. Toggle **`inApp`** OFF → confirm promotional alerts are suppressed while critical transactional alerts remain visible.
3. **6-Locale Campaign Direct Send & Metrics**: Compose a campaign with `en` + `te`/`hi` content, apply geography & plan filters, confirm `0` matches blocks send, send directly as a single Support agent (verify `AuditLogEntries` written), verify missing locales fall back cleanly to `en`, and verify indefinite aggregate metrics update.
4. **Dispute Privacy Guard**: Trigger `merchant.delivery_dispute` (`008`) → verify **Supplier** & **Support** receive notifications while **Driver** (`vehicle`) receives **0** notifications and cannot read the record in Firestore rules.
5. **Web Push & Deduplication**: Grant push permission → confirm `POST /v1/notifications/fcm-token` saves token and `firebase-messaging-sw.js` registers. Replay same `dedupeKey` → confirm 0 duplicates.
6. **Automated Checks**: `npm --prefix app run build`, `cargo check && cargo test` in `social-connect-service`, Firestore rules tests, Bruno `/v1/notifications` & `/v1/support/notifications` suites, and Playwright `360–430 px` E2E.
