import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
  define: {
    "process.env.IS_PREACT": JSON.stringify("false"),
  },
  server: {
    port: 5173,
    proxy: { "/api": "http://127.0.0.1:5180" },
  },
  build: {
    chunkSizeWarningLimit: 5000,
  },
});
