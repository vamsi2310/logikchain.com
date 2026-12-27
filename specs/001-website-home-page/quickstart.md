# Quickstart Validation: Website Home Page (`001-website-home-page`)

## Prerequisites
- Local dev server or deployed preview of `app/` (`npm --prefix app run start`).
- Gateway + `identity-service` + `config-service` running (or Firebase emulators / `dev` environment).

## Validation Scenarios

1. **Above-the-Fold Dual Audience & Single Language Selector**
   - Open `/` as a signed-out visitor on desktop (1280px) and mobile (360px).
   - Verify:
     - Exactly **one** language selector is rendered (top header only; not repeated in hero).
     - Main **Sign In** targets **Buyers** (and returning users).
     - **I am a Supplier** button is prominently visible above the fold.
     - Zero horizontal overflow; all buttons/links have >= 44px touch target height.

2. **Supplier Qualification (`/suppliers`) → Separate Signup Page (`/signup/supplier`)**
   - Click **I am a Supplier** on `/` → confirms navigation to dedicated `/suppliers` page.
   - Verify all 4 qualification statements, Supplier education summary, and **Create Supplier Account** button appear.
   - Click **Create Supplier Account** → confirms navigation to `/signup/supplier`.
   - Submit with only **Company / Supplier Name** and OTP-verified **Phone Number** → succeeds and creates account in `pending` status.
   - Submit again with all optional fields (`GST Number`, `Email ID`, `Number of Vehicles`, `Region Served`, `Product Categories`) → all fields persist on Supplier profile and appear in Support Portal (`specs/002-support-agent-portal`).

3. **Pending Supplier Gating**
   - While in `pending` status, confirm Supplier can preview the portal and create draft **Inventory** / **Routes**, and confirm active **Gig** publishing is blocked with a clear pending-approval message.

4. **Aggregate-Only Public Stats & Privacy Check**
   - As a signed-out visitor, inspect `/` network responses and rendered DOM.
   - Verify only `suppliersCount`, `districtsServedCount`, `merchantsCount`, and `ordersServedCount` are shown.
   - Verify **no** vehicle numbers, Gig details, route stops, Supplier names/IDs, or Merchant names/IDs appear.

5. **Public Supplier Plans & Pricing**
   - Scroll to **Supplier Plans & Pricing** while signed out.
   - Verify exact INR prices, billing cycle, and key limits appear openly, and clicking a plan's **Create Supplier Account** button navigates to `/signup/supplier?plan=<planId>`.

6. **Canonical Terminology & Language Switching**
   - Switch between **`English`** and **`తెలుగు`**.
   - Verify all home page sections, FAQs, glossary terms, and linked info pages (`/how-it-works`, `/suppliers`, `/merchants`, `/drivers`, `/download`) use canonical terms (`Supplier`, `Merchant`, `Driver`, `Vehicle`, `Buyer`, `Inventory`, `Pamphlet`, `Route`, `Gig`, `Order Cutoff`, `Pickup Code`, `Credit`, `Payout`) with zero conflicting synonyms or raw keys.
   - Switch to `hi`/`kn`/`ta`/`mr` and confirm untranslated keys fall back cleanly to English.

## Build & Type-Check
```powershell
npm --prefix app run build
```
Expected: exit code `0` with zero TypeScript errors.
