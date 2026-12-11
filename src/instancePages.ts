import { type App, apps, capitalize, findApp } from "./apps"
import { createApi } from "./cloudflareApi"
import type { Env } from "./env"
import { getAccessToken, getCookie } from "./oauth"
import { escape, page } from "./page"
import {
  type Bundle,
  getProvisionSteps,
  getVersionBinding,
  isValidSlug,
  provision,
} from "./provision"

// The hub's main page (/): signed out, what Luvaflare is and what signing in
// allows. Signed in, the user's installs of every app across their Cloudflare
// accounts with Open and Update, and a form to create one. Creating and
// updating go through POST /api/installs, which streams each step as a line
// of JSON so the page can show progress. A native app opens /?native=<id>,
// which shows only that app and makes Open sign in to the app instead.

// Matches isValidSlug
const NAME_RULE =
  "Use up to 40 lowercase letters, numbers and dashes, starting and ending with a letter or number."
const NATIVE_COOKIE = "luvaflare_native"

type Install = {
  app: App
  accountId: string
  accountName: string
  slug: string
  url: string | null
  version: string | null
}

export async function handleInstancePages(
  request: Request,
  env: Env,
): Promise<Response | null> {
  const url = new URL(request.url)
  if (url.pathname !== "/" && url.pathname !== "/api/installs") {
    return null
  }

  // Remember native mode through the Cloudflare sign-in
  const native = url.searchParams.get("native")
  if (native !== null) {
    const appId = findApp(native)?.nativeRedirect ? native : ""
    return new Response(null, {
      status: 302,
      headers: {
        location: "/",
        "set-cookie": `${NATIVE_COOKIE}=${appId}; Path=/; HttpOnly; Secure; SameSite=Lax`,
      },
    })
  }
  const nativeApp = findApp(getCookie(request, NATIVE_COOKIE) ?? "")
  const shownApps = nativeApp?.nativeRedirect ? [nativeApp] : apps

  const token = await getAccessToken(request, env)
  if (!token) {
    return url.pathname === "/"
      ? signInPage(shownApps)
      : Response.json({ error: "Signed out" }, { status: 401 })
  }

  const readBundleFile = (app: App, name: string) =>
    env.ASSETS.fetch(new Request(new URL(`/${app.id}/bundle/${name}`, request.url))).then(
      (response) => {
        if (!response.ok) {
          throw new Error(`No ${app.id} bundle. Run scripts/bundle.ts before deploying.`)
        }
        return response.json()
      },
    )

  if (url.pathname === "/api/installs") {
    const { appId, accountId, name } = (await request.json()) as {
      appId: string
      accountId: string
      name: string
    }
    const app = findApp(appId)!
    const slug = name.trim().toLowerCase()
    if (!isValidSlug(slug)) {
      return Response.json({ error: NAME_RULE }, { status: 400 })
    }
    const bundle = (await readBundleFile(app, "bundle.json")) as Bundle
    const nativeRedirect = app === nativeApp ? app.nativeRedirect : undefined

    const { readable, writable } = new TransformStream()
    const writer = writable.getWriter()
    const encoder = new TextEncoder()
    const send = (event: object) =>
      writer.write(encoder.encode(`${JSON.stringify(event)}\n`))
    void (async () => {
      const installUrl = await provision({
        app,
        token,
        accountId,
        slug,
        bundle,
        onStep: (step) => send({ type: "step", ...step }),
      })
      const label = `Open ${app.noun.singular}`
      await send({
        type: "done",
        url: installUrl && openHref(installUrl, nativeRedirect),
        label: nativeRedirect ? `${label} in the app` : label,
      })
      await writer.close()
    })()
    return new Response(readable, {
      headers: { "content-type": "application/x-ndjson" },
    })
  }

  const versions = Object.fromEntries(
    await Promise.all(
      shownApps.map(async (app) => [
        app.id,
        ((await readBundleFile(app, "version.json")) as { version: string }).version,
      ]),
    ),
  )
  return listPage(shownApps, token, versions, nativeApp)
}

async function listPage(
  shownApps: App[],
  token: string,
  latestVersions: Record<string, string>,
  nativeApp: App | undefined,
) {
  const accounts = await createApi(token)<{ id: string; name: string }[]>(
    "GET",
    "/accounts",
  )
  const installs = (
    await Promise.all(accounts.map((account) => listInstalls(shownApps, token, account)))
  ).flat()

  const rows = installs
    .map((install) => {
      const { app, slug } = install
      const latestVersion = latestVersions[app.id]
      const hasUpdate = install.version !== latestVersion
      const nativeRedirect = app === nativeApp ? app.nativeRedirect : undefined
      // The address opens the install, like Open
      const details = [
        `${app.name} ${app.noun.singular}`,
        install.url &&
          `<a href="${escape(openHref(install.url, nativeRedirect))}">${escape(new URL(install.url).host)}</a>`,
        escape(install.accountName),
      ]
        .filter(Boolean)
        .join(" · ")
      return `<li>
        <img class="app-icon" src="/${app.id}${app.favicon.path}" alt="">
        <div class="info">
          <strong>${escape(slug)}</strong>${
            hasUpdate
              ? ` <span class="badge" title="${escape(`${formatVersion(install.version ?? "unknown")} → ${formatVersion(latestVersion)}`)}">Update available</span>`
              : ""
          }
          <small>${details}</small>
        </div>
        <div class="actions">
          ${
            hasUpdate
              ? `<form data-install data-title="Updating ${escape(slug)}">
                  <input type="hidden" name="appId" value="${app.id}">
                  <input type="hidden" name="accountId" value="${install.accountId}">
                  <input type="hidden" name="name" value="${escape(slug)}">
                  <button type="submit" class="btn btn-sm btn-ghost">Update</button>
                </form>`
              : ""
          }
          ${
            install.url
              ? `<a class="btn btn-sm" href="${escape(openHref(install.url, nativeRedirect))}">${nativeRedirect ? "Open in the app" : "Open"}</a>`
              : ""
          }
        </div>
      </li>`
    })
    .join("")
  const appOptions = shownApps
    .map(
      (app) =>
        `<option value="${app.id}">${escape(`${app.name}: ${app.description}`)}</option>`,
    )
    .join("")
  const accountOptions = accounts
    .map((account) => `<option value="${account.id}">${escape(account.name)}</option>`)
    .join("")
  const createTitle = nativeApp
    ? `Create ${nativeApp.noun.article} ${nativeApp.noun.singular}`
    : "Create an app"

  return page(
    "Your apps",
    `<div id="main">${
      installs.length
        ? `<ul class="card list">${rows}</ul>`
        : `<div class="card list"><p class="hint">Nothing installed yet in your Cloudflare accounts.</p></div>`
    }
    <form data-install data-title="Creating {name}" class="card">
      <h2>${createTitle}</h2>
      <label for="appId">App</label>
      <select id="appId" name="appId">${appOptions}</select>
      <label for="accountId">Cloudflare account</label>
      <select id="accountId" name="accountId">${accountOptions}</select>
      <label for="name">Name</label>
      <input id="name" name="name" required placeholder="acme" maxlength="40" pattern="[a-z0-9]([a-z0-9\\-]*[a-z0-9])?" title="${NAME_RULE}" autocapitalize="none">
      <p class="hint">Lowercase letters, numbers and dashes. Used in the web address and in the resource names in Cloudflare.</p>
      <button type="submit" class="btn btn-primary">Create</button>
    </form>
    </div>
    <section id="progress" class="card" hidden>
      <h2></h2>
      <ol class="steps"></ol>
      <div id="result" hidden>
        <p class="hint"></p>
        <div class="buttons"></div>
      </div>
    </section>
    <script>${installScript()}</script>`,
  )
}

// The apps' workers in an account: named <id>-* and carrying the app's
// <ID>_VERSION marker the installer sets
async function listInstalls(
  shownApps: App[],
  token: string,
  account: { id: string; name: string },
): Promise<Install[]> {
  const api = createApi(token)
  const base = `/accounts/${account.id}/workers`
  const [scripts, subdomain] = await Promise.all([
    api<{ id: string }[]>("GET", `${base}/scripts`).catch(() => []),
    api<{ subdomain: string }>("GET", `${base}/subdomain`)
      .then((result) => result.subdomain)
      .catch(() => null),
  ])

  const installs = await Promise.all(
    scripts.map(async (script) => {
      const app = shownApps.find((app) => script.id.startsWith(`${app.id}-`))
      if (!app) {
        return null
      }
      const settings = await api<{
        bindings: { name: string; text?: string }[]
      }>("GET", `${base}/scripts/${script.id}/settings`).catch(() => null)
      const marker = settings?.bindings.find(
        (binding) => binding.name === getVersionBinding(app),
      )
      if (!marker) {
        return null
      }
      return {
        app,
        accountId: account.id,
        accountName: account.name,
        slug: script.id.slice(app.id.length + 1),
        url: subdomain ? `https://${script.id}.${subdomain}.workers.dev` : null,
        version: marker.text ?? null,
      }
    }),
  )
  return installs.filter((install) => install !== null)
}

// What Luvaflare is and what the sign-in allows, before sending the user to
// Cloudflare's consent page (/connect). One sign-in covers every app, so it
// lists what all of them need.
function signInPage(shownApps: App[]) {
  const resourceLabels = {
    r2: "Create R2 buckets",
    d1: "Create D1 databases",
    artifacts: "Create Artifacts namespaces",
  }
  const permissions = [
    ["Create and update Workers", "Runs each app's server and web app."],
    ...Object.entries(resourceLabels).flatMap(([type, label]) => {
      const purposes = apps.flatMap((app) =>
        app.resources
          .filter((resource) => resource.type === type)
          .map((resource) => `${app.name}: ${resource.purpose}`),
      )
      return purposes.length ? [[label, purposes.join(" ")]] : []
    }),
    [
      "Set up Cloudflare Access",
      "Only members of your Cloudflare account can sign in to your apps.",
    ],
    ["Read your account details", "Lists your accounts and apps here."],
  ]
  const appItems = shownApps
    .map(
      (app) => `<li>
        <img class="app-icon" src="/${app.id}${app.favicon.path}" alt="">
        <div class="info">
          <strong>${escape(app.name)}</strong>
          <small>${escape(app.description)}</small>
        </div>
      </li>`,
    )
    .join("")
  return page(
    "Luvaflare",
    `<p class="hint lead">Apps you run on your own Cloudflare account. Sign in with Cloudflare, pick an app and a name, and it's set up in your account in a minute. Your data stays there, and only members of your account can sign in.</p>
    <ul class="card list">${appItems}</ul>
    <section class="card">
      <h2>Sign in with Cloudflare</h2>
      <p class="hint">To create an app or update one you already have.</p>
      <p class="perms-title">Luvaflare will be able to</p>
      <ul class="steps perms">${permissions
        .map(
          ([label, reason]) =>
            `<li><span>✓</span><div><div>${label}</div><small>${escape(reason)}</small></div></li>`,
        )
        .join("")}</ul>
      <div class="buttons"><a class="btn btn-primary" href="/connect">Sign in with Cloudflare</a></div>
      <p class="hint">Cloudflare asks you to approve this. Luvaflare doesn't store your sign-in on its servers: it's kept in your browser for an hour.</p>
    </section>`,
  )
}

// Versions are the git commit of the bundle, with "-dirty.<content hash>"
// for builds with uncommitted changes (see scripts/bundle.ts). The full
// string is only for comparing.
function formatVersion(version: string) {
  const [commit, dirty] = version.split("-dirty.")
  return `Version ${commit}${dirty ? " (local build)" : ""}`
}

// In native mode, opening an install signs in to the app through its
// /auth/native, which redirects back with a token and the install's address
function openHref(installUrl: string, nativeRedirect: string | undefined) {
  return nativeRedirect
    ? `${installUrl}/auth/native?redirect_uri=${encodeURIComponent(nativeRedirect)}`
    : installUrl
}

// Runs the install forms through /api/installs and shows each step as it
// streams in: pending, running (spinner), done or failed
function installScript() {
  const config = Object.fromEntries(
    apps.map((app) => [
      app.id,
      { steps: getProvisionSteps(app), ready: `${capitalize(app.noun.singular)} ready` },
    ]),
  )
  return `
const APPS = ${JSON.stringify(config).replace(/</g, "\\u003c")}
const main = document.getElementById("main")
const progress = document.getElementById("progress")
const list = progress.querySelector(".steps")
const result = document.getElementById("result")
let isRunning = false

window.addEventListener("beforeunload", (event) => {
  if (isRunning) event.preventDefault()
})
for (const form of document.querySelectorAll("form[data-install]")) {
  form.addEventListener("submit", (event) => {
    event.preventDefault()
    install(form)
  })
}

function setStep(item, status, detail) {
  item.className = status
  item.querySelector("span").textContent =
    status === "done" ? "✓" : status === "failed" ? "✕" : ""
  item.querySelector("small").textContent = detail || ""
}

function button(label, className, onClick) {
  const element = document.createElement(onClick ? "button" : "a")
  element.className = className
  element.textContent = label
  if (onClick) element.onclick = onClick
  return element
}

async function install(form) {
  const data = Object.fromEntries(new FormData(form))
  const app = APPS[data.appId]
  main.hidden = true
  progress.hidden = false
  result.hidden = true
  progress.querySelector("h2").textContent =
    form.dataset.title.replace("{name}", data.name.trim().toLowerCase()) + "…"
  list.replaceChildren(
    ...app.steps.map((label) => {
      const item = document.createElement("li")
      item.innerHTML = "<span></span><div><div></div><small></small></div>"
      item.querySelector("div div").textContent = label
      setStep(item, "pending")
      return item
    }),
  )

  isRunning = true
  let done = null
  try {
    const response = await fetch("/api/installs", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(data),
    })
    if (response.status === 401) {
      isRunning = false
      location.href = "/connect"
      return
    }
    if (!response.ok) throw new Error(String(response.status))
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
    let buffer = ""
    for (;;) {
      const { value, done: isEnd } = await reader.read()
      if (isEnd) break
      buffer += value
      const lines = buffer.split("\\n")
      buffer = lines.pop()
      for (const line of lines.filter(Boolean)) {
        const event = JSON.parse(line)
        if (event.type === "step") {
          setStep(list.children[app.steps.indexOf(event.label)], event.status, event.detail)
        } else {
          done = event
        }
      }
    }
  } catch (error) {
    console.error(error)
  }
  isRunning = false

  // Steps that never finished, e.g. when the connection dropped
  for (const item of list.querySelectorAll(".running")) {
    setStep(item, "failed", "Something went wrong. Try again, every step can be rerun.")
  }
  const isReady = Boolean(done && done.url)
  progress.querySelector("h2").textContent = isReady ? app.ready : "Something went wrong"
  result.querySelector(".hint").textContent = isReady
    ? "Members of your Cloudflare account sign in with Cloudflare."
    : "Fix the failed step if it says how, then try again. Every step can be rerun."
  const back = button("Back to your apps", "btn")
  back.href = "/"
  if (isReady) {
    const open = button(done.label, "btn btn-primary")
    open.href = done.url
    result.querySelector(".buttons").replaceChildren(open, back)
  } else {
    result
      .querySelector(".buttons")
      .replaceChildren(button("Try again", "btn btn-primary", () => install(form)), back)
  }
  result.hidden = false
}
`
}
