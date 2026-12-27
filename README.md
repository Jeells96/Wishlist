# 🎁 Wishlist

A simple collaborative gift-wishlist web app. People add their own wishlists;
everyone else can claim gifts, split costs, and leave notes — all hidden from
the list's owner.

## How it works

- **No passwords.** The first time someone opens the app on a device, it asks
  for their name and remembers it (in the browser). Their name is used to
  identify them everywhere.
- **My Wishlist** — add items with a link, description, and price. Each item
  can be marked on sale (with an optional sale price and optional deadline
  that auto-expires), given a priority (1 = top; entering a new number bumps
  the others down), and annotated with notes.
- **Other lists** — pick a person and collaborate: mark an item as bought
  (naming whoever bought it, app user or not), offer to split the cost (with an
  optional amount), undo either, and chat with other collaborators via per-item
  notes. **The list owner never sees any of this** (it lives in separate
  `collab` / `collabItems` collections the UI hides from owners). Lists you
  manage for someone else are the exception: you can see their coordination,
  since the person they're for isn't using the app.

## App & notifications

Wishlist only runs as an installed home-screen app with notifications on.
Opening it in a normal browser tab shows step-by-step install instructions for
that exact phone/browser (iPhone Safari/Chrome/Firefox/Edge, in-app browsers,
Android Chrome/Samsung/Firefox/Edge, desktop). Opening someone's list follows
it automatically; mute anyone from the list page or the 🔔 page.

Live at **https://wishlist.jarens-contests.workers.dev** (the old GitHub Pages
address redirects there).

## Files

| Path | Purpose |
|------|---------|
| `public/index.html` | App shell |
| `public/app.js` | App logic (Firebase Firestore) |
| `public/pwa.js` | Install guide, notification setup, push subscription |
| `public/sw.js` | Service worker: shows notifications, offline fallback |
| `public/styles.css` | Styling |
| `public/icons/` | App icons |
| `worker/src/index.js` | Cloudflare Worker: serves the site, per-invite manifest, notification API |
| `worker/src/webpush.js` | Web Push (VAPID signing + payload encryption) |
| `scripts/build-assets.mjs` | Bundles `public/` into the Worker before deploy |
| `wrangler.toml` | Worker config (KV namespace, public VAPID key) |
| `index.html` (root) | GitHub Pages redirect to the Worker |
| `firestore.rules` | Firestore rules — paste into the Firebase console |

## Deploying

```bash
npm install
npx wrangler deploy
```

The private VAPID key is a Worker secret (`npx wrangler secret put
VAPID_PRIVATE_JWK`) and is never committed. Notification subscriptions and
follows live in Workers KV; wishlist data stays in Firestore.

## Data model (Firestore)

- `profiles/{id}` → `{ name, ownerDevice, selfDevice, managed }`
- `items/{itemId}` → `{ profileId, link, description, price, priority,
  onSale, salePrice, saleDeadline, notes }`
- `collabItems/{id}` → collaborator ideas *(owner-hidden)*
- `collab/{itemId}` → `{ bought, boughtBy, splitters[], notes[] }` *(owner-hidden)*

## A note on "security"

There is no authentication, by design — identity is just a name stored on the
device. The rule that owners can't see collaboration data is enforced in the UI
(owners are never shown the `collab` data for their own items). Anyone with
developer tools could read the raw database, so don't treat it as truly secret.
