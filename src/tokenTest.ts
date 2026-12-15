import type { Env } from "./env"
import { getSession } from "./oauth"

// TEMPORARY, localhost only: tests whether the OAuth token can create an
// account-owned API token for a self-hosted manager. Sign in first with
// /connect?scope=…+account-api-tokens.write, then open:
// - /debug/token-test?account=<id> creates a token, tries it and deletes it.
//   &groups=Name,Name picks the permission groups, &keep=1 keeps the token
//   and shows its value
// - /debug/token-test?account=<id>&value=<token> only tries a kept token,
//   e.g. after revoking the OAuth grant
const API = "https://api.cloudflare.com/client/v4"
const DEFAULT_GROUPS = [
  "Workers Scripts Write",
  "Access: Apps and Policies Write",
  "Workers KV Storage Write",
]

export async function handleTokenTest(request: Request, env: Env) {
  const url = new URL(request.url)
  if (url.hostname !== "localhost") {
    return new Response("Not Found", { status: 404 })
  }
  const steps: Record<string, unknown>[] = []
  // Logs every response instead of throwing, since failures are the results
  const call = async (token: string, step: string, method: string, path: string, body?: unknown) => {
    const response = await fetch(`${API}${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    })
    const json = (await response.json().catch(() => null)) as any
    steps.push({ step, status: response.status, errors: json?.errors, result: json?.result })
    return response.ok ? json?.result : null
  }
  const tryToken = async (token: string, accountId: string) => {
    await call(token, "verify", "GET", `/accounts/${accountId}/tokens/verify`)
    await call(token, "list workers", "GET", `/accounts/${accountId}/workers/scripts`)
    await call(token, "list access apps", "GET", `/accounts/${accountId}/access/apps`)
    await call(token, "list kv namespaces", "GET", `/accounts/${accountId}/storage/kv/namespaces`)
    await call(token, "list d1 databases", "GET", `/accounts/${accountId}/d1/database`)
  }
  const done = () => new Response(JSON.stringify(steps, null, 2), {
    headers: { "content-type": "application/json" },
  })

  const accountId = url.searchParams.get("account")
  const value = url.searchParams.get("value")
  if (accountId && value) {
    await tryToken(value, accountId)
    return done()
  }

  const session = await getSession(request, env)
  if (!session || !accountId) {
    return Response.json({ error: "Sign in with /connect and pass ?account=<id>" }, { status: 400 })
  }
  steps.push({ step: "session scopes", result: session.scopes })

  const groupNames = url.searchParams.get("groups")?.split(",") ?? DEFAULT_GROUPS
  const allGroups = (await call(session.token, "permission groups", "GET", `/accounts/${accountId}/tokens/permission_groups`)) as
    | { id: string; name: string; scopes: string[] }[]
    | null
  // Keeps the log short
  steps[steps.length - 1].result = allGroups?.length
  // Some names exist for both zones and accounts, and the token is for the account
  const groups =
    allGroups?.filter(
      (group) => groupNames.includes(group.name) && group.scopes.includes("com.cloudflare.api.account"),
    ) ?? []
  steps.push({ step: "chosen groups", result: groups, missing: groupNames.filter((name) => !groups.some((group) => group.name === name)) })

  const created = (await call(session.token, "create token", "POST", `/accounts/${accountId}/tokens`, {
    name: "Luvaflare token test",
    policies: [{
      effect: "allow",
      resources: { [`com.cloudflare.api.account.${accountId}`]: "*" },
      permission_groups: groups.map((group) => ({ id: group.id })),
    }],
  })) as { id: string; value: string } | null
  if (!created) {
    return done()
  }
  // Don't put the secret in the log unless asked to keep the token
  const keep = url.searchParams.has("keep")
  steps[steps.length - 1].result = { ...created, value: keep ? created.value : "(hidden)" }

  await tryToken(created.value, accountId)
  if (!keep) {
    await call(session.token, "delete token", "DELETE", `/accounts/${accountId}/tokens/${created.id}`)
  }
  return done()
}
