# Luvaflare

The hub for the Luva apps people run on their own Cloudflare accounts ([Luvachat](../luvachat), [Luvagit](../luvagit)). One stateless worker on https://luvaflare.flown.io: each app has a page (`/<id>`) and an install page (`/install/<id>`) that signs in with Cloudflare OAuth for only the permissions that app needs, and `/my-apps` lists and updates installs of every app. It also relays APNs pushes (`POST /<id>/push/apns`, Luvachat only) and serves `public/`. The token lives in an encrypted cookie, nothing is stored.

## Adding an app

Add it to `src/apps.ts`, a builder to `scripts/bundle.ts` and its favicon and screenshot to `public/<id>`. New resource types also need their scope allowed on the OAuth client.
