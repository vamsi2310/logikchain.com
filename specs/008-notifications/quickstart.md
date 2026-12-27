# Quickstart Validation: Multi-Channel Notifications (`008-notifications`)

## Prerequisites
- `app/` dev server, `social-connect-service` (`:4012`), `firebase-bridge`, API Gateway, and Cloud Firestore emulator or `dev` project.
- Seeded accounts across all 5 roles (including `en` and `te` locales) and a **Support** agent.

## Validation Scenarios
1. **In-App Center & Engagement Tracking (`360 px`)**: Dispatch a test notification → confirm bell unread badge increments → open Notification Center → verify `viewedAt` writes to Cloud Firestore → tap notification → verify deep link, read state, and `clickedAt` write to Cloud Firestore. Verify only the last **30 days** appear in inbox.
2. **Global Channel Switch (Support Online-Only)**: Toggle **WhatsApp** OFF with a mandatory audit reason → confirm `NotificationChannelConfig/whatsapp` and `AuditLogEntry` persist in Cloud Firestore → trigger event → verify WhatsApp skipped (`status: "skipped"`). Verify warning when disabling an OTP-capable channel.
3. **Campaign Direct Send, Pause & Indefinite Metrics**: Compose a bilingual (**EN/TE**) campaign filtered by role/village → preview audience count → send directly (no second-agent approval). Schedule a second campaign on **WhatsApp**, turn **WhatsApp** OFF globally, verify the scheduled campaign transitions to `paused`. Verify campaign aggregate counters persist in Cloud Firestore.
4. **Dispute Privacy Guard**: Trigger a `merchant.delivery_dispute` event → verify **Supplier** and **Support** receive notifications while **Driver** receives **0** notifications.
5. **User Preferences & Deduplication**: Opt out of non-critical **SMS** → confirm preference saved in Cloud Firestore, non-critical campaign skips **SMS**, transactional **Pickup OTP** resend still delivers (when SMS globally ON). Replay same `dedupeKey` → confirm 0 duplicates.
6. **Automated Checks**: Run `npm --prefix app run build`, `cargo check` in `social-connect-service`, Firestore rules tests, and Playwright mobile E2E.
