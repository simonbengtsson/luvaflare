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
      return url.pathname === "/" ? hubPage(url) : fetchAsset(env, null, request, url.pathname)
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

// The hub's own host (and plain localhost in dev): what Luvaflare is, and
// a link to each app
function hubPage(url: URL) {
  const items = apps
    .map((app) => {
      const origin =
        url.hostname === "localhost" || !app.hosts[0]
          ? `http://${app.id}.localhost${url.port ? `:${url.port}` : ""}`
          : `https://${app.hosts[0]}`
      return `<li>
        <img class="app-icon" src="${escape(origin + app.favicon.path)}" alt="">
        <div class="info">
          <strong>${escape(app.name)}</strong>
          <small>${escape(app.description)}</small>
        </div>
        <div class="actions">
          <a class="btn btn-sm" href="${escape(`${origin}/${app.noun.plural}`)}">Get ${escape(app.name)}</a>
        </div>
      </li>`
    })
    .join("")
  return page(
    "Luvaflare",
    `<p class="hint lead">Apps you run on your own Cloudflare account. Sign in with Cloudflare, pick a name, and the app is set up in your account in a minute. Your data stays there, and only members of your account can sign in.</p>
    <ul class="card list">${items}</ul>`,
  )
}
