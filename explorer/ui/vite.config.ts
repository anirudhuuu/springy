import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { fileURLToPath } from "node:url";

// Dev: UI on 5173, API proxied to the receiver. Prod: the receiver serves dist/ itself.
export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  build: {
    // Keep the design system and React in their own cacheable chunks, apart from app code.
    rolldownOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes("node_modules")) return undefined;
          if (/[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/.test(id)) return "react";
          if (id.includes("@ui-sdk") || id.includes("@phosphor-icons")) return "design";
          if (id.includes("@xyflow") || id.includes("d3-")) return "graph";
          return "vendor";
        },
      },
    },
  },
  server: {
    host: "127.0.0.1",
    proxy: { "/api": { target: "http://127.0.0.1:47318", changeOrigin: true } },
  },
});
