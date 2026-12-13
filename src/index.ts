import { findApp } from "./apps"
import type { Env } from "./env"
import { handleInstancePages } from "./instancePages"
import { handleMembers } from "./members"
import { handleOAuthCallback, startOAuth } from "./oauth"
import { handlePush } from "./push"

// Luvaflare: the hub for the Luva apps that run on people's own Cloudflare
// accounts (see apps.ts):
// - / shows off the apps, /<id> is an app's page and /install/<id> starts
//   installing it
// - /my-apps lists, updates and uninstalls installs of every app
// - /members lists and adds who can sign in to an account's installs
// - /connect and /oauth/callback sign in with Cloudflare
// - POST /<id>/push/apns relays push notifications for the app's native app
// - everything else is static files in public/ (each app's in public/<id>)
// Nothing is stored: the Cloudflare token lives in an encrypted cookie.
export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url)
    const [, appId, ...rest] = url.pathname.split("/")
    if (rest.join("/") === "push/apns" && request.method === "POST") {
      const app = findApp(appId)
      if (app) {
        return handlePush(request, env, app)
      }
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
  },
}
