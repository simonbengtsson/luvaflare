import { track } from "./analytics"
import { type App, apps, capitalize, findApp } from "./apps"
import { type Api, createApi } from "./cloudflareApi"
import {
  checkCustomBuild,
  getCustomPrefix,
  handleBuildUpload,
  isValidVersion,
} from "./customBuilds"
import type { Env } from "./env"
import { getCookie, getSession, type Session } from "./oauth"
import { escape, page } from "./page"
import { getMissingScopes } from "./permissions"
import {
  BUNDLE_FORMAT_VERSION,
  type Bundle,
  findKv,
  getMissingFeatures,
  getProvisionSteps,
  type InstallEntry,
  getVersionBinding,
  isValidSlug,
  provision,
} from "./provision"
import { getUninstallSteps, uninstall } from "./uninstall"

// The hub's pages:
// - / shows off the apps
// - /<id> is an app's page with what it does, a screenshot and the Cloudflare
//   services it uses
// - /install/<id> signed out is the step before Cloudflare's consent page:
//   the app and what it creates, then signing in for its permissions
//   (/connect), which comes back here. Signed in, it's the form to create an
//   install, keeping a name typed before signing in (?name).
// - /my-apps lists the user's installs of every app across their
//   Cloudflare accounts with Open, Update, Check and repair (reruns the
//   install) and Uninstall, and the apps to install. It signs in first, only
//   to list installs.
// Creating, updating and uninstalling go through POST /api/installs, which
// streams each step as a line of JSON so the page can show progress. Custom
// builds are uploaded first through /api/builds (see customBuilds.ts). A native app opens
// /?native=<id>, which shows only that app and makes Open sign in to the app
// instead.

// Matches isValidSlug
const NAME_RULE =
  "Use up to 40 lowercase letters, numbers and dashes, starting and ending with a letter or number."
const NATIVE_COOKIE = "luvaflare_native"
const MY_APPS_LINK = `<a href="/my-apps">My apps</a>`
// Where installScript shows the steps of creating or updating an install
const PROGRESS = `<section id="progress" class="card" hidden>
  <h2></h2>
  <ol class="steps"></ol>
  <div id="result" hidden>
    <p class="hint"></p>
    <div class="buttons"></div>
  </div>
</section>`
const GITHUB_ICON = `<svg viewBox="0 0 16 16" width="22" height="22" fill="currentColor" aria-hidden="true"><path d="M8 0c4.42 0 8 3.58 8 8a8.013 8.013 0 0 1-5.45 7.59c-.4.08-.55-.17-.55-.38 0-.27.01-1.13.01-2.2 0-.75-.25-1.23-.54-1.48 1.78-.2 3.65-.88 3.65-3.95 0-.88-.31-1.59-.82-2.15.08-.2.36-1.02-.08-2.12 0 0-.67-.22-2.2.82-.64-.18-1.32-.27-2-.27-.68 0-1.36.09-2 .27-1.53-1.03-2.2-.82-2.2-.82-.44 1.1-.16 1.92-.08 2.12-.51.56-.82 1.28-.82 2.15 0 3.06 1.86 3.75 3.64 3.95-.23.2-.44.55-.51 1.07-.46.21-1.61.55-2.33-.66-.15-.24-.6-.83-1.23-.82-.67.01-.27.38.01.53.34.19.73.9.82 1.13.16.45.68 1.31 2.69.94 0 .67.01 1.3.01 1.49 0 .21-.15.45-.55.38A7.995 7.995 0 0 1 0 8c0-4.42 3.58-8 8-8Z"/></svg>`
// Shifted up and right so it looks centered next to the other icons, since
// the apple body is heavy at the bottom left and the leaf is light
const APPLE_ICON = `<svg viewBox="-0.4 0.8 16 16" width="22" height="22" fill="currentColor" aria-hidden="true"><path d="M11.182.008C11.148-.03 9.923.023 8.857 1.18c-1.066 1.156-.902 2.482-.878 2.516s1.52.087 2.475-1.258.762-2.391.728-2.43m3.314 11.733c-.048-.096-2.325-1.234-2.113-3.422s1.675-2.789 1.698-2.854-.597-.79-1.254-1.157a3.7 3.7 0 0 0-1.563-.434c-.108-.003-.483-.095-1.254.116-.508.139-1.653.589-1.968.607-.316.018-1.256-.522-2.267-.665-.647-.125-1.333.131-1.824.328-.49.196-1.422.754-2.074 2.237-.652 1.482-.311 3.83-.067 4.56s.625 1.924 1.273 2.796c.576.984 1.34 1.667 1.659 1.899s1.219.386 1.843.067c.502-.308 1.408-.485 1.766-.472.357.013 1.061.154 1.782.539.571.197 1.111.115 1.652-.105.541-.221 1.324-1.059 2.238-2.758q.52-1.185.473-1.282"/></svg>`
const GOOGLE_PLAY_ICON = `<svg viewBox="0 0 16 16" width="22" height="22" fill="currentColor" aria-hidden="true"><path d="M14.222 9.374c1.037-.61 1.037-2.137 0-2.748L11.528 5.04 8.32 8l3.207 2.96zm-3.595 2.116L7.583 8.68 1.03 14.73c.201 1.029 1.36 1.61 2.303 1.055zM1 13.396V2.603L6.846 8zM1.03 1.27l6.553 6.05 3.044-2.81L3.333.215C2.39-.341 1.231.24 1.03 1.27"/></svg>`

type Install = {
  app: App
  accountId: string
  accountName: string
  slug: string
  url: string | null
  version: string | null
  // Features of optional resources the install doesn't have yet
  missingFeatures: string[]
  isCustom: boolean
}

type Account = { id: string; name: string }

type SignedIn = {
  session: Session
  accounts: Account[]
  installs: Install[]
  latestVersions: Record<string, string>
}

export async function handleInstancePages(
  request: Request,
  env: Env,
): Promise<Response | null> {
  const url = new URL(request.url)
  const [, first, second, ...rest] = url.pathname.replace(/\/$/, "").split("/")
  const pageApp = second === undefined ? findApp(first) : undefined
  const installApp = first === "install" && !rest.length ? findApp(second) : undefined
  if (
    !["/", "/my-apps", "/dashboard", "/api/installs", "/api/builds/missing", "/api/builds/file"].includes(
      url.pathname,
    ) &&
    !pageApp &&
    !installApp
  ) {
    return null
  }

  // The old address of My apps
  if (url.pathname === "/dashboard") {
    return new Response(null, { status: 301, headers: { location: `/my-apps${url.search}` } })
  }

  // Remember native mode through the Cloudflare sign-in
  const native = url.searchParams.get("native")
  if (native !== null) {
    const appId = findApp(native)?.nativeRedirect ? native : ""
    return new Response(null, {
      status: 302,
      headers: {
        location: appId ? `/install/${appId}` : "/",
        "set-cookie": `${NATIVE_COOKIE}=${appId}; Path=/; HttpOnly; Secure; SameSite=Lax`,
      },
    })
  }
  const nativeApp = findApp(getCookie(request, NATIVE_COOKIE) ?? "")
  const shownApps = nativeApp?.nativeRedirect ? [nativeApp] : apps

  const session = await getSession(request, env)
  // From the BUNDLES bucket (see README.md)
  const readBundleFile = async (key: string) => {
    const object = await env.BUNDLES.get(key)
    if (!object) {
      throw new Error(`No ${key} in the bundles bucket. Publish it with scripts/bundle.ts.`)
    }
    return object
  }
  const getLatestVersion = async (app: App) =>
    ((await (await readBundleFile(`${app.id}/latest.json`)).json()) as { version: string }).version

  if (url.pathname.startsWith("/api/builds/")) {
    if (!session) {
      return Response.json({ error: "Signed out" }, { status: 401 })
    }
    const app = findApp(url.searchParams.get("appId") ?? "")!
    return handleBuildUpload(request, env, session, app, url.searchParams.get("accountId") ?? "")
  }

  if (url.pathname === "/api/installs") {
    if (!session) {
      return Response.json({ error: "Signed out" }, { status: 401 })
    }
    const { appId, accountId, name, isUninstall, customVersion } = (await request.json()) as {
      appId: string
      accountId: string
      name: string
      isUninstall?: boolean
      // A custom build uploaded through /api/builds
      customVersion?: string
    }
    const app = findApp(appId)!
    // The page signs in again for the app's scopes
    if (getMissingScopes(app, session.scopes).length) {
      return Response.json({ error: "Missing permissions" }, { status: 403 })
    }
    const slug = name.trim().toLowerCase()
    if (!isValidSlug(slug)) {
      return Response.json({ error: NAME_RULE }, { status: 400 })
    }
    if (customVersion !== undefined && !isValidVersion(customVersion)) {
      return Response.json({ error: "Unexpected build version" }, { status: 400 })
    }
    // Custom builds live in the account's own folder, in the same layout
    const prefix = customVersion ? getCustomPrefix(accountId, app) : app.id
    let bundle: Bundle | null = null
    if (!isUninstall) {
      const version = customVersion ?? (await getLatestVersion(app))
      const manifest = await env.BUNDLES.get(`${prefix}/${version}/manifest.json`)
      if (!manifest && customVersion) {
        return Response.json(
          { error: "This build is no longer on Luvaflare. Upload it again." },
          { status: 400 },
        )
      }
      bundle = (await (manifest ?? (await readBundleFile(`${prefix}/${version}/manifest.json`))).json()) as Bundle
    }
    const custom =
      bundle && customVersion ? { problem: await checkCustomBuild(env, app, accountId, bundle) } : undefined
    const nativeRedirect = app === nativeApp ? app.nativeRedirect : undefined

    const { readable, writable } = new TransformStream()
    const writer = writable.getWriter()
    const encoder = new TextEncoder()
    const send = (event: object) =>
      writer.write(encoder.encode(`${JSON.stringify(event)}\n`))
    const onStep = (step: object) => send({ type: "step", ...step })
    void (async () => {
      if (!bundle) {
        const isDone = await uninstall({ app, token: session.token, accountId, slug, onStep })
        track(request, isDone ? "app_uninstalled" : "app_uninstall_failed", { app: app.id }, accountId)
        await send({ type: "done", isDone })
        await writer.close()
        return
      }
      const { url: installUrl, isUpdate } = await provision({
        app,
        token: session.token,
        accountId,
        slug,
        bundle,
        custom,
        // Assets are shared across versions
        readBundleFile: (path) =>
          readBundleFile(
            path.startsWith("assets/") ? `${prefix}/${path}` : `${prefix}/${bundle!.version}/${path}`,
          ).then((object) => object.blob()),
        onStep,
      })
      track(
        request,
        isUpdate
          ? installUrl ? "app_updated" : "app_update_failed"
          : installUrl ? "app_installed" : "app_install_failed",
        { app: app.id, version: bundle.version, custom: Boolean(customVersion) },
        accountId,
      )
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

  if (pageApp) {
    return appPage(pageApp)
  }
  if (url.pathname === "/") {
    return landingPage(shownApps)
  }
  if (installApp && !session) {
    return installPage(installApp)
  }
  if (!session) {
    const query = new URLSearchParams({ next: url.pathname + url.search })
    return new Response(null, { status: 302, headers: { location: `/connect?${query}` } })
  }

  const accounts = await createApi(session.token)<Account[]>("GET", "/accounts")
  if (installApp) {
    return createPage(installApp, session, accounts, url.searchParams.get("name") ?? "")
  }
  const [installs, versions] = await Promise.all([
    Promise.all(accounts.map((account) => listInstalls(shownApps, session.token, account))),
    Promise.all(
      shownApps.map(async (app) => [
        app.id,
        await getLatestVersion(app),
      ]),
    ),
  ])
  return myAppsPage(
    shownApps,
    { session, accounts, installs: installs.flat(), latestVersions: Object.fromEntries(versions) },
    nativeApp,
  )
}

// Shows off the apps, each linking to its page to install it from
function landingPage(shownApps: App[]) {
  const cards = shownApps
    .map(
      // The name's link covers the card, with the icon links on top of it
      (app) => `<div class="app-card" style="--app: ${escape(app.color)}">
        <div class="body">
          <div class="head">
            <img class="app-icon" src="/${app.id}${app.favicon.path}" alt="">
            <h3><a class="cover" href="/${app.id}">${escape(app.name)}</a></h3>
            <div class="links">${cardLinks(app)}</div>
          </div>
          <p>${escape(app.description)}</p>
          <ul class="chips">${app.features.map((feature) => `<li>${escape(feature.title)}</li>`).join("")}</ul>
          <span class="more">Install ${escape(app.name)}</span>
        </div>
        <div class="peek"><img src="/${app.id}${app.screenshot.path}" alt="${escape(app.screenshot.alt)}" loading="lazy"></div>
      </div>`,
    )
    .join("")
  const tiles = (items: [string, string][], numbered = false) =>
    items
      .map(
        ([title, text], index) =>
          `<div class="tile">${numbered ? `<div class="num">${index + 1}</div>` : ""}<h3>${title}</h3><p>${text}</p></div>`,
      )
      .join("")

  return page(
    "Luvaflare",
    `<section class="hero">
      <span class="eyebrow">Free, open source and set up in a minute</span>
      <h1 class="display">Your team's apps, <span class="gradient-text">on your own Cloudflare account.</span></h1>
      <p class="lead">Pick an app, sign in with Cloudflare and it's ready. Your data stays with you, and only the people you add can sign in.</p>
    </section>
    <section id="apps" class="showcase">${cards}</section>
    <section class="teaser">
      <div>
        <p class="section-title">More to come</p>
        <h2>Next up: a shared inbox for customer support</h2>
        <p>Answer customer email together as a team, in the spirit of Help Scout. Free, open source and on your own Cloudflare account, like the rest.</p>
      </div>
      <span class="badge">Coming soon</span>
    </section>
    <section class="section">
      <h2>Ready in a minute</h2>
      <p class="lead">No servers to run and no config files to write.</p>
      <div class="grid-3">${tiles(
        [
          ["Pick an app", "See what it does and which Cloudflare services it uses."],
          ["Sign in with Cloudflare", "Or create a free account. Luvaflare sets up what the app needs on your account for you."],
          ["All done!", "Start using it right away, and add your team by email."],
        ],
        true,
      )}</div>
    </section>
    <section class="section">
      <h2>Yours, all the way</h2>
      <p class="lead">Luvaflare only sets things up. Everything runs and is stored with you.</p>
      <div class="grid-4">${tiles([
        ["Free to use", "Luvaflare and the apps cost nothing. You only pay Cloudflare for what your apps use."],
        ["Your data stays yours", "Messages, repos and files live in your Cloudflare account. Luvaflare stores nothing."],
        ["Only your team gets in", "Cloudflare Access lets the people you add sign in with their email, and nobody else."],
        ["Open source", "Every app's code is on GitHub. Fork it, change whatever you like and deploy your own version."],
      ])}</div>
    </section>
    <section class="section">
      <h2>Why Luvaflare</h2>
      <p class="lead">The software your team works in should belong to your team.</p>
      <div class="why">
        <div>
          <h3>Renting software has had its day</h3>
          <p>Per-seat SaaS costs more with every person who joins, keeps your conversations and code on someone else's servers and can change its terms whenever it likes. Running your own used to mean servers, updates and being on call, so most teams kept paying.</p>
        </div>
        <div>
          <h3>AI makes software personal</h3>
          <p>With AI, making an app work the way your team does takes an afternoon instead of a dev team. That only works when you have the code and run it yourself. Waiting for a vendor to ship the feature you need no longer makes sense.</p>
        </div>
        <div>
          <h3>Cloudflare makes running it easy</h3>
          <p>Apps only run when someone uses them, so small teams often stay within the free tier. Sign-in, storage and databases are built in, and there are no servers to patch or keep up.</p>
        </div>
        <div>
          <h3>You don't depend on Luvaflare</h3>
          <p>Luvaflare only installs and updates the apps. If it went away tomorrow, your apps would keep running on your account, and you could deploy new versions from their source yourself.</p>
        </div>
      </div>
    </section>`,
    {
      wide: true,
      nav: MY_APPS_LINK,
      colors: [shownApps[0].color, shownApps.at(-1)!.color],
    },
  )
}

// GitHub, and the stores when the app has a native app
function cardLinks(app: App) {
  const link = (href: string, label: string, icon: string) =>
    `<a href="${escape(href)}" aria-label="${escape(label)}" title="${escape(label)}">${icon}</a>`
  return [
    app.storeUrls && link(app.storeUrls.appStore, `${app.name} on the App Store`, APPLE_ICON),
    app.storeUrls && link(app.storeUrls.googlePlay, `${app.name} on Google Play`, GOOGLE_PLAY_ICON),
    link(app.sourceUrl, `${app.name} on GitHub`, GITHUB_ICON),
  ]
    .filter(Boolean)
    .join("")
}

// What the app does, with Install going to its install page
function appPage(app: App) {
  const hero = `<section class="app-hero">
      <div>
        <img class="app-icon" src="/${app.id}${app.favicon.path}" alt="">
        <p class="app-name">${escape(app.name)}</p>
        <h1 class="display">${escape(app.tagline)}</h1>
        <p class="lead">${escape(app.description)} Free and open source, and only the people you add can sign in.</p>
        <div class="buttons">
          <a class="btn btn-primary btn-lg" href="/install/${app.id}">Install ${escape(app.name)}</a>
          <a class="btn btn-lg" href="${escape(app.sourceUrl)}">${GITHUB_ICON}Source on GitHub</a>
        </div>${
          app.storeUrls
            ? `<div class="buttons">
              <a class="btn" href="${escape(app.storeUrls.appStore)}">${APPLE_ICON}App Store</a>
              <a class="btn" href="${escape(app.storeUrls.googlePlay)}">${GOOGLE_PLAY_ICON}Google Play</a>
            </div>`
            : ""
        }
      </div>
      <div class="shot"><img src="/${app.id}${app.screenshot.path}" alt="${escape(app.screenshot.alt)}"></div>
    </section>`
  const features = `<section class="section">
      <h2>What you get</h2>
      <div class="features">${app.features
        .map(
          (feature) =>
            `<div class="tile"><div><h3>${escape(feature.title)}</h3><p>${escape(feature.description)}</p></div></div>`,
        )
        .join("")}</div>
    </section>`
  const runsOn = `<section class="section">
      <h2>What it uses on Cloudflare</h2>
      <p class="lead">Luvaflare creates these in your account. It's free: you only pay Cloudflare for what they use.</p>
      <div class="grid-3">${getServices(app)
        .map(
          ([name, purpose]) =>
            `<div class="tile"><h3>${name}</h3><p>${escape(purpose)}</p></div>`,
        )
        .join("")}</div>
    </section>`
  const openSource = `<section class="section">
      <h2>Open source, yours to change</h2>
      <p class="lead">${escape(app.name)}'s code is on GitHub. Fork it, change whatever you like and deploy your own version to your Cloudflare account.</p>
      <div class="buttons"><a class="btn btn-lg" href="${escape(app.sourceUrl)}">${GITHUB_ICON}${escape(app.name)} on GitHub</a></div>
    </section>`

  return page(
    app.name,
    `${hero}${features}${runsOn}${openSource}`,
    {
      wide: true,
      description: `${app.name}: ${app.description}`,
      nav: `<a href="/">All apps</a>${MY_APPS_LINK}`,
      colors: [app.color, app.color],
      favicon: { path: `/${app.id}${app.favicon.path}`, type: app.favicon.type },
    },
  )
}

// The step before Cloudflare's consent page: what's installed where, and
// that Cloudflare asks to approve it
function installPage(app: App) {
  return page(
    `Install ${app.name}`,
    `<section class="install-step card">
      <img class="app-icon" src="/${app.id}${app.favicon.path}" alt="">
      <h1>Install ${escape(app.name)}</h1>
      <p class="hint">${escape(app.description)}</p>
      <p class="perms-title">Luvaflare creates in your Cloudflare account</p>
      <ul class="steps perms">${getServices(app)
        .map(
          ([name, purpose]) =>
            `<li><span>✓</span><div><div>${name}</div><small>${escape(purpose)}</small></div></li>`,
        )
        .join("")}</ul>
      <div class="buttons"><a class="btn btn-primary btn-lg" href="/connect?app=${app.id}">Continue with Cloudflare</a></div>
      <p class="hint">Cloudflare asks you to approve this. Free: you only pay Cloudflare for what ${escape(app.name)} uses. Already installed? <a href="/my-apps">Open My apps</a>.</p>
      <p class="hint">No Cloudflare account? <a href="https://dash.cloudflare.com/sign-up">Create one for free</a>, then come back here. New accounts are asked for a payment method to turn on ${app.resources.some((resource) => resource.type === "r2" && !resource.optional) ? "R2 and Zero Trust" : "Zero Trust"}, even though their free tiers cost nothing.</p>
    </section>`,
    {
      wide: true,
      description: `Install ${app.name}: ${app.description}`,
      nav: `<a href="/${app.id}">About ${escape(app.name)}</a>`,
      colors: [app.color, app.color],
      favicon: { path: `/${app.id}${app.favicon.path}`, type: app.favicon.type },
    },
  )
}

// The Cloudflare services an install uses, with what each is for
function getServices(app: App) {
  const names = { r2: "R2", d1: "D1", artifacts: "Artifacts" }
  return [
    ["Workers", `Runs ${app.name}'s server and web app.`],
    ...(app.durableObjectsPurpose ? [["Durable Objects", app.durableObjectsPurpose]] : []),
    ...app.resources.map((resource) => [
      names[resource.type],
      resource.optional
        ? `${resource.purpose} Optional: without it, ${resource.optional.feature} are off.`
        : resource.purpose,
    ]),
    ["Access", `Only the people you add can sign in to ${app.name}, with a code sent to their email.`],
  ]
}

// Every install of the shown apps, and the apps to install
function myAppsPage(shownApps: App[], signedIn: SignedIn, nativeApp: App | undefined) {
  const { installs } = signedIn
  const appRows = shownApps
    .map(
      (app) => `<li>
        <img class="app-icon" src="/${app.id}${app.favicon.path}" alt="">
        <div class="info">
          <strong>${escape(app.name)}</strong>
          <small>${escape(app.description)}</small>
        </div>
        <div class="actions"><a class="btn btn-sm" href="/install/${app.id}">Install</a></div>
      </li>`,
    )
    .join("")

  return page(
    "My apps",
    `<div id="main">
      ${
        installs.length
          ? `<h2>Installs</h2>
            <ul class="card list">${installs.map((install) => installRow(install, signedIn, nativeApp)).join("")}</ul>`
          : ""
      }
      <h2>Apps</h2>
      <ul class="card list">${appRows}</ul>
    </div>
    ${PROGRESS}
    <dialog id="uninstall" class="card" aria-labelledby="uninstall-title">
      <form method="dialog">
        <h2 id="uninstall-title">Uninstall <span data-name></span>?</h2>
        <p class="hint">It's deleted from your Cloudflare account with all its data. This can't be undone. Members and your other apps stay.</p>
        <label for="uninstall-name">Type <strong data-name></strong> to confirm</label>
        <input id="uninstall-name" autocomplete="off" autocapitalize="none" spellcheck="false">
        <div class="buttons">
          <button type="submit" value="cancel" class="btn">Cancel</button>
          <button type="submit" value="ok" class="btn btn-danger" disabled>Uninstall</button>
        </div>
      </form>
    </dialog>
    <script>${installScript(signedIn.session.scopes)}</script>`,
    { nav: `<a href="/">All apps</a><a href="/members">Members</a>` },
  )
}

// The form to create an install of the app. Without the app's permissions,
// creating signs in for them first, then comes back and starts.
function createPage(app: App, session: Session, accounts: Account[], name: string) {
  const { noun } = app
  const accountField =
    accounts.length > 1
      ? `<label for="accountId">Cloudflare account</label>
        <select id="accountId" name="accountId">${accounts
          .map((account) => `<option value="${account.id}">${escape(account.name)}</option>`)
          .join("")}</select>`
      : `<input type="hidden" name="accountId" value="${accounts[0].id}">`
  const isCovered = getMissingScopes(app, session.scopes).length === 0

  return page(
    `Install ${app.name}`,
    `<div id="main">
      <form data-install data-create data-title="Creating {name}" class="card">
        <h2>Create ${noun.article} ${escape(app.name)} ${noun.singular}</h2>
        <p class="hint">${escape(app.description)}</p>
        <input type="hidden" name="appId" value="${app.id}">
        ${accountField}
        <label for="name">Name</label>
        <input id="name" name="name" required autofocus placeholder="acme" maxlength="40" pattern="[a-z0-9]([a-z0-9\\-]*[a-z0-9])?" title="${NAME_RULE}" value="${escape(name)}" autocapitalize="none" autocomplete="off" spellcheck="false">
        <p class="hint">Lowercase letters, numbers and dashes. Used in the web address and in the resource names in Cloudflare.</p>
        <details class="custom-build">
          <summary>Install a custom build</summary>
          <label for="build">Build file</label>
          <input id="build" type="file" name="build" accept=".gz,.tgz,application/gzip">
          <p class="hint">A fork of ${escape(app.name)}, built with <code>bun run bundle --out ${app.id}.tar.gz ${app.id}</code> in Luvaflare's repo. Leave it empty for the official ${escape(app.name)}.</p>
        </details>
        <button type="submit" class="btn btn-primary">${isCovered ? `Create ${noun.singular}` : "Continue with Cloudflare"}</button>
      </form>
    </div>
    ${PROGRESS}
    <script>${installScript(session.scopes)}</script>`,
    {
      description: `Install ${app.name}: ${app.description}`,
      nav: `<a href="/${app.id}">About ${escape(app.name)}</a>${MY_APPS_LINK}`,
      colors: [app.color, app.color],
      favicon: { path: `/${app.id}${app.favicon.path}`, type: app.favicon.type },
    },
  )
}

// When the sign-in doesn't cover the app, Update signs in for it first and
// then starts (see installScript)
function installRow(install: Install, signedIn: SignedIn, nativeApp: App | undefined) {
  const { app, slug } = install
  const latestVersion = signedIn.latestVersions[app.id]
  // Custom builds only change when a new one is uploaded
  const hasUpdate = !install.isCustom && install.version !== latestVersion
  const canUpdate = getMissingScopes(app, signedIn.session.scopes).length === 0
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
  // Updating also tries to create the missing resources again
  const setUpLabel = install.missingFeatures.length
    ? `Set up ${install.missingFeatures.join(" and ")}`
    : null
  const officialFields = `<input type="hidden" name="appId" value="${app.id}">
    <input type="hidden" name="accountId" value="${install.accountId}">
    <input type="hidden" name="name" value="${escape(slug)}">`
  // Checking, repairing and setting up keep running the same custom build
  const fields = install.isCustom
    ? `${officialFields}<input type="hidden" name="customVersion" value="${escape(install.version ?? "")}">`
    : officialFields
  let update = ""
  if (install.isCustom) {
    update = `<form data-install data-title="Updating ${escape(slug)}">
        ${officialFields}
        <input type="file" name="build" accept=".gz,.tgz,application/gzip" hidden>
        <button type="button" class="btn btn-sm btn-ghost" data-pick-build>Upload new build</button>
      </form>`
  }
  if (hasUpdate || setUpLabel) {
    update += `<form data-install data-title="Updating ${escape(slug)}">
        ${fields}
        <button type="submit" class="btn btn-sm btn-ghost"${
          canUpdate ? "" : ` title="Cloudflare asks you to approve ${escape(app.name)}'s permissions first"`
        }>${hasUpdate ? "Update" : escape(setUpLabel!)}</button>
      </form>`
  }
  return `<li>
    <img class="app-icon" src="/${app.id}${app.favicon.path}" alt="">
    <div class="info">
      <strong>${escape(slug)}</strong>${
        hasUpdate
          ? ` <span class="badge" title="${escape(`${formatVersion(install.version ?? "unknown")} → ${formatVersion(latestVersion)}`)}">Update available</span>`
          : ""
      }${
        install.isCustom
          ? ` <span class="badge" title="${escape(formatVersion(install.version ?? "unknown"))}">Custom build</span>`
          : ""
      }${install.missingFeatures
        .map(
          (feature) =>
            ` <span class="badge">${escape(capitalize(feature))} off</span>`,
        )
        .join("")}
      <small>${details}</small>
    </div>
    <div class="actions">
      ${update}
      ${
        install.url
          ? `<a class="btn btn-sm" href="${escape(openHref(install.url, nativeRedirect))}">${nativeRedirect ? "Open in the app" : "Open"}</a>`
          : ""
      }
      <details class="menu">
        <summary class="btn btn-sm btn-ghost" aria-label="More for ${escape(slug)}" title="More">⋯</summary>
        <div class="menu-items card">
          <form data-install data-title="Checking ${escape(slug)}">
            ${fields}
            <button type="submit" class="btn btn-sm btn-ghost" title="Runs every install step again, which checks each one and fixes what's missing">Check and repair</button>
          </form>${
            install.isCustom
              ? `<form data-install data-title="Switching ${escape(slug)} to the official build">
                  ${officialFields}
                  <button type="submit" class="btn btn-sm btn-ghost" title="Replaces the custom build with the latest official version">Switch to official build</button>
                </form>`
              : ""
          }
          <form data-uninstall data-title="Uninstalling ${escape(slug)}">
            ${fields}
            <button type="submit" class="btn btn-sm btn-ghost danger">Uninstall</button>
          </form>
        </div>
      </details>
    </div>
  </li>`
}

// The apps' workers in an account, from the shared KV's installs/ keys (see
// README.md). Workers without one, installed before it existed, are
// recognized by their <ID>_VERSION marker instead. Keys of deleted workers
// are skipped since only existing workers are listed.
async function listInstalls(
  shownApps: App[],
  token: string,
  account: Account,
): Promise<Install[]> {
  const api = createApi(token)
  const base = `/accounts/${account.id}/workers`
  const [scripts, subdomain, entries] = await Promise.all([
    api<{ id: string }[]>("GET", `${base}/scripts`).catch(() => []),
    api<{ subdomain: string }>("GET", `${base}/subdomain`)
      .then((result) => result.subdomain)
      .catch(() => null),
    listInstallEntries(api, account.id).catch(() => new Map<string, InstallEntry>()),
  ])

  const installs = await Promise.all(
    scripts.map(async (script) => {
      const app = shownApps.find((app) => script.id.startsWith(`${app.id}-`))
      if (!app) {
        return null
      }
      const entry = entries.get(script.id) ?? (await getEntryFromBindings(api, base, app, script.id))
      if (!entry) {
        return null
      }
      return {
        app,
        accountId: account.id,
        accountName: account.name,
        slug: script.id.slice(app.id.length + 1),
        url: subdomain ? `https://${script.id}.${subdomain}.workers.dev` : null,
        version: entry.version,
        missingFeatures: entry.missingFeatures,
        isCustom: "custom" in entry && entry.custom === true,
      }
    }),
  )
  return installs.filter((install) => install !== null)
}

// For workers without an installs/ key: an install has the <ID>_VERSION
// marker, and an optional resource is missing when its binding is
async function getEntryFromBindings(api: Api, base: string, app: App, scriptName: string) {
  const settings = await api<{ bindings: { name: string; text?: string }[] }>(
    "GET",
    `${base}/scripts/${scriptName}/settings`,
  ).catch(() => null)
  const marker = settings?.bindings.find((binding) => binding.name === getVersionBinding(app))
  if (!settings || !marker) {
    return null
  }
  const names = settings.bindings.map((binding) => binding.name)
  return {
    version: marker.text ?? null,
    missingFeatures: getMissingFeatures(
      app,
      app.resources.filter((resource) => names.includes(resource.binding)),
    ),
  }
}

// By worker name
async function listInstallEntries(api: Api, accountId: string) {
  const kvId = await findKv(api, accountId)
  if (!kvId) {
    return new Map<string, InstallEntry>()
  }
  const keys = await api<{ name: string; metadata?: InstallEntry }[]>(
    "GET",
    `/accounts/${accountId}/storage/kv/namespaces/${kvId}/keys?prefix=installs/`,
  )
  return new Map(
    keys.flatMap((key) => (key.metadata ? [[key.name.slice("installs/".length), key.metadata]] : [])),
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
function installScript(scopes: string[]) {
  const config = Object.fromEntries(
    apps.map((app) => [
      app.id,
      {
        name: app.name,
        steps: getProvisionSteps(app),
        uninstallSteps: getUninstallSteps(app),
        ready: `${capitalize(app.noun.singular)} ready`,
        // Whether the sign-in has the app's permissions
        isCovered: getMissingScopes(app, scopes).length === 0,
      },
    ]),
  )
  return `
const APPS = ${JSON.stringify(config).replace(/</g, "\\u003c")}
const BUNDLE_FORMAT_VERSION = ${BUNDLE_FORMAT_VERSION}
const main = document.getElementById("main")
const progress = document.getElementById("progress")
const list = progress.querySelector(".steps")
const result = document.getElementById("result")
let isRunning = false

window.addEventListener("beforeunload", (event) => {
  if (isRunning) event.preventDefault()
})
// Signs in for the app and comes back to start the install or update
function connect(form, data) {
  const next = form.dataset.create !== undefined
    ? "/install/" + data.appId + "?" + new URLSearchParams({ name: data.name, accountId: data.accountId, start: "1" })
    : "/my-apps?update=" + encodeURIComponent(updateKey(data))
  location.href = "/connect?app=" + data.appId + "&next=" + encodeURIComponent(next)
}

function updateKey(data) {
  return data.accountId + "/" + data.appId + "-" + data.name
}

for (const form of document.querySelectorAll("form[data-install]")) {
  form.addEventListener("submit", (event) => {
    event.preventDefault()
    install(form)
  })
}

// Upload new build: picking the file starts the update
for (const pick of document.querySelectorAll("[data-pick-build]")) {
  const form = pick.closest("form")
  const input = form.elements.build
  pick.onclick = () => input.click()
  input.onchange = () => { if (input.files.length) install(form) }
}

// Menus close when choosing an item, clicking elsewhere or pressing Escape
document.addEventListener("click", (event) => {
  for (const menu of document.querySelectorAll("details.menu[open]")) {
    if (!menu.contains(event.target) || event.target.closest("button")) menu.open = false
  }
})
document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") return
  for (const menu of document.querySelectorAll("details.menu[open]")) {
    menu.open = false
    menu.querySelector("summary").focus()
  }
})

// Uninstalling asks to type the name first
const dialog = document.getElementById("uninstall")
for (const form of document.querySelectorAll("form[data-uninstall]")) {
  form.addEventListener("submit", (event) => {
    event.preventDefault()
    const name = form.elements.name.value
    for (const element of dialog.querySelectorAll("[data-name]")) element.textContent = name
    const input = dialog.querySelector("input")
    const confirm = dialog.querySelector("[value=ok]")
    input.value = ""
    confirm.disabled = true
    input.oninput = () => { confirm.disabled = input.value.trim() !== name }
    dialog.returnValue = ""
    dialog.onclose = () => { if (dialog.returnValue === "ok") install(form) }
    dialog.showModal()
  })
}

// Back from signing in for an update. Only when the sign-in now covers the
// app, so declining the permissions doesn't send the user back again.
const pendingUpdate = new URLSearchParams(location.search).get("update")
if (pendingUpdate) {
  history.replaceState(null, "", location.pathname)
  // Not an upload form, which would run without its file
  const form = [...document.querySelectorAll("form[data-install]:not([data-create])")].find(
    (form) => !form.querySelector("[data-pick-build]") &&
      updateKey(Object.fromEntries(new FormData(form))) === pendingUpdate,
  )
  if (form && APPS[form.elements.appId.value].isCovered) install(form)
}

// Back from signing in to create an install, with the name and account
// filled in. Same check as for updates.
const createForm = document.querySelector("form[data-create]")
const params = new URLSearchParams(location.search)
if (createForm && params.has("start")) {
  history.replaceState(null, "", location.pathname + "?name=" + encodeURIComponent(params.get("name") ?? ""))
  if (params.has("accountId")) createForm.elements.accountId.value = params.get("accountId")
  if (APPS[createForm.elements.appId.value].isCovered && createForm.reportValidity()) install(createForm)
}

function setStep(item, status, detail, url) {
  item.className = status
  item.querySelector("span").textContent =
    status === "done" ? "✓" : status === "failed" ? "✕" : status === "skipped" ? "!" : ""
  const small = item.querySelector("small")
  small.textContent = detail || ""
  if (url) {
    const link = document.createElement("a")
    link.href = url
    link.target = "_blank"
    link.textContent = "Open the Cloudflare dashboard"
    small.append(" ", link)
  }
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
  const isUninstall = form.dataset.uninstall !== undefined
  const file = form.elements.build?.files[0]
  delete data.build
  if (form.elements.build) form.elements.build.value = ""
  const steps = [...(file ? ["Upload build"] : []), ...(isUninstall ? app.uninstallSteps : app.steps)]
  // Signing in again for an uninstall comes back without starting it, so it's
  // confirmed again
  // A picked file doesn't survive signing in, so uploads come back without
  // starting, to pick it again
  const signIn = () => {
    if (!isUninstall && !file) return connect(form, data)
    const next = file && form.dataset.create !== undefined
      ? "/install/" + data.appId + "?name=" + encodeURIComponent(data.name)
      : "/my-apps"
    location.href = "/connect?app=" + data.appId + "&next=" + encodeURIComponent(next)
  }
  if (!app.isCovered) return signIn()
  main.hidden = true
  progress.hidden = false
  result.hidden = true
  progress.scrollIntoView({ block: "nearest" })
  progress.querySelector("h2").textContent =
    form.dataset.title.replace("{name}", data.name.trim().toLowerCase()) + "…"
  list.replaceChildren(
    ...steps.map((label) => {
      const item = document.createElement("li")
      item.innerHTML = "<span></span><div><div></div><small></small></div>"
      item.querySelector("div div").textContent = label
      setStep(item, "pending")
      return item
    }),
  )

  isRunning = true
  let done = null
  let error = null
  try {
    if (file) {
      const item = list.children[0]
      setStep(item, "running")
      data.customVersion = await uploadBuild(file, data, (detail) => { item.querySelector("small").textContent = detail })
      setStep(item, "done", "Custom build " + data.customVersion)
    }
    const response = await fetch("/api/installs", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...data, isUninstall }),
    })
    // The sign-in expired
    if (response.status === 401 || response.status === 403) {
      isRunning = false
      return signIn()
    }
    if (!response.ok) {
      throw new BuildError((await response.json().catch(() => null))?.error ?? "Something went wrong.")
    }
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
          setStep(list.children[steps.indexOf(event.label)], event.status, event.detail, event.url)
        } else {
          done = event
        }
      }
    }
  } catch (caught) {
    console.error(caught)
    error = caught instanceof BuildError ? caught.message : null
    if (file && list.children[0].className === "running") {
      setStep(list.children[0], "failed", error ?? "Something went wrong. Try again.")
    }
  }
  isRunning = false

  // Steps that never finished, e.g. when the connection dropped
  for (const item of list.querySelectorAll(".running")) {
    setStep(item, "failed", "Something went wrong. Try again, every step can be rerun.")
  }
  const isReady = Boolean(done && (isUninstall ? done.isDone : done.url))
  progress.querySelector("h2").textContent = !isReady
    ? "Something went wrong"
    : isUninstall ? data.name + " uninstalled" : app.ready
  result.querySelector(".hint").textContent = !isReady
    ? error ?? "Fix the failed step if it says how, then try again. Every step can be rerun."
    : isUninstall
      ? "It's deleted with all its data. Members and your other apps stay."
      : "Add your team on the Members page. They sign in with a code sent to their email."
  const back = button("Back to My apps", isReady && isUninstall ? "btn btn-primary" : "btn")
  back.href = "/my-apps"
  if (isReady && isUninstall) {
    result.querySelector(".buttons").replaceChildren(back)
  } else if (isReady) {
    const open = button(done.label, "btn btn-primary")
    open.href = done.url
    const members = button("Add members", "btn")
    members.href = "/members?account=" + encodeURIComponent(data.accountId)
    result.querySelector(".buttons").replaceChildren(open, members, back)
  } else {
    result
      .querySelector(".buttons")
      .replaceChildren(
        // A custom build needs its file again
        ...(file ? [] : [button("Try again", "btn btn-primary", () => install(form))]),
        back,
      )
  }
  result.hidden = false
}

// A failure with a message for the user
class BuildError extends Error {}

// Unpacks a custom build (a .tar.gz from scripts/bundle.ts --out), checks it
// and uploads the files the hub doesn't have yet, manifest.json last.
// Returns the build's version.
async function uploadBuild(file, data, onProgress) {
  const files = await readTarGz(file).catch(() => {
    throw new BuildError("Couldn't read " + file.name + ". Pick the .tar.gz file from Luvaflare's bundle script.")
  })
  const manifestFile = files.get("manifest.json")
  if (!manifestFile) {
    throw new BuildError(file.name + " has no manifest.json. Pick the .tar.gz file from Luvaflare's bundle script.")
  }
  const manifest = JSON.parse(new TextDecoder().decode(manifestFile))
  if (manifest.app !== data.appId) {
    throw new BuildError("This is a build of " + (manifest.app || "another app") + ", not " + APPS[data.appId].name + ".")
  }
  if (manifest.formatVersion !== BUNDLE_FORMAT_VERSION) {
    throw new BuildError("This build was made with another version of Luvaflare's bundle script. Build it again with the current one.")
  }
  const absent = [
    ...manifest.modules.map((module) => "modules/" + module.name),
    ...manifest.assets.map((asset) => "assets/" + asset.hash),
  ].find((path) => !files.has(path))
  if (absent) throw new BuildError(file.name + " is incomplete (" + absent + " is missing). Build it again.")

  const query = "appId=" + encodeURIComponent(data.appId) + "&accountId=" + encodeURIComponent(data.accountId)
  onProgress("Checking which files are new")
  const { missing } = await request("/api/builds/missing?" + query, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ hashes: manifest.assets.map((asset) => asset.hash) }),
  }).then((response) => response.json())
  const extensions = new Map(manifest.assets.map((asset) => {
    const name = asset.path.split("/").pop()
    const dot = name.lastIndexOf(".")
    return [asset.hash, dot > 0 ? name.slice(dot + 1) : ""]
  }))
  // [path in the file, path on the hub, extra query]
  const uploads = [
    ...missing.map((hash) => ["assets/" + hash, "assets/" + hash, "&ext=" + encodeURIComponent(extensions.get(hash))]),
    ...manifest.modules.map((module) => ["modules/" + module.name, manifest.version + "/modules/" + module.name, ""]),
  ]
  const total = uploads.length + 1
  let uploaded = 0
  const put = async ([from, to, extra]) => {
    await request("/api/builds/file?" + query + "&path=" + encodeURIComponent(to) + extra, {
      method: "PUT",
      body: files.get(from),
    })
    uploaded++
    onProgress("Uploaded " + uploaded + " of " + total + " files")
  }
  await Promise.all(Array.from({ length: 6 }, async () => {
    for (let next = uploads.shift(); next; next = uploads.shift()) await put(next)
  }))
  await put(["manifest.json", manifest.version + "/manifest.json", ""])
  return manifest.version
}

async function request(url, options) {
  const response = await fetch(url, options)
  if (response.status === 401) throw new BuildError("Your sign-in expired. Reload the page and try again.")
  if (!response.ok) {
    throw new BuildError((await response.json().catch(() => null))?.error ?? "Uploading the build failed. Try again.")
  }
  return response
}

// A ustar archive: a 512 byte header per file (name, size in octal, type),
// then its content padded to 512 bytes
async function readTarGz(file) {
  const stream = file.stream().pipeThrough(new DecompressionStream("gzip"))
  const buffer = new Uint8Array(await new Response(stream).arrayBuffer())
  const decoder = new TextDecoder()
  const field = (start, length) => {
    const value = decoder.decode(buffer.subarray(start, start + length))
    const end = value.indexOf(String.fromCharCode(0))
    return end === -1 ? value : value.slice(0, end)
  }
  const files = new Map()
  for (let offset = 0; offset + 512 <= buffer.length;) {
    const name = field(offset, 100)
    if (!name) break
    const size = parseInt(field(offset + 124, 12).trim() || "0", 8)
    const type = field(offset + 156, 1)
    const prefix = field(offset + 345, 155)
    let path = prefix ? prefix + "/" + name : name
    if (path.startsWith("./")) path = path.slice(2)
    if (type === "0" || type === "") files.set(path, buffer.slice(offset + 512, offset + 512 + size))
    offset += 512 + Math.ceil(size / 512) * 512
  }
  return files
}
`
}
