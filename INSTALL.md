# Installing and running Knowledge Manager

What the app does is in the [README](README.md). This file covers setting up the hub,
connecting devices, configuration, and building the Android app.

How it fits together: **one server, the hub**, hosts the web app and keeps the versions
devices push. Each device (a browser, the Android app) keeps its own copy of the graph
and does all the work on it; it only talks to the hub to push and pull. There is no
sign-in: devices reach the hub over your private [Tailscale](https://tailscale.com)
network.

- [Requirements](#requirements)
- [Option 1: Docker](#option-1-docker)
- [Option 2: from source](#option-2-from-source)
- [Reaching the hub over Tailscale](#reaching-the-hub-over-tailscale)
- [Configuration](#configuration)
- [AI reviews](#ai-reviews)
- [Fields and levels table](#fields-and-levels-table)
- [The hub](#the-hub)
- [Android app](#android-app)
- [Upgrading from a version with pairing codes](#upgrading-from-a-version-with-pairing-codes)
- [Security notes](#security-notes)
- [Development](#development)

## Requirements

- **Docker** (option 1), or **Node.js 24 or newer** (option 2). The server uses Node's
  built-in SQLite, so there are no native modules to compile.
- **Tailscale** on the hub machine and on every device that syncs with it (only needed
  to reach the hub from other devices).
- On the devices: a current browser. Chrome or Edge for the file features (saving the
  copy to a file on disk, exporting markdown into a folder).

## Option 1: Docker

```sh
git clone git@github.com:threezinedine/ntt-knowledge-app.git
cd ntt-knowledge-app
docker compose up -d --build     # or: npm run docker:up
```

Open http://localhost:4317. The hub's versions live in the Docker volume
`knowledge-manager-data` and survive restarts and rebuilds.

```sh
npm run docker:logs     # follow the logs
npm run docker:down     # stop (data is kept)
docker compose down -v  # stop AND delete the hub's versions
```

The container is published on `127.0.0.1` only. To reach it from other devices, run
`tailscale serve --bg 4317` **on the host** (see
[below](#reaching-the-hub-over-tailscale)). Never set `KM_PUBLISH_ADDR=0.0.0.0`: the hub
has no sign-in, so anyone on your network could read and overwrite it.

`compose.yaml` reads these from the shell or from `.env` next to it:

| Variable               | Default     | Purpose                                                                   |
| ---------------------- | ----------- | ------------------------------------------------------------------------- |
| `KM_PORT`              | `4317`      | Port on the host                                                          |
| `KM_PUBLISH_ADDR`      | `127.0.0.1` | Host address the port is published on. Keep it on `127.0.0.1`             |
| `KM_ALLOWED_HOSTS`     | _(empty)_   | Extra hostnames (`*.ts.net` and IP addresses are allowed already)         |
| `KM_PUBLIC_URL`        | _(empty)_   | The hub's `https://…ts.net` address, offered to browsers on insecure ones |
| `KM_HUB_KEEP_VERSIONS` | `100`       | How many versions to keep                                                 |
| `KM_LOG_LEVEL`         | `info`      | Server log level                                                          |

Inside the container the database is `/data/km.sqlite` and the level table, if you add
one, is `/data/level-config.json`.

## Option 2: from source

```sh
git clone git@github.com:threezinedine/ntt-knowledge-app.git
cd ntt-knowledge-app
npm install
npm run build
npm start              # http://127.0.0.1:4317
```

No `.env` is needed. The hub's database is `~/.knowledge-manager/km.sqlite` by default.
It is created on first start, and schema migrations run automatically.

**Coming from an earlier version** (where the server held the graph and the browser
edited it there): on the first start, the server's graph becomes the hub's version 1.
Connect each device and pull it.

## Reaching the hub over Tailscale

The hub has no sign-in, so it must only be reachable by your own devices. Tailscale
gives it a private HTTPS address that only devices on your tailnet can open:

1. Install Tailscale on the hub machine and on every device (PCs, phone), signed in to
   the same tailnet.
2. In the Tailscale admin console, under DNS, enable **MagicDNS** and **HTTPS
   certificates**.
3. Keep the hub on loopback (`KM_HOST=127.0.0.1`, the default) and, on the hub machine,
   run:

   ```sh
   tailscale serve --bg 4317
   ```

4. Open `https://<machine>.<tailnet>.ts.net` on every device: in the browser, and in the
   phone app's **Server** tab. A browser needs this HTTPS address to keep its copy (it
   can't store data on a plain `http://` address from another machine, and says so).

Good to know:

- `http://100.x.y.z:4317` (the hub's Tailscale IP) works only for the phone app, and only
  when the hub listens on that IP (`KM_HOST=100.x.y.z`). Browsers need the `https://`
  name.
- **Never use `tailscale funnel`**: it puts the hub on the public internet. The hub
  refuses every request that comes through Funnel.
- Anyone on your tailnet can read and overwrite the hub. Use Tailscale ACLs to limit
  port 443 of the hub machine to your own devices, and don't share the hub machine with
  other people's tailnets.
- `ts.net` names appear in public Certificate Transparency logs (the name, not your
  data).
- `npm run dev` listens on localhost only; for other devices, run the production build
  and serve port 4317.
- The hub only answers to hostnames it knows: loopback, IP addresses, `*.ts.net`, the
  machine's own name, and `KM_ALLOWED_HOSTS` (DNS-rebinding guard). Writes must be JSON
  (a page on another site can't send that without the hub's consent, which it never
  gives) and, from a browser, come from the hub's own address.

## Configuration

The server reads the repository-root `.env` at start-up, if there is one (see
[`.env.example`](.env.example)). Variables already set in the environment win over the
file.

| Variable               | Default                            | Purpose                                                                                                                                                                          |
| ---------------------- | ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `KM_HOST`              | `127.0.0.1`                        | Bind address. Keep it on loopback and use `tailscale serve`; the server warns about `0.0.0.0`                                                                                    |
| `KM_PORT`              | `4317`                             | HTTP port                                                                                                                                                                        |
| `KM_DB_PATH`           | `~/.knowledge-manager/km.sqlite`   | The hub's SQLite file (`:memory:` for a throwaway one)                                                                                                                           |
| `KM_STATIC_DIR`        | `apps/web/dist`                    | Built web app to serve                                                                                                                                                           |
| `KM_ALLOWED_HOSTS`     | _(empty)_                          | Extra hostnames accepted in the `Host` header, comma-separated; `*.example.lan` matches subdomains. Loopback, IP addresses, `*.ts.net` and the machine's name are always allowed |
| `KM_PUBLIC_URL`        | _(empty)_                          | The address browsers should open (e.g. `https://my-pc.your-tailnet.ts.net`); a browser on an insecure address gets a link to it                                                  |
| `KM_HUB_KEEP_VERSIONS` | `100`                              | How many versions the hub keeps; older ones are dropped                                                                                                                          |
| `KM_LEVEL_CONFIG`      | `level-config.json` next to the DB | The fields and levels table                                                                                                                                                      |
| `KM_LOG_LEVEL`         | `info`                             | Server log level                                                                                                                                                                 |

## AI reviews

The hub can have an AI review up to three notes a day (see the
[README](README.md#ai-review)). It is off until it has a key. To turn it on, make an API
key at your AI service (for DeepSeek: https://platform.deepseek.com, which needs some
credit), put it in `.env` at the repository root (gitignored, never commit it) and start
the hub again (`docker compose up -d`, or restart `npm start`):

```sh
KM_AI_API_KEY=your-key
```

**The notes picked are sent to that service**: their title, tags, text, links and 5 Whys,
and the title and first 500 characters of each note they link to. Nothing else is, and
nothing without a key. `npm run dev` never does it, so it can share the `.env`; run only
one real hub with the key, as each one makes its own reviews.

| Variable            | Default                    | Purpose                                                                           |
| ------------------- | -------------------------- | --------------------------------------------------------------------------------- |
| `KM_AI_API_KEY`     | _(empty: off)_             | The key                                                                           |
| `KM_AI_BASE_URL`    | `https://api.deepseek.com` | The service's address, up to and without `/chat/completions`                      |
| `KM_AI_MODEL`       | `deepseek-flash`           | The model's name at that service                                                  |
| `KM_AI_REVIEW_HOUR` | `6`                        | The hour (0-23) it starts from; a hub that was off then catches up later that day |
| `KM_AI_LANGUAGE`    | `Vietnamese`               | What the reviews are written in                                                   |
| `KM_TIME_ZONE`      | `Asia/Ho_Chi_Minh`         | Docker only: the time zone of that hour                                           |

To change to another service, change the address, the model and the key: any service with
an OpenAI-compatible chat completions API works (OpenAI `https://api.openai.com/v1`,
OpenRouter `https://openrouter.ai/api/v1`, a local Ollama `http://localhost:11434/v1` with
any text as the key; from Docker, a service on the host itself is
`http://host.docker.internal:11434/v1`, which on Linux also needs an `extra_hosts` line in
`compose.yaml`). When a review fails, the Review tab says why, and the hub tries again an
hour later, or as soon as it starts with other AI settings. Those daily
reviews take at most 8 requests a day, failed ones included (changing the address, model or
key starts the count again). Reviews asked for on a note's page come on top: at most 20 a
day, whatever the settings.

## Fields and levels table

How much EXP a note earns, and how much each level needs, is set on the hub; the app
has no screen for it. Devices fetch it when they connect and pull, so EXP counts the
same everywhere. To change it, copy
[`level-config.example.json`](level-config.example.json) to `level-config.json` next to
the database (`/data/level-config.json` in Docker), edit it and restart.

| Key                    | Default                | Meaning                                                                              |
| ---------------------- | ---------------------- | ------------------------------------------------------------------------------------ |
| `expPerNode`           | 10                     | EXP every tagged node earns                                                          |
| `wordsPerExp`          | 20                     | One bonus EXP per this many words of content...                                      |
| `maxContentExpPerNode` | 50                     | ...up to this much per node                                                          |
| `expPerWhy`            | 5                      | EXP for an answered top-level 5 Whys question; each level deeper earns twice as much |
| `maxWhysExpPerNode`    | 200                    | Cap on 5 Whys EXP per node, all sessions together                                    |
| `expPerLink`           | 5                      | EXP for each other note it is linked to (both ends earn it; counted once per pair)   |
| `maxLinksExpPerNode`   | 50                     | Cap on link EXP per node                                                             |
| `levelThresholds`      | 50, 150, 300, 500, ... | Total EXP needed for level 2, 3, ... (strictly increasing)                           |
| `bottlenecks`          | every third level      | Levels a field can't leave without this much EXP from text and from 5 Whys           |

`bottlenecks` is a list such as
`[{ "level": 3, "content": 2, "whys": 28, "notes": 3 }]`, in order of level: the EXP
needed from text and from 5 Whys, and the notes to spread them over (1 if left out): each note
counts for no more than its share of either, rounded up. It is taken as it is; `[]` turns bottlenecks off. Left out, they are
worked out from the rest of the table: 10% of the next level's EXP at level 3, 20% at level
6, up to half from level 15 on; 5% of it from text, the rest from 5 Whys (all from one of
them if the other earns nothing), over at least as many notes as the level's number. With the default table:

| Stuck at level | Text EXP | 5 Whys EXP |
| -------------- | -------- | ---------- |
| 3              | 2        | 28         |
| 6              | 11       | 199        |
| 9              | 34       | 641        |
| 12             | 78       | 1482       |
| 15             | 150      | 2850       |

Missing keys use the defaults. An app built before the two link keys existed can't read the
table of a newer hub and counts with the defaults, and one older than 1.5 knows no
bottlenecks, so it shows higher levels: rebuild the APK after updating the hub. A broken file stops the server with a message that says
what is wrong.

## The hub

The hub keeps **versions of the whole graph** (notes, links, tags, layout, 5 Whys),
compressed, each with its number, a SHA-256 hash, the name of the device that pushed it
and when. Pushing over a version a device hasn't pulled is refused unless the user
confirms; the older version stays in the history.

**Connecting a device**: open the hub's address in the browser, then _Sync…_ in the
command palette (or _Sync_ in the title bar). On the hub's `https://` address it is
filled in already: press **Connect**. **Test** checks an address without saving
anything. The device's name, shown in the hub's history, is under _Advanced_. The first
device pushes; the others pull. On a phone-sized screen, the **Server** tab does the
same.

Connecting again to another address keeps what this device last synced: if that
address is a different hub, pushing there asks first.

**Backups**: the hub's database file is the history of every device's pushes. Copy
`km.sqlite` (with the server stopped, or with `sqlite3 km.sqlite ".backup copy.sqlite"`)
if you want a copy elsewhere. Each device can also keep its own copy in a file on disk
(_Save This Device's Copy to a File…_).

Devices on different app versions can only sync if the data format matches; the app
says so when it doesn't.

## Android app

`apps/mobile` is a Capacitor app that carries the web app and a read-only copy of your
graph, pulled from the hub. It is meant for sideloading onto your own phone.

The app carries its own copy of the web app, so it doesn't update with the hub. After
updating the hub, rebuild and reinstall it: an older app may fail to pull data written
by newer features (for example review progress).

One-time setup: install [Android Studio](https://developer.android.com/studio); it
brings the Android SDK and a JDK. On the phone, enable developer options (tap _Build
number_ seven times) and turn on _USB debugging_.

Build and install:

```sh
npm run mobile:sync     # builds the web app and copies it into the Android project
npm run mobile:open     # opens Android Studio: press Run with the phone plugged in
npm run mobile:run      # or deploy directly, with the Android SDK on PATH
```

Or build an APK without opening Android Studio (Linux, macOS and Windows), then copy it to
the phone:

```sh
npm run mobile:apk      # → apps/mobile/dist/knowledge-manager-1.2.apk
```

It finds the SDK and JDK where Android Studio puts them; set `ANDROID_HOME` and
`JAVA_HOME` if yours are elsewhere. The version in the name is `versionName` in
`apps/mobile/android/app/build.gradle`. The APK is signed with this computer's debug key: an
app built on another computer must be uninstalled first.

The Gradle wrapper is pinned to 9.1.0 so it runs on Android Studio's bundled JDK.

The app opens on its **Server** tab until it is connected: turn Tailscale on, enter the
hub's address (`https://<machine>.<tailnet>.ts.net`), **Connect**, then **Pull newest**.
The phone only pulls from that hub; it never pushes to it. Rebuild the app after updating
the code; the copy on the phone stays.

To move to another hub from the phone:

1. **Push** from every computer to the old hub, then **Pull newest** on the phone.
2. Start the new hub, then use **Send to another server** on the phone's Server tab.
3. Open the new hub's address in each browser, connect and **Pull**: a new address starts
   with an empty copy there.
4. Change the address on the phone's Server tab.

If the old hub is already gone, the phone sends the copy it has; edits a computer never
pushed are not in it. The version history and `level-config.json` don't go along.

## Upgrading from a version with pairing codes

- **Upgrade the hub first**, then reload every browser tab or installed web app. A new
  app talking to an old hub says the server still asks for sign-in.
- **Rebuild and reinstall the phone app.** An old phone app keeps pulling while it stays
  connected, but it can't connect again.
- **Each address has its own copy.** A browser keeps a separate copy per address
  (`http://localhost:4317`, `http://192.168.1.20:4317` and
  `https://my-pc.tailnet.ts.net` are three copies). Push from the old address _before_
  you open the `ts.net` address, then pull there. Anything not pushed stays behind at the
  old address.
- `KM_AUTH` and `KM_TOTP_SECRET` in `.env` do nothing any more and can be deleted (the
  server logs a reminder while they are set).
- The hub's database is migrated (paired devices and sessions are dropped; your versions
  stay). An older hub build can't open it afterwards.

## Security notes

- The hub has **no sign-in**. Its protection is your Tailscale network: keep it on
  loopback behind `tailscale serve`, never on `0.0.0.0` or Funnel, and limit who can
  reach it with ACLs.
- The hub only answers known hostnames (DNS-rebinding guard), refuses Funnel requests,
  and only takes writes sent as JSON, which a web page on another site can't send to it
  (the browser would have to ask first, and the hub never says yes). A browser's write
  must also come from the hub's own address (when a proxy has hidden that address:
  loopback, this machine's own `*.ts.net` name or `KM_PUBLIC_URL`).
- Read-only is enforced on the phone itself: the hub can't tell devices apart.
- With an AI key set, the hub sends up to three notes a day to that service (see
  [AI reviews](#ai-reviews)). The key stays on the hub; no device ever gets it.
- Each device's copy is as safe as that device: anyone using its browser profile can
  open it, and so can anyone with a file it was saved to.

## Development

```sh
npm run dev         # hub :4317 + Vite :5173 (proxy /api), localhost only
npm run check       # typecheck + ESLint + Prettier + unit tests
npm run test:e2e    # builds the web app, starts a hub on an in-memory DB, runs Playwright
```

End-to-end tests run twice: desktop Chrome and a Pixel 7 touch profile. Tests that need a
mouse, a hardware keyboard or the clipboard are skipped on the touch profile, with the
reason in the test.

GitHub Actions (`.github/workflows/test.yml`) runs both on every push to `master` and on
pull requests: `npm run check` in one job, the Playwright suite in another (its report is
uploaded when it fails).

On Windows, run the unit tests from PowerShell (Vitest fails to start under Git Bash).
Architecture and conventions are in [`CLAUDE.md`](CLAUDE.md).
