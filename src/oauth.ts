import { track } from "./analytics"
import { findApp } from "./apps"
import { type Env, getOAuthClient, type OAuthClient } from "./env"
import { page } from "./page"
import { getScopes } from "./permissions"

// Sign in with Cloudflare OAuth. /connect?app=<id> asks for what that app
// needs on top of what's already approved, /connect alone for what listing
// installs needs (see permissions.ts), and ?next=<path> is where to go after. Override the scopes with
// /connect?scope=a+b+c to experiment. The access token and its scopes are kept
// in an encrypted cookie for the token's lifetime (an hour) so the user can
// create installs with it; nothing is stored on the server. The OAuth client is
// OAUTH_CLIENT_ID in env.ts (secret LUVAFLARE_CLIENT_SECRET), with redirect
// URLs https://luvaflare.flown.io/oauth/callback and
// http://localhost:8787/oauth/callback (bun run dev).

// Wrangler's endpoints (the self-managed client docs don't list them yet)
const AUTHORIZE_URL = "https://dash.cloudflare.com/oauth2/auth"
const TOKEN_URL = "https://dash.cloudflare.com/oauth2/token"

const FLOW_COOKIE = "luvaflare_oauth"
const SESSION_COOKIE = "luvaflare_session"

// Redirects to Cloudflare's consent page, keeping state and the PKCE verifier
// in a short-lived cookie
export async function startOAuth(request: Request, env: Env) {
  const client = getOAuthClient(env)
  if (!client) {
    return notConfiguredPage()
  }
  const url = new URL(request.url)
  const app = findApp(url.searchParams.get("app") ?? "")
  const session = await getSession(request, env)
  // Keeps what's already approved, so installing another app adds to it
  const scopes = [...new Set([...(session?.scopes ?? []), ...getScopes(app)])]
  const scope = url.searchParams.get("scope") ?? scopes.join(" ")
  const next = getLocalPath(
    url.searchParams.get("next") ?? (app ? `/install/${app.id}` : "/my-apps"),
  )
  if (session && scopes.length === session.scopes.length) {
    return new Response(null, { status: 302, headers: { location: next } })
  }
  const state = randomString()
  const verifier = randomString()
  const flow = base64Url(new TextEncoder().encode(JSON.stringify({ scope, next })))

  const authorizeUrl = new URL(AUTHORIZE_URL)
  authorizeUrl.search = new URLSearchParams({
    response_type: "code",
    client_id: client.id,
    redirect_uri: `${url.origin}/oauth/callback`,
    scope,
    state,
    code_challenge: await sha256Base64Url(verifier),
    code_challenge_method: "S256",
  }).toString()

  return new Response(null, {
    status: 302,
    headers: {
      location: authorizeUrl.toString(),
      "set-cookie": `${FLOW_COOKIE}=${state}.${verifier}.${flow}; Path=/oauth; Max-Age=600; HttpOnly; Secure; SameSite=Lax`,
    },
  })
}

export async function handleOAuthCallback(request: Request, env: Env) {
  const client = getOAuthClient(env)
  if (!client) {
    return notConfiguredPage()
  }
  const url = new URL(request.url)
  if (url.searchParams.get("error")) {
    track(request, "sign_in_failed", { error: url.searchParams.get("error") })
    return signInFailedPage(Object.fromEntries(url.searchParams))
  }

  const [state, verifier, flow] = (getCookie(request, FLOW_COOKIE) ?? "").split(".")
  if (!state || state !== url.searchParams.get("state")) {
    return page("Sign-in expired", `<p><a href="/">Start over</a></p>`)
  }

  const tokenResponse = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code: url.searchParams.get("code")!,
      redirect_uri: `${url.origin}/oauth/callback`,
      client_id: client.id,
      client_secret: client.secret,
      code_verifier: verifier,
    }),
  })
  const token = (await tokenResponse.json()) as Record<string, unknown>
  if (!tokenResponse.ok) {
    track(request, "sign_in_failed", { error: token.error })
    return signInFailedPage(token)
  }

  const { scope, next } = JSON.parse(new TextDecoder().decode(fromBase64Url(flow))) as {
    scope: string
    next: string
  }
  // The token response only has to list the scopes if they differ
  const session: Session = {
    token: token.access_token as string,
    scopes: ((token.scope as string | undefined) ?? scope).split(" "),
  }
  track(request, "signed_in", { next: new URL(getLocalPath(next), url).pathname })
  return new Response(null, {
    status: 302,
    headers: [
      ["location", getLocalPath(next)],
      ["set-cookie", `${FLOW_COOKIE}=; Path=/oauth; Max-Age=0`],
      [
        "set-cookie",
        `${SESSION_COOKIE}=${await encrypt(client, JSON.stringify(session))}; Path=/; Max-Age=${Number(token.expires_in) - 60}; HttpOnly; Secure; SameSite=Lax`,
      ],
    ],
  })
}

// Only paths on the hub, not //other.site
function getLocalPath(path: string) {
  return /^\/([^/\\]|$)/.test(path) ? path : "/"
}

export type Session = { token: string; scopes: string[] }

// The signed-in user's access token and its scopes, or null when signed out
// or expired
export async function getSession(request: Request, env: Env): Promise<Session | null> {
  const client = getOAuthClient(env)
  const value = getCookie(request, SESSION_COOKIE)
  return client && value
    ? decrypt(client, value)
        .then((json) => JSON.parse(json) as Session)
        .catch(() => null)
    : null
}

export function getCookie(request: Request, name: string) {
  return request.headers
    .get("cookie")
    ?.split(/;\s*/)
    .find((cookie) => cookie.startsWith(`${name}=`))
    ?.slice(name.length + 1)
}

// The details go to the worker and browser consoles, since they're only
// useful for debugging (e.g. a scope the OAuth client doesn't allow)
function signInFailedPage(details: Record<string, unknown>) {
  console.error("Sign-in failed", details)
  return page(
    "Sign-in failed",
    `<p class="hint">Something went wrong signing in with Cloudflare. Try again, or come back in a while.</p>
    <div class="buttons"><a class="btn btn-primary" href="/my-apps">Try again</a></div>
    <script>console.error("Sign-in failed", ${JSON.stringify(details).replace(/</g, "\\u003c")})</script>`,
  )
}

function notConfiguredPage() {
  console.error("LUVAFLARE_CLIENT_SECRET isn't set")
  return page(
    "Sign-in isn't set up",
    `<p class="hint">Set the <code>LUVAFLARE_CLIENT_SECRET</code> secret on the hub.</p>`,
  )
}

function randomString() {
  return base64Url(crypto.getRandomValues(new Uint8Array(32)))
}

async function sha256Base64Url(value: string) {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value),
  )
  return base64Url(new Uint8Array(digest))
}

export function base64Url(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "")
}

// AES-GCM with a key derived from the app's client secret, so the cookie
// can't be read or forged without it
async function getCookieKey(client: OAuthClient) {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(`session:${client.secret}`),
  )
  return crypto.subtle.importKey("raw", digest, "AES-GCM", false, [
    "encrypt",
    "decrypt",
  ])
}

async function encrypt(client: OAuthClient, value: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    await getCookieKey(client),
    new TextEncoder().encode(value),
  )
  return `${base64Url(iv)}.${base64Url(new Uint8Array(ciphertext))}`
}

async function decrypt(client: OAuthClient, value: string) {
  const [iv, ciphertext] = value.split(".").map(fromBase64Url)
  const plaintext = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv },
    await getCookieKey(client),
    ciphertext,
  )
  return new TextDecoder().decode(plaintext)
}

function fromBase64Url(value: string) {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/")
  return Uint8Array.from(atob(base64), (character) => character.charCodeAt(0))
}
