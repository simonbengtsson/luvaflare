import { trackPageview } from "./analytics"
import { findApp } from "./apps"
import type { Env } from "./env"
import { handleInstancePages } from "./instancePages"
import { handleMembers } from "./members"
import { handleOAuthCallback, startOAuth } from "./oauth"
import { page } from "./page"
import { handlePush } from "./push"
import { handleTokenTest } from "./tokenTest"

// Luvaflare: the hub for the Luva apps that run on people's own Cloudflare
// accounts (see apps.ts):
// - / shows off the apps, /<id> is an app's page and /install/<id> starts
//   installing it
// - /my-apps lists, updates and uninstalls installs of every app
// - /members lists and adds who can sign in to an account's installs
// - /connect and /oauth/callback sign in with Cloudflare
// - POST /<id>/push/apns relays push notifications for the app's native app
// - everything else is static files in public/ (each app's in public/<id>)
// The Cloudflare token lives in an encrypted cookie. Only app releases and
// custom builds are stored, in the BUNDLES bucket.
export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    // Instead of Cloudflare's error page. The error is in the worker logs.
    const response = await handle(request, env).catch((error) => {
      console.error("Request failed", request.method, new URL(request.url).pathname, error)
      // Pages and form posts get a page, the hub's own fetches JSON
      if (!request.headers.get("accept")?.includes("text/html")) {
        return Response.json({ error: "Something went wrong" }, { status: 500 })
      }
      return page(
        "Something went wrong",
        `<p class="hint">Try again, or come back in a while.</p>
        <div class="buttons"><a class="btn btn-primary" href="/my-apps">Back to My apps</a></div>`,
        { status: 500 },
      )
    })
    trackPageview(request, response)
    return response
  },
}

async function handle(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url)
  const [, appId, ...rest] = url.pathname.split("/")
  if (rest.join("/") === "push/apns" && request.method === "POST") {
    const app = findApp(appId)
    if (app) {
      return handlePush(request, env, app)
    }
  }
  // TEMPORARY, see tokenTest.ts
  if (url.pathname === "/debug/token-test") {
    return handleTokenTest(request, env)
  }
  if (url.pathname === "/connect") {
    return startOAuth(request, env)
  }
  if (url.pathname === "/members") {
    return handleMembers(request, env)
  }
  if (url.pathname === "/oauth/callback") {
    return handleOAuthCallback(request, env)
  }
  return (await handleInstancePages(request, env)) ?? env.ASSETS.fetch(request)
}
