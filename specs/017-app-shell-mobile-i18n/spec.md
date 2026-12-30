# Feature Specification: App Shell, Mobile-First Primitives & 6-Language i18n

**Feature Directory**: `017-app-shell-mobile-i18n`
**Created**: 2026-12-28
**Last Refreshed**: 2026-12-30
**Status**: Draft — Reverse-Engineered Baseline (Ready for Clarify)
**Layer**: Layer 4 — Experience & Platform
**Constitution Baseline**: v2.2.0 (Web PWA Only, Mobile-Centric, Direct Firebase Persistence)

> **Single Source of Truth Rule**: This spec is the sole authoritative owner for the entities listed below. Other specs MUST link here instead of redefining these schemas, status enums, or API routes.

## Ownership & Boundaries

- **Owns**: Single-SPA shell (`PublicLayout`, `WorkspaceLayout`), role visual themes (`buyer`, `merchant`, `vehicle`, `supplier`, `support`), mobile-first UI primitives & accessibility rules (`Button`, `Input`, `Select`, `Card`, `Badge`, `Modal`, `StatTile`, `Skeleton`, `EmptyState`, `ErrorBanner`), 6-language internationalization (`en`, `te`, `hi`, `kn`, `ta`, `mr`), IST date/time/currency/phone formatting, offline banner & client read-cache policy (`VOLATILE` vs static collections), toast notifications, route guards (`AccountGuard`, `Guard`), and Web PWA manifest/install/service-worker caching strategy
- **Backend Service / Surface**: Web PWA (`app/src/ui/`, `app/src/state/`, `app/src/i18n/`, `app/src/shared/`, `app/src/pwa.ts`, `app/src/format.ts`, `app/vite.config.ts`)
- **Affected Portals**: All portals (Public, Auth, Buyer, Merchant, Driver, Supplier, Support)
- **Dependencies**: `001-identity-access` (session profile, role home routing), `004-notifications` (unread badge & Web Push), `018-runtime-infra-security` (Firebase init, App Check, gateway client)
- **Migrates From / Legacy Context**: Constitution v2.2.0 Principle VII (Mobile-Centric UI for All Roles)

---

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Role-Themed Mobile-First Workspace Shell (Priority: P1)

As any signed-in **Buyer**, **Merchant**, **Driver**, **Supplier**, or **Support** user, I want a clear role-themed workspace shell with a sticky top header, distinct color accent, desktop left sidebar (`md+`), and phone bottom tab bar (up to 4 tabs + **"More"** slide-up sheet for overflow items, safe-area aware), so I can always tell which mode I am in and navigate effortlessly with one thumb.

**Why this priority**: Rural field operators rely on instant visual orientation and thumb-reachable navigation on `360–430 px` smartphones (Constitution Principle VII).

**Independent Test**: Sign into each of the 5 roles on `360–430 px` and desktop viewports. Verify distinct role accent colors (`buyer` Blue `#007CB8`, `merchant` Teal `#0A7B71`, `vehicle` Orange `#D85604`/`#C85000` active tab, `supplier` Navy `#10182C`, `support` Slate `#334155`), Support proxy badge when active, account pill with unread count (`99+` cap), bottom tab bar + **More** sheet on mobile, and left sidebar on desktop.

**Acceptance Scenarios**:

1. **Given** an authenticated user on a phone viewport (`< md`), **When** viewing any workspace screen, **Then** a fixed bottom tab bar renders up to 4 primary tabs plus a 5th **More** slide-up sheet when more than 4 navigation items exist, padded for device bottom safe area.
2. **Given** an authenticated user on tablet/desktop (`md+`), **When** viewing any workspace screen, **Then** a `w-60` left sidebar renders alongside the sticky header without removing mobile accessibility.
3. **Given** a **Support** agent operating in Supplier proxy context, **When** active, **Then** the sticky header displays a prominent proxy-context badge.
4. **Given** an authenticated user on a mismatched role route, **When** guarded, **Then** they are redirected cleanly to their role's home route (`buyer → /shop`, `merchant`/`vehicle → /gigs`, `supplier → /dashboard`, `support → /ops`).

---

### User Story 2 - Touch-Friendly Mobile UI Primitives & Accessibility (Priority: P1)

As a field user on a mid-range smartphone in outdoor lighting, I want legible typography (no accidental iOS zoom on inputs), high-contrast buttons and badges, minimum `44×44 px` touch targets, accessible modals, skeleton loading states, and clear error banners, so screens feel dependable and responsive under real-world conditions.

**Why this priority**: Consistent shared primitives prevent every individual portal from regressing on mobile ergonomics or accessibility.

**Independent Test**: Inspect forms and modals on a `360 px` viewport. Verify inputs/selects use `16px` font below `768px` and `>= 44px` height, buttons enforce `44px` (`sm`), `48px` (`md`), and `54px` (`lg`) minimum heights, modals cap at `90dvh` with `44×44 px` close button, and focus-visible rings and `prefers-reduced-motion` are respected.

**Acceptance Scenarios**:

1. **Given** any shared `Button`, `Input`, `Select`, or `Modal` close control rendered on mobile, **When** measured, **Then** interactive height meets `>= 44 px` (`sm` 44px, `md` 48px, `lg` 54px), inputs use `16px` font size below `768px`, and `touch-action: manipulation` prevents tap delay.
2. **Given** a user navigating with keyboard or reduced-motion preferences, **When** interacting with controls, skeletons, or modals, **Then** `2px` focus outlines appear, shimmer respects `prefers-reduced-motion`, and toasts announce politely (`aria-live="polite"`, auto-dismiss `4s`).

---

### User Story 3 - 6-Language Localization & IST Regional Formatting (Priority: P1)

As a regional user reading English, Telugu, Hindi, Kannada, Tamil, or Marathi, I want to select my language once and have all supported labels, dates (`DD-MM-YYYY`), 12-hour times, Indian Rupee amounts (`en-IN` grouping), and phone numbers formatted consistently for India (`Asia/Kolkata` IST), with English fallback when any key is missing.

**Why this priority**: Rural Indian commerce spans multilingual states; clear regional formatting builds trust and prevents misread prices or dates.

**Independent Test**: Switch locale across `en`, `te`, `hi`, `kn`, `ta`, and `mr`. Confirm preference persists in `localStorage["lc.locale"]`, browser default auto-detects when unset, missing keys fall back to `en` without raw key names, and `formatMoney`/`formatDate`/`formatTime`/`formatPhone` format cleanly for IST / `en-IN`.

**Acceptance Scenarios**:

1. **Given** a first-time visitor with no saved locale preference, **When** the app loads, **Then** it detects `navigator.language` across supported codes (`en`, `te`, `hi`, `kn`, `ta`, `mr`), defaulting to `en`.
2. **Given** a user selecting any of the 6 supported languages, **When** changed, **Then** the preference persists across reloads and updates `document.documentElement.lang` (`en-IN`, `te-IN`, `hi-IN`, `kn-IN`, `ta-IN`, `mr-IN`).
3. **Given** currency, date, time, phone, pickup code, or vehicle numbers rendered in the UI, **When** formatted, **Then** IST (`Asia/Kolkata`), `en-IN` grouping (`₹`), `DD-MM-YYYY`, 12-hour time, `XXXXX XXXXX` phone grouping, spaced pickup digits, and uppercased vehicle numbers are used.

---

### User Story 4 - Installable Web PWA, Offline Banner & Safe Caching (Priority: P1)

As a rural user on intermittent mobile data, I want to install Logikchain as a home-screen Web PWA, see a clear offline indicator when connectivity drops, keep previously read data viewable from local cache, and NEVER have API mutations, Firestore writes, or auth requests silently queued or served stale by the service worker.

**Why this priority**: Enforces Constitution v2.2.0 Principle II (thin client, `NetworkOnly` for APIs/Firestore/Auth, zero service-worker mutation outbox).

**Independent Test**: Inspect generated PWA manifest and service worker rules. Confirm `/v1/`, `/api/`, `/health`, Firestore, and Auth endpoints use `NetworkOnly` (and are excluded from navigation fallback), Cloud Storage uses `NetworkFirst` (`maxEntries: 40`, `24h`), offline mode toggles the offline indicator banner, and boot timeout (>15s) shows `BootTimeoutScreen`.

**Acceptance Scenarios**:

1. **Given** a user installing the Web PWA, **When** launched from the home screen, **Then** it opens in `standalone` portrait-primary mode with Logikchain branding (`#10182C` theme, `#F5F9FC` background, 192/512 maskable icons) and prompt-based SW updates.
2. **Given** any request matching `/v1/**`, `/api/**`, `/health`, Firestore, or Firebase Auth, **When** intercepted by the service worker, **Then** it uses `NetworkOnly` with zero service-worker mutation outbox or stale API caching.
3. **Given** a user whose network drops, **When** offline, **Then** the header displays an offline badge and previously loaded Firestore cache remains readable (marking volatile operational collections as stale).
4. **Given** session bootstrap exceeding **15 seconds**, **When** triggered, **Then** `BootTimeoutScreen` displays with recovery options rather than hanging indefinitely on splash.

---

### Edge Cases

- **Lazy Route Code-Splitting**: Role workspaces load lazily behind `<Suspense fallback={<SplashScreen />}>`, while public and auth routes load eagerly for fast first paint.
- **Root Error Recovery**: Uncaught React errors fall into `RootErrorBoundary` instead of blanking the screen.
- **Volatile Collections**: `Gigs`, `Orders`, `MerchantOrders`, `Notifications`, `CashLedgerEntries`, `CustodyTransfers`, `CashSettlements`, `CashDiscrepancies`, `CreditProfiles`, `CreditTransactions`, `DriverEarnings`, `PaymentIntents`, `PaymentTransactions`, `PayoutTransactions`, and `RefundTransactions` are designated `VOLATILE` (`10 min` TTL target).
- **Storage Cache Cap**: Firebase Storage image cache is capped at `40` entries for `24 hours` (`NetworkFirst`).

---

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001 (Role-Themed Responsive Shell)**: System MUST wrap public routes in `PublicLayout` and authenticated role routes in `WorkspaceLayout` with distinct role themes (`buyer`, `merchant`, `vehicle`, `supplier`, `support`), sticky header, Support proxy badge, unread notification badge (`99+`), desktop sidebar (`md+`), and mobile bottom bar (`<= 4` primary tabs + **More** sheet, safe-area padded).
- **FR-002 (Mobile-First Primitives & Accessibility)**: Shared UI primitives MUST enforce `>= 44×44 px` touch targets (`sm` 44px, `md` 48px, `lg` 54px), `16px` mobile form fonts (preventing iOS zoom), `2px` focus outlines, `prefers-reduced-motion` support, polite toast announcements (`4s`), and zero unintended horizontal overflow on `360–430 px` viewports.
- **FR-003 (6-Language i18n & Regional Formatting)**: System MUST support `en`, `te`, `hi`, `kn`, `ta`, and `mr` with auto-detection, persistence, English fallback, variable interpolation, and IST / `en-IN` formatting helpers for money, dates, times, phones, pickup codes, vehicles, and distances.
- **FR-004 (PWA Manifest & `NetworkOnly` Service Worker)**: Web PWA MUST configure standalone portrait manifest, prompt-based updates, lazy workspace splitting, and **strictly `NetworkOnly`** SW handling for `/v1/**`, `/api/**`, `/health`, Firestore, and Auth (zero SW mutation outbox). Storage images MAY use bounded `NetworkFirst` (`40` entries / `24h`).
- **FR-005 (Session Boot Timeout & Offline Awareness)**: System MUST expose live online/offline status (`OfflineProvider`), persist non-sensitive read caches with multi-tab Firestore persistence, and render a recovery screen if session boot exceeds **15 seconds**.
- **FR-006 (Client Role & Account Guards)**: `AccountGuard` and `Guard` MUST gate routes by account status and role, redirecting unauthorized role matches to the caller's canonical home route.

### Key Entities

- **LocaleCode**: `en | te | hi | kn | ta | mr` (84 core keys per dictionary in `strings.ts`).
- **RoleTheme**: Visual identity config (`label`, accent color, hover color, mobile active color, role SVG icon) per canonical role (`buyer`, `merchant`, `vehicle`, `supplier`, `support`).
- **PwaConfig & CachePolicy**: Manifest metadata, `NetworkOnly` runtime routes, `NetworkFirst` storage image cap, and `VOLATILE` collection registry.

---

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 100% of authenticated role screens provide thumb-reachable bottom navigation (<= 4 tabs + **More** sheet) and zero horizontal overflow on `360–430 px` viewports.
- **SC-002**: 0 API mutations, Firestore requests, or Auth calls are cached or queued in the service worker (`100% NetworkOnly`).
- **SC-003**: 100% of the 6 supported locale dictionaries provide all core keys with clean English fallback (0 raw key names displayed).
- **SC-004**: 100% of core `Button`, `Input`, `Select`, and `Modal` controls meet `>= 44×44 px` touch target size.

---

## Out of Scope

- Public marketing page content & sections — owned by `016-public-site`.
- Auth OTP flows, profile allow-lists, and backend status enforcement — owned by `001-identity-access`.
- Backend gateway, security rules, and CI/CD pipelines — owned by `018-runtime-infra-security`.
- Native Android/iOS apps — **Web PWA only** per Constitution v2.2.0.

---

## Assumptions

- **Upstream Alignment Notes *(Non-Normative Review Context)***: Current codebase inspection identified these gaps to resolve during `/speckit-clarify`, `/speckit-plan`, and implementation:
  1. **Volatile cache TTL bug**: `firestore.ts` marks `fromCache && VOLATILE.has(col)` stale immediately (ignoring `VOLATILE_TTL_MS = 600_000`), and `listenDocument` compares `Date.now() > 600_000` (always `true` for any modern epoch).
  2. **Touch-target violations (Principle VII)**: Toast dismiss button (`Layout.tsx:89`) is `28×28 px`, and mobile **More** sheet footer links (`Layout.tsx:879,886`) are `min-h-[42px]` (below `44px` minimum).
  3. **i18n coverage & stale translations**: Large surfaces (`Layout.tsx` nav/footer/helpline, `NotificationPreferences`, `SupportNotifications`, `errors.ts`, `PublicPages`) are hardcoded English; `hi`/`kn`/`ta`/`mr` retain legacy Ongole-era copy referencing old card colors, and `te` `seeTruckTimes` uses legacy wording. Also `document.documentElement.lang` is not synced on initial mount when hydrating non-`en` locale from storage.
  4. **Constitution constraint violations**: `MissingConfig.tsx` reads `import.meta.env.MODE` directly (forbidden outside `app/src/config/`) and displays obsolete `"Buyer app loaded"` copy. `api/client.ts` honors `localStorage.getItem("lc_gateway_url")` at runtime in all builds (violates no-runtime-environment-switching constraint).
  5. **Background Web Push & helper duplication**: `firebase-messaging-sw.js` does not exist in `app/public/`, and `newIdempotencyKey` has three slightly different implementations (`format.ts`, `client.ts`, `support.ts`).
