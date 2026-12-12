import { cloudflare } from "@cloudflare/vite-plugin"
import { defineConfig } from "vite"

// The worker itself is configured in cloudflare.config.ts
export default defineConfig({
  plugins: [cloudflare()],
  // The OAuth client's redirect URL is on this port
  server: { port: 8787, strictPort: true },
})
