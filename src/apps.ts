// The apps Luvaflare installs on people's Cloudflare accounts. Each has its
// own page (/<id>) to install it from, and the hub's page lists every app's
// installs.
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
  // When it can't be created (e.g. R2 isn't turned on yet), the install goes
  // ahead without it and the app turns this feature off. My apps then offers
  // to set it up.
  optional?: { feature: string }
}

export type App = {
  id: string
  name: string
  // One line on the hub's page, e.g. "Team chat with channels, DMs and threads."
  description: string
  // The heading on its page
  tagline: string
  features: { title: string; description: string }[]
  // In public/<id>
  screenshot: { path: string; alt: string }
  // The app's open source repo
  sourceUrl: string
  // HSL values for the glow and highlights on its pages, e.g. "221 83% 53%"
  color: string
  // What one install is called, e.g. workspace
  noun: { singular: string; plural: string; article: "a" | "an" }
  // In public/<id>
  favicon: { path: string; type: string }
  // Created per install and bound to the worker, in this order
  resources: Resource[]
  // What the app's Durable Objects do, for apps whose bundle has them.
  // Shown with the Cloudflare services on its pages.
  durableObjectsPurpose?: string
  // Paths that skip Cloudflare Access, since the worker checks them itself
  // (e.g. bearer token requests from a native app)
  publicPaths?: string[]
  // Native app sign-in: /?native=<id> shows only this app and makes Open go
  // through the install's /auth/native, which redirects here with a token
  nativeRedirect?: string
  // Store pages of the native app, shown on the app's page and card
  storeUrls?: { appStore: string; googlePlay: string }
  // Relays push notifications for installs (POST /<id>/push/apns), since
  // only the publisher can sign them for the published app
  apnsTopic?: string
}

export const apps: App[] = [
  {
    id: "luvachat",
    name: "Luvachat",
    description: "Team chat with channels, DMs, threads and search.",
    tagline: "Your team's chat, hosted by you.",
    sourceUrl: "https://github.com/simonbengtsson/luvachat",
    features: [
      {
        title: "Channels, DMs and threads",
        description: "Talk in channels, message people directly and keep side conversations in threads.",
      },
      {
        title: "Native apps for iOS/Android",
        description: "Use it in the browser or the Luvachat app, with push notifications.",
      },
    ],
    screenshot: { path: "/screenshot.jpg", alt: "Luvachat showing the #team channel" },
    color: "217 91% 60%",
    noun: { singular: "workspace", plural: "workspaces", article: "a" },
    favicon: { path: "/favicon.png", type: "image/png" },
    resources: [
      {
        type: "r2",
        binding: "MAIN_BUCKET",
        purpose: "Stores files people share in the workspace.",
        optional: { feature: "attachments" },
      },
    ],
    durableObjectsPurpose: "Stores messages and sends them in real time.",
    publicPaths: ["/sync", "/sync/*", "/files/*"],
    nativeRedirect: "luvachat://auth",
    storeUrls: {
      appStore: "https://apps.apple.com/app/id6845273124",
      googlePlay: "https://play.google.com/store/apps/details?id=com.luvabase.luvachat",
    },
    apnsTopic: "com.luvabase.luvachat",
  },
  {
    id: "luvagit",
    name: "Luvagit",
    description: "Git hosting for your repos, with the basics around them.",
    tagline: "Your team's repos, hosted by you.",
    sourceUrl: "https://github.com/simonbengtsson/luvagit",
    features: [
      {
        title: "Just hosting, no clutter",
        description: "No issues, pipelines or wikis to work around. Just your repos and their history.",
      },
      {
        title: "Clone and push over HTTPS",
        description: "Works with plain Git and your credential helper, using access tokens.",
      },
    ],
    // Placeholder until there's a real screenshot
    screenshot: { path: "/screenshot.svg", alt: "Luvagit showing a list of repos" },
    color: "25 95% 53%",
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
