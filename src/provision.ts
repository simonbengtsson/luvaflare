import { type App, type Resource, capitalize } from "./apps"
import { type Api, createApi } from "./cloudflareApi"

// Creates (or updates) an install of an app on a user's Cloudflare account
// with their OAuth token: the app's resources (R2 bucket, D1 database,
// Artifacts namespace), the web app as static assets, a Cloudflare Access app
// that only lets the account's members in (see setUpAccess), the account's
// shared KV namespace (see README.md), the worker with its Durable
// Objects, and a workers.dev address. Every step can be rerun, so a failed
// attempt can simply be retried. The address is enabled last, so an install
// is never reachable without Access.

// A release's manifest.json, published by scripts/bundle.ts. The contents are
// separate files, read with readBundleFile: modules/<name> and each asset in
// assets/<hash> (base64).
export type Bundle = {
  // Which app it's a build of, and the layout's version (see customBuilds.ts).
  // Missing in releases published before they were added.
  app?: string
  formatVersion?: number
  version: string
  compatibilityDate: string
  compatibilityFlags: string[]
  mainModule: string
  modules: { name: string; type: "esm" | "text" | "wasm" }[]
  durableObjects: { name: string; className: string }[]
  migrations: { tag: string; [step: string]: unknown }[]
  assetsConfig: Record<string, unknown>
  assets: { path: string; hash: string; size: number; contentType: string }[]
}

// Bumped when the layout changes, so the hub can refuse custom builds made
// with another version of scripts/bundle.ts
export const BUNDLE_FORMAT_VERSION = 1

const MODULE_CONTENT_TYPES: Record<Bundle["modules"][number]["type"], string> = {
  esm: "application/javascript+module",
  text: "text/plain",
  wasm: "application/wasm",
}

const RESOURCE_STEPS: Record<Resource["type"], string> = {
  r2: "Create R2 bucket",
  d1: "Create D1 database",
  artifacts: "Create Artifacts namespace",
}

// In order, so the page can list them before they run
export function getProvisionSteps(app: App) {
  return [
    "Check name",
    "Check build",
    ...app.resources.map((resource) => RESOURCE_STEPS[resource.type]),
    "Upload web app",
    "Find workers.dev address",
    "Set up shared app data",
    "Set up Cloudflare Access",
    "Upload worker",
    `Register ${app.noun.singular}`,
    "Enable workers.dev address",
    `Wait for the ${app.noun.singular} to start`,
  ]
}

export type ProvisionStep = {
  label: string
  // Skipped: an optional resource that couldn't be created
  status: "running" | "done" | "failed" | "skipped"
  detail?: string
  // Where in the Cloudflare dashboard to fix a failure
  url?: string
}

// A failure the user can fix, shown on the page with a link to fix it in the
// dashboard. Other errors only show a generic message (the real one goes to
// the worker logs).
export class ProvisionError extends Error {
  constructor(
    message: string,
    public url?: string,
  ) {
    super(message)
  }
}

// Retried with new names in case one is taken
async function createSubdomain(api: Api, account: string) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await api<{ subdomain: string }>("PUT", `${account}/workers/subdomain`, {
        subdomain: getSubdomainName(),
      })
    } catch (error) {
      if (attempt === 5) {
        throw error
      }
    }
  }
}

// E.g. sunny-otter-482. Subdomains are global, so the number keeps it free.
function getSubdomainName() {
  const adjectives = ["sunny", "cozy", "brave", "happy", "lucky", "jolly", "swift", "witty", "mellow", "bouncy", "fuzzy", "snappy"]
  const nouns = ["otter", "panda", "falcon", "walrus", "badger", "puffin", "lemur", "koala", "gecko", "narwhal", "moose", "yak"]
  const pick = (words: string[]) => words[Math.floor(Math.random() * words.length)]
  return `${pick(adjectives)}-${pick(nouns)}-${Math.floor(Math.random() * 900) + 100}`
}

export function isValidSlug(slug: string) {
  return /^[a-z0-9]([a-z0-9-]{0,38}[a-z0-9])?$/.test(slug)
}

// The binding installed workers carry, which marks them as the app's
export function getVersionBinding(app: App) {
  return `${app.id.toUpperCase()}_VERSION`
}

export async function provision(options: {
  app: App
  token: string
  accountId: string
  slug: string
  bundle: Bundle
  // A fork's build uploaded on the hub (see customBuilds.ts), and why it
  // can't be installed
  custom?: { problem: string | null }
  // A file of the release, e.g. "modules/index.js"
  readBundleFile: (path: string) => Promise<Blob>
  onStep: (step: ProvisionStep) => void
}): Promise<{ url: string | null; isUpdate: boolean }> {
  const { app, token, accountId, slug, bundle, custom, readBundleFile, onStep } = options
  const noun = app.noun.singular
  // The worker and its resources share one name
  const scriptName = `${app.id}-${slug}`
  const account = `/accounts/${accountId}`
  const api = createApi(token)
  const versionBinding = getVersionBinding(app)
  let installUrl: string | null = null
  let isUpdate = false

  const step = async (
    label: string,
    run: () => Promise<string>,
    optional?: Resource["optional"],
  ) => {
    onStep({ label, status: "running" })
    try {
      onStep({ label, status: "done", detail: await run() })
      return true
    } catch (error) {
      console.error(`Provisioning step failed: ${label}`, error)
      if (optional) {
        const reason =
          error instanceof ProvisionError ? error.message : "Couldn't create it."
        onStep({
          label,
          status: "skipped",
          detail: `${reason} ${capitalize(optional.feature)} stay off until then, set them up from My apps.`,
          url: error instanceof ProvisionError ? error.url : undefined,
        })
        return true
      }
      onStep({
        label,
        status: "failed",
        ...(error instanceof ProvisionError
          ? { detail: error.message, url: error.url }
          : { detail: "Something went wrong. Try again, every step can be rerun." }),
      })
      return false
    }
  }

  let migrationTag: string | null = null
  let existingBindings: string[] = []
  let existingClasses: string[] = []
  const canInstall = await step("Check name", async () => {
    const scripts = await api<{ id: string; migration_tag?: string }[]>(
      "GET",
      `${account}/workers/scripts`,
    )
    const existing = scripts.find((script) => script.id === scriptName)
    if (!existing) {
      return `${scriptName} is available`
    }

    // Only ever overwrite workers that this installer created
    const settings = await api<{ bindings: { name: string; type: string; class_name?: string }[] }>(
      "GET",
      `${account}/workers/scripts/${scriptName}/settings`,
    )
    if (!settings.bindings.some((binding) => binding.name === versionBinding)) {
      throw new ProvisionError(
        `${scriptName} already exists and isn't ${app.noun.article} ${app.name} ${noun}. Pick another name.`,
      )
    }
    isUpdate = true
    migrationTag = existing.migration_tag ?? null
    existingBindings = settings.bindings.map((binding) => binding.name)
    existingClasses = settings.bindings.flatMap((binding) =>
      binding.type === "durable_object_namespace" && binding.class_name ? [binding.class_name] : [],
    )
    return `Updating existing ${noun} ${scriptName}`
  })
  if (!canInstall) {
    return { url: null, isUpdate }
  }

  // The install's data lives in its Durable Objects, so a build has to keep
  // their classes and continue from the deployed migration. Matters most for
  // custom builds, but costs nothing for releases.
  const isBuildOk = await step("Check build", async () => {
    if (custom?.problem) {
      throw new ProvisionError(custom.problem)
    }
    const classes = bundle.durableObjects.map((durableObject) => durableObject.className)
    const missingClass = existingClasses.find((className) => !classes.includes(className))
    if (missingClass) {
      throw new ProvisionError(
        `This build doesn't have the ${missingClass} Durable Object the ${noun} stores its data in, so installing it would lose that data.`,
      )
    }
    if (migrationTag && !bundle.migrations.some((migration) => migration.tag === migrationTag)) {
      throw new ProvisionError(
        `This build doesn't include the ${noun}'s current migration (${migrationTag}), so installing it could break its data. Build from a version that includes it.`,
      )
    }
    return custom ? `Custom build ${bundle.version}` : `Version ${bundle.version}`
  })
  if (!isBuildOk) {
    return { url: null, isUpdate }
  }

  const resourceBindings: object[] = []
  const createdResources: Resource[] = []
  for (const resource of app.resources) {
    const isCreated = await step(
      RESOURCE_STEPS[resource.type],
      async () => {
        const { binding, detail } = await createResource(api, accountId, scriptName, resource)
        resourceBindings.push(binding)
        createdResources.push(resource)
        return detail
      },
      // Never drop a resource an install already has, e.g. on a passing error
      existingBindings.includes(resource.binding) ? undefined : resource.optional,
    )
    if (!isCreated) {
      return { url: null, isUpdate }
    }
  }

  let assetsJwt = ""
  const hasAssets = await step("Upload web app", async () => {
    const session = await api<{ jwt: string; buckets?: string[][] }>(
      "POST",
      `${account}/workers/scripts/${scriptName}/assets-upload-session`,
      {
        manifest: Object.fromEntries(
          bundle.assets.map((asset) => [
            asset.path,
            { hash: asset.hash, size: asset.size },
          ]),
        ),
      },
    )
    const assetsByHash = new Map(bundle.assets.map((asset) => [asset.hash, asset]))
    assetsJwt = session.jwt
    // Cloudflare only asks for files it doesn't have yet, in buckets. The
    // last upload returns the token that attaches the assets to the worker.
    for (const bucket of session.buckets ?? []) {
      const form = new FormData()
      const files = await Promise.all(bucket.map((hash) => readBundleFile(`assets/${hash}`)))
      bucket.forEach((hash, index) => {
        const type = assetsByHash.get(hash)!.contentType
        form.append(hash, new File([files[index]], hash, { type }))
      })
      const uploaded = await createApi(session.jwt)<{ jwt?: string }>(
        "POST",
        `${account}/workers/assets/upload?base64=true`,
        form,
      )
      if (uploaded?.jwt) {
        assetsJwt = uploaded.jwt
      }
    }
    const uploadedCount = (session.buckets ?? []).flat().length
    return `${bundle.assets.length} files (${uploadedCount} uploaded)`
  })
  if (!hasAssets) {
    return { url: null, isUpdate }
  }

  let hostname = ""
  const hasHostname = await step("Find workers.dev address", async () => {
    // New accounts have none until Workers & Pages is opened in the dashboard,
    // so create one. Made up rather than from the account name, which is often
    // the owner's email.
    const existing = await api<{ subdomain: string }>(
      "GET",
      `${account}/workers/subdomain`,
    ).catch(() => null)
    const { subdomain } = existing ?? (await createSubdomain(api, account))
    hostname = `${scriptName}.${subdomain}.workers.dev`
    return existing ? hostname : `${hostname} (created ${subdomain}.workers.dev)`
  })
  if (!hasHostname) {
    return { url: null, isUpdate }
  }

  let kvId = ""
  const hasKv = await step("Set up shared app data", async () => {
    const existing = await findKv(api, accountId)
    kvId =
      existing ??
      (await api<{ id: string }>("POST", `${account}/storage/kv/namespaces`, {
        title: KV_TITLE,
      })).id
    return existing ? `${KV_TITLE} already exists` : `Created ${KV_TITLE}`
  })
  if (!hasKv) {
    return { url: null, isUpdate }
  }

  let access: { aud: string; jwksUrl: string } | null = null
  const hasAccess = await step("Set up Cloudflare Access", async () => {
    access = await setUpAccess(api, app, accountId, hostname)
    return `People on the Members page can sign in with their email (${access.jwksUrl.split("/")[2]})`
  })
  if (!hasAccess) {
    return { url: null, isUpdate }
  }

  const uploaded = await step("Upload worker", async () => {
    const form = new FormData()
    form.append(
      "metadata",
      JSON.stringify({
        main_module: bundle.mainModule,
        compatibility_date: bundle.compatibilityDate,
        compatibility_flags: bundle.compatibilityFlags,
        bindings: [
          ...bundle.durableObjects.map((durableObject) => ({
            type: "durable_object_namespace",
            name: durableObject.name,
            class_name: durableObject.className,
          })),
          ...resourceBindings,
          { type: "kv_namespace", name: "LUVAFLARE_KV", namespace_id: kvId },
          { type: "plain_text", name: versionBinding, text: bundle.version },
          { type: "plain_text", name: "CF_ACCESS_AUD", text: access!.aud },
          { type: "plain_text", name: "CF_ACCESS_JWKS_URL", text: access!.jwksUrl },
          // Lets the app link to the hub's /members?account=<id>
          { type: "plain_text", name: "CF_ACCOUNT_ID", text: accountId },
        ],
        assets: { jwt: assetsJwt, config: bundle.assetsConfig },
        migrations: getPendingMigrations(bundle.migrations, migrationTag),
        observability: { enabled: true },
      }),
    )
    const files = await Promise.all(
      bundle.modules.map((module) => readBundleFile(`modules/${module.name}`)),
    )
    bundle.modules.forEach((module, index) => {
      const type = MODULE_CONTENT_TYPES[module.type]
      form.append(module.name, new File([files[index]], module.name, { type }))
    })

    await api("PUT", `${account}/workers/scripts/${scriptName}`, form)
    return `Uploaded version ${bundle.version}`
  })
  if (!uploaded) {
    return { url: null, isUpdate }
  }

  // Lists the install for My apps and the account's other apps. After the
  // upload, so a failed update doesn't record the new version.
  const isRegistered = await step(`Register ${noun}`, async () => {
    const metadata: InstallEntry = {
      app: app.id,
      slug,
      url: `https://${hostname}`,
      version: bundle.version,
      missingFeatures: getMissingFeatures(app, createdResources),
      ...(custom ? { custom: true } : {}),
      updatedAt: new Date().toISOString(),
    }
    await putKvKey(api, accountId, kvId, `installs/${scriptName}`, "", metadata)
    return `Listed in My apps as ${scriptName}`
  })
  if (!isRegistered) {
    return { url: null, isUpdate }
  }

  const isEnabled = await step("Enable workers.dev address", async () => {
    await api("POST", `${account}/workers/scripts/${scriptName}/subdomain`, {
      enabled: true,
      previews_enabled: false,
    })
    installUrl = `https://${hostname}`
    return installUrl
  })
  if (!isEnabled) {
    return { url: null, isUpdate }
  }

  // A new address and Access app take a while to reach Cloudflare's edge
  // (until then it answers with an error page, e.g. 1043 "Cannot find Access
  // application"). It's ready once Access redirects to its sign-in page.
  // Polls are capped to stay within the subrequest limit.
  await step(`Wait for the ${noun} to start`, async () => {
    for (let attempt = 0; attempt < 30; attempt++) {
      const response = await fetch(installUrl!, { redirect: "manual" }).catch(
        () => null,
      )
      const location = response?.headers.get("location") ?? ""
      if (response?.status === 302 && location.includes(".cloudflareaccess.com/")) {
        return "Ready"
      }
      await new Promise((resolve) => setTimeout(resolve, 4000))
    }
    return "Still starting. It can take a few more minutes before it opens."
  })

  return { url: installUrl, isUpdate }
}

// Creates the resource unless it exists, and returns its worker binding
async function createResource(
  api: Api,
  accountId: string,
  name: string,
  resource: Resource,
): Promise<{ binding: object; detail: string }> {
  const account = `/accounts/${accountId}`
  if (resource.type === "r2") {
    const binding = { type: "r2_bucket", name: resource.binding, bucket_name: name }
    // Fails until R2 is turned on in the dashboard, which new accounts haven't
    const { buckets } = await api<{ buckets: { name: string }[] }>(
      "GET",
      `${account}/r2/buckets?name_contains=${name}`,
    ).catch((error) => {
      console.error("Listing R2 buckets failed", error)
      throw new ProvisionError(
        "R2 isn't turned on for this account. Open R2 in the Cloudflare dashboard and turn it on (Cloudflare asks for a payment method, but the free tier costs nothing).",
        `https://dash.cloudflare.com/${accountId}/r2/overview`,
      )
    })
    if (buckets.some((bucket) => bucket.name === name)) {
      return { binding, detail: `${name} already exists` }
    }
    await api("POST", `${account}/r2/buckets`, { name })
    return { binding, detail: `Created ${name}` }
  }

  if (resource.type === "d1") {
    // The app applies its own migrations
    const databases = await api<{ uuid: string; name: string }[]>(
      "GET",
      `${account}/d1/database?name=${name}`,
    )
    const existing = databases.find((database) => database.name === name)
    const id =
      existing?.uuid ??
      (await api<{ uuid: string }>("POST", `${account}/d1/database`, { name })).uuid
    return {
      binding: { type: "d1", name: resource.binding, id },
      detail: existing ? `${name} already exists` : `Created ${name}`,
    }
  }

  const binding = { type: "artifacts", name: resource.binding, namespace: name }
  const exists = await api("GET", `${account}/artifacts/namespaces/${name}`).then(
    () => true,
    () => false,
  )
  if (exists) {
    return { binding, detail: `${name} already exists` }
  }
  await api("POST", `${account}/artifacts/namespaces`, { namespace: name })
  return { binding, detail: `Created ${name}` }
}

// Makes sure the account has a Zero Trust organization, email sign-in and the
// members policy (see below) with the user in it, then creates or
// updates the install's Access app to only let members in. Returns what the
// worker needs to verify Access JWTs.
async function setUpAccess(api: Api, app: App, accountId: string, hostname: string) {
  const account = `/accounts/${accountId}`

  const organization = await api<{ auth_domain?: string } | null>(
    "GET",
    `${account}/access/organizations`,
  ).catch(() => null)
  const authDomain =
    organization?.auth_domain ??
    (
      await api<{ auth_domain: string }>("POST", `${account}/access/organizations`, {
        name: app.name,
        auth_domain: `${app.id}-${crypto.randomUUID().slice(0, 8)}.cloudflareaccess.com`,
      }).catch((error) => {
        console.error("Creating the Zero Trust organization failed", error)
        throw new ProvisionError(
          "This account has no Zero Trust organization and creating one failed. Open Zero Trust in the Cloudflare dashboard and pick the free plan (Cloudflare asks for a payment method, but it costs nothing), then try again.",
          `https://one.dash.cloudflare.com/${accountId}`,
        )
      })
    ).auth_domain

  // Members sign in with a code sent to their email, so they need no
  // Cloudflare account
  const identityProviders = await api<{ id: string; type: string }[]>(
    "GET",
    `${account}/access/identity_providers`,
  )
  const pinProvider =
    identityProviders.find((provider) => provider.type === "onetimepin") ??
    (await api<{ id: string }>("POST", `${account}/access/identity_providers`, {
      name: "One-time PIN",
      type: "onetimepin",
      config: {},
    }))

  // Whoever installs or updates is a member, so they can always sign in. A
  // new policy starts with the account's members, which also keeps older
  // installs open to them. Only then, so people removed later stay removed.
  const email = (await api<{ email: string }>("GET", "/user")).email.toLowerCase()
  const policy = await getMembersPolicy(api, accountId)
  const members = policy ? getMembers(policy) : await getAccountMemberEmails(api, accountId)
  // Saved even when unchanged, which also brings the shared KV up to date
  const policyId = await saveMembers(api, accountId, policy, [...new Set([...members, email])])

  const publicPaths = app.publicPaths ?? []
  const settings = {
    type: "self_hosted",
    name: hostname.split(".")[0],
    domain: hostname,
    ...(publicPaths.length
      ? {
          destinations: [
            {
              type: "public",
              uri: hostname,
              overrides: publicPaths.map((path_pattern) => ({
                behavior: "public",
                path_pattern,
              })),
            },
          ],
        }
      : {}),
    session_duration: "720h",
    allowed_idps: [pinProvider.id],
    auto_redirect_to_identity: true,
    app_launcher_visible: false,
    policies: [policyId],
  }
  const accessApps = await api<{ id: string; domain: string }[]>("GET", `${account}/access/apps`)
  const existing = accessApps.find((accessApp) => accessApp.domain === hostname)
  // Updating also moves older installs (account member rule, Cloudflare
  // sign-in, no public paths) to the current settings
  const accessApp = await api<{ aud: string }>(
    existing ? "PUT" : "POST",
    existing ? `${account}/access/apps/${existing.id}` : `${account}/access/apps`,
    settings,
  )

  return {
    aud: accessApp.aud,
    jwksUrl: `https://${authDomain}/cdn-cgi/access/certs`,
  }
}

// The members policy: who can sign in to the account's installs (see
// members.ts)
const POLICY_NAME = "Luvaflare members"

type Rule = { email?: { email: string }; email_domain?: { domain: string } }
type Policy = { id: string; name: string; include: Rule[] }

export async function getMembersPolicy(api: Api, accountId: string) {
  const policies = await api<Policy[]>("GET", `/accounts/${accountId}/access/policies`)
  return policies.find((policy) => policy.name === POLICY_NAME) ?? null
}

// Emails, and "@example.com" for everyone with an email there
export function getMembers(policy: Policy | null) {
  return (
    policy?.include.flatMap((rule) =>
      rule.email ? [rule.email.email] : rule.email_domain ? [`@${rule.email_domain.domain}`] : [],
    ) ?? []
  )
}

// Creates the policy or replaces its members, keeping other rules added in
// the dashboard. Returns the policy's id.
export async function saveMembers(
  api: Api,
  accountId: string,
  policy: Policy | null,
  members: string[],
) {
  const path = `/accounts/${accountId}/access/policies`
  const body = {
    name: POLICY_NAME,
    decision: "allow",
    include: [
      ...(policy?.include.filter((rule) => !rule.email && !rule.email_domain) ?? []),
      ...members.map((member) =>
        member.startsWith("@")
          ? { email_domain: { domain: member.slice(1) } }
          : { email: { email: member } },
      ),
    ],
  }
  const saved = await api<{ id: string }>(
    policy ? "PUT" : "POST",
    policy ? `${path}/${policy.id}` : path,
    body,
  )
  // Mirrored for the apps, which can't read the policy (see README.md).
  // Before the first install there's no shared KV yet.
  const kvId = await findKv(api, accountId)
  if (kvId) {
    const access = {
      emails: members.filter((member) => !member.startsWith("@")),
      domains: members.filter((member) => member.startsWith("@")).map((domain) => domain.slice(1)),
      updatedAt: new Date().toISOString(),
    }
    await putKvKey(api, accountId, kvId, "access", JSON.stringify(access), {})
  }
  return saved.id
}

// An install's key in the shared KV, installs/<app id>-<slug> (see README.md)
export type InstallEntry = {
  app: string
  slug: string
  url: string
  version: string
  // Features of optional resources the install doesn't have yet
  missingFeatures: string[]
  // Runs a custom build (see customBuilds.ts), so updates don't replace it
  custom?: boolean
  updatedAt: string
}

export function getMissingFeatures(app: App, resources: Resource[]) {
  return app.resources
    .filter((resource) => resource.optional && !resources.includes(resource))
    .map((resource) => resource.optional!.feature)
}

async function putKvKey(
  api: Api,
  accountId: string,
  kvId: string,
  key: string,
  value: string,
  metadata: object,
) {
  const form = new FormData()
  form.append("value", value)
  form.append("metadata", JSON.stringify(metadata))
  await api(
    "PUT",
    `/accounts/${accountId}/storage/kv/namespaces/${kvId}/values/${encodeURIComponent(key)}`,
    form,
  )
}

// One KV namespace per account, bound to every install as LUVAFLARE_KV
const KV_TITLE = "luvaflare-kv"

export async function findKv(api: Api, accountId: string) {
  const namespaces = await api<{ id: string; title: string }[]>(
    "GET",
    `/accounts/${accountId}/storage/kv/namespaces?per_page=100`,
  )
  return namespaces.find((namespace) => namespace.title === KV_TITLE)?.id ?? null
}

// Without them when the token can't list members, since the user is added
// anyway
async function getAccountMemberEmails(api: Api, accountId: string) {
  const members = await api<{ user: { email: string } }[]>(
    "GET",
    `/accounts/${accountId}/members?status=accepted&per_page=50`,
  ).catch((error) => {
    console.error("Listing account members failed", error)
    return []
  })
  return members.map((member) => member.user.email.toLowerCase())
}

// Sends the migrations after the deployed tag, as one step from that tag
function getPendingMigrations(migrations: Bundle["migrations"], currentTag: string | null) {
  const start = currentTag
    ? migrations.findIndex((migration) => migration.tag === currentTag) + 1
    : 0
  const pending = migrations.slice(start)
  if (pending.length === 0) {
    return undefined
  }
  return {
    ...(currentTag ? { old_tag: currentTag } : {}),
    new_tag: pending.at(-1)!.tag,
    steps: pending.map(({ tag: _tag, ...step }) => step),
  }
}


