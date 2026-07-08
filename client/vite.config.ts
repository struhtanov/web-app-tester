import path from "node:path";
import { defineConfig } from "vite";

export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "src")
    }
  },
  server: {
    proxy: {
      "/runs": "http://127.0.0.1:3000",
      "/health": "http://127.0.0.1:3000"
    }
  }
});
