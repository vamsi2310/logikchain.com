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
      includeAssets: ["icon.svg"],
      manifest: {
        name: "Logikchain",
        short_name: "Logikchain",
        description: "Rural commerce, PUDO credit, and fleet logistics on Rust microservices",
        start_url: "/",
        scope: "/",
        display: "standalone",
        orientation: "portrait-primary",
        background_color: "#F7F8F6",
        theme_color: "#166534",
        lang: "en-IN",
        icons: [
          {
            src: "icon.svg",
            sizes: "any",
            type: "image/svg+xml",
            purpose: "any",
          },
        ],
      },
      workbox: {
        globPatterns: ["**/*.{js,css,html,svg,woff2,webmanifest}"],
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
