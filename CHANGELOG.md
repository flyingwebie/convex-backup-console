# Changelog

All notable changes to the Convex Backup Console. Versions follow [SemVer](https://semver.org); images are
published as `ghcr.io/flyingwebie/convex-backup-console:<version>`.

## 1.0.0 — 2026-12-02

The first stable release. The console is out of beta: everything from the `1.0.0-beta` series, plus the
changes below. Upgrading from any beta needs no manual steps — the database migrates itself on start.

### Added

- **Browse a backup's files:** the backup contents sheet has a Files tab — a thumbnail grid of every
  stored file in the backup, filterable by type (images, video, audio, documents, other) and searchable
  by storage id. Click a file to preview it (images, video, audio, PDF, plain text) with its type, size,
  upload date and SHA-256, step through with previous/next, or download just that file. Opening an
  archive is an explicit step: the backup is downloaded (and decrypted) once to the console's data
  volume, kept while in use and dropped after 30 minutes idle. Needs the download permission and is
  audited as `backup.browsed`. Stored files are served with a sandboxing policy so they never run as
  part of the console; PDFs are the one exception (browsers won't display a sandboxed PDF) and open in
  the browser's own PDF viewer. The local copy is dropped as soon as the backup's last stored copy is gone.
- **Preview documents:** each table in the contents sheet has a Documents button that shows the first
  documents of that table straight from the backup.
- **Select and delete several backups:** checkboxes (and select-all) on Runs & restores, with a bar
  showing how many are selected and how much storage they hold. One typed confirmation deletes them
  all; copies under Object Lock are skipped and stay selected, as does anything that failed.
- **Stored or history only:** every run now says where its file is stored *right now* — the
  destinations that still hold it, "Removed · history only" once retention or a delete took the file,
  or "Nothing stored". A new "Stored or not" filter and a tally above the table (how many backups can
  still be restored, and their total size) make the difference obvious.
- **Running jobs are visible on Jobs:** a job that is running is highlighted with its live step, elapsed
  time and pipeline, its Run button shows "Running", and the page refreshes itself until it finishes.
  A new Last run column shows each job's last result, duration and size.

### Changed

- **Topology map is readable:** three captioned columns (Instances → Jobs → Destinations) across the full
  width, arrows that show direction, and lines that no longer share one spine, so labels don't overlap.
  Every node now identifies itself: instances show their host and whether they are self-hosted or Convex
  Cloud (prod / dev), jobs show their schedule in words and when they run next, destinations show the
  provider, bucket and Object Lock. Line labels read "ran 3h ago" / "stored 3h ago" / "failed …".
- **Restores explain themselves:** each restore card leads with what kind it was — a *Rollback* (same
  instance) or a *Copy to another instance* — and one sentence saying what happened, followed by what
  was restored (all tables or which ones, with or without stored files), how existing data was treated,
  which destination the file was read from, and the result. Restores now record whether stored files
  were included.
- **Backup contents sheet is much wider** (up to 76rem instead of a narrow column), with summary tiles,
  table search, a Changed / All tables toggle and size bars.
- **Jobs show the server:** the instance column says Self-hosted or Cloud (prod / dev) and links the host.
- **Schedules in words:** any fixed daily, weekly or monthly cron reads as "Daily at 02:00" or
  "Weekly, Sunday 04:00" instead of the raw expression.
- Wide tables now scroll inside their card instead of stretching the whole page.
- A restore without stored files now also leaves out the file storage of Convex components.

## 1.0.0-beta.4 — 2026-11-07

### Added

- **Create bucket for me:** Destinations → a wizard that provisions a Cloudflare R2 or AWS S3 bucket
  from a one-time setup credential, then mints a brand-new credential scoped to only that bucket (an
  R2 account token or a least-privilege IAM user) and saves it as a destination. Shows a step-by-step
  progress log with timings and rolls back anything it created if a later step fails. The setup
  credential is never persisted, logged, or shown again. When it's done, one click creates the first job
  for the new destination. The step list is now live: it fills in step by step as provisioning actually
  runs instead of jumping straight to the end result, mirroring how a restore's log streams in.
- **Topology map** on the Overview: instances → jobs → destinations, with each connection colored by its
  last run (running connections animate) and hover to highlight one path.
- **Command palette (⌘K / Ctrl+K):** jump to any page, instance, job or destination, and run quick actions
  (new job, add destination, create a bucket, toggle theme). A "Jump to" result now deep-links straight to
  that row on Instances, Jobs or Destinations — the row scrolls into view and flashes briefly — instead of
  just opening the list page.
- **Run pipeline:** every backup shows its export → compress → encrypt → upload steps, expandable in the
  table and in the run details.
- **Per-step timings + upload verification:** the run pipeline now shows a real duration for each step (and
  the live active step while a backup is running), and adds a real Verify step — after each upload, the
  stored object's size is confirmed against the uploaded file (S3: `HeadObject`, pinned to the returned
  version; local: `stat`). A verification failure marks that destination's copy failed, same as an upload
  failure.
- **Restore lineage:** each restore shows the source backup connected to its target instance above the
  live log.
- **Retention timeline** on Storage (latest / daily / weekly / monthly copies per destination) and a
  clickable chart legend to isolate one destination.
- Workspace settings get a sticky section menu; workspaces show their accent color in the switcher.

### Changed

- **New design** across every screen: a calmer graphite palette in light and dark, Geist Mono for ids,
  sizes, cron and logs, status colors used consistently everywhere, and linked chips that take you to the
  related instance, job, destination or run.
- Sign-in, verification, first-run setup and invites use a two-pane layout; the setup panel builds the
  backup topology as you go.
- Destinations show the provider, lock status and which jobs write to them; Instances show which jobs
  back them up; Jobs show the instance → destination connection with the schedule and last result.
- Notifications show Discord / Slack / Telegram logos; the product tour has a new look with step dots.
- Overview's topology map now stacks into grouped Instances → Jobs → Destinations sections with short
  connectors and per-node connection chips on narrow screens, instead of scrolling the desktop columns
  sideways; tapping a node there highlights its path the way hovering does on desktop.

### Fixed

- A stray `0` could render in a restore card's footer.

## 1.0.0-beta.3 — 2026-11-07

### Changed

- **Licence:** AGPL-3.0-or-later from this release. Versions up to `1.0.0-beta.2` remain available under MIT.
  Self-hosting unmodified stays free for any use; anyone running a modified copy must offer its source to its
  users. Docs and screenshots are CC BY 4.0. Outside contributions require the [CLA](CLA.md).
- **Contributing:** every pull request runs CI (typecheck, tests, build, Docker build and a dependency licence
  check), and `pnpm install` sets up git hooks that check commits and pushes.

## 1.0.0-beta.2 — 2026-10-18

### Added

- **Live restore log:** every restore streams a terminal-style log in Runs → Restores — download and
  decryption progress, snapshot preparation, each upload part, Convex's progress messages and change summary,
  and the final document count. It updates every second while the restore runs, follows the output unless you
  scroll up, and can be copied. Older restores show their change summary instead.
- **Restores show source → target:** the source instance, backup date, size, encryption and the storage it came
  from, next to the target instance, its URL and the restore mode, plus who started it and how long it took.
- **Backups table:** search, status/instance filters, a date range (kept in the URL) and sortable columns.
- **Delete a backup** permanently with two confirmations (type `DELETE`); owners only.

### Changed

- Dropdown menus size to their content, so labels no longer wrap.
- Restores that were running when the console restarted are marked failed instead of staying "Running".
- Releases are automatic: a new `version` in `app/package.json` merged to `main` publishes the
  `<version>` image tag, tags the commit `console-v<version>` and creates the GitHub release.

## 1.0.0-beta.1 — 2026-10-15

First public beta.

### Added

- **Deletion policy delays:** when deleting backup files from remote or local storage is turned on, choose how
  many days after an item is purged from the Trash its files are deleted (0 = at the purge). Turning a toggle
  off cancels pending deletions; files under Object Lock are now deleted once their lock expires instead of
  being skipped for good. A deleted workspace is purged once its last files are due.
- **Product tour** (driver.js): starts on a user's first visit and walks through the setup order (instances →
  destinations → jobs → restores), then health, alerts, settings and the encryption key, members, Trash and the
  account menu. Steps follow the user's role; replay it from the account menu → **Take the tour**.
- **Workspace colour themes:** Neutral, Blue, Green, Teal, Violet, Orange or Rose, chosen in Workspace
  settings → Appearance and applied for every member (light/dark mode stays per user).

### Included from the pre-release work

Scheduled and manual backups of self-hosted Convex and Convex Cloud to S3-compatible and local storage, GFS
retention, age encryption, Object Lock, restores (4 modes, partial and scrubbed), workspaces with roles,
Trash, branded emails and digests, notifications, API tokens + GitHub Action, Google/GitHub/Microsoft
sign-in, passkeys and mandatory 2FA, setup wizard, and one-click deploys for Coolify, Render, Railway and Fly.io.
