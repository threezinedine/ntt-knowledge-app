# Knowledge Manager: working agreement

Local-first personal knowledge graph. Property-graph model: **nodes** (title, markdown
content, JSON props, canvas position) connected by **named, directed edges** (also with
JSON props). One shared **tag tree** attaches many-to-many to nodes (`node_tags`,
tombstoned like everything else). Each tag is a **field** of knowledge with EXP and a
level, derived on read from the nodes tagged with it or a descendant
(`packages/core/src/exp.ts`, `GET /api/exp`). A node's EXP = base + capped word bonus +
capped 5 Whys bonus (answered whys only, doubling per depth level: the user's choice) +
capped link bonus (each distinct linked note, both ends earn; no self-loops, no wikilinks).
**Bottlenecks** (`fieldProgress`, the user's design: levels must not come from listing notes):
at levels 3, 6, 9, ... a field's EXP stands still until its text EXP **and** its 5 Whys EXP
reach a share of the next level's (10%, +10% each time, up to 50%; only 5% of it
text, the rest whys: the user wants 5 Whys to matter most), spread over at least as many notes as the level's number (one note counts only up to its share;
new empty notes never cost a level: the user's choice). EXP earned meanwhile is kept and counts
at once after the breakthrough. Levels were recomputed, dropping included (the user agreed).
`levelFor` ignores the bottlenecks: use `fieldProgress`.
A stuck field shows only a red "!" and red EXP (the user's choice); what it lacks is in the
tooltip, or under the row after a tap on the "!".
The level table is a JSON file on the hub (`KM_LEVEL_CONFIG`, default
`level-config.json` next to the DB): the operator edits it and restarts; devices fetch
it (`GET /api/hub/config`) at connect and pull. No UI to change it. Tasks were removed
(migration 4 tombstones them; the `tasks` / `task_tags` tables stay, as migrations are
append-only). Note **types** were removed too (the user saw no use for them): the
`nodes.type` column stays in the DB and in snapshots (same hashes, older apps still read
them), new nodes hold `'note'`, only snapshots read it: never drop the column. Don't
bring them back; tags sort notes.

## Starting on another machine / a fresh session

This file is the **only** context that travels between machines: Claude's auto-memory
lives in `~/.claude/` on each PC and is not in git. Anything a later session must know
(user preferences, scope decisions, "don't do X") goes **here**, not only in memory.

Repo: `git@github.com:threezinedine/ntt-knowledge-app.git`, single branch `master`.
Before working: `git pull --rebase`. When done (and `npm run check` is green): commit
on `master` and push; the user asks for this. Commit style: `[feature] …` / `[fix] …`,
lower-case summary, e.g. `[fix] sync review fixes: …`.

Setup on a new PC:

1. Node ≥ 24, then `npm install` (and `npx playwright install chromium` for e2e).
2. No `.env` is needed (no sign-in any more). It is gitignored and only holds optional
   settings (`KM_ALLOWED_HOSTS`, `KM_HUB_KEEP_VERSIONS`, `KM_PUBLIC_URL`). Never commit it.
3. Optional: `level-config.json` (gitignored) from `level-config.example.json`, placed
   next to the DB; without it the built-in defaults apply.
4. Data is **per device** (in the browser's OPFS, per origin and profile). To get the
   user's graph on a new PC: open their hub's `https://…ts.net` address in the browser,
   Sync → Connect → Pull (Tailscale must be on).
5. Not in git and not needed: `.vscode/` (the user's own), `node_modules`,
   `playwright-report/`, `test-results/`.

Windows-only notes below (Git Bash vitest quirk, Android `JAVA_HOME` paths) don't apply
on Linux/macOS; there `npm run check` works from any shell.

Product decisions already made (don't re-ask): the phone app only views graph and nodes
(see Network and read-only); the 3D graph is parked; tasks are gone; the app stays
dark-only (no light theme). Spaced repetition
exists (`@km/core` review.ts, its own activity-bar tab `/review`, `features/review/`), the user's design: shallow
nodes (answered whys < 3 or depth < 3) get a "dig deeper" card, lowest node EXP first;
two random well-dug, unlinked nodes get a "link these?" card; at most 6 dig + 2 link cards a day (answers use the quota up,
no refill until tomorrow; unanswered ones carry over first, kept in device_settings
`reviewDeck`, not synced); Done / Again buttons, fixed
steps 1, 3, 7, 14, 30, 60, 120 days; progress synced; desktop only (not on the phone).
Each card also has a shortcut (dig: "Start 5 Whys" navigates with router state
`{openWhys: true}`, `features/whys/openWhys.ts`, and `WhysPanel` opens the dialog; link:
"Link them…" opens `RelationDialog`). **No auto-Done**: a shortcut never answers the card.
AI reviews (`@km/core` aiReview.ts, hub `apps/server/src/ai/`, `GET /api/hub/ai-reviews`, device `GET
/ai-reviews`, `features/aiReview/`), the user's design: **the hub** runs it daily from `KM_AI_REVIEW_HOUR`
on the newest pushed version, up to 3 notes, one each way: last worked on, in a stuck field, random;
**review only** (no chat, no changes to the graph), shown on the Review tab and the note's page (not on
the phone). Kept in the hub's own table `ai_reviews`, never in a version: a hub that wrote to the graph
would leave every device behind daily. Another AI must stay easy to swap: `AiProvider`
(`ai/provider.ts`), one OpenAI-compatible implementation set by `KM_AI_*`; send no provider-specific
options. The key lives only in the hub's `.env`; tests and e2e must never use it (`KM_AI_API_KEY: ''`
in playwright.config.ts). `npm run dev` runs with `--no-ai`. A note's page also has a **Review this note** button
(`POST /api/hub/ai-reviews`, pick `asked`, `Alt+R`, the user asked for it): the pushed version, never the
unpushed one; kept like the others, never written into the note; its own cap `AI_REVIEW_MAX_ASKED`. Each request is written
down before it is sent (`MAX_CALLS` a day, restarts included): keep it so, every one costs money. Reviews use plain everyday words, technical terms only where needed
(the user's wish; theirs are in English: `KM_AI_LANGUAGE=English` in the hub's `.env`). A note
isn't sent again unchanged for 30 days (`fingerprint`).
Wikilinks (`@km/core` wikilinks.ts, engine `wikilinkRepository`, `POST
/nodes/:id/wikilinks`), the user's design: `[[Title]]` / `[[Title|text]]` are text links
only, **no edges**; unknown titles stay plain text; mentions of other titles (any case,
whole words, ≥ 3 chars) are rewritten to `[[...]]` **only once a node is settled**
(leaving a node page you edited, or creating one on the graph), never while typing;
renaming rewrites `[[Old]]` → `[[New]]` in other nodes (the PATCH records the first old
title in device_settings `wikilinkRenames`, replayed at start-up and before a push, cleared by a pull). An
open editor takes text rewritten elsewhere only if it has no unsaved edits.
Short names (`@km/core` names.ts, the user's design): a note may have `shortTitle` ("ISA")
in its own field next to the title; **one name is shown**, chosen per note (`showShort`,
synced; not a global switch). Show `displayTitle(node)` wherever a note is named, never
`node.title` (the editor's title field aside); AI prompts use `fullName`. Stored in
`nodes.props` under `km.shortTitle` / `km.showShort` (no format change, old hashes kept),
which the API never shows in `props`. Search, Ctrl+P and wikilinks take both names; a
title beats another note's short name (unless only the short one matches in exact case); short names are auto-linked in their exact case only.
On the graph, wikilinks are dashed lines (graph settings `showWikilinks`, default on)
that are **drawn only**: kept out of the `edges` state that drives forces, dot sizes,
hover and selection; none where a real edge joins the pair. The node page's **local
graph** (`features/graph/LocalGraphPanel.tsx`, editable page only) has its own depth
(`km.localGraph.depth`, 1–3), separate from Link check's, and always arranges itself.
`linkMentions` must stay idempotent and linear (a 1 MB node settles in well under 1 s):
unit-tested.
Note search (sidebar / phone Nodes tab; `@km/core` search.ts, `GET /nodes/search`; the user
asked for it): titles **and text**, every word must occur, title matches first, then by
last edit, with a quote from the text. Letters typed plain find marked ones ("duong" →
"đường"); marks that are typed must be there, the text may have more (so a word matches
while it is typed), a tone on either vowel of a pair (hòa = hoà). Matched in JS, not SQL: LIKE only folds ASCII.
The graph's tag colours (graph settings `colorByTag`, default on; the user's choice): a dot
shows its **own** tags' colours, mixed into one that stays vivid (`blendColors`; the user found
slices ugly); only dots without a coloured tag take a paler
blend from their neighbours. Any tag may pick a colour; without one it gets a shade of its
parent's (siblings spread wide in hue, to tell dots apart). The best-linked dots get a ring
and glow (`hubs`, default 5): the user missed it when it was gone, keep it.
Learning statistics (`@km/core` stats.ts, `GET /stats`, tab `/stats`, `features/stats/`; the user asked
for it): new notes per week, level-ups, neglected fields (14 days). **Derived on read**, no history
table: past levels use creation times with today's text, tags and level table. Not in the phone app;
on narrow screens it is linked from the Fields tab (the bottom bar is full).
Phone app, server not reached: `UnreachableCard` on the Server tab suggests Tailscale (opens it, retries
on coming back); no network is said as such.
Path between two notes (`@km/core` path.ts, `PathPanel`, `Alt+P`, the main graph's dot menu; the user
asked for it): fewest real links, either way along them, no wikilinks; lit through
`GraphHighlight.path`, which wins over hover. Not in the phone app.
Undo of deletes (`features/undo/`, `POST /restore`): notes, links, tags, and a link's moved end; whatever went with a
note shares its tombstone time and comes back by it. Every delete of these goes through
`useUndoToast`. On the canvas, Delete with dots selected **asks about the dots**; it must
never delete React Flow's connected edges silently (that lost data once). A link's end can be
dragged onto another dot (`edgeMove.ts`, `PATCH /edges/:id {fromId|toId}`); dropped elsewhere it
goes back.

Architecture and sync (the user's design, don't re-ask): like git + GitHub. **One
server, the hub** (reached over the owner's Tailscale network) hosts the web app and keeps numbered **versions of the
whole graph** (SHA-256 hash, device, time; `KM_HUB_KEEP_VERSIONS`). **Each device
(browser, phone app) keeps its own copy and does all processing locally**; the hub
never edits data. **Manual** Push / Pull, **no merging**: whoever pushes last wins,
older versions stay in the history. Others only see changes after a push, and only get
them by pulling. Overwriting either side always asks first (push over a hub version not
pulled; pull over unpushed changes). When the hub has a newer version and the user
edits, warn **once** per version, then let them edit. Offline: say so in the title bar
(especially on the phone), never block. Durability: the copy lives in OPFS (persistent
storage requested), optionally mirrored to a file the user picks on disk (Chrome/Edge),
and closing with unpushed changes asks first. Dropped by the user: QR codes /
device-to-device copy, **Backup Now** and its restore (the hub's versions are the shared
history). **Restoring a hub version** is a different, accepted feature (the only undo
after a bad forced push): the Sync dialog's Version history (desktop only, never on the
phone) → `POST /sync/restore {version, force}` replaces the local data (pull's checks:
SYNC_LOCAL_CHANGES unless forced), then records the hub's **newest** version as synced,
so the device reads as changed and a plain push makes the restored data the newest
version. Pruning stays "keep the newest N". **Push is idempotent**: the hub answers 200
with its head when the pushed hash equals the head's, before the SYNC_BEHIND check (a
retry after a lost answer), and the status adopts the head whenever local data equals
it, whatever `synced` held. Pull and restore replace data and mark synced in one
transaction. **No sign-in at all** (TOTP pairing, device tokens, `KM_AUTH`, `auth:setup`
and `hub:devices` are gone): see Network and read-only. Connecting to another address
keeps the device's `synced` baseline (a different hub refuses the push: SYNC_BEHIND).

Docs (English): `README.md` describes the product's features for a reader (no install
steps, plain wording, no hype); `INSTALL.md` holds setup, configuration, the hub and the
Android build. A user-visible feature change updates the README; a new env var, command
or setup step updates INSTALL.md.

## Layout

- `packages/core`: zod schemas, shared types, pure domain logic (tag tree, cycle
  check, EXP, sync types). No I/O. Everything imports it as TS source.
- `packages/engine`: the graph's storage and logic over **any SQLite** with
  node:sqlite's shape (`database.ts` `Database` interface): migrations, transaction
  helper, `repositories/` (all graph SQL lives here), snapshots (canonical JSON +
  pure-JS `sha256.ts`), the device side of sync (`sync/`: `HubClient` maps hub errors to
  502 + reason, never 401), markdown export, and `localApi.ts`: the app's whole API
  (`/nodes`, `/edges`, `/tags`, `/whys`, `/exp`, `/graph`, `/sync/*`, ...) answered
  in-process. Errors: throw `AppError` subclasses; `toErrorResponse` maps them to
  `ApiErrorBody`. No `node:` imports outside tests (`testing/` uses node:sqlite).
- `apps/server`: the **hub** only. Fastify + `node:sqlite` (Node ≥ 24, no native deps).
  `http/routes/hubRoutes.ts` (GET head, latest, config, versions (the kept versions'
  metadata, newest first), versions/:n (one version's snapshot JSON, the stored gzip
  bytes as they are when the client accepts gzip; 404 `HUB_VERSION_GONE`); POST versions
  with an optional `deviceName`; head and config carry `app: 'knowledge-manager'` +
  `snapshotFormat`, which devices check; the JSON/Origin write hook),
  `http/hostGuard.ts`, `repositories/hubRepository.ts` (versions; async zlib, compress
  before the head check so check + insert stay await-free), `hash.ts` (node:crypto
  SHA-256 injected into `snapshotHash`; the engine stays node-free), `seed.ts` (an old server's
  graph tables become version 1 once), static web app. The graph tables still exist in
  the hub's DB (shared migrations) but nothing writes them after seeding.
- `apps/web`: React + TanStack Query + React Flow + CodeMirror, installable PWA.
  `api/client.ts` → `local/engine.ts` (page side) → `local/worker.ts` (a Worker running
  `@km/engine` over SQLite WebAssembly, `@sqlite.org/sqlite-wasm`, OPFS SAH pool, one
  tab at a time; `wasmDatabase.ts` adapts it to node:sqlite's shape; hub requests go
  out through the page so the phone's native HTTP is used; every call gets an answer,
  `failureReply` when handling throws, and `local/channel.ts` fails every waiting and
  later call once the Worker dies: no timeouts) → `api/queries.ts` (hooks +
  query keys) → `features/*`. `features/local/` = start-up gate (insecure address /
  busy / memory-only states), file on disk, markdown export; `features/sync/` = dialog,
  `ServerForm` (address, Test = `GET /sync/probe`, Connect) shared with the Server page
  (`/server`), title-bar indicator, edit warning. VS Code-style shell (`App.tsx`, icons in
  `components/icons.tsx`). The 3D graph (`features/graph/Graph3D.tsx`) is
  **experimental**: parked, not feature-complete, and hidden: the 2D | 3D switch and
  `km.graph.toggle3d` exist only in dev builds or with `localStorage km.experimental3d`
  set (e2e `graph3d.spec.ts` sets it). Yes/no questions use `components/ConfirmDialog.tsx`,
  never `window.confirm`.
- `apps/mobile`: Capacitor 8 Android app. Ships the built web app (`webDir:
../web/dist`; `mobile:sync` builds it first); the same engine runs **read-only**
  (pull-only device, own OPFS pool `km-phone`). `CapacitorHttp` is on, so hub requests
  skip CORS and mixed-content blocking. `android/` is generated by `cap add android`;
  the only hand edits are the version in `app/build.gradle` and `AndroidManifest.xml`
  (`usesCleartextTraffic`, `allowBackup=false`, `<queries>` for Tailscale,
  `ACCESS_NETWORK_STATE`). Native plugins (`@capacitor/app-launcher`, `@capacitor/app` for the Back button) are dependencies of
  `apps/mobile` only; the web app calls them on the injected bridge (`sync/tailscale.ts`, `features/phone/backButton.ts`). Lint and Prettier ignore `apps/mobile/android`. Not in Docker.
  Gradle wrapper is pinned to **9.1.0** (Capacitor's 8.14.3 can't run on Android
  Studio's bundled JDK 25); re-check it after `cap` upgrades. CLI build:
  `npm run mobile:apk` (`apps/mobile/build-apk.ts`: sync, Gradle, copy) →
  `apps/mobile/dist/knowledge-manager-<versionName>.apk`; finds the SDK and JDK itself.
- `e2e/`: Playwright, desktop Chrome + Pixel 7 profile, against a hub on an in-memory
  DB. Every test gets a fresh browser context, so its local data starts empty. Test
  data goes through the page's own engine (`window.__kmEngine`, `Api` in fixtures.ts);
  the `page` fixture swaps `page.request` so `/api/...` reaches the engine and
  `/api/hub/*` the server. Hub versions accumulate across tests: never assume version
  numbers. Phone specs use `phoneWithCopy` (connects on the Server tab, pulls, then goes
  to the graph) or `connectOnServerPage`.
- A new synced table must join `snapshotRowSchemas` (`@km/core` sync.ts). A purely
  additive table goes in `OPTIONAL_TABLES` (left out of the JSON while empty, so older
  versions keep their hash; the user chose this over bumping); changing an existing
  table's columns still bumps `SNAPSHOT_FORMAT`. An old phone APK can't read a snapshot
  with a new table's rows: rebuild it.

## Commands

```sh
npm run dev         # hub :4317 + vite :5173 (proxy /api), localhost only
npm run mobile:sync # builds the web app and copies it into the Android project
npm run mobile:apk  # the APK, as apps/mobile/dist/knowledge-manager-<versionName>.apk
npm run mobile:open # Android Studio (Run ▶); mobile:run deploys with the SDK on PATH
npm run check       # typecheck + lint + prettier + unit/API tests (must pass before "done")
npm run test:e2e    # builds web, starts a hub, runs Playwright
npm run build && npm start   # production: the hub serves apps/web/dist on :4317
npm run docker:up   # same production setup in one container (compose.yaml), data in a named volume
```

CI: `.github/workflows/test.yml` (GitHub Actions) runs `npm run check` and `npm run test:e2e`
on push to `master` and on PRs. A deploy workflow is not set up yet (the user parked it).

Shell quirk on this Windows machine: vitest fails under Git Bash ("failed to find the
runner"); run `npm run check` / tests from PowerShell. Prettier flags the user's own
untracked `.vscode/settings.json`: leave it alone (don't format or commit it).

Docker image: multi-stage `Dockerfile` (build web → runtime with server prod deps only,
runs as `node`, healthcheck on `/api/health`). Any runtime import in `apps/server` must be
a `dependencies` entry of `@km/server`, `@km/core` or `@km/engine`, or the image breaks.

## Network and read-only

- **No sign-in anywhere** (the user's decision): the hub is reached over the owner's
  **Tailscale** network, `KM_HOST=127.0.0.1` + `tailscale serve --bg 4317` →
  `https://<machine>.<tailnet>.ts.net`. Browsers need that https address (OPFS needs a
  secure context; `features/local/insecure.ts` shows a card on plain http, never
  redirects). `http://100.x:4317` is for the phone app only. All hub routes are open;
  what protects them:
  - **Host guard** (`http/hostGuard.ts`, DNS rebinding): loopback, IP literals (can't
    be rebound), hostnames ending in `.ts.net` (a real suffix match), `os.hostname()`
    (MagicDNS short name) and `KM_ALLOWED_HOSTS` (`*.` patterns). Anything else 403
    `FORBIDDEN_HOST`.
  - **Funnel refusal**: any request with a `Tailscale-Funnel-Request` header is 403.
  - **Write rule** (`hubRoutes.ts` hook, on the matched route
    `request.routeOptions.url`, never a string check on `request.url`): non-GET
    `/api/hub/*` must be `application/json` (else 415 `UNSUPPORTED_MEDIA_TYPE`; this is
    the real cross-site barrier), and a present `Origin` must have the request's Host
    hostname, or be loopback / `*.ts.net` when a proxy set Host to loopback (else 403,
    defence in depth). No custom header, no CORS. Funnel's 403 carries reason `HUB_FUNNEL`.
- The hub can't tell devices apart: a push's optional `deviceName` (else "Unknown
  device") goes into the history; `device_id` is always `'device'`. Old APKs send a
  token header, which is ignored; they can pull while connected but can't connect
  again (clean break: rebuild the APK). A new client meeting an old hub (401) shows
  `HUB_DENIED` ("update the server"). The server only warns about leftover
  `KM_AUTH`/`KM_TOTP_SECRET` and about a wildcard `KM_HOST` (not in Docker:
  `KM_IN_DOCKER=1`).
- `.env` (gitignored, optional; `.env.example` is the template) is loaded by
  `apps/server/src/envFile.ts`, which **never overrides** variables already set.
- Device-local, never synced: `sync_state` (the device's hub link; its `token` column is
  a NOT NULL leftover, always `''`) and `device_settings` (the hub's level table, ...).
  Migration 14 dropped `sessions` and `hub_devices` and blanked the tokens: an older
  hub binary can't open a migrated DB.
- Read-only = the phone app (`isNativeApp()`), enforced **on the device only**: its
  engine refuses writes except sync's own (connect, pull, export, disconnect; restore is
  not one), `push()` and `restore()` throw `READ_ONLY` before any request, and as a
  pull-only device (`pullOnly`) `localChanged` is always false, so a pull never asks
  first and never raises SYNC_LOCAL_CHANGES. `features/readOnly.ts` (`useReadOnly()`) hides every
  editing control, and `NodeView` replaces the editor. A new editing control must check
  `useReadOnly()`. The phone only **views** the graph and nodes: feature panels (5 Whys,
  Link check, anything new) mount only in `NodePage`'s editable branch, never in
  `NodeView`, unless the user asks for one there. Asked for so far: the graph's
  **display** settings, on their own activity-bar tab (`/graph-settings`), never over
  the phone's graph view; and **Sync** (pull only) on its **Server** tab (`/server`):
  the title-bar indicator and the Sync commands go there in the phone app, and the app
  opens there while it has no hub. Read-only empty states link to it. On the read-only
  graph one tap on a dot opens its node (a press that moved is a pan, not a tap);
  editable devices keep double-click; `Enter` opens the focused or only selected dot
  everywhere. The main graph's pan/zoom is kept per tab (`viewportMemory.ts`,
  sessionStorage, written only on user moves) and restored instead of a fit.
- **Send to another server** (`POST /sync/export`, `features/sync/ExportPanel.tsx`, the
  user asked for it, to change hosts): the phone app's Server tab sends its copy to
  another hub. Phone app only, since a browser can't reach a second hub (no CORS). It
  changes neither the copy nor the link; other data there asks first (SYNC_BEHIND),
  and the answer covers only the version shown (`over`, never `force`); the linked hub is
  refused (`EXPORT_SAME_HUB`) unless it is empty, under any of its addresses (heads are
  compared too, when the linked address answers). History and level
  table don't go along.
- Phone layout (`useNarrowScreen()`, `max-width: 800px`: the Android app and narrow
  browsers alike), the user's design: **one view per tab** in the bottom bar: Graph,
  Nodes (`/nodes`: search + list), Fields (`/fields`), Graph settings, **Server**
  (`/server`: address form, status, Pull newest; also shown in the phone app on a wide
  screen), plus Tags and Review when editable. No sidebar, no sidebar toggle, no
  shortcuts tab, no settings gear over the graph. The bar floats above the bottom edge
  (insets from `--safe-*`, `viewport-fit=cover`), icons only, the current tab's name
  shown; toasts and warnings sit above it via `--bottom-ui`. `/nodes`, `/fields` and `/server`
  redirect to `/` on a wide screen (`/server` not in the phone app). Narrow browsers
  keep the Sync dialog from the title bar. New
  Node is an app-level command (`NewNodeCommand`), so it works on any tab. e2e: use
  `showNodeList(page)` / `showFields(page)` (fixtures) before touching the list or
  the fields; they're no-ops on desktop.
- Graph settings (`features/graph/graphSettings.ts`): per-device look of the 2D graph,
  the forces and the push-on-drag, in localStorage, clamped on read; never synced.
  `shading` (lit spheres, a display setting): default on for a fine pointer, **off on
  coarse pointers** (phones), and skipped above `SHADING_MAX_NODES` (300) dots whatever
  the setting.
- New builds: `pwa.ts` registers the service worker (`injectRegister: false`; the new one takes
  over at once) and `UpdateNotice` offers a reload; never reload by itself. The phone app has no
  service worker (its files come with the APK; `pwa.ts` removes an old one).
- Leaving, pushing, pulling, restoring: pending edits are saved first (`saveBeforeSending` /
  `saveBeforeReplacing` in `api/queries.ts`); an edit that can't be saved stops a push (`EDIT_NOT_SAVED`).
- Look (the user's choice: "more 3D", **dark only**, no light theme, no theme switch):
  design tokens live in `apps/web/src/styles/tokens.css` (plain `:root`, imported before
  `styles.css`); `theme/palette.ts` mirrors its literal colours and
  `theme/contrast.test.ts` holds them to WCAG AA and to tokens.css (change both). Use
  tokens (`--surface-*`, `--elev-*`, `--shadow-inset`, `--r-*`, `--dur-*`,
  `--focus-ring`), not ad-hoc shadows or durations. Focus: every `:focus-visible` gets
  `--focus-ring` (or `--focus-ring-inset` on rows and bars) as a `!important`
  box-shadow over a transparent outline (forced-colors mode paints the outline). **No `@layer`** (xyflow's CSS is
  unlayered and would win) and no stylesheet split. **No `backdrop-filter` over the
  live graph canvas** (graph settings panel, controls, minimap, toolbar, title bar,
  bottom bar stay opaque): it redraws every frame. Buttons are raised by default; flat
  buttons opt out in the "Flat buttons" selector list in styles.css. A `color-mix()`
  needs a plain fallback declared first (old Android WebViews). `::backdrop` gets
  literal values (no custom properties there in older browsers). No `transform` on
  `.km-node` (dot states stack via `--node-ring` / `--node-glow` / `--node-shadow`).
  Editors use `features/node/cmTheme.ts`, not CodeMirror's stock theme.
- React Flow hides a dot (and redraws its links) when its node object has no `measured`:
  rebuilt nodes must carry it over (`toFlowNodes`), and every `<ReactFlow>` needs
  `onNodesChange` to receive it, or the graph blinks on each refetch.
- Auto layout (`features/graph/forceLayout.ts`, d3-force; the user wanted Obsidian's
  self-arranging graph): on by default; positions come from the simulation and are
  **not saved in the graph** (a moving layout would always look like an unpushed change).
  The main graph remembers them per device (`layoutMemory.ts`, localStorage) and doesn't run
  the forces on opening while dots, links and forces are the same; otherwise most steps run
  before the first draw (`warmUp`), as drawing each one made phones lag. "Arrange anew"
  (`km.graph.rearrange`, `Shift+2`; the user asked for it) bursts them out again: not in the phone app. With it
  off, the old hand layout applies (saved positions, push-on-drag). e2e specs turn it
  off by default in the `page` fixture; `forces.spec.ts` turns it on.

## Rules

- **Validate at the boundary** with schemas from `@km/core` (`strictObject`, so unknown
  keys are 400s). Never redeclare an API type in web or server.
- **Data is sync-ready**: UUIDv7 ids, every write bumps `updated_at` strictly upward
  (`MAX(updated_at + 1, :ts)` in SQL, `nextTimestamp` in JS: the status poll's
  `snapshotFingerprint`, counts + tombstone counts + sum of `updated_at`, must move on
  every write, even in the same millisecond), deletes are tombstones (`deleted_at`), and
  every read filters `deleted_at IS NULL`.
- **Migrations are append-only.** Never edit an entry in `migrations.ts` once _any_
  database has run it, the user's dev DB (`~/.knowledge-manager/km.sqlite`) included,
  even if it was never committed. Rewriting migration 6 broke sign-in; 7 repairs it.
- PATCH semantics: `undefined` = leave as is, `null` = clear.
- Multi-statement writes go through `transaction(db, fn)`.
- Web: queries and mutations run with `networkMode: 'always'` (main.tsx): they are answered on
  the device; TanStack's default pauses them offline, saves included.
- Web: no `fetch` outside `api/client.ts` and `local/engine.ts` (the engine's hub
  requests); mutations invalidate via the `keys` factory.
- Web i18n: no user-visible literal strings in components (text, `aria-label`, `placeholder`,
  `title`). Add the key to `i18n/locales/en.json` **and** `vi.json`, use `useI18n().t`/`tx`.
  Show errors with `errorText(err)`, never the raw server message. API errors that need a
  specific message get an `ApiErrorReason` (`@km/core`) instead of client-side string matching.
  Add new codes/reasons to `API_ERROR_CODES` / `API_ERROR_REASONS` plus `error.code.*` /
  `error.reason.*` keys (a unit test checks every one has a message).
  E2E runs with `locale: en-US`; English labels in specs are intentional.
- Web commands (VS Code style, `src/commands/`): every user action worth a shortcut is a
  `CommandSpec` in `catalog.ts` (id, i18n title/category, default `keys` with `Mod`), and
  the component that can perform it registers it with `useCommandHandler`. The palette only
  lists commands that currently have a handler. Defaults must not conflict (unit-tested).
- Tests: every new local API route gets tests via the engine's `createTestApp`
  (`@km/engine/testing`); hub routes via the server's `createTestApp` (`app.inject`);
  every user-facing flow gets an e2e spec using role/label locators, not CSS, where
  possible.

## Implementer ↔ Critic loop

There is a dedicated reviewer agent: `.claude/agents/critic.md`. After any
non-trivial change:

1. Implement and get `npm run check` (and e2e if UI changed) green.
2. Ask the **critic** subagent to review the change.
3. For each finding: fix it, or rebut it with evidence. "I disagree" is not a rebuttal.
4. Repeat until the critic returns `APPROVE WITH NITS` or only contested items remain;
   report contested items to the user so they can decide.
