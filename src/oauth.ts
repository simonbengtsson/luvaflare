import { type App, findApp, type Resource } from "./apps"
import { type Env, getOAuthClient, type OAuthClient } from "./env"
import { escape, page } from "./page"

// Sign in with Cloudflare OAuth, per app. The access token is kept in an
// encrypted cookie for its lifetime (an hour) so the user can create an
// install with it; nothing is stored on the server.
//
// Every app shares one OAuth client (OAUTH_CLIENT_ID in env.ts, secret
// LUVAFLARE_CLIENT_SECRET) and one redirect URL, OAUTH_CALLBACK_URL, so a new
// app needs no change to the client. The callback sends the code on to the
// app's host named in the state, which exchanges it with the PKCE verifier in
// its cookie.

// Wrangler's endpoints (the self-managed client docs don't list them yet)
const AUTHORIZE_URL = "https://dash.cloudflare.com/oauth2/auth"
const TOKEN_URL = "https://dash.cloudflare.com/oauth2/token"

// What provisioning needs (from `cf iam oauth-scopes list`), plus each of the
// app's resources. Override with /connect?scope=a+b+c to experiment.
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

function getScopes(app: App) {
  const resourceScopes = app.resources.map((resource) => RESOURCE_SCOPES[resource.type])
  return [...new Set([...BASE_SCOPES, ...resourceScopes])].join(" ")
}

const flowCookie = (app: App) => `${app.id}_oauth`
const sessionCookie = (app: App) => `${app.id}_session`

// Redirects to Cloudflare's consent page, keeping state and the PKCE verifier
// in a short-lived cookie
export async function startOAuth(request: Request, env: Env, app: App) {
  const client = getOAuthClient(env)
  if (!client) {
    return notConfiguredPage(app)
  }
  const url = new URL(request.url)
  const nonce = randomString()
  const verifier = randomString()

  const authorizeUrl = new URL(AUTHORIZE_URL)
  authorizeUrl.search = new URLSearchParams({
    response_type: "code",
    client_id: client.id,
    redirect_uri: env.OAUTH_CALLBACK_URL,
    scope: url.searchParams.get("scope") ?? getScopes(app),
    state: `${nonce}.${url.host}`,
    code_challenge: await sha256Base64Url(verifier),
    code_challenge_method: "S256",
  }).toString()

  return new Response(null, {
    status: 302,
    headers: {
      location: authorizeUrl.toString(),
      "set-cookie": `${flowCookie(app)}=${nonce}.${verifier}; Path=/oauth; Max-Age=600; HttpOnly; Secure; SameSite=Lax`,
    },
  })
}

// On OAUTH_CALLBACK_URL's host first, which redirects to the app's host with
// the same query
export async function handleOAuthCallback(request: Request, env: Env) {
  const url = new URL(request.url)
  const state = url.searchParams.get("state") ?? ""
  const appUrl = new URL(
    `${new URL(env.OAUTH_CALLBACK_URL).protocol}//${state.slice(state.indexOf(".") + 1)}`,
  )
  // Only to the apps' own hosts, so codes can't be sent anywhere else
  const app = findApp(appUrl.hostname)
  if (!app) {
    return page("Sign-in failed", `<pre>${escape(url.search)}</pre>`)
  }
  if (appUrl.host !== url.host) {
    return Response.redirect(`${appUrl.origin}${url.pathname}${url.search}`, 302)
  }

  const client = getOAuthClient(env)
  if (!client) {
    return notConfiguredPage(app)
  }
  const error = url.searchParams.get("error")
  if (error) {
    return page("Sign-in failed", `<pre>${escape(url.search)}</pre>`, app)
  }

  const [nonce, verifier] = (getCookie(request, flowCookie(app)) ?? "").split(".")
  if (!nonce || !state.startsWith(`${nonce}.`)) {
    return page("Sign-in expired", `<p><a href="/connect">Try again</a></p>`, app)
  }

  const tokenResponse = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code: url.searchParams.get("code")!,
      redirect_uri: env.OAUTH_CALLBACK_URL,
      client_id: client.id,
      client_secret: client.secret,
      code_verifier: verifier,
    }),
  })
  const token = (await tokenResponse.json()) as Record<string, unknown>
  if (!tokenResponse.ok) {
    return page(
      "Token exchange failed",
      `<pre>${escape(JSON.stringify(token, null, 2))}</pre>`,
      app,
    )
  }

  return new Response(null, {
    status: 302,
    headers: [
      ["location", `/${app.noun.plural}`],
      ["set-cookie", `${flowCookie(app)}=; Path=/oauth; Max-Age=0`],
      [
        "set-cookie",
        `${sessionCookie(app)}=${await encrypt(client, token.access_token as string)}; Path=/; Max-Age=${Number(token.expires_in) - 60}; HttpOnly; Secure; SameSite=Lax`,
      ],
    ],
  })
}

// The signed-in user's access token, or null when signed out or expired
export async function getAccessToken(request: Request, env: Env, app: App) {
  const client = getOAuthClient(env)
  const value = getCookie(request, sessionCookie(app))
  return client && value ? decrypt(client, value).catch(() => null) : null
}

export function getCookie(request: Request, name: string) {
  return request.headers
    .get("cookie")
    ?.split(/;\s*/)
    .find((cookie) => cookie.startsWith(`${name}=`))
    ?.slice(name.length + 1)
}

function notConfiguredPage(app: App) {
  console.error("LUVAFLARE_CLIENT_SECRET isn't set")
  return page(
    "Sign-in isn't set up",
    `<p class="hint">Set the <code>LUVAFLARE_CLIENT_SECRET</code> secret on the hub.</p>`,
    app,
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
