import { apps, type Resource } from "./apps"
import { type Env, getOAuthClient, type OAuthClient } from "./env"
import { escape, page } from "./page"

// Sign in with Cloudflare OAuth, once for every app. The access token is kept
// in an encrypted cookie for its lifetime (an hour) so the user can create
// installs with it; nothing is stored on the server. The OAuth client is
// OAUTH_CLIENT_ID in env.ts (secret LUVAFLARE_CLIENT_SECRET), with redirect
// URLs https://luvaflare.flown.io/oauth/callback and
// http://localhost:8787/oauth/callback (bun run dev).

// Wrangler's endpoints (the self-managed client docs don't list them yet)
const AUTHORIZE_URL = "https://dash.cloudflare.com/oauth2/auth"
const TOKEN_URL = "https://dash.cloudflare.com/oauth2/token"

// What provisioning needs (from `cf iam oauth-scopes list`), plus every app's
// resources. Override with /connect?scope=a+b+c to experiment.
const BASE_SCOPES = [
  "account-settings.read",
  "user-details.read",
  // "Workers: Admin" in the dashboard. Editor can't create new Workers
  "workers-scripts.admin",
  "access.write",
  "access-acct.write",
  "offline_access",
]
const RESOURCE_SCOPES: Record<Resource["type"], string> = {
  r2: "workers-r2.write",
  d1: "d1.write",
  artifacts: "artifacts.write",
}

function getScopes() {
  const resourceScopes = apps.flatMap((app) =>
    app.resources.map((resource) => RESOURCE_SCOPES[resource.type]),
  )
  return [...new Set([...BASE_SCOPES, ...resourceScopes])].join(" ")
}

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
  const state = randomString()
  const verifier = randomString()

  const authorizeUrl = new URL(AUTHORIZE_URL)
  authorizeUrl.search = new URLSearchParams({
    response_type: "code",
    client_id: client.id,
    redirect_uri: `${url.origin}/oauth/callback`,
    scope: url.searchParams.get("scope") ?? getScopes(),
    state,
    code_challenge: await sha256Base64Url(verifier),
    code_challenge_method: "S256",
  }).toString()

  return new Response(null, {
    status: 302,
    headers: {
      location: authorizeUrl.toString(),
      "set-cookie": `${FLOW_COOKIE}=${state}.${verifier}; Path=/oauth; Max-Age=600; HttpOnly; Secure; SameSite=Lax`,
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
    return page("Sign-in failed", `<pre>${escape(url.search)}</pre>`)
  }

  const [state, verifier] = (getCookie(request, FLOW_COOKIE) ?? "").split(".")
  if (!state || state !== url.searchParams.get("state")) {
    return page("Sign-in expired", `<p><a href="/connect">Try again</a></p>`)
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
    return page("Token exchange failed", `<pre>${escape(JSON.stringify(token, null, 2))}</pre>`)
  }

  return new Response(null, {
    status: 302,
    headers: [
      ["location", "/"],
      ["set-cookie", `${FLOW_COOKIE}=; Path=/oauth; Max-Age=0`],
      [
        "set-cookie",
        `${SESSION_COOKIE}=${await encrypt(client, token.access_token as string)}; Path=/; Max-Age=${Number(token.expires_in) - 60}; HttpOnly; Secure; SameSite=Lax`,
      ],
    ],
  })
}

// The signed-in user's access token, or null when signed out or expired
export async function getAccessToken(request: Request, env: Env) {
  const client = getOAuthClient(env)
  const value = getCookie(request, SESSION_COOKIE)
  return client && value ? decrypt(client, value).catch(() => null) : null
}

export function getCookie(request: Request, name: string) {
  return request.headers
    .get("cookie")
    ?.split(/;\s*/)
    .find((cookie) => cookie.startsWith(`${name}=`))
    ?.slice(name.length + 1)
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
