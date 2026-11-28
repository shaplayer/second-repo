# BigStocks: self-hosted, anonymous Umami analytics

Status: implementation plan only. No analytics, database or production configuration has been changed.

Prepared November 23, 2026. Read with [the approved migration plan](MIGRATION_PLAN.md) and
[the owner runbook](RUNBOOK.md). Owner-selected scope: **public pageviews and broader engagement
events**, retained for **90 days**.

## 1. Outcome and boundaries

Measure which public pages people use, which features they engage with, and where email sign-up
requests originate, without identifying people or linking analytics to accounts.

- Self-host Umami on the existing DigitalOcean Droplet, separately from BigStocks.
- Reuse the **existing Supabase PostgreSQL database**, with a private `umami` schema and dedicated
  database credentials. Do not create another database, Supabase project or PostgreSQL service.
- Keep BigStocks working normally when analytics is blocked, unavailable or disabled.
- Keep the dashboard private. Do not publish session views or provide sponsor access to raw data.
- Do not add a BigStocks analytics dashboard, email tracking pixels, session recordings, heatmaps,
  error capture, advertising identifiers or cross-device tracking.
- Do not change email consent, authentication, health checks, prices or the ingestion worker.

**Meaning of anonymous:** no names, email addresses, account IDs, persistent visitor IDs or account
joins. Umami still processes the network IP address and user-agent to derive short-lived
pseudonymous session identifiers and approximate location. This is privacy-preserving analytics,
not a guarantee of legal anonymization. Infrastructure sees IP addresses even if analytics tables
do not store them. Lawyer review is a launch gate, not a claim that cookieless always means
consent-free.

## 2. Repository findings that shape the implementation

| Existing behavior | Consequence |
| --- | --- |
| [Root layout](../app/layout.tsx) has no analytics script. | Add one isolated client-side integration; do not install Umami or Prisma in the BigStocks package. |
| [CSP](../next.config.mjs) allows same-origin connections only. | Explicitly allow the analytics origin for scripts and collection; preserve all other restrictions. |
| [PM2 configuration](../ecosystem.config.cjs) currently runs `bigstocks-new` on loopback port 3169. [Nginx template](../deploy/nginx-bigstocks.conf) still points to 3001. | Confirm the owner's actual deployed upstream before rollout. Do not rewrite BigStocks ports as part of this work. |
| [Database access](../lib/db/connect.ts) uses `pg` and connection-specific TLS configuration. | New BigStocks-owned database scripts use `connectionConfig()`; upstream Umami needs its own verified TLS configuration. |
| [Migration runner](../lib/db/migrate.ts) records app migrations in `supabase_migrations`. | Keep Umami's vendor migration history isolated from BigStocks' migration history. |
| [Server-only access migration](../supabase/migrations/20261113110000_server_only_access.sql) removes public client-role table access. | Give neither `anon` nor `authenticated` access to analytics tables, including after upgrades. |
| [Backup script](../scripts/backup.sh) explicitly selects existing schemas. | A new schema will **not** automatically enter the existing app dump. Add and test analytics backup/restore coverage. |
| [Sign-up form](../components/signup/SignupForm.tsx) redirects after the server accepts a request. | Count success after `res.ok` and `data.ok`, before redirect, without awaiting analytics. This is not a confirmed subscription. |
| [Privacy page](../app/privacy/page.tsx) is a lawyer-owned draft, with analytics placeholders. | Prepare proposed analytics wording separately; do not silently rewrite the legal template. |

The workspace also contains unrelated local changes. Preserve them. The initial snapshot's
analytics/web-vitals directories contain no implementation found during this review; inspect again
before adding anything if another change has landed.

## 3. Architecture and release choice

```text
Visitor browser
  | public pages + client-side navigation
  v
BigStocks analytics component
  | permission check + route/event allowlist + payload sanitization
  | HTTPS; no application credentials in collection requests
  v
analytics.bigstocks.com
  | Nginx: TLS, narrow public collection surface, sanitized proxy headers
  v
Separate Umami service, managed by PM2
  | loopback-only listener, e.g. 127.0.0.1:3100 after checking availability
  | dedicated credentials, encrypted and certificate-verified connection
  v
Existing Supabase database
  + public/auth/...: existing BigStocks data, unchanged
  + umami: Umami-owned tables, indexes and _prisma_migrations
```

Use the official Umami source in the `vendor/umami` Git submodule, as chosen by the owner on
November 28, 2026, instead of the originally planned separate server directory. Pin a release tag
and commit, use its lockfile/package-manager requirements, and build it separately from BigStocks.
This follows the PM2 hosting model without introducing Docker as a requirement. Never build upstream
source against production from an agent/development session: upstream's normal build can apply
database migrations.

The latest published release returned by GitHub during this review was **v3.5.0**. Use it as the
rehearsal baseline, not a floating `master` or `latest`. Recheck maintained releases and advisories
when implementing; if selecting another release, repeat the schema, TLS, payload and retention
checks below. Live documentation already describes some features newer than this release.

Create one website entry for the canonical public domain, expected to be `bigstocks.com`. Confirm
that against deployment settings. Redirect aliases do not require separate website IDs.

### Database isolation is a blocking prerequisite

1. Add a new timestamped SQL file under [Supabase migrations](../supabase/migrations/) to provision
   the private schema, non-login owner role and required grants/default privileges. Never edit an
   old migration. Set login passwords through an owner-only provisioning step, not committed SQL.
2. Use a migration login that can assume the analytics owner role, and a distinct runtime login
   with only required schema usage and table/sequence DML. Neither is a superuser, database owner,
   `BYPASSRLS` role or Supabase service-role credential. Deny schema creation to runtime.
3. Use explicit `schema=umami` in Umami connection URLs and an analytics-only role search path,
   with no fallback to `public`. Configure UTC for these roles/processes, not a global database
   timezone change. Both migration and runtime URLs must target the **same existing database**.
4. Prove with the pinned release that Prisma migrations, runtime ORM operations, raw reporting SQL,
   default administrator creation and `_prisma_migrations` all use `umami`. Verify schema selection
   on direct/session-pooled connections and after reconnects. Do not assume a URL parameter alone
   covers every raw query.
5. Revoke schema/object privileges from `PUBLIC`, `anon` and `authenticated` in the analytics schema,
   including default privileges for the role that actually creates vendor objects. Do not expose
   this schema through Supabase's Data API, GraphQL or Realtime.
6. Prove the runtime role cannot read/write BigStocks accounts, subscriptions, login tokens or any
   other app data. PostgreSQL privileges inherited through `PUBLIC` count too. If inherited rights
   break isolation, design the smallest owner-approved correction without breaking existing roles.
7. Leave BigStocks' `DATABASE_URL` unchanged. The application must never use analytics credentials.

Run this rehearsal on a local throwaway database containing the BigStocks schema plus the actual
Umami schema, not two unrelated test databases. Capture a before/after schema diff outside `umami`.
Any unexpected app-schema DDL/DML, privilege failure, or required broad runtime grant blocks launch.
Do not silently fall back to `public` or create a second database to bypass this requirement.

**Migration ownership:** repository migrations own provisioning/permissions; pinned upstream Prisma
migrations own vendor tables inside `umami`. Record this explicit third-party boundary in the
runbook. Do not hand-copy or modify vendor migrations. Run them as an owner-authorized maintenance
step, with backup and local rehearsal; disable automatic migrations in the runtime service using
the release-verified `SKIP_DB_MIGRATION=1` behavior.

## 4. Anonymous collection contract

### Page and event data

- Allow public content routes only: `/`, `/news`, `/picks`, `/advertise`, `/health-check`, legal
  information pages, and validated `/stock/[ticker]`, `/filing/[accession]`, `/release/[id]` paths.
- Track `/search` as a generic route only. Never collect the search text, matching stock lists,
  result text or query-derived page titles.
- Exclude `/admin/**`, `/api/**`, `/auth/**`, `/sign-in`, `/confirm`, `/unsubscribe`, `/settings`,
  `/my-stocks`, and unknown routes, including their legacy aliases before redirects.
- Strip **all** query strings and fragments: tokens, email, search terms, UTM values and click IDs.
  Campaign attribution is deliberately omitted at launch.
- Use a static title per page category, not raw `document.title`. Keep only validated public
  path identifiers; reject malformed paths rather than forwarding arbitrary input.
- Reduce external referrers to HTTP(S) origin only; drop same-site referrers. Never send referrer
  paths, credentials, query strings or fragments. Suppress the HTTP `Referer` on analytics script
  loads and collection requests too; sanitizing JSON does not sanitize request headers.
- Permit only documented event names and enum properties. Reconstruct payloads from allowed fields,
  rather than deleting a few sensitive keys from arbitrary objects.
- Never send form values, DOM text, headline text, full outbound links, clipboard contents,
  response bodies, exception messages, user IDs, subscription IDs or their hashes.
- Never call `umami.identify()`, set `data-distinct-id`, persist a visitor identifier, or associate
  sessions with application accounts. Keep session replay, heatmaps, error tracking and optional
  performance tracking disabled at launch.

Ordinary browser/device/language/screen information and Umami's approximate IP-derived location are
part of its default model. Document these accurately, including possible city/region estimates;
do not describe them as precise GPS location or promise country-only collection without additional
verified implementation. Raw IP/user-agent must not be persisted in event properties or debug logs.

### Browser privacy preferences

- Respect Do Not Track, Global Privacy Control and an explicit browser-local analytics opt-out.
  Check them before loading Umami, and again before every event.
- Store only the opt-out preference, not an identifier. A blocked storage API must not crash the
  app; when preference state cannot be determined, do not collect.
- Provide a plain-English opt-out control without changing the approved design language. Keep it
  accessible and usable without signing in. Activating it stops subsequent collection immediately.
- Do not disguise tracker URLs or bypass blockers. Do not add server-side tracking as a fallback.
- Lawyer approves whether the intended deployment may start without consent. If affirmative
  consent is required, load nothing until consent is recorded; email double opt-in is not analytics
  consent. Collection stays off until this question is resolved.

### Session limits and interpretation

Set `SALT_ROTATION=day`, instead of the current upstream monthly default, and run Umami with
`TZ=UTC`. Keep `ENABLE_CLIENT_SALT` unset. Verify rotation in the selected release, including a tab
left open across midnight and any server-issued cache token; adjust only with a tested supported
configuration if the cache extends correlation.

Unique visitors are estimates: shared networks/browsers may merge people and salt rotation may
split returning visitors. Do not sum daily unique counts and label them monthly unique people.
Do not promise cross-day retention cohorts or link a sign-up to a later email confirmation.

## 5. Browser integration

Add a small analytics client component mounted once from [the root layout](../app/layout.tsx),
a typed event/privacy helper, and a small public bootstrap asset only if needed for guaranteed
ordering. Do not add a third-party React analytics wrapper or copy Umami's implementation.

1. Gate loading on production, a server-controlled `UMAMI_ENABLED` flag, approved hostname, allowed
   route and privacy preference. Pass validated public configuration to the client; do not introduce
   account/database reads into the root layout.
2. Define the sanitizing `beforeSend` hook **before** the tracker can execute, even from warm cache.
   Reject unknown collection types and identity/error payloads. Validate both the current browser
   route and payload route to prevent delayed SPA events leaking an excluded page.
3. Use Umami's built-in SPA pageview handling with `data-auto-track="true"`, search/hash exclusions,
   `data-do-not-track="true"`, and `data-fetch-credentials="omit"`. Do not add a second route-change
   pageview effect. The hook remains the authority for route exclusions and sanitization.
4. Recheck route/privacy eligibility on client navigation. An initial excluded page must not load
   the tracker; later navigation to a public page must initialize it correctly. A loaded tracker
   must stop sending on private routes.
5. Add exactly `https://analytics.bigstocks.com` to `script-src` and `connect-src` in
   [Next configuration](../next.config.mjs). No wildcard hosts or dashboard iframe permissions.
   Apply an analytics request referrer policy that omits HTTP `Referer`; verify the pinned tracker's
   native fetch behavior honors it without monkey-patching fetch.
6. Send engagement events through the typed helper from explicit user actions. No generic DOM or
   form scraping. Avoid Umami click attributes on Next.js links: the reviewed tracker intercepts
   ordinary attributed link clicks and assigns `location.href`, which could change SPA navigation.
7. Do not await collection before navigation, form completion or rendering. Do not queue identifying
   data, retry indefinitely, or replay pre-consent/opted-out events. Missing/blocked analytics is an
   expected disabled state. Report configuration faults and service failures through sanitized
   operational logs/monitoring, never visitor-facing success-shaped fallbacks.

Public configuration: website ID, fixed analytics origin, hostname and enabled state. Secrets and
analytics database URLs are server-only. If public environment variables are used instead of
server-passed values, document that changing them requires rebuilding.

## 6. Engagement event catalogue

Track only interactions on allowed public pages. Each event also carries the sanitized page
category/path, never account state or personal data.

| Event | When it fires | Allowed additional properties |
| --- | --- | --- |
| `signup_requested` | Server accepted the email sign-up request, once per successful submit, before redirect. | `placement`: fixed UI location; `list`: `picks`, `company`, `both`. |
| `follow_requested` | An existing visitor successfully requests a company follow from a public page. Do not also emit `signup_requested` for the same action. | `placement`: fixed UI location. |
| `feed_filter_changed` | Visitor selects a public feed category, not polling or initial state. | `category`: existing finite category names. |
| `feed_more_clicked` | Visitor asks to load more public feed items. | None. |
| `summary_opened` | Visitor explicitly expands a summary, once per closed-to-open action. A direct content-page load is already a pageview. | `kind`: `filing`, `release`. |
| `original_clicked` | Visitor follows a public item's original-source link. | `kind`: `filing`, `release`; `source`: approved source enum. No URL. |
| `share_link_copied` | Clipboard copy succeeds on a public content page. | `kind`: `stock`, `filing`, `release`, `pick`. |
| `inquiry_submitted` | Sponsorship inquiry was accepted by the server, not just a button click. | None. |

Use only fixed enum values derived from component context, not arbitrary existing `source`
strings. Inspect current controls before assigning call sites; omit events for controls that do
not exist rather than inventing UI. Events are best-effort behavioral observations, not an audit
log. No keystroke events, failed-form payloads, per-session stock portfolios or automatic polling
events.

Confirmed subscriptions, active list size, deliveries and consent records remain authoritative
in the existing application database. Report daily aggregate confirmation rates separately using
existing records, with no join to Umami session IDs or IP addresses. A request accepted by an
anti-enumeration API is not proof of a new subscriber. Do not track confirmation/authentication
pages just to create a funnel.

## 7. Service configuration and access

Maintain a separate protected Umami environment file, loaded by its service rather than the
BigStocks environment loader. Never reuse BigStocks' `APP_SECRET`.

| Setting | Planned value/requirement |
| --- | --- |
| `DATABASE_URL` | Dedicated runtime login, existing database, `schema=umami`, verified TLS. |
| `DIRECT_DATABASE_URL` | Migration-only login/connection; supply only during authorized maintenance, not to the runtime process. |
| `APP_SECRET` | New secret generated on the owner's server and backed up securely. |
| `TWO_FACTOR_ENCRYPTION_KEY` | Separate generated key for dashboard 2FA; protect and back up recovery material. |
| `HOSTNAME`, `PORT` | Loopback and an unused port, e.g. `127.0.0.1`, `3100`; use release-supported `start:env`. |
| `TZ`, `SALT_ROTATION` | `UTC`, `day`. |
| `DISABLE_TELEMETRY`, `DISABLE_UPDATES`, `PRIVATE_MODE` | `1`, `1`, `1`; operator checks updates manually. Verify outbound behavior. |
| `SKIP_DB_MIGRATION` | `1` for runtime after explicit migration succeeds. Do not set it for the migration job. |
| `CLIENT_IP_HEADER` | Header overwritten by the trusted Nginx instance, normally `x-real-ip`. |
| `TRUSTED_PROXIES` | Actual loopback/proxy addresses only, not all private networks by default. |

Leave bot filtering enabled. No Redis, Kafka, ClickHouse, MCP endpoint, replay recorder or paid
analytics service is required. Do not invent a retention environment variable: self-hosted data
is retained indefinitely without a deletion job.

Upstream does not call BigStocks' `connectionConfig()`. Verify the pinned Prisma/pg adapter's
certificate handling with the Supabase CA and hostname verification on both URLs; mount/read the
CA using its supported options. `DATABASE_SSL_CA` alone does not configure Umami, and encryption
without certificate verification is not the final configuration.

### Reverse proxy and dashboard

- New analytics vhost with HTTPS and a separate upstream; do not put requests through Next.js.
- Publicly allow only the required tracker asset and exact `/api/send` collection endpoint
  (including required CORS preflight), with appropriate methods/body-size limits. No public rewrite
  exposing every Umami API. Check the pinned tracker's asset dependencies.
- Restrict the remaining dashboard and API routes to an owner VPN or explicit admin IP allowlist,
  in addition to Umami authentication. Perform bootstrap through that restricted path, change the
  seeded `admin`/`umami` login immediately, and enable 2FA before normal access.
- Do not set `DISABLE_LOGIN=1` as an access-control substitute. Disable public share links and leave
  website replay disabled. Use individual least-privilege staff access if more staff are added.
- Overwrite forwarded IP/protocol headers; clear untrusted location-provider headers. If a CDN is
  present, configure its exact trusted network chain first. Never trust user-supplied forwarding.
- The hostname/domain client setting is not collector authentication: website IDs are public.
  Add origin/website/hostname checks where feasible and bounded per-IP/global rate limits at Nginx;
  document that forged/bot traffic remains possible. Load-test shared-network visitors before
  selecting limits.
- Prevent analytics collection from forwarding application cookies/authorization. Avoid cookie
  leakage to the analytics subdomain; verify existing app cookie host scope.
- Disable collection request access logs or use a minimal log format with no IP, user-agent,
  request query, referrer, cookies or body. Sanitize error/debug output too. Rotate other restricted
  analytics operational logs after 7 days.
- Ordinary BigStocks access/security/consent logs are separate from analytics; do not silently
  change them or claim this plan removes all infrastructure personal data.

## 8. Retention, backups and resource controls

Implement a separate owner-operated nightly retention task, not part of the SEC/alert worker.
Use `pg` with `connectionConfig()` and restricted analytics-only credentials. Follow the existing
`--dry-run` then explicit `--yes` maintenance convention, with a localhost-only test harness.

- Delete analytics activity older than 90 days on each successful daily run. State the actual
  operational bound: up to 91 days between scheduled runs; alert on a missed run rather than
  promising an exact 90-day TTL.
- Use one UTC cutoff per run, bounded batches, lock/statement timeouts and a maintenance lock.
  Record counts/duration/oldest remaining event, never event payloads.
- Inventory all activity-bearing tables for the pinned release. Delete dependent event/session
  data and links explicitly; upstream Prisma relation mode must not be treated as database
  cascading foreign keys. Remove orphaned/expired sessions without deleting sessions referenced
  by retained events. Cover replay/error/other activity tables even though those features are off.
- Preserve website configuration, dashboard accounts and vendor migration history. Do not use
  website reset as rolling retention, and do not retain indefinite aggregate exports by default.
- Add forward repository migrations for any BigStocks-owned retention support objects/indexes;
  do not edit vendor migration files.
- Add a separate encrypted `umami` schema dump to the existing backup workflow, with checksums,
  role/grant recovery instructions and a local restore rehearsal. Default daily analytics-backup
  expiry: 7 days. Verify managed Supabase backup/PITR retention separately; align the policy with
  the actual provider setting before launch.
- Disclose that deleted events may remain in time-limited backups (e.g. up to 98 days from collection
  with a 91-day live bound and 7-day backup expiry). Restored data must pass retention cleanup before
  analytics is reopened. Do not shorten compliance-record backups to satisfy analytics retention.

Set a measured PM2 memory restart limit and small database pool for Umami after rehearsal; start
with a five-connection runtime budget only if the pinned adapter supports enforcing it, and verify
actual connections. Reserve existing web/worker capacity. Monitor analytics connections, disk/table
growth, query time, collection errors and retention completion. Do not add indexes or scale up the
shared database speculatively; measure realistic traffic first.

## 9. Implementation work packages and dependencies

| Order | Work and deliverables | Dependency / exit check |
| --- | --- | --- |
| 1 | Confirm canonical domain, DNS/VPN ownership, available Droplet capacity, database endpoint/version/role support and legal collection basis. Pin release and commit. | Owner confirms deployment facts; lawyer approves the privacy/consent approach. No production connection from development. |
| 2 | New schema/role migration and owner provisioning instructions; rehearse pinned vendor migrations and verified TLS locally. | Prove complete same-database isolation, upgrade/reconnect behavior and runtime least privilege. Blocks production provisioning. |
| 3 | Typed analytics privacy/event helper, root client integration, opt-out control and exact CSP changes. | Local payload, browser-navigation and failure tests pass. Can proceed independently of production provisioning after the collection contract is agreed. |
| 4 | Add the finite engagement event call sites in existing components. | Reuse work package 3; verify success semantics and no duplicate submits/navigation changes. |
| 5 | Separate Umami PM2 configuration and analytics Nginx template; owner bootstrap, monitoring and scheduled retention instructions/task. | Local service/role rehearsal from package 2. No live DNS/credentials in committed files. |
| 6 | Backup/restore support, 90-day purge rehearsal and proposed legal wording. Update runbook/config example and link this plan from documentation. | Retention and access tests pass; lawyer approves changes to the draft legal page before editing it. |
| 7 | Owner deploys backend with collection off, completes bootstrap and validates a non-production website entry using synthetic data. Then enables production integration and monitors for 48 hours. | All launch checks below pass; no changes to BigStocks sends, consent or database credentials. |

Expected code/config touchpoints at implementation time:

- New analytics helper/component under `lib/analytics/` and `components/analytics/`, kept minimal.
- [Root layout](../app/layout.tsx), [CSP](../next.config.mjs), and only the existing client interaction
  components necessary for the event catalogue, including [sign-up](../components/signup/SignupForm.tsx),
  [feed](../components/feed/FeedList.tsx), [stock actions](../components/stock/StockActions.tsx),
  [item actions](../components/item/ItemClient.tsx) and [inquiry form](../components/advertise/InquiryForm.tsx).
- One new provisioning migration; dedicated retention script and focused tests in the existing
  script-based harness. Keep new file count proportional to the actual implementation.
- Separate Umami service/proxy templates under `deploy/`, not an unrelated refactor of current
  BigStocks hosting. New secret-free examples, [backup tool](../scripts/backup.sh),
  [runbook](RUNBOOK.md) and [README](../README.md).
- [Privacy page](../app/privacy/page.tsx) and a suitable opt-out location only after legal/design
  review. Load the repository's finance UI skill when making those component/page changes.

No BigStocks runtime dependency is expected. If a browser test runner is needed persistently,
choose it based on the existing tooling at implementation time, not just to test a script tag.

## 10. Verification and launch acceptance

### Focused automated tests

Extend [the unit harness](../scripts/test-unit.ts) for route/payload/event privacy behavior, and use
local database integration tests for provisioning/retention. Test behavior, not just configured
constants.

1. A URL/referrer containing sample `token`, email, search, UTM and fragment canaries yields no
   canary in transmitted JSON or persisted rows. Unknown keys and identity payloads are rejected.
2. No tracker load or collection on an initial excluded route. Public-to-private-to-public SPA
   navigation never sends a private page/title/referrer or duplicates a pageview.
3. Direct loads, Next.js links, back/forward, redirects and warm-cache hydration produce one
   pageview per actual public navigation. Query/hash-only changes do not create extra views.
4. DNT, GPC, opt-out, storage denial and disabled configuration suppress collection. Opting out
   after script load suppresses later events.
5. Failed sign-ups produce no success event; accepted requests produce one event without form
   values. Double clicks, rerenders and summary polling do not inflate events.
6. Fresh install and upgrade keep vendor objects/history in `umami`; application schemas/data are
   unchanged. Runtime cannot create tables or access app data; public client roles cannot access
   analytics. Verify again after backup restore.
7. Retention removes expired events plus dependent data, preserves recent events/configuration,
   handles a session spanning the cutoff, is repeatable and cannot target non-local databases in
   its test harness. Missed/failed cleanup reports an error.
8. Analytics outages, invalid config, blocked scripts and rate limiting do not break forms, links,
   summaries or page rendering. No unhandled browser promises or sensitive diagnostic output.

### Browser and operational evidence

- Inspect actual browser request headers, payloads, cookies and storage, not merely the script tag.
  Confirm no app cookies/authorization or token-bearing HTTP `Referer` reaches analytics.
- On the local rehearsal service, inspect resulting rows and logs using synthetic canary values.
  No personal identifiers or canaries appear; approximate location is documented honestly.
- Verify daily session rotation and documented unique-visitor limitations.
- Verify TLS hostname/CA checks fail closed on invalid certificates and work on valid ones.
- Verify dashboard/API restrictions, password replacement, 2FA and disabled share/replay features.
- Use upstream `/api/heartbeat` for process readiness; also submit a synthetic event to an isolated
  test website and verify it appears. Heartbeat alone does not prove event persistence.
- Record before/after resource use with a fixed synthetic load, ensure the five-connection budget
  if selected is enforced, and confirm the existing app/worker health does not regress. Pause
  rollout if memory/connection headroom is inadequate.
- Compare at least five repeatable mobile/desktop page runs with analytics off/on. Target no more
  than 100 ms median LCP regression under the same conditions; investigate outliers and any new
  navigation delay. Keep measurement evidence, not a performance guarantee based on script size.
- Exercise both the runtime kill switch and a backup/restore followed by retention cleanup.

Before finishing implementation, run `npm run lint`, `npm test` and `npm run build`.
Record database-test skips explicitly; a skipped local database suite is not successful isolation
or purge verification. This documentation-only planning change does not require those commands.

## 11. Owner rollout, rollback and ongoing operation

**Rollout order:** approve legal wording/consent -> rehearse locally -> back up -> owner provisions
roles/schema -> explicit vendor migration -> start restricted service -> replace default login/2FA
-> validate backup and purge -> configure DNS/TLS/proxy -> deploy integration disabled -> synthetic
acceptance checks -> enable collection -> observe 48 hours.

All production actions are performed by the owner from the server with protected credentials.
Upstream install/migration commands are mutating and do not gain dry-run support just by appending
`--dry-run`; implement guarded owner tooling or label and approve those steps explicitly. Keep
secrets out of process arguments, logs, git and chat.

**Rollback:** turn `UMAMI_ENABLED` off and restart/redeploy as its implementation requires; verify
collection stops on fresh clients. Block the exact collector at Nginx as the immediate stop for
already-open tabs. Stop only the Umami PM2 service if needed. Leave existing BigStocks processes,
database URLs and worker untouched. Keep analytics data under the retention policy; do not drop
schemas as a routine rollback. A vendor schema upgrade is not assumed reversible: rehearse an
analytics-schema-only restore before downgrading, and never roll back the entire shared database
just to undo analytics.

**Ongoing:** check readiness/collection failures and retention daily; review storage/connections
weekly; check upstream releases/advisories monthly and patch urgent issues promptly. Rehearse
every upgrade against the pinned predecessor locally, audit new collected fields/features and
permissions, back up before migrating, and never enable new collection implicitly.

**Success:** the owner can view useful public-page and engagement aggregates; visitors are not
identified; email-link secrets never reach analytics; data is purged on schedule; the existing
database is safely reused; and analytics failure has no effect on the BigStocks experience.

## 12. Sources and implementation-time checks

Official material consulted on November 23, 2026:

- [Umami installation](https://docs.umami.is/docs/install): PostgreSQL requirements, build-time
  database setup, default administrator and PM2 deployment.
- [Latest published release response](https://api.github.com/repos/umami-software/umami/releases/latest)
  and [v3.5.0 release](https://github.com/umami-software/umami/releases/tag/v3.5.0).
- [Environment variables](https://docs.umami.is/docs/environment-variables): salts, telemetry,
  private mode, proxy trust, database URLs and migration switches.
- [Tracker configuration](https://docs.umami.is/docs/tracker-configuration) and
  [tracker functions](https://docs.umami.is/docs/tracker-functions): defaults, exclusions,
  `beforeSend`, credentials, optional collection and identity APIs.
- [FAQ](https://docs.umami.is/docs/faq): cookieless tracking, collected fields, SPA support and
  indefinite self-hosted retention.
- [Pinned tracker source](https://github.com/umami-software/umami/blob/v3.5.0/src/tracker/index.ts):
  before-send ordering, fetch behavior, SPA handling and attributed-link interception.
- [Database schema](https://github.com/umami-software/umami/blob/v3.5.0/prisma/schema.prisma),
  [raw query handling](https://github.com/umami-software/umami/blob/v3.5.0/src/lib/prisma.ts) and
  [database check](https://github.com/umami-software/umami/blob/v3.5.0/scripts/check-db.js).

Public documentation is not proof that the chosen release safely shares this database.
Schema isolation, TLS adapter behavior, connection budgeting, session-cache rotation and
complete retention deletion remain explicit executable acceptance gates, not assumptions.

## 13. Run umami using a Docker image

```bash
docker run -d -p 3001:3000 -e APP_SECRET="$(openssl rand -base64 48)" -e DATABASE_URL="<connection string>" docker.umami.is/umami-software/umami:latest
```
