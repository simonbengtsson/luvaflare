import type { App } from "./apps"
import type { ApnsSecrets } from "./push"

export type Env = ApnsSecrets & {
  ASSETS: Fetcher
  PUSH_RATE_LIMIT: RateLimit
  // The Cloudflare OAuth client every app signs in with (see oauth.ts).
  // LUVAFLARE_CLIENT_ID overrides OAUTH_CLIENT_ID, e.g. for a dev client
  LUVAFLARE_CLIENT_ID?: string
  LUVAFLARE_CLIENT_SECRET?: string
  // The client's one redirect URL, for every app (see oauth.ts)
  OAUTH_CALLBACK_URL: string
}

// On the flown account
const OAUTH_CLIENT_ID = "9a0dba5c916603769250c46ec32f8b65"

export function getOAuthClient(env: Env) {
  const id = env.LUVAFLARE_CLIENT_ID || OAUTH_CLIENT_ID
  const secret = env.LUVAFLARE_CLIENT_SECRET
  return secret ? { id, secret } : null
}

export type OAuthClient = NonNullable<ReturnType<typeof getOAuthClient>>

// The app's static files and bundle live in public/<id>, the hub's own in
// public/luvaflare
export function fetchAsset(env: Env, app: App | null, request: Request, path: string) {
  return env.ASSETS.fetch(
    new Request(new URL(`/${app?.id ?? "luvaflare"}${path}`, request.url), request),
  )
}
