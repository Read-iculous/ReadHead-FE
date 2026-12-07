import { fileURLToPath, URL } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
export default defineConfig({
  plugins: [react()],
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  build: {
    outDir: "dist-web",
    rollupOptions: {
      input: {
        portal: fileURLToPath(new URL("./portal/index.html", import.meta.url)),
        help: fileURLToPath(new URL("./help/index.html", import.meta.url)),
      },
    },
  },
  server: { host: "127.0.0.1", port: 5174, strictPort: true },
  preview: { host: "127.0.0.1", port: 5174, strictPort: true },
});
