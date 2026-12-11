// Builds the apps Luvaflare installs and packages each into one file,
// public/<app>/bundle/bundle.json (worker modules, Durable Objects, migrations
// and static assets), plus public/<app>/bundle/version.json for pages that
// only need the version. The hub reads them through its ASSETS binding.
//
//   bun scripts/bundle.ts            # every app
//   bun scripts/bundle.ts luvagit    # some apps
//
// Apps are expected next to this repo (../luvachat), or set e.g. LUVACHAT_DIR.
import { execSync } from "node:child_process"
import { createHash } from "node:crypto"
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises"
import { extname, join, relative, resolve } from "node:path"
import { apps } from "../src/apps"
import type { Bundle } from "../src/provision"

const root = join(import.meta.dir, "..")

// What the hub needs from an app's build: the worker's modules and settings,
// and the static files
type Build = Omit<Bundle, "version" | "modules" | "assets"> & {
  workerDir: string
  assetsDir: string
}

// How to build each app. Each returns where its build output ended up.
const builders: Record<string, (appDir: string) => Promise<Build>> = {
  // Expo web export as the static assets, and the worker built with the
  // Cloudflare Vite plugin (which writes a wrangler.json next to it)
  async luvachat(appDir) {
    const buildDir = join(appDir, "node_modules/.cache/luvaflare-build")
    run("bun run build:web", appDir)
    run(`bunx vite build --outDir ${buildDir} --emptyOutDir`, appDir)
    const workerDir = join(buildDir, "luvachat")
    const config = JSON.parse(await readFile(join(workerDir, "wrangler.json"), "utf8"))
    const { directory: _directory, binding: _binding, ...assetsConfig } =
      config.assets ?? {}
    return {
      workerDir,
      assetsDir: join(appDir, "web-dist"),
      mainModule: config.main,
      compatibilityDate: config.compatibility_date,
      compatibilityFlags: config.compatibility_flags ?? [],
      durableObjects: (config.durable_objects?.bindings ?? []).map(
        (binding: { name: string; class_name: string }) => ({
          name: binding.name,
          className: binding.class_name,
        }),
      ),
      // e.g. [{ tag, new_sqlite_classes }]
      migrations: config.migrations ?? [],
      // e.g. { not_found_handling, run_worker_first }
      assetsConfig,
    }
  },

  // TanStack Start built by `cf build` into Cloudflare's build output format
  async luvagit(appDir) {
    run("bun run build", appDir)
    const outDir = join(appDir, ".cloudflare/output/v1/workers/default")
    const config = JSON.parse(
      await readFile(join(outDir, "worker.config.json"), "utf8"),
    )
    return {
      workerDir: join(outDir, "bundle"),
      assetsDir: join(outDir, "assets"),
      mainModule: config.manifest.mainModule,
      compatibilityDate: config.compatibilityDate,
      compatibilityFlags: config.compatibilityFlags ?? [],
      durableObjects: [],
      migrations: [],
      assetsConfig: {},
    }
  },
}

const moduleTypes: Record<string, Bundle["modules"][number]["type"]> = {
  js: "esm",
  mjs: "esm",
  sql: "text",
  txt: "text",
  html: "text",
  wasm: "wasm",
}

const contentTypes: Record<string, string> = {
  html: "text/html; charset=utf-8",
  js: "text/javascript; charset=utf-8",
  css: "text/css; charset=utf-8",
  json: "application/json",
  map: "application/json",
  txt: "text/plain; charset=utf-8",
  xml: "application/xml",
  webmanifest: "application/manifest+json",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
  ico: "image/x-icon",
  ttf: "font/ttf",
  otf: "font/otf",
  woff: "font/woff",
  woff2: "font/woff2",
  wasm: "application/wasm",
}

const requested = process.argv.slice(2)
for (const id of requested.length ? requested : apps.map((app) => app.id)) {
  const builder = builders[id]
  if (!builder) {
    throw new Error(`Unknown app ${id}. Known: ${Object.keys(builders).join(", ")}`)
  }
  const appDir = resolve(process.env[`${id.toUpperCase()}_DIR`] ?? join(root, "..", id))
  console.log(`Building ${id} in ${appDir}`)
  const { workerDir, assetsDir, ...settings } = await builder(appDir)

  // Only code modules: build output can also hold .dev.vars (local secrets),
  // wrangler.json and source maps
  const modules = await Promise.all(
    (await listFiles(workerDir))
      .filter((file) => moduleTypes[extname(file).slice(1)])
      .map(async (file) => {
        const type = moduleTypes[extname(file).slice(1)]
        const content = await readFile(file)
        return {
          name: relative(workerDir, file),
          type,
          content: type === "wasm" ? content.toString("base64") : content.toString("utf8"),
        }
      }),
  )
  if (!modules.some((module) => module.name === settings.mainModule)) {
    throw new Error(`${id}: main module ${settings.mainModule} not found in ${workerDir}`)
  }

  // Static assets as Cloudflare's upload API wants them: base64 content and a
  // 32 character hash per file (same scheme as Wrangler, with SHA-256)
  const assets = await Promise.all(
    (await listFiles(assetsDir)).map(async (file) => {
      const content = await readFile(file)
      const base64 = content.toString("base64")
      const extension = extname(file).slice(1)
      return {
        path: `/${relative(assetsDir, file)}`,
        hash: createHash("sha256")
          .update(base64 + extension)
          .digest("hex")
          .slice(0, 32),
        size: content.length,
        contentType: contentTypes[extension] ?? "application/octet-stream",
        base64,
      }
    }),
  )

  // Uncommitted builds get a content hash, so every change shows up as a new
  // version (and an Update button on the hub)
  const commit = run("git rev-parse --short HEAD", appDir)
  const contentHash = createHash("sha256")
    .update(JSON.stringify([modules, assets.map((asset) => asset.hash)]))
    .digest("hex")
    .slice(0, 6)
  const version = run("git status --porcelain", appDir)
    ? `${commit}-dirty.${contentHash}`
    : commit

  const bundle: Bundle = { version, ...settings, modules, assets }
  const outDir = join(root, "public", id, "bundle")
  await rm(outDir, { recursive: true, force: true })
  await mkdir(outDir, { recursive: true })
  await writeFile(join(outDir, "bundle.json"), JSON.stringify(bundle))
  await writeFile(join(outDir, "version.json"), JSON.stringify({ version }))
  console.log(`${id} ${version}: ${modules.length} modules, ${assets.length} assets`)
}

function run(command: string, cwd: string) {
  return execSync(command, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] }).trim()
}

// Files in a directory tree, skipping dotfiles like .DS_Store and .dev.vars
async function listFiles(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true })
  const files = await Promise.all(
    entries
      .filter((entry) => !entry.name.startsWith("."))
      .map((entry) => {
        const path = join(directory, entry.name)
        return entry.isDirectory() ? listFiles(path) : [path]
      }),
  )
  return files.flat()
}
