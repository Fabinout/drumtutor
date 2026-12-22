import { defineConfig } from "vite";
import preact from "@preact/preset-vite";
import tailwindcss from "@tailwindcss/vite";
import { alphaTab } from "@coderline/alphatab-vite";

export default defineConfig({
  // alphaTab : copie polices + SoundFont dans public/ et configure ses workers
  plugins: [preact(), tailwindcss(), alphaTab()],
  base: "/",
  server: {
    // Web MIDI n'est autorisé que sur localhost ou en HTTPS
    host: "localhost",
    proxy: { "/api": "http://127.0.0.1:8787" },
  },
});
