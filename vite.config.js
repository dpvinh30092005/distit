import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [
    react(),
    // Khi dev, không có server thay __ORIGIN__ trong index.html, nên để đường dẫn tương đối.
    { name: "origin-placeholder", apply: "serve", transformIndexHtml: (html) => html.replaceAll("__ORIGIN__", "") },
  ],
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
