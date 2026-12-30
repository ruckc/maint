# Maint

One place to track the upkeep of everything you own: homes and what is inside them, vehicles, yard equipment, tools.

- **Spaces** hold things and the people who share them (owner, editor, viewer). Things nest to any depth: a building, its floors, their rooms, the equipment in each. Any thing can also be shared on its own, which covers everything inside it. (In the database a space is the `households` table.)
- **Research agent** (Gemini with Google Search grounding) finds the maintenance schedule for a thing's exact make, model and year and
  proposes jobs with sources. Nothing is scheduled until you accept it.
- **Schedules** repeat on a calendar (an RFC 5545 `DTSTART` + `RRULE`), by usage (every 5,000 mi, every 50 h), or both, whichever
  comes first.
- **Ruck Tasks**: each active schedule keeps exactly one open task in the assignee's [Ruck Tasks](https://tasks.ruck.io) account.
  Completing the task there records the service here and creates the next task; logging the service here closes the task.
- **Metrics**: any measurable value per thing (odometer, hours, pressure, pH), charted over time, with optional out-of-range alerts.
- **Paper trail**: photos, receipts, invoices, manuals and warranty cards in R2. Gemini can read a receipt, invoice, data plate or
  gauge and prefill the form; you confirm before anything is saved.
- **Costs and warranties**: parts and labour per service, totals per thing and space, purchase details, warranty reminders, and a
  parts and consumables list.
- **PWA**: installable, with camera capture from the file picker. It needs a connection (there is an offline notice, no offline data).

## Stack

SvelteKit 3 and Svelte 5 with [`@ruckc/truss-ui`](https://truss.ruck.io) on Cloudflare Workers; D1 for relational data, R2 for files.

| Path                           | What                                                                                        |
| ------------------------------ | ------------------------------------------------------------------------------------------- |
| `cloudflare.config.ts`         | Worker name, domain, bindings and secrets                                                   |
| `src/lib/server/migrations.ts` | Schema. Migrations are append-only and apply themselves on the first request after a deploy |
| `src/lib/due.ts`               | When a schedule is next due (pure, unit-tested)                                             |
| `src/lib/server/sync.ts`       | Keeps schedules and Ruck Tasks in agreement                                                 |
| `src/lib/server/tasks.ts`      | OAuth (CIMD, PKCE, public client) and MCP client for Ruck Tasks                             |
| `src/lib/server/gemini.ts`     | Research and document reading; all model output is validated before use                     |
| `scheduler/`                   | Companion Worker whose Durable Object alarm triggers the sync                               |
| `e2e/`                         | Browser test of the main flows against mock Ruck Tasks and Gemini servers                   |

## Develop

```sh
npm install
cp .dev.vars.example .dev.vars   # set SESSION_SECRET at least
npm run dev
```

Local D1 and R2 are simulated. Sign in at `/auth/dev/you@example.com` (dev server only; the route
does not exist in a build).

```sh
npm run lint && npm run check && npm test   # static checks and unit tests
npm run test:e2e                            # browser flows with mocked Ruck Tasks and Gemini
```

## Configure

Secrets on the `maint` Worker:

| Secret              | Purpose                                                                                                                                                                                                                  |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `OIDC_PRIVATE_KEY`  | ES256 private key (JWK) that signs Maint's client assertion to auth.ruck.io. The deploy workflow creates it when missing (`scripts/keygen.mjs`) and reuses it otherwise; the public half is served at `/oauth/jwks.json` |
| `VAPID_PRIVATE_KEY` | ES256 private key (JWK) that identifies Maint to browser push services. Created by the deploy workflow in the same way                                                                                                   |
| `GEMINI_API_KEY`    | Gemini API key for research and document reading. The deploy workflow copies it from the GitHub `production` environment secret of the same name when that is set                                                        |
| `SESSION_SECRET`    | 32+ random characters; derives the key that encrypts Ruck Tasks tokens at rest. Changing it disconnects everyone from Ruck Tasks                                                                                         |
| `SYNC_SECRET`       | Shared with the scheduler Worker, which must have the same value                                                                                                                                                         |

Sign-in is OpenID Connect against [auth.ruck.io](https://auth.ruck.io) (`OIDC_ISSUER`), where Maint is the confidential client
`external/maint` (`OIDC_CLIENT_ID`). It authenticates with `private_key_jwt`: auth.ruck.io stores only the public key, so there is
no shared client secret. Redirect URI `https://maint.ruck.io/auth/callback`, post-logout redirect `https://maint.ruck.io/`.
People are matched by the provider's `sub`; an existing account is carried over by its verified email.

`GEMINI_MODEL` and `GEMINI_BASE_URL` in `cloudflare.config.ts` choose the model and let calls go through a gateway.

Ruck Tasks needs no registration: Maint's OAuth client ID is the URL of its client metadata document,
`https://maint.ruck.io/oauth/client.json`.

## Deploy

Pushing to `main` runs `.github/workflows/ci.yml`: checks, tests, then `cf deploy` for the app and `wrangler deploy` for the
scheduler, when the repository secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` exist.

The sync schedule is the RFC 5545 rule in `SYNC_RRULE` (`scheduler/wrangler.jsonc`), every 30 minutes by default. The scheduler
re-arms its own alarm from that rule; the deploy step requests its URL once to arm it the first time.
