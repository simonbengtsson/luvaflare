import type { App, Resource } from "./apps"

// The OAuth scopes Luvaflare asks for. Installing an app asks for that app's
// resources' scopes, and My apps alone only for what listing installs
// needs, so nobody grants more than the apps they install need.

// What provisioning needs (from `cf iam oauth-scopes list`)
const BASE_SCOPES = [
  "account-settings.read",
  "user-details.read",
  // "Workers: Admin" in the dashboard. Editor can't create new Workers
  "workers-scripts.admin",
  "access.write",
  "access-acct.write",
  // The account's shared KV namespace (see README.md)
  "workers-kv-storage.write",
  "offline_access",
]
const RESOURCE_SCOPES: Record<Resource["type"], string> = {
  r2: "workers-r2.write",
  d1: "d1.write",
  artifacts: "artifacts.write",
}

export function getScopes(app?: App) {
  const resourceScopes = app?.resources.map((resource) => RESOURCE_SCOPES[resource.type]) ?? []
  return [...new Set([...BASE_SCOPES, ...resourceScopes])]
}

export function getMissingScopes(app: App, grantedScopes: string[]) {
  return getScopes(app).filter((scope) => !grantedScopes.includes(scope))
}
