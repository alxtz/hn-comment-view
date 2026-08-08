import { defineConfig } from "vite";

// M0: 單頁樹狀視圖 (index.html)。M1 加入 extension build (content script / background / manifest)。
export default defineConfig({
  server: {
    port: 5173,
    open: false,
  },
  build: {
    target: "es2021",
    outDir: "dist",
  },
});
