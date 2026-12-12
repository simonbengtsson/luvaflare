import { bindings, defineConfig } from "cf/config"

// Luvaflare: the hub for Luvachat, Luvagit and future Luva apps (see
// src/apps.ts). Deploy with `bun run deploy`, which builds the app bundles
// first. Secrets: LUVAFLARE_CLIENT_SECRET (the OAuth client), and
// APNS_KEY_ID, APNS_TEAM_ID and APNS_PRIVATE_KEY for the push relay.
export default defineConfig((ctx) => ({
  // flown
  accountId: "6dcc47e5934e6a1385d53962b267ae85",
  worker: {
    name: "luvaflare",
    entrypoint: "./src/index.ts",
    compatibilityDate: "2026-12-08",
    workersDev: false,
    previewUrls: false,
    // `bun run dev` (http://localhost:8787) runs without the custom domain
    domains: ctx.mode === "development" ? [] : ["luvaflare.flown.io"],
    // public/<id> holds each app's static files and its bundle (built by
    // scripts/bundle.ts), served at /<id>/. The worker runs first, then serves
    // them through the ASSETS binding.
    assets: { runWorkerFirst: true },
    env: {
      ASSETS: bindings.assets(),
      // Per device token, so one install can't flood a device
      PUSH_RATE_LIMIT: bindings.rateLimit({
        namespace: "1001",
        simple: { limit: 30, period: 60 },
      }),
      LUVAFLARE_CLIENT_SECRET: bindings.secret(),
      APNS_KEY_ID: bindings.secret(),
      APNS_TEAM_ID: bindings.secret(),
      APNS_PRIVATE_KEY: bindings.secret(),
    },
    observability: { enabled: true },
  },
}))
