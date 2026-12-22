import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import path from "path";

// https://vite.dev/config/
export default defineConfig({
  publicDir: "asset",
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "src")
    }
  },
  server: {
    port: 5173,
    historyApiFallback: true,
    watch: { ignored: ["**/src-tauri/**"] }
  },
  build: {
    outDir: "dist/public",
    // The CSP of the Tauri app blocks fonts embedded as data URLs.
    assetsInlineLimit: 0,
    rollupOptions: {
      external: ["src/api", "src/server.ts"]
    }
  }
});
