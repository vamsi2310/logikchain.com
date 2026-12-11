import { Component, StrictMode, type ErrorInfo, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { initFirebase } from "@/firebase/app";
import { isFirebaseConfigured } from "@/config/env";
import { LocaleProvider } from "@/state/locale";
import { ToastProvider } from "@/state/toast";
import { OfflineProvider } from "@/state/offline";
import { CartProvider } from "@/state/cart";
import { SessionProvider } from "@/state/session";
import { App } from "./App";
import "@/styles/app.css";
import "@/pwa";

class RootErrorBoundary extends Component<
  { children: ReactNode },
  { error: Error | null }
> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("[Logikchain] Uncaught render error:", error, info);
  }

  render() {
    if (this.state.error) {
      return (
        <div className="min-h-[100dvh] flex items-center justify-center bg-[#F5F9FC] p-6 text-[#10182C]">
          <div className="max-w-md w-full rounded-[12px] border border-[#E2E6E1] bg-white p-6 space-y-3">
            <h1 className="text-lg font-bold">Unable to render screen</h1>
            <p className="text-sm text-[#526058]">{this.state.error.message}</p>
            <button
              type="button"
              onClick={() => window.location.assign("/")}
              className="inline-flex min-h-[40px] items-center rounded-[8px] bg-[#007CB8] px-4 text-sm font-semibold text-white hover:bg-[#006396]"
            >
              Reload app
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

if (isFirebaseConfigured()) {
  try {
    initFirebase();
  } catch (err) {
    console.warn("[Logikchain] Firebase init skipped:", err);
  }
}

const root = document.getElementById("root");
if (root) {
  createRoot(root).render(
    <StrictMode>
      <RootErrorBoundary>
        <LocaleProvider>
          <ToastProvider>
            <OfflineProvider>
              <CartProvider>
                <SessionProvider>
                  <BrowserRouter>
                    <App />
                  </BrowserRouter>
                </SessionProvider>
              </CartProvider>
            </OfflineProvider>
          </ToastProvider>
        </LocaleProvider>
      </RootErrorBoundary>
    </StrictMode>,
  );
}
