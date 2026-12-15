import type { App } from "./apps"
import { createApi } from "./cloudflareApi"
import type { Env } from "./env"
import type { Session } from "./oauth"
import { BUNDLE_FORMAT_VERSION, type Bundle } from "./provision"

// Custom builds: a fork's bundle (`bun run bundle --out <file> <id>`), which
// the install page unpacks in the browser and uploads file by file to the
// BUNDLES bucket under custom/<account id>/<app id>/, in the same layout as
// releases. Installs then read it from there like a release (see README.md).
//
// - POST /api/builds/missing with { appId, accountId, hashes } returns the
//   asset hashes the bucket doesn't have yet, so a new build only uploads
//   what changed
// - PUT /api/builds/file?appId&accountId&path[&ext] uploads one file: path is
//   <version>/manifest.json, <version>/modules/<name> or assets/<hash>

const MAX_FILE_SIZE = 25 * 1024 * 1024

export function getCustomPrefix(accountId: string, app: App) {
  return `custom/${accountId}/${app.id}`
}

export function isValidVersion(version: string) {
  return /^[A-Za-z0-9._-]{1,64}$/.test(version)
}

export async function handleBuildUpload(
  request: Request,
  env: Env,
  session: Session,
  app: App,
  accountId: string,
) {
  // Only into accounts the user can access, so nobody can plant files in
  // another account's builds
  await createApi(session.token)("GET", `/accounts/${accountId}`)
  const prefix = getCustomPrefix(accountId, app)
  const url = new URL(request.url)

  if (url.pathname === "/api/builds/missing") {
    const { hashes } = (await request.json()) as { hashes: string[] }
    const existing = await listKeys(env, `${prefix}/assets/`)
    return Response.json({
      missing: hashes.filter((hash) => !existing.has(`${prefix}/assets/${hash}`)),
    })
  }

  const path = url.searchParams.get("path") ?? ""
  const [first, second, ...rest] = path.split("/")
  const isAsset = first === "assets" && /^[0-9a-f]{32}$/.test(second) && !rest.length
  const isVersionFile =
    isValidVersion(first) &&
    ((second === "manifest.json" && !rest.length) ||
      (second === "modules" && rest.length > 0 && !rest.some((part) => !part || part === "..")))
  if (!isAsset && !isVersionFile) {
    return Response.json({ error: `Unexpected file ${path}` }, { status: 400 })
  }
  const content = await request.arrayBuffer()
  if (content.byteLength > MAX_FILE_SIZE) {
    return Response.json({ error: `${path} is too large` }, { status: 413 })
  }
  // Assets are shared across versions by hash, so the content has to match
  // it (same scheme as scripts/bundle.ts)
  if (isAsset) {
    const ext = url.searchParams.get("ext") ?? ""
    const digest = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(new TextDecoder().decode(content) + ext),
    )
    const hash = [...new Uint8Array(digest)]
      .map((byte) => byte.toString(16).padStart(2, "0"))
      .join("")
      .slice(0, 32)
    if (hash !== second) {
      return Response.json({ error: `${path} doesn't match its hash` }, { status: 400 })
    }
  }
  await env.BUNDLES.put(`${prefix}/${path}`, content)
  return new Response(null, { status: 204 })
}

// Why a custom build can't be installed, or null. The browser checks the same
// before uploading, this is the check that counts.
export async function checkCustomBuild(
  env: Env,
  app: App,
  accountId: string,
  bundle: Bundle,
) {
  if (bundle.app !== app.id) {
    return `This is a build of ${bundle.app ?? "another app"}, not ${app.name}.`
  }
  if (bundle.formatVersion !== BUNDLE_FORMAT_VERSION) {
    return "This build was made with another version of Luvaflare's bundle script. Build it again with the current one."
  }
  const prefix = getCustomPrefix(accountId, app)
  const [versionKeys, assetKeys] = await Promise.all([
    listKeys(env, `${prefix}/${bundle.version}/`),
    listKeys(env, `${prefix}/assets/`),
  ])
  const isComplete =
    bundle.modules.every((module) => versionKeys.has(`${prefix}/${bundle.version}/modules/${module.name}`)) &&
    bundle.assets.every((asset) => assetKeys.has(`${prefix}/assets/${asset.hash}`))
  return isComplete ? null : "Some of the build's files are missing on Luvaflare. Upload the build again."
}

async function listKeys(env: Env, prefix: string) {
  const keys = new Set<string>()
  let cursor: string | undefined
  do {
    const page = await env.BUNDLES.list({ prefix, cursor })
    for (const object of page.objects) {
      keys.add(object.key)
    }
    cursor = page.truncated ? page.cursor : undefined
  } while (cursor)
  return keys
}
