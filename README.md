# Luvaflare

The hub for the Luva apps people run on their own Cloudflare accounts ([Luvachat](../luvachat), [Luvagit](../luvagit)). One stateless worker on https://luvaflare.flown.io: each app has a page (`/<id>`) and an install page (`/install/<id>`) that signs in with Cloudflare OAuth for only the permissions that app needs, and `/my-apps` lists, updates and uninstalls installs of every app. It also relays APNs pushes (`POST /<id>/push/apns`, Luvachat only) and serves `public/`. The token lives in an encrypted cookie. The only things stored are the app releases and custom builds (below), never anything from the installs.

## Adding an app

Add it to `src/apps.ts`, a builder to `scripts/bundle.ts` and its favicon and screenshot to `public/<id>`. New resource types also need their scope allowed on the OAuth client. Mark a resource `optional` when the app runs without its binding: if creating it fails (e.g. R2 isn't turned on), the install goes ahead without it and My apps offers to set it up later.

## Releasing an app

`bun run bundle <id>` builds the app from `../<id>` and publishes it to the hub's R2 bucket `luvaflare-bundles`, with the cf CLI's login, so a release needs no hub deploy (`bun run bundle --local <id>` publishes to the bucket `bun run dev` uses). My apps shows the update right away. The bucket holds, per app:

- `<id>/latest.json`: `{ "version": "<version>" }`, written last, so the hub never sees a half-uploaded release. Rolling back is writing an older version here.
- `<id>/<version>/manifest.json`: which app it's for (`app`), the layout's version (`formatVersion`), the worker settings, migrations and the lists of modules and assets (the `Bundle` type in `src/provision.ts`).
- `<id>/<version>/modules/<name>`: the worker's modules.
- `<id>/assets/<hash>`: the static files, base64 as Cloudflare's upload API wants them. Shared across versions, so a release only uploads new ones.

Hub changes, and app changes that need a change in `src/apps.ts` (e.g. a new resource), still need `bun run deploy`. Later, releases could come from GitHub Releases, with a workflow publishing the same layout.

## Custom builds

Forks keep using the hub for members, updates and everything else by uploading their own build instead of the official one. `bun run bundle --out luvachat.tar.gz luvachat` (with `LUVACHAT_DIR` pointing at the fork) writes the same files as a release into one archive. "Install a custom build" on the install page, or "Upload new build" on My apps, unpacks it in the browser, checks it and uploads it file by file to `custom/<account id>/<id>/` in the bundles bucket, in the release layout (`<version>/manifest.json`, `<version>/modules/<name>`, `assets/<hash>`). Only new assets are uploaded, and the hub checks each asset against its hash and only accepts uploads into accounts the user can access (`src/customBuilds.ts`).

The install then runs from there and is marked `custom: true` in its `installs/` key, so My apps never offers the official update over it. Check and repair and setting up missing features reuse the uploaded build, and "Switch to official build" goes back to releases.

Every install and update first runs "Check build": a custom build must be for this app and have the current `formatVersion`, with all its files uploaded, and any build has to keep the install's Durable Object classes and include its deployed migration tag, so installing it can't lose the install's data.

Custom builds aren't needed after installing, so the bucket has a lifecycle rule that deletes `custom/` after 30 days. Check and repair on an older custom install then asks to upload the build again.

## Members

Who can sign in is a reusable Access policy per Cloudflare account, "Luvaflare members", that every install's Access app uses. It lists emails and email domains, people sign in with a code sent to their email, and `/members?account=<id>` edits it. The first install seeds it with the account's members, and whoever installs or updates is added.

## Shared app data

Every install in an account gets the same KV namespace, `luvaflare-kv`, bound as `LUVAFLARE_KV`, for data the hub and the apps share. Apps can't read the Access policy, so it's how they know the account's people, including those who only used another app. Changes take up to a minute to show everywhere.

- `access`, written by the hub whenever the members change and on every install or update: `{ "emails": ["anna@acme.com"], "domains": ["acme.com"], "updatedAt": "<ISO date>" }`. Emails and domains are lowercase. This is who can sign in.
- `seen/<email>/<app id>-<slug>`, written by the apps when someone signs in (e.g. `seen/anna@acme.com/luvachat-acme`): an empty value with metadata `{ "lastSeen": "<ISO date>", "name": "Anna" }` (name optional). One key per person and install, so apps never overwrite each other, and `list({ prefix: "seen/" })` returns everyone with their metadata in one call. Write at most once a day per person, or when the name changes, since the KV free tier allows 1,000 writes a day.

- `installs/<app id>-<slug>`, written by the hub on every install and update (e.g. `installs/luvagit-acme`): an empty value with metadata `{ "app": "luvagit", "slug": "acme", "url": "https://…workers.dev", "version": "<bundle version>", "missingFeatures": ["attachments"], "updatedAt": "<ISO date>", "lastUsedAt": "<ISO date>" }`. `lastUsedAt` is optional and written by the app itself (keeping the other fields) when it loads, at most once a day, so an update drops it until the next load. Lets apps link to the account's other apps, and My apps lists installs from it. A deleted worker's key stays behind, so My apps only shows keys whose worker exists, and only a worker's `<ID>_VERSION` binding counts as proof that the hub may overwrite it.

People removed from the members keep their `seen/` keys, so only show those who still match `access` (their email, or their email's domain).

