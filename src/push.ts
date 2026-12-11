import type { App } from "./apps"
import type { Env } from "./env"
import { base64Url } from "./oauth"

// Push notification relay. Installs can't sign pushes for the published
// native app (APNs keys belong to the publisher's Apple team), so they send
// them here: POST /push/apns on the app's host, for apps with an apnsTopic.
// Set the APNS_KEY_ID, APNS_TEAM_ID and APNS_PRIVATE_KEY secrets (one Apple
// team key works for every app).
export type ApnsSecrets = {
  // APNs auth key from the Apple Developer portal (Keys → Apple Push Notifications service)
  APNS_KEY_ID?: string
  APNS_TEAM_ID?: string
  // Contents of the .p8 file
  APNS_PRIVATE_KEY?: string
}

type ApnsToken = { token: string; environment: "development" | "production" }
type ApnsPayload = { title: string; body: string; url: string; threadId: string }
// "disabled" means the token is no longer valid (the app was uninstalled)
type ApnsSendStatus = "sent" | "disabled" | "failed" | "skipped"

export async function handlePush(request: Request, env: Env, app: App) {
  if (!app.apnsTopic) {
    return new Response("Not Found", { status: 404 })
  }
  const parsed = parseApnsRequest(await request.json().catch(() => null))
  if (!parsed) {
    return Response.json({ error: "Invalid request" }, { status: 400 })
  }

  const { token, payload } = parsed
  // Per device token, so one install can't flood a device
  const { success } = await env.PUSH_RATE_LIMIT.limit({
    key: `${app.id}:${token.token}`,
  })
  if (!success) {
    return Response.json({ status: "failed" }, { status: 429 })
  }

  const status = await sendApnsNotification(env, app.apnsTopic, token, payload)
  return Response.json({ status })
}

function parseApnsRequest(
  body: unknown,
): { token: ApnsToken; payload: ApnsPayload } | null {
  const { token, payload } = (body ?? {}) as Record<string, any>
  const isText = (value: unknown, max: number) =>
    typeof value === "string" && value.length <= max
  const isValid =
    typeof token?.token === "string" &&
    /^[0-9a-f]{64,200}$/i.test(token.token) &&
    ["development", "production"].includes(token.environment) &&
    isText(payload?.title, 200) &&
    isText(payload?.body, 2000) &&
    isText(payload?.url, 500) &&
    isText(payload?.threadId, 200)
  if (!isValid) {
    return null
  }
  return {
    token: { token: token.token, environment: token.environment },
    payload: {
      title: payload.title,
      body: payload.body,
      url: payload.url,
      threadId: payload.threadId,
    },
  }
}

let cachedJwt: { value: string; createdAt: number } | null = null

async function sendApnsNotification(
  secrets: ApnsSecrets,
  topic: string,
  token: ApnsToken,
  payload: ApnsPayload,
): Promise<ApnsSendStatus> {
  if (!secrets.APNS_KEY_ID || !secrets.APNS_TEAM_ID || !secrets.APNS_PRIVATE_KEY) {
    return "skipped"
  }

  const host =
    token.environment === "development"
      ? "api.sandbox.push.apple.com"
      : "api.push.apple.com"
  const response = await fetch(`https://${host}/3/device/${token.token}`, {
    method: "POST",
    headers: {
      authorization: `bearer ${await getApnsJwt(secrets as Required<ApnsSecrets>)}`,
      "apns-topic": topic,
      "apns-push-type": "alert",
      "apns-priority": "10",
      "content-type": "application/json",
    },
    body: JSON.stringify({
      aps: {
        alert: { title: payload.title, body: payload.body },
        sound: "default",
        "thread-id": payload.threadId,
      },
      url: payload.url,
    }),
  })

  if (response.ok) {
    return "sent"
  }

  const { reason } = (await response.json().catch(() => ({}))) as {
    reason?: string
  }
  if (
    response.status === 410 ||
    reason === "BadDeviceToken" ||
    reason === "Unregistered"
  ) {
    return "disabled"
  }
  if (reason === "ExpiredProviderToken") {
    cachedJwt = null
  }

  console.error("[push] APNs rejected notification", {
    status: response.status,
    reason,
  })
  return "failed"
}

// Apple wants the signing token reused, and refreshed at most every 20 and at
// least every 60 minutes. Cached per isolate (a cold start signs a new one).
async function getApnsJwt(secrets: Required<ApnsSecrets>) {
  if (cachedJwt && Date.now() - cachedJwt.createdAt < 50 * 60 * 1000) {
    return cachedJwt.value
  }

  const privateKey = await crypto.subtle.importKey(
    "pkcs8",
    pemToBytes(secrets.APNS_PRIVATE_KEY),
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"],
  )
  const signingInput = [
    objectToBase64Url({ alg: "ES256", kid: secrets.APNS_KEY_ID }),
    objectToBase64Url({
      iss: secrets.APNS_TEAM_ID,
      iat: Math.floor(Date.now() / 1000),
    }),
  ].join(".")
  // Web Crypto returns the raw 64 byte r||s signature that JWTs use
  const signature = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    privateKey,
    new TextEncoder().encode(signingInput),
  )

  cachedJwt = {
    value: `${signingInput}.${base64Url(new Uint8Array(signature))}`,
    createdAt: Date.now(),
  }
  return cachedJwt.value
}

function pemToBytes(pem: string) {
  // Secrets often store the key with literal "\n" instead of line breaks
  const base64 = pem
    .replace(/\\n/g, "\n")
    .replace(/-----(BEGIN|END) [A-Z ]+-----/g, "")
    .replace(/\s+/g, "")
  return Uint8Array.from(atob(base64), (character) => character.charCodeAt(0))
}

function objectToBase64Url(value: unknown) {
  return base64Url(new TextEncoder().encode(JSON.stringify(value)))
}
