// The apps Luvaflare installs on people's Cloudflare accounts. One sign-in
// covers all of them, and the hub's page lists every app's installs.
//
// For an app with id "luvachat", everything Luvaflare creates or looks for is
// derived from the id:
// - workers, buckets, databases and namespaces are named luvachat-<slug>
// - installed workers carry a LUVACHAT_VERSION binding (the bundle version),
//   which is how the hub recognizes them
// - static files are public/luvachat (bundle/ is built by scripts/bundle.ts)
// - its push relay is POST /luvachat/push/apns

export type Resource = {
  type: "r2" | "d1" | "artifacts"
  // Binding name in the installed worker
  binding: string
  // Shown on the sign-in page, e.g. "Stores files people share in the workspace."
  purpose: string
}

export type App = {
  id: string
  name: string
  // One line on the hub's page, e.g. "Team chat with channels, DMs and threads."
  description: string
  // What one install is called, e.g. workspace
  noun: { singular: string; plural: string; article: "a" | "an" }
  // In public/<id>
  favicon: { path: string; type: string }
  // Created per install and bound to the worker, in this order
  resources: Resource[]
  // Paths that skip Cloudflare Access, since the worker checks them itself
  // (e.g. bearer token requests from a native app)
  publicPaths?: string[]
  // Native app sign-in: /?native=<id> shows only this app and makes Open go
  // through the install's /auth/native, which redirects here with a token
  nativeRedirect?: string
  // Relays push notifications for installs (POST /<id>/push/apns), since
  // only the publisher can sign them for the published app
  apnsTopic?: string
}

export const apps: App[] = [
  {
    id: "luvachat",
    name: "Luvachat",
    description: "Team chat with channels, DMs, threads and search.",
    noun: { singular: "workspace", plural: "workspaces", article: "a" },
    favicon: { path: "/favicon.png", type: "image/png" },
    resources: [
      {
        type: "r2",
        binding: "MAIN_BUCKET",
        purpose: "Stores files people share in the workspace.",
      },
    ],
    publicPaths: ["/sync", "/sync/*", "/files/*"],
    nativeRedirect: "luvachat://auth",
    apnsTopic: "com.luvabase.luvachat",
  },
  {
    id: "luvagit",
    name: "Luvagit",
    description: "Git hosting for your repos, with the basics around them.",
    noun: { singular: "instance", plural: "instances", article: "an" },
    favicon: { path: "/favicon.svg", type: "image/svg+xml" },
    resources: [
      {
        type: "d1",
        binding: "DB",
        purpose: "Stores your instance's users and repo details.",
      },
      { type: "artifacts", binding: "ARTIFACTS", purpose: "Stores your Git repos." },
    ],
    // Git over HTTPS, which signs in with an access token instead of Access
    publicPaths: ["/*/info/refs", "/*/git-upload-pack", "/*/git-receive-pack"],
  },
]

export function findApp(id: string) {
  return apps.find((app) => app.id === id)
}

export function capitalize(value: string) {
  return value[0].toUpperCase() + value.slice(1)
}
