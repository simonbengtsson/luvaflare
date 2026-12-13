import { createApi } from "./cloudflareApi"
import type { Env } from "./env"
import { getSession } from "./oauth"
import { escape, page } from "./page"
import { getMembers, getMembersPolicy, saveMembers } from "./provision"

// Who can sign in to the installs in a Cloudflare account: a reusable Access
// policy listing emails and email domains, shared by every install's Access
// app (see setUpAccess in provision.ts), so adding someone once lets them into
// every app. They sign in with a code sent to their email. /members?account=<id>
// lists the people added and those who signed in through a domain, from
// Access's users, and installed apps link there.

type AccessUser = { email: string; last_successful_login?: string; access_seat?: boolean }

export async function handleMembers(request: Request, env: Env) {
  const url = new URL(request.url)
  const session = await getSession(request, env)
  if (!session) {
    const query = new URLSearchParams({ next: url.pathname + url.search })
    return new Response(null, { status: 302, headers: { location: `/connect?${query}` } })
  }
  const api = createApi(session.token)

  if (request.method === "POST") {
    const form = await request.formData()
    const accountId = String(form.get("account"))
    const value = String(form.get("member")).trim().toLowerCase()
    const member = form.get("kind") === "domain" ? `@${value.replace(/^@/, "")}` : value
    const policy = await getMembersPolicy(api, accountId)
    const members = getMembers(policy).filter((existing) => existing !== member)
    await saveMembers(
      api,
      accountId,
      policy,
      form.get("action") === "add" ? [...members, member] : members,
    )
    return new Response(null, {
      status: 303,
      headers: { location: `/members?account=${encodeURIComponent(accountId)}` },
    })
  }

  const [accounts, user] = await Promise.all([
    api<{ id: string; name: string }[]>("GET", "/accounts"),
    api<{ email: string }>("GET", "/user"),
  ])
  const account =
    accounts.find((account) => account.id === url.searchParams.get("account")) ?? accounts[0]
  const [members, accessUsers] = await Promise.all([
    getMembersPolicy(api, account.id).then(getMembers),
    // Only for showing who signed in, so the page works without it
    api<AccessUser[]>("GET", `/accounts/${account.id}/access/users?per_page=100`).catch(
      (error) => {
        console.error("Listing Access users failed", error)
        return []
      },
    ),
  ])
  const emails = members.filter((member) => !member.startsWith("@"))
  const domains = members.filter((member) => member.startsWith("@"))
  const usersByEmail = new Map(accessUsers.map((accessUser) => [accessUser.email.toLowerCase(), accessUser]))
  // Access users cover every Access app in the account, so only those let in
  // by a domain and not added by email
  const domainUsers = accessUsers
    .filter((accessUser) => {
      const email = accessUser.email.toLowerCase()
      return !emails.includes(email) && domains.some((domain) => email.endsWith(domain))
    })
    .sort((a, b) => (b.last_successful_login ?? "").localeCompare(a.last_successful_login ?? ""))
  const seats = accessUsers.filter((accessUser) => accessUser.access_seat).length

  const hidden = (name: string, value: string) =>
    `<input type="hidden" name="${name}" value="${escape(value)}">`
  const signedIn = (accessUser: AccessUser | undefined) =>
    accessUser?.last_successful_login
      ? `Signed in ${new Date(accessUser.last_successful_login).toLocaleDateString("en", { day: "numeric", month: "short", year: "numeric" })}`
      : "Hasn't signed in yet"
  // Without Remove for yourself and the last rule, so nobody locks
  // themselves out (and a policy needs a rule)
  const removeButton = (member: string) =>
    member === user.email.toLowerCase() || members.length === 1
      ? ""
      : `<form method="post" class="actions">
          ${hidden("account", account.id)}${hidden("action", "remove")}${hidden("member", member)}
          <button type="submit" class="btn btn-sm btn-ghost">Remove</button>
        </form>`
  const row = (email: string, status: string, actions: string) => `<li>
      <div class="info"><strong>${escape(email)}</strong><small>${escape(status)}</small></div>
      ${actions}
    </li>`

  const people = [
    ...emails.map((email) =>
      row(
        email,
        [email === user.email.toLowerCase() && "You", signedIn(usersByEmail.get(email))]
          .filter(Boolean)
          .join(" · "),
        removeButton(email),
      ),
    ),
    ...domainUsers.map((accessUser) =>
      row(
        accessUser.email,
        `Through @${accessUser.email.split("@")[1]} · ${signedIn(accessUser)}`,
        "",
      ),
    ),
  ]
  const domainRows = domains.map(
    (domain) => `<li>
      <div class="info"><strong>${escape(domain)}</strong><small>Everyone with an ${escape(domain)} email</small></div>
      ${removeButton(domain)}
    </li>`,
  )

  const accountField =
    accounts.length > 1
      ? `<form method="get">
          <label for="account">Cloudflare account</label>
          <select id="account" name="account" onchange="this.form.submit()">${accounts
            .map(
              (option) =>
                `<option value="${escape(option.id)}"${option === account ? " selected" : ""}>${escape(option.name)}</option>`,
            )
            .join("")}</select>
        </form>`
      : ""
  const inputAttributes = `required autocomplete="off" autocapitalize="none" spellcheck="false"`

  return page(
    "Members",
    `<div id="main">
      ${accountField}
      <p class="hint">Members sign in to every Luva app in ${escape(account.name)} with a code sent to their email.${
        seats ? ` ${seats} Zero Trust seats are in use (the free plan includes 50).` : ""
      }</p>

      <h2 style="margin-top: 32px">People</h2>
      <ul class="card list" style="margin-top: 12px">${
        people.join("") ||
        `<li><p class="hint">Nobody yet. Installing or updating an app adds you and the members of this Cloudflare account.</p></li>`
      }</ul>
      <form method="post" class="card">
        <h2>Add a person</h2>
        ${hidden("account", account.id)}${hidden("action", "add")}${hidden("kind", "email")}
        <label for="email">Email</label>
        <input id="email" name="member" type="email" placeholder="anna@example.com" ${inputAttributes}>
        <p class="hint">Then send them the app's address. Nobody gets an email from Luvaflare.</p>
        <button type="submit" class="btn btn-primary">Add person</button>
      </form>

      <h2 style="margin-top: 40px">Company domain</h2>
      <p class="hint">Let everyone with an email at your company's domain sign in, without adding them one by one.</p>
      ${domainRows.length ? `<ul class="card list" style="margin-top: 12px">${domainRows.join("")}</ul>` : ""}
      <form method="post" class="card" style="margin-top: 12px">
        ${hidden("account", account.id)}${hidden("action", "add")}${hidden("kind", "domain")}
        <label for="domain" style="margin-top: 0">Domain</label>
        <input id="domain" name="member" placeholder="example.com" pattern="\\s*@?[^@\\s]+\\.[^@\\s]+\\s*" title="A domain, such as example.com" ${inputAttributes}>
        <p class="hint">Only your company's own domain: gmail.com would let in everyone with a Gmail address.</p>
        <button type="submit" class="btn btn-primary">Allow domain</button>
      </form>
    </div>`,
    { nav: `<a href="/my-apps">My apps</a>` },
  )
}
