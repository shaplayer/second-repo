# BigStocks runbook: the steps the owner runs

This is the list of things that have to be done on the real servers, in order. Everything here is run
by you (or someone you trust with the keys) on the DigitalOcean Droplet. Nothing in this repository
connects to the real databases on its own.

Every command that changes something has a "dry run" that shows what it would do and changes nothing.
Run the dry run first, read the output, then run it for real. Nothing is changed without `--yes`.

The plan these steps belong to is `docs/MIGRATION_PLAN.md`.

## News Studio generation

Content generation runs through the authenticated admin API and worker queue. Two OpenRouter Agent SDK
agents run sequentially: database retrieval and cited digest, then X/Reddit drafts.

Set `OPENROUTER_API_KEY` and `OPENROUTER_CONTENT_MODEL` in the environment (or reuse
`OPENROUTER_SUMMARY_MODEL`). Choose a model supporting the OpenRouter Responses API, function tools
with forced and allowed-tool choices, and JSON-schema output.

Generation jobs include explicit inclusive-start, exclusive-end ISO timestamps. Summaries and evidence
snapshots are saved with the admin run. Treat drafts as **AI-generated; can contain mistakes**,
review the cited originals, then edit/copy manually. No stock prices or investment advice are requested.

Retrieval checks the period and the existing source permissions on every lookup, including ID reads.
It searches at most 220 metadata rows and reads at most 20 sources (8,000 characters each; truncation is
marked). Filings without stored originals can use existing summaries, explicitly labelled as secondary evidence.
An empty evidence set fails rather than generating from headlines. Each agent has at most six model calls,
12 tool calls and 240,000 retrieved characters; model calls time out after 60 seconds, and the combined
model flow has a 180-second deadline. X drafts are ASCII-only with a conservative 280-character URL-weighted
limit; Reddit titles/bodies are capped at 300/6,000 characters.

Agent 2 reads Agent 1's validated summary to create headline-focused drafts and can optionally consult
its cited evidence in memory, without further database access. Failures are surfaced and no partial
results are persisted. Database failures are surfaced, not retried.

Offline verification (no live database/provider):

```bash
npx tsx lib/content/test-agents.ts
npm run lint
```

### Article X sharing

The public feed requests an on-demand X draft from the web server, which calls the OpenRouter agent
directly. Set the same OpenRouter variables in the web process and apply the `article_x_drafts`
migration before deployment. This is an exception to the worker-only external-service rule. Drafts
are cached per article and invalidated when their headline or summary changes. Source permissions
are checked before serving a cached draft or calling the model. Per-visitor and daily limits cap
new generations; concurrent requests for the same article do not start duplicate model calls.

Generated text is limited to ASCII and cannot contain URL-like text, allowing its X weighted length
to be checked with the separate 23-character article link. Local addresses are conservatively counted
at their full length when longer. The user reviews the AI-labelled post in
X; no post is published automatically. If generation is unavailable or the post cannot fit, the
original-title share link remains available.

The feed summary has one share icon beside the stock and full-page links. It opens a popup containing
the generation request, waiting message, draft preview, retryable errors, X/LinkedIn links, and copy
actions. All sharing actions use labelled icon buttons in one row outside the post preview.
Closing the popup cancels the browser request; a completed draft stays available when reopened
until the summary panel closes or its content changes. Closing does not undo server-side generation.

## Pick API

After applying migrations, staff can create an API key in **Staff → API keys** (`/admin/api-keys`). Copy it immediately;
it is shown only once. Keep it on the application's server, never in browser code. Anyone with the
key can publish picks and cause emails to be sent. The same key infrastructure can be used by future
API endpoints, subject to their authorization rules. To revoke a key, a trusted database administrator
can delete its row from `public.api_keys` by application name. This does not delete picks. Existing keys
continue to work after the API-key table is renamed. A compatibility view keeps the previous
application code working during deployment; it has no public access.

Send `Authorization: Bearer <key>` to `GET /api/v1/picks` to list picks, or to
`POST /api/v1/picks` with JSON.

**Non-sponsored pick:**

```json
{
  "ticker": "AAPL",
  "title": "Apple is on our radar for review",
  "why": "Replace this with your researched explanation.",
  "sponsored": false,
  "ownsShares": false,
  "confirm": true
}
```

**Sponsored pick:**

```json
{
  "ticker": "MSFT",
  "title": "The reason for this sponsored pick",
  "why": "Optional explanation",
  "sourceUrl": "https://example.org/source",
  "sponsored": true,
  "payer": "Example Sponsor",
  "amount": "$1,000",
  "form": "cash",
  "startDate": "2026-11-23",
  "ownsShares": false,
  "ownershipNote": "Optional ownership disclosure",
  "confirm": true
}
```

For an immediate send, use today's date in New York; the example date becomes stale.

`ticker`, `title`, `sponsored`, `ownsShares`, and `confirm` are required; `confirm` must be `true`.
The ticker must be in the SEC company list, and the trimmed title must be 10–200 characters.
`why`, `sourceUrl` (HTTPS), and `ownershipNote` are optional. For a sponsored pick, `payer`, `amount`,
and `form` are required non-empty strings, and `startDate` is a required calendar date (`YYYY-MM-DD`);
for a non-sponsored pick, set `sponsored` to `false` and
omit them. Other database columns, such as the ID, company name, author, and posting time, are not
accepted as editable fields by this API.

A successful POST saves the pick and returns its `startsAt` timestamp (alongside `id` and `ticker`).
Sponsored picks become public and eligible for email at midnight **America/New_York** on `startDate`
(including daylight-saving changes); today's date or an earlier date publishes immediately.
Free picks still publish immediately. The worker queues email only after the start time, using that
time rather than the creation time for the stale-alert cutoff (24 hours). Picks whose start date is
more than 24 hours ago are published but not emailed. Staff and the authenticated GET API include
scheduled picks; public lists hide them until their start time. Disclosures on the page and in the
email include the start date. Existing picks retain their original publication dates after migration.
Apply the new migration before deploying this code.

Staff can edit any scheduled pick from **Staff → Scheduled picks** before it becomes public. Changes
to the start date change when it appears and when email becomes eligible. Choosing a start date that
has already begun, or changing the pick to non-sponsored, publishes it immediately. Once public,
it cannot be edited. Staff must confirm before saving. API clients can list scheduled picks but cannot
edit them through the pick API.

Publishing a pick cannot be undone. There is no automatic retry deduplication: if a response
is lost, check the list before trying again. Picks cannot be deleted.

**Use a new folder.** The data site that is live today runs from its own folder on the Droplet. Leave
that folder alone until the switch-over. Put the new code beside it:

```bash
git clone --branch claude/modest-mayer-5zd6rx https://github.com/shaplayer/second-repo.git ~/bigstocks-new
```

```bash
cd ~/bigstocks-new
```

Every command below is run in `~/bigstocks-new`. (Once the branch is merged, replace the branch name
with `main`.)

---

## Part A. Moving the data (plan Phases 0 and 1)

**Current database setup:** The migrations now create an app-only baseline on a new PostgreSQL 15+
database. The historical Supabase migration chain has been removed. The legacy data-copy steps below
describe the earlier move and require separately staged source tables; they do not automatically import
an existing Supabase database into a new one.

### A1. What you need before you start

| What | Where to find it |
|---|---|
| The PostgreSQL connection string | PostgreSQL 15+ database; use a session connection, not a transaction pooler. The summary worker listens for jobs on a dedicated session. |
| The data site's database connection string | Only for a legacy data move: the `DATABASE_URL` line in the old data site's `.env` |
| The database CA certificate | Your database provider, if the database is remote; save it on the Droplet, for example as `~/postgres-ca.crt` |
| Your SEC contact line | Your real company name and an email address someone reads, for example `Acme Research LLC sec-contact@acme-research.com` |

Make the settings file once, from the example, and protect it:

```bash
cp .env.example .env
```

```bash
chmod 600 .env
```

```bash
nano .env
```

Fill in the applicable lines now (never in git, never in chat). The rest of the file is for Part B:

```
DATABASE_URL=<the PostgreSQL connection string>
DATABASE_SSL_CA=/home/<you>/postgres-ca.crt
DATASITE_DATABASE_URL=<the old data site's connection string, only for a legacy move>
SEC_USER_AGENT="<your company name> <your monitored email>"
```

The server needs Node.js 20 or newer (`node -v` shows the version; 22 is what the checks run on) and
PM2, which the data site already uses.

Remote database connections are encrypted by default because they carry email addresses and consent
records. With `DATABASE_SSL_CA`, the tools and site also verify the server's certificate; without it
they do not verify the certificate. Local connections do not need that setting.

The backup tool has to be at least as new as the database server. Supabase runs Postgres 15 or 17, so
install the version 17 client once:

```bash
sudo apt-get install -y postgresql-common
```

```bash
sudo /usr/share/postgresql-common/pgdg/apt.postgresql.org.sh -y
```

```bash
sudo apt-get install -y postgresql-client-17
```

Then install the project's packages:

```bash
npm ci
```

### A2. Back up both databases (do not skip)

```bash
npm run backup
```

This only reads. It writes a folder `backups/<date and time>/` with a full backup of each database and
the sign-up and consent records as spreadsheets (`consent-*.csv`). Check that it printed a size and a
table count for `app.dump` and `datasite.dump`.

**Copy that folder off the server and keep it** (your computer plus one other safe place). The consent
records are legal evidence that people agreed to hear from you. The files hold personal data, so treat
them like the keys.

Run the backup again right before step A6 (the switch-over).

### A3. Create the new tables

Point `DATABASE_URL` at a new PostgreSQL 15+ database. The connection role needs permission to
create a schema and objects in `public`. Use that same role for the site and worker: it owns the
tables and can access their rows despite row-level security. A separate application role requires
explicit grants and RLS policies.

Inspect the pending baseline:

```bash
npm run db:migrate -- --dry-run
```

Then apply it:

```bash
npm run db:migrate -- --yes
```

Migration history is stored in `bigstocks_migrations.schema_migrations`. Each file is transactional;
running the command again does not reapply it. The baseline does not upgrade existing tables or
import their data. Do not mark it as applied to an existing database without a separately verified
schema and data migration.

### A4. Load the company list

```bash
npm run companies:load -- --dry-run
```

```bash
npm run companies:load -- --yes
```

This downloads the SEC's list of companies and tickers (about 10,000) using your `SEC_USER_AGENT`. It
refuses to run if that line is missing or still a placeholder. Safe to run again at any time.

### A5. Copy the old data (rehearsal)

First a dry run. It does the whole copy, prints the report, then undoes everything:

```bash
npm run backfill -- --dry-run
```

Read the report:

- The table shows, for each kind of data, how many old rows were read, copied, refreshed, left alone
  or skipped. Every skipped row has its reason printed underneath.
- Every line under it must start with `PASS`. In particular `Consent records copied exactly` and
  `No opted-out address is active`.
- A full copy of the report is saved as `backfill-report-<time>.json`.

If a check says `FAIL`, nothing is saved, even without `--dry-run`. Send the report file to whoever is
helping you before going further.

Then copy for real:

```bash
npm run backfill -- --yes
```

This copies accounts, watchlists, filings, summaries, press headlines and alert subscriptions. It only
reads the old tables. You can run it as often as you like before the switch-over: each run picks up
new sign-ups and new opt-outs from the old sites, and leaves alone anything already changed on the new
site. It never switches an opted-out address back on.

What it deliberately does not copy:

- People who follow companies on the data site but are not on its general list are copied as *off* the general list.
  The old site cannot tell "never joined" from "joined, then unsubscribed", so nobody is put on the pick list on a
  guess. This also switches off a pick-list sign-up on the old app for the same address; the report says how many people this is.
- Phone numbers that never agreed to texts.
- Follows of tickers that are not in the SEC's company list (the report names them).
- The old sample and test news items.
- Picks and send history: these wait for A6, because the old app still uses the picks table.

### A6. The switch-over copy (later, on the day the new site goes live)

Do this only when Part B says so. In order:

1. Stop new sign-ups on the two old sites (Part B has the exact step).
2. Back up again: `npm run backup`.
3. Run the copy one last time, including picks and send history:

```bash
npm run backfill -- --cutover --dry-run
```

```bash
npm run backfill -- --cutover --yes
```

After this run the copy refuses to run again, because from then on the new site holds the latest data.
If the switch-over has to be repeated before the new site has opened to visitors, add `--after-cutover`.

### A7. If something goes wrong

- **A step fails with an error.** Nothing was half-done: each migration file and each copy run is all
  or nothing. Fix the cause (or ask) and run the same command again.
- **You want the new tables gone.** They are separate from everything the old sites use. Until the
  switch-over, the old sites do not depend on them, so they can simply be left unused.
- **You need the old data back.** Restore from the backup folder:
  `pg_restore --list backups/<folder>/app.dump` shows what is in it;
  `pg_restore --dbname "<connection string>" --clean --if-exists backups/<folder>/datasite.dump`
  restores the data site's database. Ask before restoring over the Supabase database: sign-in
  accounts live there too.

---

## Part B. Going live on the Droplet (plan Phase 6)

The new site runs beside the old one (its own folder, its own port 3001) until you switch Nginx over.
Until step B6 visitors see only the old sites.

### B1. Fill in the rest of `.env`

Open the same file you made in A1 (do not copy the example over it again: that would wipe the four
lines you filled in):

```bash
nano .env
```

Each line is explained in the file. What you need to have ready:

| Line | Where it comes from |
|---|---|
| `DATABASE_URL`, `DATABASE_SSL_CA` | Supabase, as in A1 |
| `NEXT_PUBLIC_SITE_URL` | Your public address, for example `https://bigstocks.com` |
| `APP_SECRET` | Make one: `openssl rand -base64 48` |
| `SEC_USER_AGENT` | Your company name and a monitored email, as in A1 |
| `EMAIL_PROVIDER=resend`, `RESEND_API_KEY`, `EMAIL_FROM` | resend.com. The sending domain in `EMAIL_FROM` must be verified there (it gives you DNS records to add) |
| `RESEND_WEBHOOK_SECRET` | resend.com, Webhooks: add `https://<your site>/api/webhooks/resend` for the events "bounced" and "complained", then copy its signing secret |
| `COMPANY_POSTAL_ADDRESS` | Your business postal address. Alert emails are held back until it is set |
| `ANTHROPIC_API_KEY` | console.anthropic.com. Without it the site works but writes no summaries |
| `INQUIRY_NOTIFY_TO` | Where sponsor inquiries should be emailed |
| `BENZINGA_API_TOKEN` | Required by `bigstocks-benzinga-worker` while the Benzinga source is enabled |

`bigstocks-worker` polls enabled newswire RSS feeds every 10 minutes and does not fetch Benzinga.
`bigstocks-benzinga-worker` streams new Benzinga items; run only one stream worker per Benzinga API
key. The stream requests replay on reconnection, but replay is limited to 100 cached messages,
so a long outage can leave gaps. Monitor `pm2 logs bigstocks-benzinga-worker` and investigate
disconnects or a growing ingestion delay. Updates and removals from the stream leave existing
articles unchanged and visible; previously sent alerts cannot be recalled.
Existing non-quote articles acquire their Benzinga IDs when they are next seen with the same URL.
The live feed checks for new posts every ten seconds using publication time, so a delayed replay
older than the latest visible post may require a page refresh to appear.
The unfiltered main feed favors different companies and sources from the past 24 hours. When more
than one company has recent news, its first page shows at most two items per company; the remaining
items are still available through earlier-post pagination. If only one company has recent news,
the feed fills normally. Refreshing the feed for new posts restarts earlier-post pagination.
The stream associates each item with all recognized US companies; quote-page items use Benzinga's
item ID to distinguish repeated links.
Price-movement and trading-advice headlines are filtered out. Confirm the licence permits headline
and link use before enabling the source; body storage and summaries remain disabled. The stream
accepts both the documented news envelope and `News/v1` events. If body storage is licensed and
enabled in `news_sources`, new articles store the body as plain text; previously stored articles are
not backfilled when the permission changes.

The stream uses local language detection on the headline and body (or teaser).
The body must be detected as English. Headlines are also checked for English, allowing a close
English match even when another language scores higher. Missing or short text and undetermined
results are skipped with a log message. Detection can make mistakes, particularly on short
headlines, and does not change previously stored articles or body-storage permissions.

Staff can change existing sources under **Staff → News sources**. Confirm the licence permits each
use and record what was agreed, by whom and when in the terms note. The SEC source stays on.
Switching a source off stops future ingestion; it does not remove existing articles or summaries.
Changing text or summary permissions does not remove previously stored text or summaries, and work
already in progress may still finish. Review existing material separately if a licence is withdrawn.

Keep `ALERTS_SENDING=off` in `.env` for now (add that line).

#### Sync Benzinga news from SQLite

Use Node.js 22.13 or newer. Point `DATABASE_URL` at the migrated Supabase Postgres database and
make sure its Benzinga source is enabled. To run one pass from the project directory:

```bash
npm run db:import:sqlite -- --yes
```

The default source is `database.sqlite`. Set `BENZINGA_SQLITE_PATH` to use another file. The job
opens SQLite read-only and writes only Benzinga news in batches. Reruns do not duplicate or change
existing articles; the shared writer can fill in missing IDs and company links. It only stores
article bodies if the destination allows them. If a batch fails, rerun the same command after
fixing the error; earlier batches are already committed.

To keep syncing, use `npm run db:import:sqlite -- --yes --watch` or start the PM2 job below. Each
pass opens SQLite again so it can pick up rows added to the file, then waits 10 minutes before
starting the next pass. Set `BENZINGA_SQLITE_SYNC_INTERVAL_SEC` to change the wait in seconds.
The sync does not copy changes or deletions to existing articles.

For PM2, set the SQLite path in the shell even if you are using the default file:

```bash
BENZINGA_SQLITE_PATH=./database.sqlite pm2 startOrRestart ecosystem.config.cjs --only bigstocks-benzinga-sqlite-import
pm2 logs bigstocks-benzinga-sqlite-import --lines 50 --nostream
```

PM2 restarts the job with backoff if a pass fails. The sync is not included in normal PM2 starts
without the path set.

#### Import filings and news from the PostgreSQL backup

With `clean_backup.sql` in the project directory and the referenced companies already imported
into the database at `DATABASE_URL`, run:

```bash
npm run db:import -- filings
npm run db:import -- news
```

Run the filings import before importing news that references those filings. Each command streams
only its table's `COPY` block into a temporary table and inserts missing rows in one transaction.
The news import lets PostgreSQL assign new article IDs rather than reusing backup IDs. Existing
rows are unchanged. The commands report copied and inserted counts; if an import fails, none
of that run's rows are committed.

#### Import accounts and alert subscriptions from the PostgreSQL backup

With `clean_backup.sql` in the project directory and the companies already imported, run:

```bash
npm run db:import -- users
```

The command adds the backup's accounts that are not in the database yet, together with the alert
subscriptions those accounts own, in one transaction. An account whose ID, email, or display name
is already taken is skipped, and none of its subscriptions are copied. Email sign-ups with no
account are never copied. Existing accounts and subscriptions are unchanged: a subscription that
is already there (same channel, address, and company, or a token already in use) is skipped.
New accounts keep their backup IDs; PostgreSQL assigns new subscription IDs. The command reports
copied and inserted counts for both tables; if it fails, nothing is committed.

#### Log news rows from the PostgreSQL backup

With `clean_backup.sql` in the project directory, run:

```bash
npm run --silent db:import:news
```

The script writes only the `COPY public.news` data rows to stdout, one tab-separated row per line,
preserving PostgreSQL's escape sequences and `\N` null markers. It does not execute SQL or connect
to a database.

### B2. Publish the new code (beside the old site)

```bash
bash scripts/deploy.sh
```

It installs the packages, runs the checks, applies any new database changes, builds, starts the site
and both workers under PM2, and asks the site whether it is healthy. You will run this same command
every time the code changes.

Look at it without changing anything for visitors. From your own computer:

```bash
ssh -L 3001:127.0.0.1:3001 <you>@<droplet address>
```

then open `http://localhost:3001` in your browser. Check the worker:

```bash
pm2 logs bigstocks-worker --lines 30
```

You should see `[worker] started. Sending email: OFF.` and no repeating errors. Within a minute the
live feed on the homepage fills with filings.

### B3. Give yourself staff access

```bash
npm run admin:grant -- you@yourcompany.com
```

Sign in on the site with that address (an emailed link), then open `/admin`. The overview shows
counts, warnings and sponsor inquiries. Use **Picks** (`/admin/picks`) to post or edit picks,
**Worker & test email** (`/admin/worker`) to check the worker and test emails, and **API keys**
(`/admin/api-keys`) to create a key.

The staff panel renders in the browser, not on the server. TanStack Query reads staff-only,
uncached backend endpoints every 30 seconds, including while the tab is in the background.
Data stays fresh in the browser cache for 15 seconds and unused entries are kept for one minute.
Mounting a section, returning to the tab or reconnecting refreshes stale data, without repeating
freshly prefetched requests. Saving a pick or test email refreshes affected data immediately.
Admin routes use full-page, layout-matched skeletons while
initial data loads, rather than visible loading messages or partially rendered forms. Route requests
start in parallel, and each section keeps its own error boundary. Initial failures can be retried
with **Try again**, while failed background refreshes
keep the last loaded data visible with a warning.
Browser suspension, a lost connection or an unavailable backend can delay updates; errors are
shown rather than claiming the last loaded data is fresh. API keys are still shown only once
after creation and are never polled or cached.

#### Schedule a test email

On **Worker & test email**, under **Schedule a test email**, search for and select individual active
subscribers to the free pick list, review the suggested subject and message, and choose a future time
in the time zone shown by your browser. Confirm that real emails will be sent, then schedule the test.
It is labelled as a test and does not publish a pick. The recent-tests list shows each recipient's
result. Cancel remaining emails there if needed; an email already being sent cannot be recalled.

The worker must be running with `ALERTS_SENDING=on`. With `off`, tests stay waiting until sending is
turned on; they are not sent as an exception to the switch. The web app and worker need the same real,
configured `EMAIL_PROVIDER` (for example Resend, with its verified sender and API key) and
`COMPANY_POSTAL_ADDRESS`. The `console` provider only prints and cannot send these tests. The worker
rechecks consent and suppression before sending. A provider's acceptance is shown as sent, not proof
of inbox delivery. Retries use a stable idempotency key, but providers such as SMTP that ignore it can
send a duplicate after an uncertain failure. Check recipient results and worker errors before retrying.

### B4. Let it run beside the old site for two days

Leave `ALERTS_SENDING=off`. Compare what the new feed shows with the old sites. On `/admin/worker` every
worker line should say "Working". Run the rehearsal copy (A5) during this time.

### B5. Fill in the legal pages

`/disclaimer`, `/privacy`, `/terms` and `/sms-terms` are draft templates with `[BRACKETS]` to fill
in. Fill in the shared and page-specific values in `lib/legal-config.ts`; the postal address comes
from `COMPANY_POSTAL_ADDRESS` in `.env`. Unfilled values remain visible in brackets. Each page has
its own last-updated and effective dates. Policy wording, provider descriptions and optional
arbitration must reflect the actual business and be reviewed by your lawyer; setting a value does
not approve the draft. Rebuild and restart the app after changing these values or the postal address,
as pages may be rendered at build time. Have your lawyer review the completed pages before the
switch-over. Their text is in `app/disclaimer/page.tsx`, `app/privacy/page.tsx`,
`app/terms/page.tsx` and `app/sms-terms/page.tsx`.

### B6. The switch-over

Pick a quiet time (a weekend morning). A day ahead, lower the DNS time-to-live for your domain to 5
minutes at your DNS provider.

1. **Stop the old sites taking sign-ups.** On the Droplet, stop the old data site and its poller
   (the names it runs under today):

```bash
pm2 stop bigstocks-web bigstocks-ingest
```

   In Vercel, pause the old app (Project, Settings, "Pause"), or leave it until step 5 if nobody is
   using it this hour.

2. **Back up and copy one last time** (A2, then A6):

```bash
npm run backup
```

```bash
npm run backfill -- --cutover --dry-run
```

```bash
npm run backfill -- --cutover --yes
```

3. **Point the web server at the new site:**

```bash
sudo cp deploy/nginx-bigstocks.conf /etc/nginx/sites-available/bigstocks
```

```bash
sudo ln -sf /etc/nginx/sites-available/bigstocks /etc/nginx/sites-enabled/bigstocks
```

   Remove the old site's Nginx file from `/etc/nginx/sites-enabled/` (keep a copy), then:

```bash
sudo nginx -t && sudo systemctl reload nginx
```

```bash
sudo certbot --nginx -d bigstocks.com -d www.bigstocks.com -d data.bigstocks.com
```

4. **Point the names at the Droplet.** At your DNS provider, `bigstocks.com`, `www` and `data` all
   point to the Droplet's address. `data.bigstocks.com` then forwards to the main address, so links
   in emails already sent keep working.

5. **Forward the old Vercel address.** In the old Vercel project, add a redirect from every path to
   the same path on `https://bigstocks.com` (links in the old app's emails then keep working), and
   keep it for at least a month.

6. **Turn sending on.** In `.env` change `ALERTS_SENDING=off` to `ALERTS_SENDING=on`, then:

```bash
pm2 restart bigstocks-worker --update-env
```

7. **Check.** Open the site, sign up with an address of your own, confirm, follow a stock, and wait
   for its next filing. On `/admin`, "Emails sent, 24 h" starts counting.

```bash
pm2 save
```

### B7. If you need to go back

Before step 6 nothing has been sent, so going back is: put the old Nginx file back, reload Nginx,
`pm2 start bigstocks-web bigstocks-ingest`. The old databases were only read, never changed.
After step 6, people have signed up and changed settings on the new site; going back would lose
those, so fix forward instead and ask for help.

### B8. Afterwards

- Two weeks after the switch-over, with no problems: take a final backup, then the retired tables
  can be dropped (ask first; it is a one-line migration per table).
- Remove `DATASITE_DATABASE_URL` from `.env`.
- The new site does not use Supabase's own sign-in. Once the old app is switched off, turn sign-ups
  off in the Supabase dashboard (**Authentication**, **Sign In / Providers**, "Allow new users to sign
  up"), so nobody can create accounts there. Until then, keep "Confirm email" switched on in the same
  place.
- Text alerts stay off until you decide to add them (plan decision 15).
- Updating the site later is always: `cd ~/bigstocks-new && bash scripts/deploy.sh`.

### Analytics client

The Umami source is pinned as the `vendor/umami` Git submodule. After a fresh checkout, run
`git submodule update --init --recursive`; `scripts/deploy.sh` also updates it after pulling.
The submodule has its own dependencies, build and server-only configuration. Follow the
database-isolation and deployment prerequisites in `docs/UMAMI_PLAN.md` before building or starting
Umami; its build can apply database migrations. The deploy script does not install or build Umami,
but its PM2 reload includes the analytics process. A fresh checkout or submodule upgrade therefore
needs a separately prepared Umami build and configuration before that process can run.

The Umami client is disabled unless `UMAMI_ENABLED=1` and a valid `UMAMI_WEBSITE_ID` are set.
These settings can be embedded in statically rendered pages: rebuild after changing them. Visitors
must choose "Allow analytics" in the footer; Do Not Track and Global Privacy Control still prevent
collection. The choice is stored in the browser, and can be changed in the footer.

For local development only, set `UMAMI_LOCAL_TEST=1` as well. This points the browser to
`http://localhost:3001`; the website ID must belong to that local Umami instance. Do not use a
production database for local tests. The production client only loads
`https://analytics.bigstocks.com` on `bigstocks.com`.

Before enabling production collection, complete the legal, consent, isolation, HTTPS proxy,
dashboard access, retention and backup checks in `docs/UMAMI_PLAN.md`. Confirm the chosen Umami
release is compatible with the tracker integration, inspect collection requests and test private
routes and browser preferences. Turning the flag off and rebuilding disables the client. The
site-wide `Referrer-Policy` is `no-referrer` so neither tracker loads nor collection requests send
the current URL in the HTTP Referer header.

The client sends one pageview when the Next.js pathname changes instead of enabling Umami's
automatic pageviews: the reviewed v3.5.0 tracker does not handle browser back/forward itself.
Query and fragment changes do not create pageviews. Referrers are omitted from analytics payloads.
