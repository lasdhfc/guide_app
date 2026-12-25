import { defineConfig } from "vite";
import tailwindcss from "@tailwindcss/vite";
export default defineConfig({
  base: "./",
  plugins: [tailwindcss()],
  build: { target: "chrome100", cssTarget: "chrome100", assetsInlineLimit: 0 },
});
