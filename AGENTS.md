# Luvaflare

The hub worker for the Luva apps (Luvachat, Luvagit) that people install on their own Cloudflare accounts. See README.md for how it works and the contract with installed workers.

## Guide

- Verify changes with `bun run check`. `bun run dev` serves the hub at http://localhost:8787 with Vite (needs `bun run bundle --local` first, which publishes the apps to the local bundles bucket). The worker is configured in `cloudflare.config.ts`
- Don't normalize input unnecessarily, such as ids with trim (only normalize user entered text)
- Avoid too many error checks. Prefer shorter code and don't rethrow exceptions for exceptional cases: errors are logged and shown as a generic message. Throw `ProvisionError` only for failures the user can fix
- Escape everything put into HTML with `escape` from `src/page.ts`
- Keep comments short and about why
