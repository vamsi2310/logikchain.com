# Shell & UI Contract: App Shell, Mobile-First Primitives & 6-Language i18n (`017-app-shell-mobile-i18n`)

Defines the cross-portal UI, localization, caching, and PWA contracts consumed by all feature specs (`001`–`016`).

## Navigation & Guard Contract
- **Role Homes**: `buyer → /shop`, `merchant → /gigs`, `vehicle → /gigs`, `supplier → /dashboard`, `support → /ops`.
- **Guards**: `AccountGuard` (status gate — target: handle `pending`/`rejected` cleanly alongside `unauthorized`/`suspended`), `Guard` (role match → redirects mismatches to role home).
- **Boot Timeout**: `15,000 ms` → `BootTimeoutScreen`.

## Primitive Ergonomics Contract
- `Button`: `sm` (`min-h-[44px]`), `md` (`min-h-[48px]`), `lg` (`min-h-[54px]`); variants `primary | secondary | ghost | danger`.
- `Input` / `Select`: `min-h-[44px]`, `font-size: 16px` below `768px` (prevents iOS auto-zoom), `touch-action: manipulation`.
- `Modal`: `role="dialog"`, `max-h-[90dvh]`, `44×44 px` close button.
- `ToastViewport`: `aria-live="polite"`, auto-dismiss `4,000 ms`, dismiss target `>= 44×44 px` (fix pending).

## Formatting Contract (`app/src/format.ts`)
- Fixed timezone: `Asia/Kolkata` (IST).
- `formatMoney`: `en-IN` grouping, symbol `₹`, hides paise for whole rupees unless `invoice: true`.
- `formatDate`: `DD-MM-YYYY`; `formatTime`: 12-hour `en-IN`; `formatPhone`: `XXXXX XXXXX`; `formatPickupCode`: spaced digits; `formatVehicle`: uppercase.

## Service Worker Contract (`app/vite.config.ts`)
- `NetworkOnly`: `/v1/`, `/api/`, `/health`, `firestore.googleapis.com`, `identitytoolkit.googleapis.com`, `securetoken.googleapis.com`.
- `NetworkFirst`: `firebasestorage.googleapis.com` (`lc-storage`, max `40` entries, `86,400 s`).
- `navigateFallbackDenylist`: `/^\/v1\//`, `/^\/api\//`, `/^\/health/`.
