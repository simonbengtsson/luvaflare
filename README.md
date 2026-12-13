# Luvaflare

The hub for the Luva apps people run on their own Cloudflare accounts ([Luvachat](../luvachat), [Luvagit](../luvagit)). One stateless worker on https://luvaflare.flown.io: each app has a page (`/<id>`) and an install page (`/install/<id>`) that signs in with Cloudflare OAuth for only the permissions that app needs, and `/my-apps` lists, updates and uninstalls installs of every app. It also relays APNs pushes (`POST /<id>/push/apns`, Luvachat only) and serves `public/`. The token lives in an encrypted cookie, nothing is stored.

## Adding an app

Add it to `src/apps.ts`, a builder to `scripts/bundle.ts` and its favicon and screenshot to `public/<id>`. New resource types also need their scope allowed on the OAuth client. Mark a resource `optional` when the app runs without its binding: if creating it fails (e.g. R2 isn't turned on), the install goes ahead without it and My apps offers to set it up later.

## Members

Who can sign in is a reusable Access policy per Cloudflare account, "Luvaflare members", that every install's Access app uses. It lists emails and email domains, people sign in with a code sent to their email, and `/members?account=<id>` edits it. The first install seeds it with the account's members, and whoever installs or updates is added.

## The member directory

Apps can't read the Access policy, so every install in an account gets the same KV namespace, `luvaflare-directory`, bound as `LUVAFLARE_DIRECTORY`. It's how the apps know the account's people, including those who only used another app. Changes take up to a minute to show everywhere.

- `access`, written by the hub whenever the members change and on every install or update: `{ "emails": ["anna@acme.com"], "domains": ["acme.com"], "updatedAt": "<ISO date>" }`. Emails and domains are lowercase. This is who can sign in.
- `seen/<email>/<app id>-<slug>`, written by the apps when someone signs in (e.g. `seen/anna@acme.com/luvachat-acme`): an empty value with metadata `{ "lastSeen": "<ISO date>", "name": "Anna" }` (name optional). One key per person and install, so apps never overwrite each other, and `list({ prefix: "seen/" })` returns everyone with their metadata in one call. Write at most once a day per person, or when the name changes, since the KV free tier allows 1,000 writes a day.

- `installs/<app id>-<slug>`, written by the hub on every install and update (e.g. `installs/luvagit-acme`): an empty value with metadata `{ "app": "luvagit", "slug": "acme", "url": "https://…workers.dev", "version": "<bundle version>", "missingFeatures": ["attachments"], "updatedAt": "<ISO date>" }`. Lets apps link to the account's other apps, and My apps lists installs from it. A deleted worker's key stays behind, so My apps only shows keys whose worker exists, and only a worker's `<ID>_VERSION` binding counts as proof that the hub may overwrite it.

People removed from the members keep their `seen/` keys, so only show those who still match `access` (their email, or their email's domain).

