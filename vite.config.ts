import { defineConfig } from "vite";

// 两个窗口各是一个入口：桌宠舞台和设置面板。
export default defineConfig({
  clearScreen: false,
  server: {
    port: 5199,
    strictPort: true,
  },
  build: {
    target: "es2022",
    assetsInlineLimit: 0,
    rollupOptions: {
      input: {
        pet: "index.html",
        settings: "settings.html",
      },
      output: {
        entryFileNames: "assets/[name]-[hash].js",
        chunkFileNames: "assets/[name]-[hash].js",
        assetFileNames: "assets/[name]-[hash][extname]",
      },
    },
  },
});
