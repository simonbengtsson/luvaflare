# Luvaflare

The hub for the Luva apps people run on their own Cloudflare accounts ([Luvachat](../luvachat), [Luvagit](../luvagit)). One stateless worker that, per app (picked by hostname, see `src/apps.ts`), signs in with Cloudflare OAuth, lists, creates and updates installs (`/workspaces`, `/instances`), relays APNs pushes (`POST /push/apns`, Luvachat only) and serves `public/<id>`. The token lives in an encrypted cookie, nothing is stored.

## Adding an app

Add it to `src/apps.ts`, a builder to `scripts/bundle.ts`, static files to `public/<id>`, its hostname to `routes` in `wrangler.jsonc`.
