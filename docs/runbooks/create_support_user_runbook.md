# Runbook: Provisioning a Support User Account

**Intended Audience**: Chief Engineer  
**Owning Spec**: `specs/001-identity-access`  
**Script**: [`microservices/scripts/ops/create-support-user.mjs`](../../microservices/scripts/ops/create-support-user.mjs)  
**Target Environment**: Firebase (`logikchain-com` or `--project <projectId>`)

---

## Purpose

Self-service signup in Logikchain is restricted to **`buyer` accounts only**. Support (`support`) operators cannot sign up through the public UI and must be provisioned out-of-band using this one-time administrative script.

When the provisioned user signs in with their mobile number via `/login` (Firebase Phone Auth), `POST /v1/auth/bootstrap` (`api-gateway` → `identity-service` → `firebase-bridge`) resolves their authoritative Firebase `role: "support"` from Auth custom claims and `UserProfiles/{uid}`, and redirects them to the Support Ops workspace (`/x/ops`).

---

## What the Automation Does

1. **Resolves or creates a Firebase Auth user** (`admin.auth().getUserByPhoneNumber` / `createUser`) with an **opaque random `uid`** (never derived from the phone number).
2. **Sets Firebase Auth Custom Claims** to:
   ```json
   { "role": "support", "status": "active", "isAdmin": true }
   ```
3. **Deduplicates legacy profiles** if any older `UserProfiles` document matches the same phone number.
4. **Writes privacy-compliant Firestore records**:
   - `UserProfiles/{uid}`: stores `role: "support"`, `status: "active"`, `phone_masked` (e.g., `+91******8501`), and `phone_hash` (HMAC-SHA256) with `phone_number: null`.
   - `UserPii/{uid}`: stores the raw E.164 `phone_number` (locked down by `firestore.rules` so clients cannot read/write it).

---

## Prerequisites

- **Node.js 22+** with `microservices/node_modules` installed (`cd microservices && npm install`).
- **Google Application Default Credentials (ADC)** authenticated with permissions to manage Firebase Auth users and Cloud Firestore in the target project:
  ```bash
  gcloud auth application-default login
  ```
- Target project configured in `microservices/.env.development` (`FIREBASE_PROJECT_ID=logikchain-com`) or passed via `--project`.

---

## Execution

Run from the repository root:

```powershell
node microservices/scripts/ops/create-support-user.mjs --phone +918977848501 --name "Support Operator"
```

### CLI Options

| Flag | Required | Default | Description |
| :--- | :--- | :--- | :--- |
| `--phone` | Yes | — | 10-digit Indian mobile number or E.164 (`+91XXXXXXXXXX`). |
| `--name` | No | `Support Operator <last4>` | Display name stored in Firebase Auth and `UserProfiles`. |
| `--project` | No | `FIREBASE_PROJECT_ID` from `microservices/.env.development` | Target Firebase / GCP project ID. |

### Expected Output

```json
{
  "status": "ok",
  "projectId": "logikchain-com",
  "uid": "<opaque-firebase-uid>",
  "createdAuth": true,
  "role": "support",
  "phoneMasked": "+91******8501",
  "collectionsUpdated": ["UserProfiles", "UserPii"]
}
```

---

## Verification

1. **Firebase Console / CLI**: Confirm the user exists in Firebase Auth with custom claims `{ role: "support", status: "active", isAdmin: true }`, and `UserProfiles/{uid}` has `role: "support"`.
2. **End-to-End Sign-In**:
   - Ensure `firebase-bridge`, `identity-service`, and `api-gateway` are deployed on Cloud Run (or running and pointed to by `REACT_APP_API_BASE_URL` in `app/.env.*`), and that **Phone** sign-in + **India (`+91`)** SMS region policy are enabled in Firebase Console.
   - Start the frontend (`cd app && npm run dev`) or open the Firebase Hosting URL.
   - Open `/login`, enter `+918977848501`, send OTP via Firebase Phone Auth, and verify with the SMS code (or configured Firebase Console test code).
   - Confirm the user is signed in with `role: "support"` and redirected to `/x/ops`.
   - If the user was already signed in prior to provisioning, they must sign out and sign back in (or refresh their ID token) for the new custom claims to take effect.
