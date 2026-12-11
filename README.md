# Luvaflare

The hub for the Luva apps people run on their own Cloudflare accounts ([Luvachat](../luvachat), [Luvagit](../luvagit)). One stateless worker on https://luvaflare.flown.io: sign in once with Cloudflare OAuth, then list, create and update installs of every app (`/`). It also relays APNs pushes (`POST /<id>/push/apns`, Luvachat only) and serves `public/`. The token lives in an encrypted cookie, nothing is stored.

## Adding an app

Add it to `src/apps.ts`, a builder to `scripts/bundle.ts` and its favicon to `public/<id>`. New resource types also need their scope allowed on the OAuth client.
