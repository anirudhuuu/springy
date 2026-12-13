import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Dev: UI on 5173, API proxied to the receiver. Prod: the receiver serves dist/ itself.
export default defineConfig({
  plugins: [react()],
  server: {
    host: "127.0.0.1",
    proxy: { "/api": { target: "http://127.0.0.1:47318", changeOrigin: true } },
  },
});
