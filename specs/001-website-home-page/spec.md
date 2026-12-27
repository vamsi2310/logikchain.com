# Feature Specification: Website Home Page

**Feature Branch**: `001-website-home-page`  
**Created**: 2026-12-21  
**Status**: Draft  
**Input**: User description: "the website home page. Let's number this as 001. a comprehensive website for attracting suppliers(our primary customers/paying customers of our platform). used for user education, leading to signup, key focus on clear use of words, and same words for same functionality. Add spec based on current page, and modifications as per your best judgement"

## Clarifications

### Session 2026-12-21

- Q: Where should the Sign Up as a Supplier button take a new visitor? (FR-002) → A: Keep the main **Sign In** focused on **Buyers** (the mass user base), add a prominent **I am a Supplier** button that presents Supplier qualification criteria ("I supply any type of goods to multiple shops in my region", "I have a dedicated vehicle (auto or truck) to deliver goods", "I want to grow my business", "I want to create an online presence where people in my region can directly place orders from me and collect in their local shops"), and provide a **Create Supplier Account** button leading to a separate Supplier signup page with OTP phone verification. Only **Company / Supplier Name** and **Phone Number** are mandatory; **GST Number**, **Email ID**, **Number of Vehicles**, **Region Served**, and **Product Categories** are optional and stored on the Supplier profile (also mirrored in `specs/002-support-agent-portal`).
- Q: What should happen right after a new Supplier verifies their phone OTP and submits the `/signup/supplier` form? (FR-002) → A: Create the account in `pending` status, allow read-only preview of the Supplier Portal plus drafting **Inventory** and **Routes**, and block active **Gig** publishing until Support approves the account (Option C).
- Q: How should **Supplier Plans** pricing be shown to signed-out visitors on the home page? (FR-004) → A: Show exact INR prices, billing cycle, and key limits openly on each plan card alongside a **Create Supplier Account** button carrying the selected plan (Option A).
- Q: What data should the **Gig & Route Preview Card** and **Active Villages Served** section display to signed-out visitors? (FR-004) → A: Show **aggregate public metrics only**—number of **Suppliers**, number of **Districts** served, number of **Merchants** integrated, and total **Orders** served to date—with **no vehicle numbers, live Gig details, Supplier info, or Merchant info** exposed to signed-out visitors.
- Q: Which languages must have full updated copy for the new home page and Supplier signup flow in this release? (FR-005) → A: Fully translate **`English`** and **`తెలుగు`** in this release (other locales fall back cleanly to English until reviewed), and display the **language selector in one single place only**—never duplicated in multiple places (Option B + single selector).
- Q: When a visitor clicks **I am a Supplier** on the home page, should it open the dedicated `/suppliers` page or an inline modal/panel on `/`? (FR-001) → A: Navigate to the dedicated `/suppliers` page displaying the 4 qualification statements, Supplier education summary, and **Create Supplier Account** button (Option A).
- Q: How should the **Platform Coverage & Scale** counters behave if live aggregate stats return `0` or fail to load? (FR-004) → A: Display real numbers whenever > 0, and show neutral status text (e.g. `"Launching soon"` / `"Growing"`) instead of `0` or error states when unavailable (Option B).

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Supplier First-Impression & Value Proposition (Priority: P1)

A regional wholesale **Supplier** (the primary paying customer of Logikchain) visits the Logikchain home page (`/`). The home page keeps the main **Sign In** fast and simple for **Buyers** (the largest user group), while presenting a clear, unmistakable **I am a Supplier** button and supplier-focused education explaining how Logikchain organizes **Inventory**, **Pamphlets**, **Routes**, **Gigs**, **Drivers**, **Merchants**, **Credit**, and **Payouts**. Selecting **I am a Supplier** shows who qualifies and leads directly to **Create Supplier Account** on a separate Supplier signup page.

**Why this priority**: Suppliers are the paying customers who fund the platform and drive all downstream village commerce, while Buyers represent the mass of daily sign-ins. Separating **Sign In** (Buyers/returning users) from **I am a Supplier** → **Create Supplier Account** keeps both audiences on the right path without confusion.

**Independent Test**: Can be fully tested by opening `/` as a signed-out visitor, confirming the main **Sign In** targets **Buyers** while **I am a Supplier** is prominently visible above the fold, clicking **I am a Supplier** to verify the 4 qualification statements appear, and clicking **Create Supplier Account** to complete the separate Supplier signup form with OTP phone verification (name and phone mandatory; other fields optional).

**Acceptance Scenarios**:

1. **Given** a signed-out visitor landing on `/`, **When** the hero section renders above the fold, **Then** the visitor sees a clear value headline, a primary **Sign In** button for **Buyers** (and returning users), a prominent **I am a Supplier** button, and a secondary **See How It Works** link (with the single language selector placed in one location only, not duplicated in the hero and header).
2. **Given** a visitor clicking **I am a Supplier**, **When** the Supplier qualification view/section opens, **Then** it displays four clear fit statements:
   - "I supply any type of goods to multiple shops in my region."
   - "I have a dedicated vehicle (auto or truck) to deliver goods."
   - "I want to grow my business."
   - "I want to create an online presence where people in my region can directly place orders from me and collect in their local shops."
   alongside a **Create Supplier Account** button.
3. **Given** a visitor clicking **Create Supplier Account**, **When** the separate Supplier signup page (`/signup/supplier`) renders, **Then** it collects **Company / Supplier Name** (mandatory), **Phone Number** (mandatory, verified by OTP to create the account), and optional fields **GST Number**, **Email ID**, **Number of Vehicles**, **Region Served**, and **Product Categories** (selected from configured categories), saving all provided values onto the Supplier profile.
4. **Given** a signed-out visitor inspecting the hero metrics card and platform coverage section, **When** public stats load, **Then** the page displays aggregate counts only (**Suppliers**, **Districts** served, **Merchants** integrated, and total **Orders** served to date) with zero vehicle numbers, live Gig details, Supplier info, or Merchant info exposed; **When** a count is `0` or stats fail to load, **Then** neutral status text (e.g. `"Launching soon"` / `"Growing"`) is shown instead of `0`, error codes, or "Sign in to view" prompts.
5. **Given** a signed-in user visiting `/`, **When** the home page renders, **Then** the primary action adapts to **Go to My Workspace** so returning users can jump straight back into their role workspace.

---

### User Story 2 - Consistent, Plain-Language User Education (Priority: P1)

A prospective **Supplier** (or a **Merchant**, **Driver**, or **Buyer** exploring the site) reads the home page to learn how Logikchain works without jargon, acronyms, or shifting labels. Every platform concept uses **one exact canonical term** everywhere on the page and across linked info pages, introduced once in plain words and reused consistently for every button, heading, card, and explanation.

**Why this priority**: The platform spans four operational roles and financial workflows. Using conflicting words (for example mixing "Gig", "Trip", and "Truck", or "Pamphlet" and "Truck List") confuses new users, slows onboarding, and increases support calls.

**Independent Test**: Can be fully tested by reviewing every visible heading, card, button, tooltip, FAQ, and footer link on `/` and `/how-it-works` against the Canonical Terminology Glossary (FR-003) and confirming zero conflicting synonyms or inaccurate UI references (such as mismatched button colors in voice guides).

**Acceptance Scenarios**:

1. **Given** a visitor reading the home page, **When** they scan the **How Logikchain Works** section, **Then** they see a clear 4-step Supplier-led flow using canonical terms: **(1) Add Inventory & Build a Pamphlet** → **(2) Create a Route & Schedule a Gig** → **(3) Deliver via Drivers to Merchants & Buyers** → **(4) Track Cash, Credit & Payouts**.
2. **Given** a visitor reading the **Key Concepts Explained** glossary/walkthrough strip, **When** they encounter platform terms (**Supplier**, **Merchant**, **Driver**, **Buyer**, **Inventory**, **Pamphlet**, **Route**, **Gig**), **Then** each term has a single one-sentence plain-language definition identical to how that feature is named inside the app.
3. **Given** a visitor switching language via the one-tap language bar, **When** a different locale is selected, **Then** all hero text, CTAs, workflow steps, role cards, and terminology stay localized and consistent, and any spoken guide accurately matches the visible screen labels.

---

### User Story 3 - Role Pathways with Clear Hierarchy (Priority: P2)

Alongside the Supplier-first hero and education flow, the home page keeps clear role cards so **Merchants** (village shops), **Drivers**, and **Buyers**—whom a Supplier invites or serves—can also understand their part in the network and sign in easily, without competing visually against the primary Supplier signup message.

**Why this priority**: Suppliers often share the website link with their own Drivers and Merchants during onboarding. Clear secondary role cards educate partners and reduce onboarding friction while keeping Supplier acquisition primary.

**Independent Test**: Can be fully tested by scrolling to the **Who Uses Logikchain** section, confirming **Suppliers** are highlighted first as the primary platform customer, and confirming **Merchants**, **Drivers**, and **Buyers** each have one plain-language description, one consistent action button, and a working navigation path.

**Acceptance Scenarios**:

1. **Given** a visitor viewing the role cards section, **When** all four role cards render, **Then** the **Supplier** card is visibly marked as the primary/paying account type, followed by **Merchant**, **Driver**, and **Buyer** cards using canonical names and matching role color themes.
2. **Given** a visitor selecting a role's **Learn More** link, **When** they navigate to `/suppliers`, `/merchants`, `/drivers`, or `/how-it-works`, **Then** every linked page uses the exact same canonical terminology as the home page.
3. **Given** a **Support** team member visiting `/`, **When** they look for staff access, **Then** a subtle **Support Sign In** link is available without distracting prospective Suppliers.

---

### User Story 4 - Public Supplier Plans, Coverage & Trust Proof (Priority: P2)

Before signing up, a prospective **Supplier** checks three decision-making sections on the home page: **Supplier Plans & Pricing** (showing available plans, billing cycle, and key limits clearly), **Active Coverage** (showing active **Villages**, active **Merchants**, and scheduled **Gigs**), and **Trust, Financial Safety & FAQ** (explaining 24-hour advance Gig scheduling, wholesale order cutoff, pickup verification codes, immutable audit records, GST/TDS readiness, and common onboarding questions).

**Why this priority**: Paying customers need pricing transparency, proof of real coverage, and confidence that cash and credit are protected before starting registration.

**Independent Test**: Can be fully tested by scrolling to the Plans, Active Villages, Trust, and FAQ sections as a signed-out visitor and confirming readable plan details, village coverage rows (with clear empty-state fallback if unconfigured), concise trust points, expandable FAQs, and a final **Sign Up as a Supplier** CTA.

**Acceptance Scenarios**:

1. **Given** a signed-out visitor viewing **Supplier Plans**, **When** public plans load, **Then** all eligible Supplier plans are displayed side by side (name, price/billing cycle, key highlights/limits, and a **Choose Plan & Sign Up** CTA) instead of showing only two truncated rows or hiding plans behind login.
2. **Given** a visitor viewing **Platform Coverage & Scale**, **When** public aggregate stats load, **Then** they see counts for **Suppliers**, **Districts** served, **Merchants** integrated, and total **Orders** served to date—without exposing any vehicle numbers, Gig details, Supplier names/IDs, or Merchant names/IDs.
3. **Given** a visitor opening the **Trust & FAQ** section, **When** they expand any question, **Then** they receive a direct, jargon-free answer covering pricing, onboarding approval, 24-hour Gig scheduling, order cutoff, cash/credit protection, and Web PWA access (no native app required).

---

### User Story 5 - Assisted Onboarding & Closing Conversion Band (Priority: P3)

A prospective **Supplier** who prefers human guidance before signing up—or has questions about migrating their **Inventory** or setting up **Routes**—can reach the Logikchain team directly via the **Talk to Onboarding Support** card (phone link + contact page link) or click the closing **Ready to Grow Your Village Distribution?** banner to sign up.

**Why this priority**: Regional wholesale suppliers frequently prefer a quick phone call before committing to a new platform; visible human support raises signup completion.

**Independent Test**: Can be fully tested by verifying the phone helpline link (`tel:`), Contact link (`/contact`), Status link (`/status`), and closing **Sign Up as a Supplier** CTA all work cleanly on desktop and mobile viewports.

**Acceptance Scenarios**:

1. **Given** a visitor reaching the support card or closing CTA band, **When** they tap **Call Onboarding Support**, **Then** the device dialer opens with the configured helpline number; **When** they tap **Sign Up as a Supplier**, **Then** they are taken to the signup/login flow.
2. **Given** a visitor on a mobile viewport, **When** they scroll through the full home page, **Then** all buttons, language pills, FAQ toggles, and cards remain readable with minimum 44px touch targets and zero horizontal overflow.

---

### Edge Cases

- **Unauthenticated Public Data Reads**: If live **Villages**, **Gigs**, or **Supplier Plans** fail to load or return empty results for a signed-out visitor, the home page MUST display graceful, honest empty or illustrative states—never broken cards, raw error codes, or "Sign in to view" dead ends in core marketing sections.
- **Role Terminology Drift in Translations**: When a user switches locale (`en`, `te`, `hi`, `kn`, `ta`, `mr`), missing keys MUST fall back cleanly to English without rendering raw translation keys.
- **Signed-In User Redirect vs Preview**: Signed-in users who navigate directly to `/` MUST still be able to browse the page while seeing **Go to My Workspace** instead of **Sign Up as a Supplier**.
- **Color/Label Mismatch in Accessibility & Speech**: Any audio guide, `aria-label`, or `alt` text MUST match the actual visible labels and card colors shown on screen.
- **Small Viewports & Slow Connections**: On rural 3G/4G mobile connections, hero content and the primary **Sign Up as a Supplier** CTA MUST render immediately without waiting for secondary public data requests.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001 (Dual-Audience Hero & Supplier Qualification)**: The home page (`/`) MUST keep the main **Sign In** button tailored to **Buyers** (the largest user base) and returning users, while prominently featuring an **I am a Supplier** button above the fold. Clicking **I am a Supplier** MUST navigate to the dedicated `/suppliers` page presenting the four Supplier qualification statements (supplies goods to multiple shops in the region, has a dedicated auto/truck, wants to grow the business, wants an online presence where regional buyers order and collect at local shops), Supplier education summary, and a **Create Supplier Account** button.
- **FR-002 (Separate Supplier Signup & Profile Capture)**: Clicking **Create Supplier Account** (from **I am a Supplier**, pricing cards, or closing banner) MUST navigate to a separate Supplier signup page (`/signup/supplier`) collecting:
  - **Mandatory**: **Company / Supplier Name** and **Phone Number** (verified via OTP before account creation).
  - **Optional**: **GST Number**, **Email ID**, **Number of Vehicles**, **Region Served**, and **Product Categories** (selected from active configured categories), plus optional pre-selected plan intent.
  All supplied fields MUST be persisted on the Supplier's profile and visible/editable by Support per `specs/002-support-agent-portal`. Newly created Supplier accounts MUST start in `pending` status: they MAY access a read-only preview of the Supplier Portal and create draft **Inventory** and **Routes**, while active **Gig** publishing, dispatch, and financial actions remain blocked until Support approves the account. When signed in, primary hero CTAs adapt to **Go to My Workspace**.
- **FR-003 (Canonical Terminology Glossary — Same Words for Same Functionality)**: The home page, navigation, role info pages (`/how-it-works`, `/suppliers`, `/merchants`, `/drivers`), and all localized dictionaries MUST use one consistent canonical term per concept and MUST NOT mix synonyms for the same feature:
  - **Supplier** (not "Wholesale Hub", "Hub Operator", or "Distributor" as a competing label for the role)
  - **Merchant** (explained once as "village shop", not alternated with "Pickup Shop", "Kirana Shop", or "Shopkeeper" as UI action labels)
  - **Driver** (not "Rider" or "Vehicle" when referring to the person; use **Vehicle** only for the truck/registration number)
  - **Buyer** (not "End Customer" or "Home User" as competing labels)
  - **Inventory** (supplier's SKU catalog & stock; not "Items List" or "Warehouse Goods")
  - **Pamphlet** (the reusable SKU allocation & daily price list attached to a Gig; not "Truck List" or "Daily Menu")
  - **Route** (the ordered sequence of village stops; not "Corridor" or "Path" as competing labels)
  - **Gig** (a scheduled delivery run linking a Route, Pamphlet, Driver, and Vehicle; not "Trip" or "Truck" when referring to the Gig entity)
  - **Order Cutoff** (the deadline before Gig departure for wholesale/advance orders)
  - **Pickup Code** (the 6-digit code confirming parcel handover)
  - **Credit** (supplier-managed Merchant credit limits and repayments)
  - **Payout** (verified bank/UPI disbursement)
  - **Sign Up** (creating a new account) vs **Sign In** (accessing an existing account)
- **FR-004 (Page Structure & User Education Sections)**: The home page MUST present the following ordered sections to educate visitors and guide them toward Supplier signup:
  1. **Hero Section**: Concise value headline, plain-language subheadline, primary **Sign In** button (for **Buyers** and returning users), prominent **I am a Supplier** button (leading to the 4 qualification statements and **Create Supplier Account**), secondary **See How It Works** link, and an aggregate **Platform Snapshot Card** (showing **Suppliers**, **Districts** served, **Merchants** integrated, and total **Orders** served to date—no vehicle numbers, Gig details, Supplier info, or Merchant info). The single language selector lives in the top page chrome and is not repeated inside the hero.
  2. **Why Suppliers Choose Logikchain** (4 focused benefit pillars): Full **Inventory** & **Pamphlet** control, predictable 24-hour scheduled **Gigs**, protected cash & **Credit** ledger, and one web app for the whole network.
  3. **How Logikchain Works (4 Steps)**: End-to-end flow using canonical terms (`Add Inventory & Build a Pamphlet` → `Create a Route & Schedule a Gig` → `Drivers Deliver to Merchants & Buyers` → `Reconcile Cash, Credit & Payouts`).
  4. **Key Terms at a Glance**: Plain-language micro-definitions of **Inventory**, **Pamphlet**, **Route**, **Gig**, **Order Cutoff**, and **Pickup Code** so first-time users never guess what a word means.
  5. **Who Uses Logikchain (Role Cards)**: Supplier highlighted first as the primary paying account, followed by Merchant, Driver, and Buyer cards with accurate color-matched descriptions and consistent links.
  6. **Supplier Plans & Pricing**: Full public display of available Supplier subscription plans showing exact INR price, billing cycle, key limits/highlights, and a **Create Supplier Account** button carrying the selected plan intent, with graceful fallback when plans cannot be fetched.
  7. **Platform Coverage & Scale**: Aggregate public counts showing number of **Suppliers**, **Districts** served, **Merchants** integrated, and total **Orders** served to date—strictly excluding vehicle numbers, Gig details, Supplier info, and Merchant info.
  8. **Trust, Financial Safety & Controls**: Concise summary of 24-hour advance scheduling, **Order Cutoff** enforcement, **Pickup Code** handovers, verification & approval gating, immutable audit records, and GST/TDS readiness.
  9. **Frequently Asked Questions (FAQ)**: Expandable plain-language answers to top Supplier onboarding, pricing, workflow, and payment questions.
  10. **Support & Closing Signup Banner**: Direct **Call Onboarding Support** helpline button, **Contact** link, **System Status** link, and final **Sign Up as a Supplier** CTA.
- **FR-005 (Multilingual Consistency & Single Selector)**: This release MUST provide complete, terminology-aligned copy in **`English`** and **`తెలుగు`** across the home page, Supplier qualification view, and `/signup/supplier`; other configured locales (`hi`, `kn`, `ta`, `mr`) MUST fall back cleanly to English for untranslated keys without showing raw keys. The language selector MUST appear in **exactly one location** on the page (never duplicated across both the header and hero).
- **FR-006 (Web PWA Scope Accuracy)**: Copy on the home page and linked info pages (`/download`, `/drivers`, `/suppliers`) MUST accurately reflect that Logikchain runs as a single Web App PWA accessible on desktop and mobile browsers (without falsely stating a separate native Android APK is required to use the platform).
- **FR-007 (Accessibility & Readability)**: All interactive controls MUST meet a minimum 44px touch target height, maintain readable contrast, use semantic headings (`h1` once, ordered `h2`/`h3`), and provide accurate `alt` / `aria-label` descriptions matching visible UI labels.
- **FR-008 (Public Page Performance & Resilience)**: Hero copy and primary CTAs MUST render immediately without blocking on background public data requests, and the page MUST remain fully usable on slow/intermittent connections with zero broken sections.
- **FR-009 (Clean Separation of Technical Details)**: Marketing copy on `/` MUST speak in business and operational terms for Suppliers and partners; internal system details (such as service port numbers, database engines, or internal service names) MUST NOT appear on the home page (reserve those for `/status` and `/microservices`).

### Key Entities

- **PublicHomeContent**: Structured localized copy blocks (hero, benefits, 4-step workflow, glossary terms, role cards, trust points, FAQs) adhering strictly to the Canonical Terminology Glossary.
- **SupplierPlanPreview**: Public-facing summary of a Supplier subscription plan (`planId`, `name`, `price`/`billingCycle`, `highlights`/limits, `targetRole`).
- **SupplierSignupForm / SupplierProfileFields**: Supplier onboarding and profile record captured on `/signup/supplier` and reflected in the Supplier profile (`companyName`*, `phone`*, `gstNumber`, `email`, `vehicleCount`, `regionServed`, `productCategories[]`, optional `selectedPlanId`). Only `companyName` and OTP-verified `phone` are mandatory.
- **PublicAggregateStats**: Anonymized public counts shown on `/` (`suppliersCount`, `districtsServedCount`, `merchantsCount`, `ordersServedCount`). Contains no vehicle numbers, Gig details, Supplier identities, or Merchant identities.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001 (Clarity & Comprehension)**: In usability testing with first-time regional wholesale suppliers, at least 90% can correctly explain what Logikchain does and distinguish **Pamphlet**, **Route**, and **Gig** after reading the home page for 60 seconds.
- **SC-002 (Terminology Consistency)**: 100% of visible headings, buttons, cards, glossary items, FAQs, and linked role info pages comply with the Canonical Terminology Glossary (FR-003) with zero conflicting synonyms for the same action or entity.
- **SC-003 (Supplier Conversion Readiness)**: Above the fold on desktop and mobile, the main **Sign In** (for **Buyers** and returning users) and the **I am a Supplier** button are both clearly visible; clicking **I am a Supplier** shows all 4 qualification statements and a **Create Supplier Account** button leading to `/signup/supplier`, where only **Company / Supplier Name** and OTP-verified **Phone Number** are mandatory.
- **SC-004 (Fast First Impression)**: Hero headline, language selector, value proposition, and primary CTA render immediately (Largest Contentful Paint under 2.5 seconds on typical mobile connections) without waiting for public data fetches.
- **SC-005 (Zero Dead Ends)**: 0% of public sections display raw error codes, broken images, mismatched speech/color references, or "Sign in to view" placeholders when live preview data is empty or unavailable.
- **SC-006 (Responsive Usability)**: 100% of interactive controls pass 44px minimum touch-target sizing and render with zero horizontal scrolling across 360px mobile, 768px tablet, and 1280px+ desktop viewports.

## Assumptions

- **Supplier** onboarding/signup routes through the existing authentication flow (`/login` or a dedicated `/signup` route added during implementation), with new accounts subject to platform approval as defined in `specs/003-supplier-portal`.
- Public read-only access to active **Villages** and eligible **Supplier** plans is available without exposing private user data, orders, financial balances, or internal audit logs.
- No payment is collected directly on the home page; selecting a plan carries intent into the Supplier signup/onboarding flow.
- Exact final pricing numbers and plan limits remain centrally managed in platform configuration (`SubscriptionPlans`) rather than hardcoded in marketing copy.
- This specification defines the home page (`/`) and terminology alignment across its directly linked public info pages (`/how-it-works`, `/suppliers`, `/merchants`, `/drivers`, `/download`). Implementation work will follow in `/speckit-plan` and `/speckit-tasks`.
