# Interface Contracts: Website Home Page (`001-website-home-page`)

**Base URL**: Gateway `/v1` (via Firebase Hosting rewrite to Cloud Run `api-gateway`).

## 1. Public Aggregate Stats

### `GET /v1/public/stats`
- **Auth**: None (public, cacheable e.g. `Cache-Control: public, max-age=60`).
- **Response `200 OK`**:
```json
{
  "suppliersCount": 12,
  "districtsServedCount": 3,
  "merchantsCount": 148,
  "ordersServedCount": 4820,
  "updatedAt": "2026-12-21T04:55:00.000Z"
}
```
- **Privacy Guarantee**: MUST NOT return `vehicleNumber`, `gigId`, route stops, `supplierId`, supplier names, `merchantId`, merchant names, or any user PII.
- **Zero / Error Display Rule**: UI renders numeric counts when `> 0`; when a metric is `0` or the endpoint fails, UI renders neutral status text (`"Launching soon"` / `"Growing"`) instead of `0` or error messages.

## 2. Public Supplier Plans

### `GET /v1/plans` (existing)
- **Auth**: None (public read-only for `targetRole: "supplier"` active plans).
- **Response `200 OK`**:
```json
{
  "plans": [
    {
      "planId": "starter_monthly",
      "name": "Starter",
      "targetRole": "supplier",
      "priceInr": 999,
      "billingCycle": "monthly",
      "highlights": ["Up to 5 Routes", "Up to 3 Drivers", "Unlimited Inventory SKUs"],
      "limits": { "maxRoutes": 5, "maxDrivers": 3 }
    }
  ]
}
```

## 3. Public Product Categories (for `/signup/supplier` optional selector)

### `GET /v1/product-categories?activeOnly=true` (existing)
- **Auth**: None or authenticated (used to populate optional **Product Categories** multi-select on `/signup/supplier`).

## 4. Supplier Self-Signup

### `POST /v1/suppliers/signup`
- **Auth**: Firebase ID Token (verified phone OTP session) + App Check.
- **Headers**: `Authorization: Bearer <idToken>`, `X-Idempotency-Key: <uuid>`.
- **Request Body**:
```json
{
  "companyName": "Sri Lakshmi Wholesale",
  "phone": "+919876543210",
  "gstNumber": "37ABCDE1234F1Z5",
  "email": "ops@srilakshmi.example",
  "vehicleCount": 3,
  "regionServed": "Ongole & Maddipadu",
  "productCategories": ["Grains & Pulses", "Cooking Oil"],
  "selectedPlanId": "starter_monthly"
}
```
*(Only `companyName` and `phone` are mandatory; all other fields are optional.)*
- **Response `201 Created`** (or `200 OK` if idempotent replay):
```json
{
  "success": true,
  "profile": {
    "uid": "firebase_uid",
    "supplierId": "sup_a1b2c3d4",
    "role": "supplier",
    "status": "pending",
    "companyName": "Sri Lakshmi Wholesale",
    "phone": "+919876543210",
    "gstNumber": "37ABCDE1234F1Z5",
    "email": "ops@srilakshmi.example",
    "vehicleCount": 3,
    "regionServed": "Ongole & Maddipadu",
    "productCategories": ["Grains & Pulses", "Cooking Oil"],
    "selectedPlanId": "starter_monthly"
  }
}
```
- **Errors**:
  - `400 Bad Request`: Missing `companyName` or invalid `phone` / `email`.
  - `403 Forbidden`: `phone` does not match verified Firebase Auth phone number, or account already holds a different privileged role (`support`).
  - `409 Conflict`: Conflicting profile already exists for this phone number.

## 5. Frontend Routes

| Route | Component | Purpose |
|-------|-----------|---------|
| `/` | `PublicHomePage` | Buyer **Sign In** + **I am a Supplier**, aggregate stats, 4-step education, glossary, role cards, plans, trust, FAQ, support CTA |
| `/suppliers` | `SupplierQualificationPage` (or expanded `/suppliers`) | 4 Supplier qualification statements + **Create Supplier Account** button |
| `/signup/supplier` | `SupplierSignupPage` | Separate Supplier signup form with OTP phone verification (`?plan=` optional) |
| `/login` | `LoginPage` | Main **Sign In** focused on **Buyers** and returning users |
