import { apps, findApp } from "./apps"
import { type Env, fetchAsset } from "./env"
import { handleInstancePages } from "./instancePages"
import { handleOAuthCallback, startOAuth } from "./oauth"
import { escape, page } from "./page"
import { handlePush } from "./push"

// Luvaflare: the global hub for the Luva apps that run on people's own
// Cloudflare accounts. Per app (picked by hostname, see apps.ts):
// - /connect and /oauth/callback sign in with Cloudflare
// - /<plural> (e.g. /workspaces) lists, creates and updates installs
// - POST /push/apns relays push notifications for the published native app
// - everything else is the app's static files in public/<id>
// Nothing is stored: the Cloudflare token lives in an encrypted cookie.
export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url)
    // Before picking the app, since every app's sign-in comes back to one host
    if (url.pathname === "/oauth/callback") {
      return handleOAuthCallback(request, env)
    }
    const app = findApp(url.hostname)
    if (!app) {
      return appIndex(url)
    }

    if (url.pathname === "/push/apns" && request.method === "POST") {
      return handlePush(request, env, app)
    }
    if (url.pathname === "/connect") {
      return startOAuth(request, env, app)
    }
    const instancePage = await handleInstancePages(request, env, app)
    if (instancePage) {
      return instancePage
    }

    const response = await fetchAsset(env, app, request, url.pathname)
    if (response.status === 404 && url.pathname === "/") {
      return Response.redirect(`${url.origin}/${app.noun.plural}`, 302)
    }
    // The asset server redirects e.g. /index.html to its folder, which is
    // under the app's prefix
    const location = response.headers.get("location")
    if (location?.startsWith(`/${app.id}/`)) {
      const headers = new Headers(response.headers)
      headers.set("location", location.slice(app.id.length + 1))
      return new Response(response.body, { status: response.status, headers })
    }
    return response
  },
}

// On hosts that aren't an app's, e.g. the workers.dev address or plain
// localhost in dev
function appIndex(url: URL) {
  const links = apps
    .map((app) => {
      const host = app.hosts[0] ?? `${app.id}.localhost${url.port ? `:${url.port}` : ""}`
      const protocol = host.includes("localhost") ? "http" : "https"
      return `<li><a href="${protocol}://${escape(host)}">${escape(app.name)}</a> <small>${escape(host)}</small></li>`
    })
    .join("")
  return page(
    "Luvaflare",
    `<p class="hint">Each app has its own address:</p><ul>${links}</ul>`,
  )
}
