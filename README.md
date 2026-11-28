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

## Files

| File | Purpose |
|------|---------|
| `index.html` | Markup / app shell |
| `styles.css` | Styling |
| `app.js` | All app logic (Firebase Firestore) |
| `firestore.rules` | Security rules — **paste these into the Firebase console** |
| `firebase.json` | Firebase Hosting + Firestore config |

## Deploying

It's a static site + Firestore. Any static host works, or use Firebase Hosting:

```bash
npm install -g firebase-tools
firebase login
firebase use work-edfd5
firebase deploy
```

Or just open `index.html` through a local server (ES-module imports need
`http://`, not `file://`):

```bash
npx serve .
```

## Data model (Firestore)

- `users/{deviceId}` → `{ name }`
- `items/{itemId}` → `{ ownerId, ownerName, link, description, price, priority,
  onSale, salePrice, saleDeadline, notes }`
- `collab/{itemId}` → `{ bought, boughtBy, splitters[], notes[] }` *(owner-hidden)*

## A note on "security"

There is no authentication, by design — identity is just a name stored on the
device. The rule that owners can't see collaboration data is enforced in the UI
(owners are never shown the `collab` data for their own items). Anyone with
developer tools could read the raw database, so don't treat it as truly secret.
