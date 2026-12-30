# Quickstart Validation: App Shell, Mobile-First Primitives & 6-Language i18n (`017-app-shell-mobile-i18n`)

## Prerequisites
- `app/` dev server or production build (`npm --prefix app run build`).

## Validation Scenarios
1. **Role Themes & Mobile Navigation**: Sign in as each of the 5 roles at `360–430 px` → confirm distinct theme accents, bottom bar (`<= 4` tabs + **More** sheet), safe-area padding, unread badge (`99+`), and Support proxy badge when active. Resize to `>= md` → confirm left `w-60` sidebar appears.
2. **Touch Targets & Form Font Size**: Inspect `Button`, `Input`, `Select`, `Modal` close, `ToastViewport` dismiss (after fix), and **More** sheet links (after fix) → confirm `>= 44×44 px` targets and `16px` mobile input font.
3. **6-Language Switch & Reload**: Switch across `en`, `te`, `hi`, `kn`, `ta`, `mr` → reload → confirm `localStorage["lc.locale"]` persists, `document.documentElement.lang` matches (after mount-sync fix), and IST / `en-IN` formatting renders accurately.
4. **PWA & `NetworkOnly` Service Worker**: Build `app/` → inspect generated `dist/sw.js` and `dist/manifest.webmanifest` → confirm `standalone` portrait manifest, `/v1/`, `/api/`, `/health`, Firestore, and Auth are `NetworkOnly`, and Storage images use bounded `NetworkFirst` (`40` entries / `24h`).
5. **Automated Checks**: `npm --prefix app run build` and Playwright `360–430 px` overflow audit.
