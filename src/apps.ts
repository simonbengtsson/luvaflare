// The apps Luvaflare installs on people's Cloudflare accounts. Each app is
// served on its own hostnames (see findApp), so one worker is the hub for all
// of them while every page and cookie stays per app.
//
// For an app with id "luvachat", everything Luvaflare creates or looks for is
// derived from the id:
// - workers, buckets, databases and namespaces are named luvachat-<slug>
// - installed workers carry a LUVACHAT_VERSION binding (the bundle version),
//   which is how the hub recognizes them
// - static files are public/luvachat (bundle/ is built by scripts/bundle.ts)
// - cookies are luvachat_session, luvachat_oauth and luvachat_client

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
  // Hostnames that serve this app. <id>.localhost works too (for wrangler dev)
  hosts: string[]
  // What one install is called, e.g. workspace. The list is at /<plural>
  noun: { singular: string; plural: string; article: "a" | "an" }
  favicon: { path: string; type: string }
  // Sign-in page intro, after "Everything runs in your account, and "
  dataStaysText: string
  // Created per install and bound to the worker, in this order
  resources: Resource[]
  // Paths that skip Cloudflare Access, since the worker checks them itself
  // (e.g. bearer token requests from a native app)
  publicPaths?: string[]
  // Native app sign-in: /<plural>?client=native makes Open go through the
  // install's /auth/native, which redirects here with a token
  nativeRedirect?: string
  // Relays push notifications for installs (POST /push/apns), since only the
  // publisher can sign them for the published app
  apnsTopic?: string
}

export const apps: App[] = [
  {
    id: "luvachat",
    name: "Luvachat",
    description: "Team chat with channels, DMs, threads and search.",
    hosts: ["luvachat.flown.io"],
    noun: { singular: "workspace", plural: "workspaces", article: "a" },
    favicon: { path: "/favicon.png", type: "image/png" },
    dataStaysText: "your messages and files stay there.",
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
    hosts: ["luvagit.flown.io"],
    noun: { singular: "instance", plural: "instances", article: "an" },
    favicon: { path: "/favicon.svg", type: "image/svg+xml" },
    dataStaysText: "your repos stay there.",
    resources: [
      {
        type: "d1",
        binding: "DB",
        purpose: "Stores your instance's users and repo details.",
      },
      { type: "artifacts", binding: "ARTIFACTS", purpose: "Stores your Git repos." },
    ],
  },
]

export function findApp(hostname: string) {
  return apps.find(
    (app) => app.hosts.includes(hostname) || hostname === `${app.id}.localhost`,
  )
}

export function capitalize(value: string) {
  return value[0].toUpperCase() + value.slice(1)
}
