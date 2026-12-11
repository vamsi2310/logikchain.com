import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { VitePWA } from "vite-plugin-pwa";
import { fileURLToPath, URL } from "node:url";
import { testRunnerPlugin } from "./vite-plugin-test-runner";

const root = fileURLToPath(new URL(".", import.meta.url));

/**
 * Single-build Logikchain PWA.
 * Mode -> env file (the only backend switch):
 *   development -> .env.development
 *   test        -> .env.test
 *   production  -> .env.production
 *   emulator    -> .env.emulator
 */
export default defineConfig({
  plugins: [
    tailwindcss(),
    react(),
    testRunnerPlugin(),
    VitePWA({
      registerType: "prompt",
      includeAssets: ["logo.png", "logo-mark.png", "favicon-32x32.png", "apple-touch-icon.png", "pwa-192x192.png", "pwa-512x512.png"],
      manifest: {
        name: "Logikchain",
        short_name: "Logikchain",
        description: "Transparency · Community · Efficiency — Rural commerce, PUDO credit, and fleet logistics",
        start_url: "/",
        scope: "/",
        display: "standalone",
        orientation: "portrait-primary",
        background_color: "#F5F9FC",
        theme_color: "#10182C",
        lang: "en-IN",
        icons: [
          {
            src: "pwa-192x192.png",
            sizes: "192x192",
            type: "image/png",
            purpose: "any",
          },
          {
            src: "pwa-512x512.png",
            sizes: "512x512",
            type: "image/png",
            purpose: "any maskable",
          },
        ],
      },
      workbox: {
        globPatterns: ["**/*.{js,css,html,svg,png,woff2,webmanifest}"],
        navigateFallback: "/index.html",
        navigateFallbackDenylist: [/^\/v1\//, /^\/api\//, /^\/health/],
        runtimeCaching: [
          { urlPattern: /\/v1\//, handler: "NetworkOnly" },
          { urlPattern: /\/api\//, handler: "NetworkOnly" },
          { urlPattern: /\/health/, handler: "NetworkOnly" },
          { urlPattern: /^https:\/\/firestore\.googleapis\.com\//, handler: "NetworkOnly" },
          { urlPattern: /^https:\/\/identitytoolkit\.googleapis\.com\//, handler: "NetworkOnly" },
          { urlPattern: /^https:\/\/securetoken\.googleapis\.com\//, handler: "NetworkOnly" },
          {
            urlPattern: /^https:\/\/firebasestorage\.googleapis\.com\//,
            handler: "NetworkFirst",
            options: {
              cacheName: "lc-storage",
              expiration: { maxEntries: 40, maxAgeSeconds: 60 * 60 * 24 },
            },
          },
        ],
      },
      devOptions: { enabled: false },
    }),
  ],
  envPrefix: ["REACT_APP_", "FIREBASE_", "FUNCTIONS_"],
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  build: {
    outDir: "dist",
    sourcemap: false,
    target: "es2022",
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes("node_modules/firebase")) return "firebase";
          if (id.includes("node_modules/react")) return "react";
          if (id.includes("node_modules/@phosphor-icons")) return "icons";
          return undefined;
        },
      },
    },
  },
  server: {
    port: 5173,
    host: true,
    fs: { allow: [root] },
    proxy: {
      "/v1": {
        target: "http://localhost:8080",
        changeOrigin: true,
        secure: false,
      },
      "/health": {
        target: "http://localhost:8080",
        changeOrigin: true,
        secure: false,
      },
    },
  },
});
