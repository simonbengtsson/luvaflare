import type { App, Resource } from "./apps"
import { createApi } from "./cloudflareApi"
import { findDirectory, getVersionBinding, ProvisionError, type ProvisionStep } from "./provision"

// Deletes an install: its worker (with its Durable Objects' data), Access app,
// resources and directory keys. Like provisioning, every step can be rerun,
// and what's already gone counts as done. The account's members policy and
// directory stay, since the other installs use them.

const RESOURCE_STEPS: Record<Resource["type"], string> = {
  r2: "Delete R2 bucket",
  d1: "Delete D1 database",
  artifacts: "Delete Artifacts namespace",
}

export function getUninstallSteps(app: App) {
  return [
    "Check install",
    "Delete worker",
    "Delete Cloudflare Access app",
    ...app.resources.map((resource) => RESOURCE_STEPS[resource.type]),
    "Remove from member directory",
  ]
}

export async function uninstall(options: {
  app: App
  token: string
  accountId: string
  slug: string
  onStep: (step: ProvisionStep) => void
}) {
  const { app, token, accountId, slug, onStep } = options
  const name = `${app.id}-${slug}`
  const account = `/accounts/${accountId}`
  const api = createApi(token)

  const step = async (label: string, run: () => Promise<string>) => {
    onStep({ label, status: "running" })
    try {
      onStep({ label, status: "done", detail: await run() })
      return true
    } catch (error) {
      console.error(`Uninstall step failed: ${label}`, error)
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

  let directoryId: string | null = null
  let workerExists = false
  // Resources are found by name, so only go on when the worker carries the
  // marker or, after a run that already deleted it, the directory lists it
  const isInstall = await step("Check install", async () => {
    const scripts = await api<{ id: string }[]>("GET", `${account}/workers/scripts`)
    workerExists = scripts.some((script) => script.id === name)
    directoryId = await findDirectory(api, accountId)
    if (workerExists) {
      const settings = await api<{ bindings: { name: string }[] }>(
        "GET",
        `${account}/workers/scripts/${name}/settings`,
      )
      if (!settings.bindings.some((binding) => binding.name === getVersionBinding(app))) {
        throw new ProvisionError(`${name} isn't ${app.noun.article} ${app.name} ${app.noun.singular}.`)
      }
      return `Uninstalling ${name}`
    }
    const isListed =
      directoryId &&
      (await api("GET", `${account}/storage/kv/namespaces/${directoryId}/metadata/installs%2F${name}`).then(
        () => true,
        () => false,
      ))
    if (!isListed) {
      throw new ProvisionError(`${name} isn't installed.`)
    }
    return `Finishing uninstalling ${name}`
  })
  if (!isInstall) {
    return false
  }

  const steps: [string, () => Promise<string>][] = [
    [
      "Delete worker",
      async () => {
        if (!workerExists) {
          return "Already deleted"
        }
        await api("DELETE", `${account}/workers/scripts/${name}?force=true`)
        return `Deleted ${name}`
      },
    ],
    [
      "Delete Cloudflare Access app",
      async () => {
        const accessApps = await api<{ id: string; domain: string }[]>("GET", `${account}/access/apps`)
        const accessApp = accessApps.find(
          (accessApp) =>
            accessApp.domain.startsWith(`${name}.`) && accessApp.domain.endsWith(".workers.dev"),
        )
        if (!accessApp) {
          return "Already deleted"
        }
        await api("DELETE", `${account}/access/apps/${accessApp.id}`)
        return `Deleted ${accessApp.domain}`
      },
    ],
    ...app.resources.map((resource): [string, () => Promise<string>] => [
      RESOURCE_STEPS[resource.type],
      () => deleteResource(api, accountId, name, resource),
    ]),
    [
      "Remove from member directory",
      async () => {
        if (!directoryId) {
          return "No directory"
        }
        const base = `${account}/storage/kv/namespaces/${directoryId}`
        const seenKeys = await api<{ name: string }[]>("GET", `${base}/keys?prefix=seen/`)
        const keys = [
          `installs/${name}`,
          ...seenKeys.map((key) => key.name).filter((key) => key.endsWith(`/${name}`)),
        ]
        await api("POST", `${base}/bulk/delete`, keys)
        return `Removed ${keys.length} ${keys.length === 1 ? "key" : "keys"}`
      },
    ],
  ]
  for (const [label, run] of steps) {
    if (!(await step(label, run))) {
      return false
    }
  }
  return true
}

async function deleteResource(
  api: ReturnType<typeof createApi>,
  accountId: string,
  name: string,
  resource: Resource,
) {
  const account = `/accounts/${accountId}`
  if (resource.type === "r2") {
    // Fails when R2 isn't turned on, and then there's no bucket either
    const { buckets } = await api<{ buckets: { name: string }[] }>(
      "GET",
      `${account}/r2/buckets?name_contains=${name}`,
    ).catch(() => ({ buckets: [] }))
    if (!buckets.some((bucket) => bucket.name === name)) {
      return "Not found"
    }
    // Cloudflare only deletes empty buckets, and its API can't empty one
    await api("DELETE", `${account}/r2/buckets/${name}`).catch((error) => {
      if (String(error).includes("not empty")) {
        throw new ProvisionError(
          `${name} still has files. Delete them in the Cloudflare dashboard, then try again.`,
          `https://dash.cloudflare.com/${accountId}/r2/default/buckets/${name}`,
        )
      }
      throw error
    })
    return `Deleted ${name}`
  }

  if (resource.type === "d1") {
    const databases = await api<{ uuid: string; name: string }[]>(
      "GET",
      `${account}/d1/database?name=${name}`,
    )
    const database = databases.find((database) => database.name === name)
    if (!database) {
      return "Not found"
    }
    await api("DELETE", `${account}/d1/database/${database.uuid}`)
    return `Deleted ${name}`
  }

  const exists = await api("GET", `${account}/artifacts/namespaces/${name}`).then(
    () => true,
    () => false,
  )
  if (!exists) {
    return "Not found"
  }
  await api("DELETE", `${account}/artifacts/namespaces/${name}`)
  return `Deleted ${name}`
}
