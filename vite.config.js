import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// base is the repo name so the app works at https://zagonzai.github.io/Pick-way/
export default defineConfig({
  plugins: [react()],
  base: "/Pick-way/",
});
