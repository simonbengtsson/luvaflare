import { type App, capitalize } from "./apps"
import { createApi } from "./cloudflareApi"
import { type Env, fetchAsset } from "./env"
import { getAccessToken, getCookie } from "./oauth"
import { escape, page } from "./page"
import {
  type Bundle,
  getProvisionSteps,
  getVersionBinding,
  isValidSlug,
  provision,
} from "./provision"

// Pages after signing in with Cloudflare (/connect): the user's installs of
// the app (Luvachat calls them workspaces, Luvagit instances) with Open and
// Update, and creating new ones. Creating and updating go through POST
// /api/<plural>, which streams each step as a line of JSON so the page can
// show progress. Apps with a native app open /<plural>?client=native, which
// makes Open sign in to the app instead.

// Matches isValidSlug
const NAME_RULE =
  "Use up to 40 lowercase letters, numbers and dashes, starting and ending with a letter or number."

type Install = {
  accountId: string
  accountName: string
  name: string
  url: string | null
  version: string | null
}

export async function handleInstancePages(
  request: Request,
  env: Env,
  app: App,
): Promise<Response | null> {
  const url = new URL(request.url)
  const listPath = `/${app.noun.plural}`
  const apiPath = `/api/${app.noun.plural}`
  if (url.pathname === "/new") {
    return Response.redirect(`${url.origin}${listPath}`, 302)
  }
  if (url.pathname !== listPath && url.pathname !== apiPath) {
    return null
  }

  // Remember native mode through the Cloudflare sign-in
  const clientCookie = `${app.id}_client`
  const client = url.searchParams.get("client")
  if (client) {
    return new Response(null, {
      status: 302,
      headers: {
        location: listPath,
        "set-cookie": `${clientCookie}=${client === "native" ? "native" : ""}; Path=/; HttpOnly; Secure; SameSite=Lax`,
      },
    })
  }
  const nativeRedirect =
    getCookie(request, clientCookie) === "native" ? app.nativeRedirect : undefined

  const token = await getAccessToken(request, env, app)
  if (!token) {
    return url.pathname === apiPath
      ? Response.json({ error: "Signed out" }, { status: 401 })
      : signInPage(app)
  }

  const readBundleFile = (name: string) =>
    fetchAsset(env, app, request, `/bundle/${name}`).then((response) => {
      if (!response.ok) {
        throw new Error(`No ${app.id} bundle. Run scripts/bundle.ts before deploying.`)
      }
      return response.json()
    })

  if (url.pathname === apiPath && request.method === "POST") {
    const { accountId, name } = (await request.json()) as {
      accountId: string
      name: string
    }
    const slug = name.trim().toLowerCase()
    if (!isValidSlug(slug)) {
      return Response.json({ error: NAME_RULE }, { status: 400 })
    }
    const bundle = (await readBundleFile("bundle.json")) as Bundle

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

  const { version } = (await readBundleFile("version.json")) as { version: string }
  return listPage(app, token, version, nativeRedirect)
}

async function listPage(
  app: App,
  token: string,
  latestVersion: string,
  nativeRedirect: string | undefined,
) {
  const { singular, plural, article } = app.noun
  const accounts = await createApi(token)<{ id: string; name: string }[]>(
    "GET",
    "/accounts",
  )
  const installs = (
    await Promise.all(accounts.map((account) => listInstalls(app, token, account)))
  ).flat()

  const rows = installs
    .map((install) => {
      const slug = install.name.slice(app.id.length + 1)
      const hasUpdate = install.version !== latestVersion
      // The address opens the install, like Open
      const details = [
        install.url &&
          `<a href="${escape(openHref(install.url, nativeRedirect))}">${escape(new URL(install.url).host)}</a>`,
        escape(install.accountName),
      ]
        .filter(Boolean)
        .join(" · ")
      return `<li>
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
  const options = accounts
    .map((account) => `<option value="${account.id}">${escape(account.name)}</option>`)
    .join("")

  return page(
    `Your ${plural}`,
    `<div id="main">${
      installs.length
        ? `<ul class="card list">${rows}</ul>`
        : `<div class="card list"><p class="hint">No ${app.name} ${plural} yet in your Cloudflare accounts.</p></div>`
    }
    <form data-install data-title="Creating {name}" class="card">
      <h2>Create ${article} ${singular}</h2>
      <label for="accountId">Cloudflare account</label>
      <select id="accountId" name="accountId">${options}</select>
      <label for="name">${capitalize(singular)} name</label>
      <input id="name" name="name" required placeholder="acme" maxlength="40" pattern="[a-z0-9]([a-z0-9\\-]*[a-z0-9])?" title="${NAME_RULE}" autocapitalize="none">
      <p class="hint">Lowercase letters, numbers and dashes. Used in the ${singular}'s web address and in its resource names in Cloudflare.</p>
      <button type="submit" class="btn btn-primary">Create ${singular}</button>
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
    <script>${installScript(app)}</script>`,
    app,
  )
}

// The app's workers in an account: named <id>-* and carrying the
// <ID>_VERSION marker the installer sets
async function listInstalls(
  app: App,
  token: string,
  account: { id: string; name: string },
): Promise<Install[]> {
  const api = createApi(token)
  const base = `/accounts/${account.id}/workers`
  const versionBinding = getVersionBinding(app)
  const [scripts, subdomain] = await Promise.all([
    api<{ id: string }[]>("GET", `${base}/scripts`).catch(() => []),
    api<{ subdomain: string }>("GET", `${base}/subdomain`)
      .then((result) => result.subdomain)
      .catch(() => null),
  ])

  const installs = await Promise.all(
    scripts
      .filter((script) => script.id.startsWith(`${app.id}-`))
      .map(async (script) => {
        const settings = await api<{
          bindings: { name: string; text?: string }[]
        }>("GET", `${base}/scripts/${script.id}/settings`).catch(() => null)
        const marker = settings?.bindings.find(
          (binding) => binding.name === versionBinding,
        )
        if (!marker) {
          return null
        }
        return {
          accountId: account.id,
          accountName: account.name,
          name: script.id,
          url: subdomain ? `https://${script.id}.${subdomain}.workers.dev` : null,
          version: marker.text ?? null,
        }
      }),
  )
  return installs.filter((install) => install !== null)
}

// Explains why we need Cloudflare and what the sign-in allows before
// sending the user to Cloudflare's consent page (/connect)
function signInPage(app: App) {
  const { singular, article } = app.noun
  const permissions = [
    ["Create and update Workers", `Runs your ${singular}'s server and web app.`],
    ...app.resources.map((resource) => [
      {
        r2: "Create R2 buckets",
        d1: "Create D1 databases",
        artifacts: "Create Artifacts namespaces",
      }[resource.type],
      resource.purpose,
    ]),
    [
      "Set up Cloudflare Access",
      `Only members of your Cloudflare account can sign in to the ${singular}.`,
    ],
    ["Read your account details", `Lists your accounts and ${app.noun.plural} here.`],
  ]
  return page(
    "Sign in with Cloudflare",
    `<section class="card">
      <h2>${app.name} runs on your own Cloudflare account</h2>
      <p class="hint">Sign in with Cloudflare to create ${article} ${singular} or update one you already have. Everything runs in your account, and ${app.dataStaysText}</p>
      <p class="perms-title">${app.name} will be able to</p>
      <ul class="steps perms">${permissions
        .map(
          ([label, reason]) =>
            `<li><span>✓</span><div><div>${label}</div><small>${escape(reason)}</small></div></li>`,
        )
        .join("")}</ul>
      <div class="buttons"><a class="btn btn-primary" href="/connect">Sign in with Cloudflare</a></div>
      <p class="hint">Cloudflare asks you to approve this. ${app.name} doesn't store your sign-in on its servers: it's kept in your browser for an hour.</p>
    </section>`,
    app,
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

// Runs the install forms through /api/<plural> and shows each step as it
// streams in: pending, running (spinner), done or failed
function installScript(app: App) {
  const { singular, plural } = app.noun
  const config = {
    steps: getProvisionSteps(app),
    apiPath: `/api/${plural}`,
    listPath: `/${plural}`,
    ready: `${capitalize(singular)} ready`,
    back: `Back to your ${plural}`,
  }
  return `
const CONFIG = ${JSON.stringify(config).replace(/</g, "\\u003c")}
const STEPS = CONFIG.steps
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
  main.hidden = true
  progress.hidden = false
  result.hidden = true
  progress.querySelector("h2").textContent =
    form.dataset.title.replace("{name}", data.name.trim().toLowerCase()) + "…"
  list.replaceChildren(
    ...STEPS.map((label) => {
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
    const response = await fetch(CONFIG.apiPath, {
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
          setStep(list.children[STEPS.indexOf(event.label)], event.status, event.detail)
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
  progress.querySelector("h2").textContent = isReady
    ? CONFIG.ready
    : "Something went wrong"
  result.querySelector(".hint").textContent = isReady
    ? "Members of your Cloudflare account sign in with Cloudflare."
    : "Fix the failed step if it says how, then try again. Every step can be rerun."
  const back = button(CONFIG.back, "btn")
  back.href = CONFIG.listPath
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
