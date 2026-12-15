// Builds the apps Luvaflare installs and publishes each to the hub's R2
// bucket, so a release needs no hub deploy (layout in README.md). Separate
// files keep the hub from parsing megabytes of JSON per install. latest.json
// is written last, so the hub never sees a half-uploaded release. Uploads use
// the cf CLI's login.
//
//   bun scripts/bundle.ts                  # every app
//   bun scripts/bundle.ts luvagit          # some apps
//   bun scripts/bundle.ts --local luvagit  # to the local bucket of `bun run dev`
//   bun scripts/bundle.ts --out luvachat.tar.gz luvachat
//
// --out writes one app's bundle to a .tar.gz instead, for forks: upload it as
// a custom build on the hub's install page or My apps (see README.md).
//
// Apps are expected next to this repo (../luvachat), or set e.g. LUVACHAT_DIR.
import { execFileSync, execSync } from "node:child_process"
import { createHash } from "node:crypto"
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, extname, join, relative, resolve } from "node:path"
import { apps } from "../src/apps"
import { BUNDLE_FORMAT_VERSION, type Bundle } from "../src/provision"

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

const BUCKET = "luvaflare-bundles"
const args = process.argv.slice(2)
const isLocal = args.includes("--local")
const outIndex = args.indexOf("--out")
const outFile = outIndex === -1 ? null : resolve(args[outIndex + 1])
const requested = args.filter(
  (arg, index) => arg !== "--local" && index !== outIndex && index !== outIndex + 1,
)
if (outFile && requested.length !== 1) {
  throw new Error("--out writes one app, e.g. bun scripts/bundle.ts --out luvachat.tar.gz luvachat")
}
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
        return {
          name: relative(workerDir, file),
          type: moduleTypes[extname(file).slice(1)],
          content: await readFile(file),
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
    .update(
      JSON.stringify([
        modules.map((module) => [module.name, module.content.toString("base64")]),
        assets.map((asset) => asset.hash),
      ]),
    )
    .digest("hex")
    .slice(0, 6)
  const version = run("git status --porcelain", appDir)
    ? `${commit}-dirty.${contentHash}`
    : commit

  const bundle: Bundle = {
    app: id,
    formatVersion: BUNDLE_FORMAT_VERSION,
    version,
    ...settings,
    modules: modules.map(({ name, type }) => ({ name, type })),
    assets: assets.map(({ base64: _base64, ...asset }) => asset),
  }
  if (outFile) {
    await writeArchive(outFile, [
      ["manifest.json", JSON.stringify(bundle)],
      ...modules.map((module): [string, Buffer] => [`modules/${module.name}`, module.content]),
      ...assets.map((asset): [string, string] => [`assets/${asset.hash}`, asset.base64]),
    ])
    console.log(`${id} ${version}: ${modules.length} modules, ${assets.length} assets to ${outFile}`)
    continue
  }

  // Assets are shared across versions by hash, so only new ones are uploaded
  const existing = new Set(
    (JSON.parse(cf(`r2 objects list --bucket-name ${BUCKET} --prefix ${id}/assets/ --per-page 1000`)) as {
      key: string
    }[]).map((object) => object.key),
  )
  const files: [key: string, content: string | Buffer][] = [
    // Base64, as Cloudflare's upload API wants it, so the hub passes it on as is
    ...assets
      .filter((asset) => !existing.has(`${id}/assets/${asset.hash}`))
      .map((asset): [string, string] => [`${id}/assets/${asset.hash}`, asset.base64]),
    ...modules.map((module): [string, Buffer] => [`${id}/${version}/modules/${module.name}`, module.content]),
    [`${id}/${version}/manifest.json`, JSON.stringify(bundle)],
  ]
  const staging = await mkdtemp(join(tmpdir(), `luvaflare-${id}-`))
  await upload(staging, files)
  await upload(staging, [[`${id}/latest.json`, JSON.stringify({ version })]])
  await rm(staging, { recursive: true, force: true })
  console.log(
    `${id} ${version}: ${modules.length} modules, ${assets.length} assets (${files.length - modules.length - 1} new)${isLocal ? " to the local bucket" : ""}`,
  )
}

// Through files, since the cf CLI uploads a file per call. Eight at a time.
async function upload(staging: string, files: [key: string, content: string | Buffer][]) {
  const queue = [...files]
  await Promise.all(
    Array.from({ length: 8 }, async () => {
      for (let file = queue.shift(); file; file = queue.shift()) {
        const [key, content] = file
        const path = join(staging, key)
        await mkdir(dirname(path), { recursive: true })
        await writeFile(path, content)
        const args = ["r2", "objects", "put", key, "--bucket-name", BUCKET, "--file", path, "-q"]
        const process = Bun.spawn(["bun", "run", "cf", ...args, ...(isLocal ? ["--local"] : [])], {
          cwd: root,
          stdout: "ignore",
          stderr: "inherit",
        })
        if ((await process.exited) !== 0) {
          throw new Error(`Uploading ${key} failed`)
        }
      }
    }),
  )
}

// The same files as in the bucket, in a ustar archive the hub's install page
// can unpack in the browser. COPYFILE_DISABLE keeps macOS from adding ._ files.
async function writeArchive(file: string, files: [path: string, content: string | Buffer][]) {
  const staging = await mkdtemp(join(tmpdir(), "luvaflare-out-"))
  for (const [path, content] of files) {
    await mkdir(dirname(join(staging, path)), { recursive: true })
    await writeFile(join(staging, path), content)
  }
  // Without a shell, so paths need no quoting (bsdtar ships with Windows 10+)
  execFileSync("tar", ["--format=ustar", "-czf", file, "-C", staging, "."], {
    env: { ...process.env, COPYFILE_DISABLE: "1" },
    stdio: "inherit",
  })
  await rm(staging, { recursive: true, force: true })
}

function cf(args: string) {
  return run(`bun run cf ${args}${isLocal ? " --local" : ""} -q`, root)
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
