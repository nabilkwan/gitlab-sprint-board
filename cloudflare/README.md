# Sprint Board on Cloudflare

A Worker (`src/index.js`) handles sign-in and pages. Each person's board is its own Durable Object (`src/world.js`), which syncs with GitLab on its own timer while the board is open. The board rules and screens come from the folder above.

- **Sign-in:** GitLab OAuth with PKCE, `read_api` only (`src/oauth.js`).
- **Encryption:** everything saved about a visit is locked with AES-256-GCM. The key needs both the browser's session secret and the server's `MASTER_KEY` (`src/crypto.js`). Tokens are in plain form only in memory, while the board is open.
- **Wipe:** everything is deleted 24 hours after sign-in. Signing out also cancels the access in GitLab; after the 24-hour wipe it can only do so if the board was open at the time.

## Run it on your machine

1. In GitLab, open Preferences → Applications and add one: redirect URI `http://localhost:4892/oauth/callback`, **Confidential** ticked, scope `read_api` only.
2. Create `.dev.vars` (git-ignored):
   ```
   MASTER_KEY='<at least 32 random characters>'
   OAUTH_APPS='[{"url":"https://gitlab.example.com","clientId":"<application id>","clientSecret":"<secret>"}]'
   ```
3. `npm install`, then `npm run dev`, and open http://localhost:4892.

`npm test` runs it in Cloudflare's runtime against a fake GitLab.
