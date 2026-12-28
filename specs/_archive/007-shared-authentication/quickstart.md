# Quickstart Validation: Shared Authentication (`007-shared-authentication`)

## Prerequisites
- `app/` dev server, `identity-service` (`:4001`), API Gateway, and Firebase Auth/Firestore emulators or `dev` project.
- Seeded accounts: approved **Buyer**, approved **Supplier**, pending **Supplier**, suspended user, and **Support** agent.

## Validation Scenarios
1. **New Buyer OTP + 1-Step Setup**: Sign in with a fresh phone number → verify 1-step **Name + Village** form is required before entering `/shop` → confirm `approved` **Buyer** profile created with selected `villageId`.
2. **OTP Cooldown & 3-Attempt Lockout**: Request OTP → confirm resend blocked for **60s**; enter wrong OTP 3 times → confirm account locks and requires **Support** unlock (`/v1/support/users/{uid}/unlock-otp`).
3. **Supplier Self-Signup**: Complete `/signup/supplier` with mandatory name + OTP-verified phone → confirm `pending` status allows preview & drafting **Inventory**/**Routes** while blocking active **Gig** publishing. Confirm duplicate phone is rejected.
4. **Live Status Enforcement & Return-To Redirect**: Suspend an already signed-in user via Support → next protected action fails immediately with suspended screen. Expire session on `/orders/{id}` → sign in → confirm redirect back to `/orders/{id}`.
5. **Profile Guard & Buyer-Only Delete**: Confirm privileged fields are read-only in UI and rejected server-side if tampered. Verify **Buyer** self-delete works with zero active orders (and is blocked with active orders); confirm hidden/rejected for **Merchant**, **Driver**, **Supplier**.
6. **Single Language Selector & Mobile Checks**: Confirm exactly 1 **English / తెలుగు** selector per screen and zero horizontal overflow at `360–430 px`.
