import { waitUntil } from "cloudflare:workers"

// Anonymous usage events in the Luvaflare PostHog project (see README.md):
// no person profiles, no IPs (the project drops them) and accounts only as a
// hash, so installs can be counted without knowing whose they are
const POSTHOG_KEY = "phc_ujWPhWxGnWtXePFZAvDvGaZTMMkYHAu3F8dtEgsndobK"
const BOT_PATTERN = /bot|crawl|spider|slurp|curl|wget|python|go-http|headless/i

export function track(
  request: Request,
  event: string,
  properties: Record<string, unknown> = {},
  accountId?: string,
) {
  const userAgent = request.headers.get("user-agent") ?? ""
  // Not from bun run dev, and not the scanners probing for .env files
  if (new URL(request.url).hostname === "localhost" || !userAgent || BOT_PATTERN.test(userAgent)) {
    return
  }
  waitUntil(
    (async () => {
      const response = await fetch("https://us.i.posthog.com/i/v0/e/", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          api_key: POSTHOG_KEY,
          event,
          distinct_id: accountId ? await sha256Hex(accountId) : crypto.randomUUID(),
          properties: {
            ...properties,
            $process_person_profile: false,
            $geoip_disable: true,
            country: request.cf?.country,
          },
        }),
      })
      if (!response.ok) {
        console.error("PostHog capture failed", response.status, await response.text())
      }
    })(),
  )
}

// Every HTML page the hub serves, for visits and where they come from
export function trackPageview(request: Request, response: Response) {
  if (
    request.method === "GET" &&
    response.status === 200 &&
    response.headers.get("content-type")?.includes("text/html")
  ) {
    const url = new URL(request.url)
    track(request, "$pageview", {
      $current_url: url.origin + url.pathname,
      $pathname: url.pathname,
      $referrer: request.headers.get("referer") ?? undefined,
    })
  }
}

async function sha256Hex(value: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value))
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("")
}
