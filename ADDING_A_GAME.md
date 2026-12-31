# Adding a game to cheetahmoongames.com

Each game lives in its own GitHub repo and runs as its own Cloud Run service at `<subdomain>.cheetahmoongames.com`, like [The Boxer](https://github.com/mrkyle7/the-boxer). Adding one takes four steps:

1. **Create the game's repo** with `scripts/new-game.sh`. You get a working skeleton with the deploy workflow already filled in.
2. **Add the game in this repo:** an entry in `terraform/games.tf`, its storage bucket in `terraform/<name>.tf`, and a card on the home page, in one pull request. Merging it creates the game's Cloud Run service, image registry, bucket, subdomain, DNS record, and its IAM permissions.
3. **Deploy the game** by pushing to its `main`, once step 2 is applied.
4. **Wait for HTTPS** on the new subdomain.

The example adds a game called **Snap** at `snap.cheetahmoongames.com` from the repo `mrkyle7/snap`.

> **Before the first game added this way:** `github-terraform` must be a verified owner of `cheetahmoongames.com`, or step 2's apply fails with "Caller is not authorized to administer the domain". It's a one-time step; see "Domain ownership" under [Set up by hand](README.md#set-up-by-hand) in the README.

## 1. Create the game's repo

First, know whether the game is **turn-based** or **live** (see [Turn-based or live](#turn-based-or-live)). If whoever asked for the game hasn't said, ask them: it decides what the game needs for pausing, break reminders and notifications, and the script won't run without it.

From this repo, with the [GitHub CLI](https://cli.github.com) signed in (`gh auth login`):

```sh
scripts/new-game.sh snap --kind live --title "Snap"
```

This creates the private repo `mrkyle7/snap`, pushes a skeleton to `main`, and leaves a checkout in `./snap`. It first checks your checkout of this repo is up to date with `origin/master`, so the game starts from the current skeleton; `git pull` if it says it's behind. Options:

| Option | Default | |
| --- | --- | --- |
| `--kind live` or `--kind turn-based` | none: required | Whether it's played in real time or in turns. Written into the game's `CLAUDE.md`. |
| `--title "Snap!"` | from the name, e.g. `snap-attack` → `Snap Attack` | Display name. Letters, digits, spaces and `' ! ? . , & -`. |
| `--subdomain snappy` | the name | Serve at `snappy.cheetahmoongames.com` instead. |
| `--public` | private | Create a public repo. |
| `--owner someone` | `mrkyle7` | GitHub owner for the repo. |
| `--dir path` | `./<name>` | Where to put the local checkout. |
| `--no-github` | | Only write the skeleton locally, to look at it or build on it. |
| `--allow-stale` | | Skip the up-to-date check, e.g. when offline. |

**Naming rules,** which the script checks:
- The name must be at most 23 characters: Google caps account IDs at 30, and the game gets `<name>-run` and `<name>-deploy`.
- The name must be lower case letters, digits and hyphens, starting with a letter.
- The name and subdomain mustn't already be in `terraform/games.tf`.
- `www` and `bartenders` are reserved subdomains.

The skeleton, from `scripts/game-template/`:

| File | What it is |
| --- | --- |
| `server.js`, `public/index.html` | A dependency-free Node server showing a "coming soon" page, with a bar linking back to cheetahmoongames.com and showing who's signed in. It listens on `PORT` and serves `/`, `/healthz` and `/api/me` (who's signed in, and the version number shown in the footer). |
| `public/icon.svg`, `public/icons/`, `public/manifest.webmanifest`, `public/sw.js`, `public/offline.html` | The favicon, app icons, and what makes the game installable. The placeholder icon is the game's initial under the Cheetah Moon. See [Icons and installing](#icons-and-installing). |
| `auth.js` | Tells the game who's playing, from the shared Cheetah Moon sign-in. See [Players and signing in](#players-and-signing-in). |
| `test/` | Its tests (`npm test`) |
| `Dockerfile` | The container Cloud Run runs |
| `.github/workflows/ci-cd.yml` | Tests and a container smoke test on every push. Every push to `main` deploys it (step 3). Every name in it is already set for the game. |
| `CLAUDE.md` | For future Claude sessions in that repo: read this file first, then follow the checklist for getting the game live and the rules the game must keep |

Whatever the game becomes, its container must:
- **listen on the port in `PORT`.** Cloud Run sets it to 8080.
- **serve the game at `/`.** It gets the whole subdomain.
- **keep nothing important on local disk,** which is wiped whenever the instance restarts.

And every game on the site has these, which the skeleton starts you with. Keep them as the game grows:
- **The shared sign-in.** Players use their Cheetah Moon account, through `auth.js`, and the game shows who's signed in or links to sign in. Never build a sign-in, sign-up or password reset of your own: `cheetahmoongames.com/login` does all three. See [Players and signing in](#players-and-signing-in).
- **A link back to cheetahmoongames.com** on the game's main page, like "← Cheetah Moon Games" in the skeleton's top bar, The Boxer's lobby and Bezique's header.
- **The Cheetah Moon in its logo.** Every game's icon, app icons and home page card art have the Cheetah Moon in them, whatever else they show: a gold moon with a cheetah's dark spots. Tests here and in the game check it. See [The Cheetah Moon](#the-cheetah-moon).
- **Its own icons:** a favicon and app icons in the game's own style, replacing the placeholder, plus card art on the home page. See [Icons and installing](#icons-and-installing).
- **Installable as an app** on phones and desktops: a web app manifest and a service worker. See [Icons and installing](#icons-and-installing).
- **The "Buy me a coffee" badge** on the game's main page, linking to `https://buymeacoffee.com/mrkyle7`, like the skeleton's footer. See [Buy me a coffee](#buy-me-a-coffee).
- **A version number in the footer** of the game's main page, beside the badge, like the skeleton's. See [Version number](#version-number).
- **Opens as the app when linked to.** Once a player has installed the game, a link to it (from the home page, a friend's invite, a notification) opens the installed app, not a browser tab. The skeleton's manifest has what this needs. See [Opening as the app](#opening-as-the-app).

And every game must have these as it grows past the skeleton's placeholder page:
- **A quit button** on every screen a player can be on once they're in a game (playing, waiting for others, the results), going back to the game's home screen (its lobby or start page). See [Quitting and pop-ups](#quitting-and-pop-ups).
- **Pop-ups and warnings in the game's own style.** Never the browser's `alert()`, `confirm()` or `prompt()`: they look like an error from the browser, can't be styled, and block the page. The skeleton's tests fail if a page uses them. See [Quitting and pop-ups](#quitting-and-pop-ups).
- **Notifications** for whatever happens while a player isn't looking: their turn, a friend joining their game, a game they're waiting for starting. See [Notifications](#notifications).
- **If it has a leaderboard, a notification for losing a top place on it,** which players turn on from the leaderboard. See [A leaderboard](#a-leaderboard).
- **Break reminders** on every page a player plays on: one script tag, which the skeleton starts with. See [Break reminders](#break-reminders).
- **A pause, for a live game,** that break reminders can trigger, and no reminder mid-level. See [Turn-based or live](#turn-based-or-live).
- **Its own storage bucket,** made with the game in step 2 even if nothing uses it yet, so saving something later (scores, records, notification keys) needs no new infrastructure. See [Give it a storage bucket](#give-it-a-storage-bucket).

## 2. Add the game in this repo

On a branch in this repo:

### Add it to `terraform/games.tf`

The script prints this for you. Add it to `local.games`:

```hcl
locals {
  games = {
    boxer = { ... }

    snap = {
      name        = "snap"              # service, registry, image and account names
      subdomain   = "snap"              # → snap.cheetahmoongames.com
      github_repo = "mrkyle7/snap"      # the only repo allowed to deploy it
    }
  }
}
```

Those three fields are all a simple game needs. The optional ones:

| Field | Default | When to change it |
| --- | --- | --- |
| `max_instances` | `3` | Set to `1` if players must meet on the same server, e.g. rooms kept in memory like The Boxer's. |
| `min_instances` | `0` | Set to `1` to avoid a few seconds' cold start on the first visit, at the cost of paying for an always-on instance. |
| `timeout` | Cloud Run's 300s | Raise to `"3600s"` for WebSocket games so a whole game fits in one connection. |
| `session_affinity` | `false` | `true` sends a returning player to the same instance when there's more than one. |
| `concurrency` | Cloud Run's 80 | How many requests or open WebSockets one instance takes at once. Raise it (The Boxer uses `1000`) for WebSocket games. |
| `cpu` / `memory` | `"1"` / `"512Mi"` | For heavier games. |
| `env` | none | Plain settings for the container, e.g. `env = { MAX_PLAYERS = "6" }`. Don't put secrets here; see below. |
| `secrets` | none | Settings that are secret, e.g. `["SUPABASE_URL", "SUPABASE_KEY"]`. See [Games that need secrets or a database](#games-that-need-secrets-or-a-database). |
| `deploy_branches` | `["main"]` | Branches whose workflows may deploy. Change it only if the game's repo deploys from another branch, e.g. `["master"]`. |

### Give it a storage bucket

Every game gets a Cloud Storage bucket of its own from the start, even if nothing uses it yet: one day it'll want to keep scores, players' records or its notification keys, and a bucket made now means that needs no infrastructure change then. Add `terraform/snap.tf`, like `the-pirates.tf`:

```hcl
resource "google_storage_bucket" "snap" {
  name     = "${var.project_name}-snap"
  location = var.region
  project  = var.project_name

  storage_class               = "STANDARD"
  uniform_bucket_level_access = true
  public_access_prevention    = "enforced"

  labels = { env = var.env, app = "snap", sensitive = "false" }
}

# Read, write, list and delete objects in this bucket only.
resource "google_storage_bucket_iam_member" "snap_run" {
  bucket = google_storage_bucket.snap.name
  role   = "roles/storage.objectUser"
  member = "serviceAccount:${module.game["snap"].run_service_account}"
}
```

and tell the game where it is, in its `games.tf` entry:

```hcl
    snap = {
      ...
      env = { GAMES_BUCKET = "${var.project_name}-snap" }
    }
```

Only `snap-run` can use it. A regional Standard bucket in us-east1 is covered by the Cloud Storage free tier. The game reads and writes it with its own service account, through the metadata server, so there are no keys: The Pirates' `src/store.js` is a dependency-free one to copy (it keeps files in memory when `GAMES_BUCKET` isn't set, for running locally and in tests). Write with a generation check (`ifGenerationMatch`) so one server's save never overwrites another's. Add a lifecycle rule only for files that should expire, and keep it away from anything kept for good.

### Add a card to `site/public/index.html`

Copy one of the `<a class="game ...">` blocks in the `games` section and change:
- the link
- the `aria-label`
- the `data-author`: the first name of whoever made the game, spelled as on their other cards. The "Made by" filter above the games is built from these.
- the `data-added`: the day the card goes live, as `YYYY-MM-DD`. The game gets a "New" badge, and shows under the "New" filter, for the 7 days after it. If the pull request waits a while, set it again before merging. (Don't add a `data-updated`: the deploy does, from the game's own deploys, for the "Recently updated" sort.)
- the title and description
- the artwork: the game's icon, [Cheetah Moon](#the-cheetah-moon) included, in its `<g class="cheetah-moon">` (`site/test/server.test.js` fails without it)

Put any image in `site/public/assets/` and reference it as `/assets/<file>`. Keep images small, around 100 KB. The page's tests check that every `/assets/` file it references exists.

For the button colour, add a rule next to `.bartenders .play` and `.boxer .play`. Make sure white text on it reaches 4.5:1 contrast.

### What IAM the new game gets

Every game needs its own permissions: nothing is shared with other games, and the game's repo can only ever touch its own service. The `games.tf` entry creates all of them, so there's nothing to grant by hand.

- **`snap-run`**, the account the game runs as:
  - read access to its own image registry
- **`snap-deploy`**, the account the game's workflow deploys as:
  - usable only by jobs on `main` of `mrkyle7/snap`. Google Cloud checks this against GitHub's signed token, so a pull request that edits the workflow can't use it.
  - `roles/run.developer` on the `snap` service only: deploy new revisions of it and nothing else
  - permission to run revisions as `snap-run`
  - write access to its own image registry, `snap`, so it can't overwrite another game's images
  - `roles/run.viewer` on the project: read-only, so its rollback step can list revisions
- **The GitHub sign-in rule** is updated to accept tokens from `mrkyle7/snap`. That's the one shared resource that changes.

If the game needs anything more, such as secrets or a database, add it in its own Terraform file here (the one with its bucket) and grant `snap-run` (or `snap-deploy`) access there; see "Things to know" below.

### Open the pull request

The workflow posts the Terraform plan in the run's summary. For a new game it should only **add** 13 resources under `module.game["snap"]`:
- the two accounts
- the image registry
- the service and its public access
- the domain mapping and DNS record
- the IAM bindings listed above

and 2 more for its storage: `google_storage_bucket.snap` and `google_storage_bucket_iam_member.snap_run`.

It should also **update** `google_iam_workload_identity_pool_provider.github` to allow the new repo. Nothing else should change.

Merge it. CI applies the plan and redeploys the home page with the new card. The new service shows Google's "hello" placeholder until step 3.

## 3. Deploy the game

Every push to the game's `main` deploys it; there's nothing to turn on. Before step 2 is applied the deploy account doesn't exist, so a deploy would fail at signing in to Google Cloud. That's why `new-game.sh` pushes the skeleton with `[skip ci]`, and why the game should only be pushed to `main` (or a pull request merged) once the merge's Deploy run here has succeeded. If a push got there first, re-run its CI/CD run.

On `main` the workflow:
1. builds the image and pushes it to `us-east1-docker.pkg.dev/bartenders-464918/snap/snap`
2. deploys it
3. checks the service serves the page (it looks for `PAGE_MARKER`, the title by default)
4. rolls back if the deploy fails

## 4. Wait for HTTPS

Google issues the new subdomain's certificate once the DNS record exists, usually within 15–60 minutes. Check with:

```sh
gcloud beta run domain-mappings describe --domain snap.cheetahmoongames.com \
  --region us-east1 --project bartenders-464918 --format='yaml(status.conditions)'
```

It's live when `Ready` is `True`. Until then the address won't load over HTTPS. The domain tells browsers to use HTTPS on every subdomain, so plain HTTP won't work either.

## Building the game with Claude

Open a Claude session in the game's repo. Its `CLAUDE.md` tells Claude to read all of this file before any work, and has:
- the checklist for getting the game live, so a session can see which of the steps above are done
- the rules the game must keep: the Cheetah Moon in its logo, a version number in the footer, `PORT`, serving at `/`, no local state, leaving the workflow's names alone, keeping `PAGE_MARKER` current, knowing players only through `auth.js`, and the must-haves above (quit buttons, styled pop-ups, notifications, its bucket, opening as the app, and Alba and Lewis's voices if it's for children)

## Icons and installing

Players can install every game from the browser (Add to Home Screen on phones, the install button in desktop Chrome and Edge), and it opens full screen like an app. The skeleton has everything this needs:

| File | What it's for |
| --- | --- |
| `public/icon.svg` | The favicon and the master icon. Starts as the game's initial under the Cheetah Moon; replace the initial with the game's own art and **keep the Moon** ([below](#the-cheetah-moon)). Keep it simple and bold: it's shown as small as 16 px. |
| `public/icons/icon-192.png`, `icon-512.png` | App icons. Chrome needs a 192 px and a 512 px PNG before it offers to install. |
| `public/icons/icon-maskable-512.png` | The Android home screen icon. Android crops it to a circle or squircle, so the art sits in the middle 70% on a full background. |
| `public/icons/apple-touch-icon.png` | The iPhone and iPad home screen icon (180 px). iOS doesn't use the manifest's icons. |
| `public/manifest.webmanifest` | The app's name, icons and colours; `display: standalone` opens it without the browser's address bar. Keep `theme_color` and `background_color` in step with the game's look, and the `<meta name="theme-color">` in the page too. |
| `public/sw.js`, `public/offline.html` | A service worker, which browsers need before offering to install. It only shows `offline.html` when there's no connection; everything else goes to the server, so deploys show up straight away. |

The PNGs start as a plain Cheetah Moon. Once `icon.svg` is the game's own, render the PNGs from it with the script in this repo (it uses Playwright's Chromium):

```sh
npx -y -p playwright node scripts/render-icons.js ../snap/public/icon.svg ../snap/public/icons
```

Every page of the game should link the favicon, the Apple icon and the manifest, and register the service worker, as `public/index.html` does. Check it in Chrome: DevTools → Application → Manifest shows any problems with installing.

Use the same art for the game's card on the home page (`site/public/index.html`), so players recognise it.

### The Cheetah Moon

**Every game's logo has the Cheetah Moon in it.** It's what makes a game recognisably one of ours, and it's easily lost when the placeholder icon is replaced with the game's own art. That goes for `icon.svg`, every PNG rendered from it, and the art on the home page card.

- It's a gold moon with a cheetah's dark spots, not a plain moon, a sun or a star. The colours are `#f3d36b` for the moon and `#8a6410` for the spots; shade them to suit the art, but keep it gold and spotted.
- Put it in the sky above or behind the game's own subject, big enough to see on a phone's home screen: a radius of about 60 to 85 in a 512 icon. Keep it clear of the edges, and don't hide its spots.
- Draw it in a group with this class, in `icon.svg` and on the card, because the tests look for it:

  ```html
  <g class="cheetah-moon">
    <circle cx="122" cy="116" r="82" fill="#f3d36b"/>
    <circle cx="94" cy="84" r="14" fill="#8a6410"/>
    <circle cx="140" cy="72" r="10" fill="#8a6410"/>
    <circle cx="72" cy="128" r="11" fill="#8a6410"/>
    <circle cx="118" cy="124" r="13" fill="#8a6410"/>
    <circle cx="96" cy="166" r="10" fill="#8a6410"/>
  </g>
  ```

- If the art is a picture rather than an SVG, the Moon has to be in the picture. The card still needs the group, so draw it over the picture.
- Look at the finished icon at 512, 64 and 32 px, and at the round Android one, before opening the pull request.

The skeleton's tests check a game's `icon.svg`, and this repo's check its card. If one fails, add the Moon: never remove the test, or add a new game to the list of older cards it skips.

### Opening as the app

Once a player has installed a game, any link to it should open the installed app rather than a browser tab: the card on the home page, a friend's invite link, a notification. The skeleton's manifest asks for this:

```json
"launch_handler": { "client_mode": ["navigate-existing", "auto"] },
"handle_links": "preferred",
```

- `handle_links: "preferred"` asks the browser to open links in the app's scope in the installed app. Android does this for an installed game anyway; desktop Chrome and Edge do it when this is set (the player can turn it off in the app's settings).
- `launch_handler` with `navigate-existing` reuses the game's window if it's already open, going to the link's address, instead of opening a second copy. So a link with something in it, like an invite's `?room=ABCD`, has to be read when the page loads.
- Keep `scope` and `start_url` as `/`, so every page of the game counts as the app, and link to the game's own subdomain (`https://snap.cheetahmoongames.com/...`), never through a redirect from somewhere else.
- iPhones and iPads can't open links in an installed web app: there, a link opens Safari. Nothing to do about that, but don't rely on it.

## Turn-based or live

Every game is one or the other, and `new-game.sh --kind` records which in the game's `CLAUDE.md`. When someone asks for a new game and doesn't say, ask.

- **Turn-based** (Bartenders, Bezique, King's Keep, Slow Chess): players take turns and may come back hours later. It needs "it's your turn" [notifications](#notifications), and if it saves games, a source in "Your games" on the home page ([below](#your-games-on-the-home-page)). Break reminders need nothing more than the script tag: there's never a bad moment to stop.
- **Live** (The Boxer, The Adventure, The Cars): played in real time, in levels, rounds, races or battles. Its notifications are for things like "your friend's game is starting". It must have:
  - **A pause.** A "Pause" button (and the `P` key on a keyboard) and a paused screen that says so and has "Resume" and the quit button. Everything stops while paused: timers, enemies, the clock. With several players in one game, pausing pauses it for all of them and says who paused it; if that isn't possible (a match that can't wait), the game must hold reminders back with `busy()` instead.
  - **Pause on a break reminder:** `window.addEventListener('cheetahmoon:pause', pauseGame)`. Stay paused when the reminder goes (`cheetahmoon:resume`): the player resumes when they're ready.
  - **Say it's live:** every page it's played on has `<meta name="cheetahmoon-game" content="live">` in its `<head>` (the skeleton writes it from `--kind`).
  - **No reminder mid-level:** call `CheetahMoon.breaks.busy(true)` when a level, battle, race or round starts and `busy(false)` when it ends, so reminders come between them. It holds a reminder back for at most 10 minutes. The game can load before break.js, so guard the call: `window.CheetahMoon && CheetahMoon.breaks && CheetahMoon.breaks.busy(true)`, or set `window.CheetahMoon = { busy: true }` if it's busy before break.js loads.

## Break reminders

After a stretch of play with no break (30 minutes unless the player chose otherwise), every game asks the player to take one: a pop-up in the middle of the screen that has to be answered, with "Take a break", "5 more minutes" and "Keep playing", and a link to change the settings. Five minutes away from every game is a break and starts the clock again. The time carries on from one game to the next in the same browser, and the home page counts too.

- **Every page a player plays on loads it** (the skeleton's `public/index.html` does; its tests check every page):

  ```html
  <script src="https://cheetahmoongames.com/break.js" defer></script>
  ```

  It's served by the home page (`site/public/break.js`), so a fix reaches every game within the hour without touching them. It counts play only while the page is shown, in focus and touched in the last 5 minutes, keeps the stretch in a cookie for the whole site (`cm_play`), and asks the home page for the player's settings at most every half hour (`/api/breaks`). It also tells the home page how long a signed-in player has played (`/api/usage`, after half a minute, then every two minutes and as they leave), for the admins' [usage page](#usage).
- **Settings.** Grown-ups change theirs on `https://cheetahmoongames.com/profile#breaks`: on or off, minutes of play, how long a break is, the snooze, and whether to show a countdown to the next break (off until they turn it on). A child's (a child account, or any account linked to a parent) are set by their parent on `/family`, who also chooses whether they can skip a break. The countdown is the one setting a child can change themselves, on their own profile page. A child who can't gets a minute's warning and one snooze, then the screen is covered until the break's over. The settings are kept in Bartenders (`app/breaks.py`).
- **Live games** pause and tell it when they're mid-level: see [Turn-based or live](#turn-based-or-live).
- **The countdown.** Players who turn on "Show a small countdown to my next break" see one in the top right corner of every game, live or turn-based, and the home page, drawn by break.js over the page (small, see-through, and taps go through it). It moves itself below whatever is already in that corner; to place it exactly, set `:root { --cheetahmoon-clock-top: 60px; }` (or `--cheetahmoon-clock-right`) in the game's CSS.
- **Don't** draw your own version, hide or restyle it, or stop it loading. A game page with a Content-Security-Policy must allow scripts and `fetch` from `https://cheetahmoongames.com`.

## Usage

Admins see who's playing what, when and for how long, in every game, at `https://cheetahmoongames.com/admin/usage`. A game needs nothing for it but the break reminder script above on every page: the game is known by its subdomain, and named from its card on the home page. Only signed-in players are counted.

## Quitting and pop-ups

**A quit button.** Every screen a player can be on once they're in a game (playing, waiting for others to join, the results) has a button labelled "Quit game" (or "Back to …" on the results), going back to the game's own home screen: its lobby or start page, not cheetahmoongames.com, which the "← Cheetah Moon Games" link is for. Quitting a game in progress tells the server, so the player's place is freed or handed on (The Pirates gives their ship to a computer pirate), and asks first, in a pop-up, if it gives something up. The Pirates' `leave()` and `askToLeave()` in `public/game.js` are one way.

**Pop-ups in the game's style.** Anything that asks, warns or tells (a "Quit the game?", a "Wrong answer!", a "You're out of lives") is drawn by the game, in its own colours and fonts, never the browser's `alert()`, `confirm()` or `prompt()`. Those look like the browser complaining, can't be styled, block the whole page, and some apps' web views don't show them at all. A game's pop-up should:
- be a real dialog: `role="dialog"`, `aria-modal="true"` and a label, with focus moved into it and back afterwards;
- close with Escape and a tap outside it, when that's safe;
- put the safe choice first and give the risky one a clear colour (The Pirates: "⚓ Keep playing" first, a red "🚪 Quit game").

The skeleton's tests check its pages and scripts don't call `alert(`, `confirm(` or `prompt(`; keep that test as the game grows.

## Voices in children's games

**A game for children reads its words aloud, in the Alba and Lewis voices.** They're the two Spell Battle and The Party use, so every children's game sounds like the same family. Don't pick other voices, and don't rely on the device's own: some places, such as Android apps' web views, have none. It's only the fallback, for when a recording won't play.

| Voice | Made with | Settings | Licence |
| --- | --- | --- | --- |
| **Alba** (female, Scottish) | [Piper](https://github.com/OHF-Voice/piper1-gpl), `en_GB-alba-medium` | `length_scale` 1.2, `noise_scale` 0.4, `noise_w_scale` 0.5 | CC BY 4.0 |
| **Lewis** (male, English) | [Kokoro](https://huggingface.co/hexgrad/Kokoro-82M), `bm_lewis` | speed 0.9, `en-gb` | Apache 2.0 |

- **Record every line in both,** and commit the recordings: they're made on your own computer, with no account and nothing sent anywhere. Copy `scripts/record-voice.sh` and `scripts/record-voice.py` from [The Party](https://github.com/mrkyle7/the-party): they use the settings above (slow and steady, for children), trim the silence and even out the volume. Spell Battle's `scripts/make-sounds.sh` does more, for a game that teaches words one at a time.
- **Keep everything the game says in one file,** with a test that fails if a line has no recording in either voice (`public/lines.js` and `test/voice.test.js` in The Party).
- **Share the parts out, and let players choose.** The Party has Alba for the player's own character and Lewis for everyone else; Spell Battle uses Alba unless players pick Lewis or a mix. Either way there's a setting for Alba, Lewis, both or off.
- **Check the words that matter.** Have a speech recogniser listen to the recordings, and fix what it mishears by writing that word as its sounds, `[[ phonemes ]]`: Alba said "fair" like "fear" until The Party did (`clearer()` in `record-voice.py`).
- **Never record a player's name,** or anything else about them.
- **Start sound on the player's first tap** (browsers don't allow it before), stop the voice when the game's paused, and have a button to hear a line again.
- **Credit both** in the game, somewhere grown-ups can find, and in its README. Alba's licence needs it. Copy the wording from "For grown-ups" in The Party.

## Buy me a coffee

The home page and every game's main page (its home page or lobby, wherever players land) show the same "Buy me a coffee" badge, linking to `https://buymeacoffee.com/mrkyle7`. The skeleton has it in a footer. Keep it somewhere visible on that page, like a footer or the top bar, but out of the way of play: not floating over the board.

Copy it exactly, so it looks the same everywhere. It's self-contained: no image or script from Buy Me a Coffee, so it works offline and loads nothing from elsewhere.

```html
<a class="bmc" href="https://buymeacoffee.com/mrkyle7" target="_blank" rel="noopener">
  <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path fill="currentColor" d="M4 7h13v6a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5V7Zm13 1.5h1a3 3 0 0 1 0 6h-1.3c.2-.5.3-1 .3-1.5h1a1.5 1.5 0 0 0 0-3h-1V8.5ZM3 19.5h15V21H3v-1.5Z"/></svg>
  Buy me a coffee
</a>
```

```css
.bmc {
  display: inline-flex; align-items: center; gap: 6px;
  padding: 6px 12px; border-radius: 999px;
  background: #ffdd00; color: #0d0c22;
  font: 600 14px/1.2 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  text-decoration: none; white-space: nowrap;
}
.bmc:hover { background: #ffe74d; }
.bmc:focus-visible { outline: 3px solid #fff; outline-offset: 2px; }
.bmc svg { width: 18px; height: 18px; flex: none; }
```

## Version number

Every game shows its version, like `v1.2.0`, small, in the footer of its main page beside the "Buy me a coffee" badge, so anyone can say which version they're playing and see that an update has arrived. The skeleton does this:

- The version is `version` in `package.json` (and `package-lock.json`), and nowhere else. The server reads it and sends it with `/api/me`, signed in or not; the page puts it in `<span class="version" id="version"></span>`.
- **Bump it with every change that goes to `main`:** the minor number for something new (1.1.0), the last for a fix (1.0.1). `npm version minor --no-git-tag-version` changes both files. A new game starts at 0.1.0; make it 1.0.0 when the game itself replaces the placeholder.
- Keep it readable against whatever is behind it, and out of the way of play.
- `test/version.test.js` checks the page has it. Keep that test.

A game that isn't in Node does the same its own way: Bartenders of Corfu shows its build's date and commit in its footer.

## Players and signing in

Players have one Cheetah Moon account for every game. They sign in or create it at **https://cheetahmoongames.com/login**, and games never ask for names or passwords themselves.

- **Where accounts live.** The accounts are Bartenders of Corfu's (its users table in Supabase). The home page's `/login` page and `/api/account/*` routes (`site/account.js`) pass sign-in, sign-up and sign-out on to Bartenders, server to server. Players can also sign in with Google there; to a game it makes no difference, as it ends in the same cookie. Bartenders' own `/login` redirects to the home page (its `LOGIN_URL`, set in `terraform/bartenders.tf`).
- **The cookie.** Signing in sets `userjwt` for the whole of `cheetahmoongames.com`, so the browser sends it to every game. It's a JWT signed with RS256 by Bartenders; its claims carry the account's id (`id`), name (`sub`) and expiry (`exp`, 7 days).
- **In a game,** `auth.js` checks the cookie's signature with the public key from `https://cheetahmoongames.com/api/account/keys/<kid>` and gives you the player:

  ```js
  const { createAuth } = require('./auth');
  const auth = createAuth();                 // reads ACCOUNTS_URL, which Terraform sets
  const player = await auth.player(req);     // { id, name } or null; works on WebSocket upgrades too
  if (!player) redirect(auth.loginUrl('https://snap.cheetahmoongames.com/'));  // back here after
  ```

  Key players' games and records by `player.id`, not their name: names are for showing. Names can have spaces, so escape them when you put them in HTML.
- **Signing keys without waiting for Bartenders.** Bartenders scales to zero and makes a new signing key each time it starts, so the first player after a quiet spell can arrive with a cookie no game has the key for, while Bartenders is still waking up: that lookup can take longer than `auth.js` waits, and the player looks signed out until they refresh. With `KEYS_SUPABASE_URL` and `KEYS_SUPABASE_KEY` set, `auth.js` reads the key straight from Bartenders' database instead (its `public_keys` table, the only table anyone may read; Bartenders' tests make sure it stays that way), and asks `/api/account/keys` only if that fails. Terraform sets both from `accounts_supabase_url` and `accounts_supabase_publishable_key` in `terraform/variables.tf` for games whose entry in `games.tf` has `env = merge(..., local.keys_from_supabase)`. The publishable key isn't a secret: on its own it can read nothing else. The home page uses the same key too (`site.tf`): its `/api/account/keys` reads the database first, so a game still on an older `auth.js` gets the key quickly as well, and its own page checks who's signed in from the cookie (`/api/account/me?quick=1`) rather than asking Bartenders.
- **Players seen.** `auth.js` also tells the accounts service when it recognises a signed-in player (`POST /api/account/seen`, with the player's own cookie, at most every 5 minutes per player, without holding up the request), naming the game by Cloud Run's `K_SERVICE`. Bartenders uses this to send the site's owner a notification when a player comes back after 6+ hours away (`LOGIN_ALERTS_TO` in `terraform/bartenders.tf`). It needs nothing from the game; locally, with no `K_SERVICE`, nothing is reported. A game that lets guests play under a typed name calls `auth.guestSeen(name)` when a guest starts playing (once per connection is plenty; `auth.js` keeps it to one report per name every 5 minutes). The game's server vouches for the guest with a Google identity token for its own Cloud Run service account, from Cloud Run's metadata server, so there are no secrets to set up.
- **Telling the owner something.** `auth.tellOwner(title, body, path)` sends the site's owner a notification on the devices that get their login alerts, for things like a player reporting a mistake (Spell Battle's badly said words). It opens `path` on the game's own site, usually an [admin page](#admin-pages). The game's server vouches for it as for a guest, so it needs no setup. Bartenders shows the owner one at a time from each game, the newest, and at most 30 an hour, so put a count in the text if more are waiting. Never pass on a child's name or anything a player typed.
- **Forgotten passwords** are handled on the home page too: `/login` has "Forgot your password?", which emails a reset link (see the README).
- **Changing email or password** happens on the home page's `/profile`. Link players there (`https://cheetahmoongames.com/profile`) rather than building an account page in a game.
- **Signing out** happens on the home page (or in Bartenders) and clears the cookie everywhere. A token that was copied before signing out stays valid in games until it expires; Bartenders also checks its own list of sign-outs.
- **Rules:** don't log the cookie, store it or send it anywhere but `auth.js` (which only sends it back to the accounts service), and don't build your own sign-in. The browser page can't read the cookie (it's `HttpOnly`); ask your own server, e.g. the skeleton's `/api/me`.
- **Running locally:** cookies on `localhost` are shared between ports. Run Bartenders and the home page locally (`BARTENDERS_URL=http://localhost:8000 npm start` in `site/`), sign in at `http://localhost:8080/login`, and start the game with `ACCOUNTS_URL=http://localhost:8080`. Tests don't need any of that: sign tokens with a throwaway key and pass `fetchKey` to `createAuth` (see the skeleton's `test/auth.test.js`).

## Admin pages

A game can have pages only the site's admins see (Bartenders' `is_admin` accounts), for example to check its content. `await auth.isAdmin(req)` says whether the signed-in player is one: it asks the accounts service (`/api/account/me`, which says `admin`) with their own cookie, at most every 5 minutes per player, and is false when nobody's signed in or it can't ask. Check it on the server before serving the page or its data; showing a link only to admins isn't enough on its own.

## Families

Parents see how their children are doing at `https://cheetahmoongames.com/family`. A parent asks for a child by the email on the child's account, and nothing is shared until the child, signed in, says yes there (the home page shows "Family (1 asking)"). Either can undo it. The links are kept in Bartenders, beside the accounts (its `app/family.py`, in Supabase), and the home page passes requests on (`site/family.js`), so every game shares them.

A parent can also **make a child account** there, for a child without an email of their own. It has no email or password, so the child can't sign in to it; the parent presses "Play as" to switch to it (the login cookie becomes the child's), and switches back with their own password. A game's own page can offer it too: `https://cheetahmoongames.com/api/account/me` (who's playing; `childAccount`, and `parent` while a parent plays as their child), `/api/family` (the children, `managed` for child accounts), `/api/account/switch` `{ id }` and `/api/account/switch-back` `{ password }` answer the game's subdomains (CORS, with `credentials: 'include'`); reload the page after switching, as the player has changed. To a game, a child account is just a signed-in player: `auth.player(req)` gives the child's `id` and name, so keep their results against that `id` as for anyone else, and they show on the parent's family page like any child's.

A game that has something to show parents:

- **Answers `GET /api/family`** with what it knows about the signed-in player's children:

  ```js
  const kids = await auth.children(req);   // [{ id, name }]: theirs, once each said yes
  // { children: [{ id, sections: [{ title, lines: ['Spelled 12 of 15 words right first time', ...] }] }] }
  ```

  Only children from `auth.children(req)`, never ids from the request. Keep it to what a parent would want, in plain words.
- **Lets the home page ask, with the parent's cookie:** reply to `/api/family` (and its `OPTIONS` preflight) with `Access-Control-Allow-Origin: https://cheetahmoongames.com`, `Access-Control-Allow-Credentials: true` and `Vary: Origin`. The cookie is `SameSite=Strict`, which still sends it from the home page, because the games are on the same site.
- **Is listed in `GAMES` in `site/public/family.html`**, so the page asks it.

## Things to know

- **Games that need secrets or a database.** See [below](#games-that-need-secrets-or-a-database).
- **Notifications** ("it's your turn", "a friend joined", even with the game closed). Every game has them; see [Notifications](#notifications): the server makes its own keys, so they need no secrets, and keeps them in the game's bucket.
- **Removing a game.** Delete its entry in `games.tf` and its card. The plan will delete its service, subdomain and DNS record, so the merge run refuses to apply it. Run the workflow by hand (Actions → Deploy → Run workflow) with **allow_destroy** ticked. This also deletes the game's image registry and every image in it. Archive or delete its repo separately.
- **Renaming a game** (`name` or `subdomain`) replaces its service or domain mapping, which also needs **allow_destroy**. A new subdomain gets a new certificate, so expect a gap while it's issued.
- **Changing the skeleton.** Edit `scripts/game-template/`. Every pull request here generates a test game from it and runs that game's tests and container, so a broken template shows up before merging. Existing games don't change; update them by hand if they need the fix.

## Games that need secrets or a database

A game that keeps anything beyond one server's life, like saved games or scores, needs a database, and the game's server needs a secret to reach it. [Bezique](https://github.com/mrkyle7/bezique) is the example: its games are saved in a Supabase project of their own.

1. **The database.** Make a Supabase project for the game (one per game, in the same organisation as Bartenders' and Bezique's). Keep its tables in the game's repo as migrations (`supabase/migrations`, made with `supabase init` and `supabase migration new`), so they're reviewed and applied like code.
2. **The secrets,** in this repo's `terraform/games.tf`:

   ```hcl
   snap = {
     ...
     secrets = ["SUPABASE_URL", "SUPABASE_KEY"]
   }
   ```

   For each one the `game` module creates a Secret Manager secret, `snap-supabase-url` and `snap-supabase-key`, and sets it as that environment variable in the game's container. It gives `snap-run` read access, and `snap-deploy` read and add-version access, to those secrets only. Each starts as `not-set`, which the game should treat as "not configured" (Cloud Run can't start a revision whose secret has no value at all).
3. **Filling them in.** Store the real values as GitHub Actions secrets in the game's repo. The game's deploy job copies them into Secret Manager before deploying, and applies the migrations: copy the "Update the database" and "Sync the database secrets to Secret Manager" steps from Bezique's `.github/workflows/ci-cd.yml`. Its `CLAUDE.md` ("Saved games") lists which Supabase values to use.
4. **Testing.** Bezique's CI runs `supabase start` so its tests use a real local database built from the migrations.

Every game already has a bucket (see [Give it a storage bucket](#give-it-a-storage-bucket)); many games need nothing more than that. Anything else that isn't a secret or a Supabase project is new infrastructure: add it to the game's file in `terraform/`, as `bartenders.tf` does for Bartenders, and grant `<name>-run` access to just that.

Only one server should write to a game's database at a time. If the game keeps state in memory, like Bezique, keep `max_instances = 1`, and have a starting server take over from the old one cleanly during a deploy. Bezique's `supabase/migrations` and `src/bezique/persistence.js` show one way.

## Notifications

Every game should tell players what happens while they aren't looking, even with the game closed, with [Web Push](https://developer.mozilla.org/en-US/docs/Web/API/Push_API). For a turn-based game that's "it's your move" (Bartenders of Corfu, Bezique and King's Keep all do this); for a live game it's things like "a friend joined your game", "your game is starting" or "someone took your treasure". Keep them few and worth reading: one for each thing a player would come back for, never one per move. Build it this way by default:

- **The keys are made by the server, not set as secrets.** Web Push signs each notification with a key pair (VAPID keys). The first server that needs a pair makes one and saves it in the game's own storage. Every later server reads that pair, so devices keep working across deploys. If two servers start at once, only the first pair saved is kept, and both use it: save with "insert unless one exists", then read back.
  - With a database: a one-row `vapid_keys` table, with row-level security on so only the server's secret key can read it. Bezique (`src/bezique/push.js`, `pushFromStore()`) and Bartenders (`app/push.py`, `get_keys()`) do this.
  - With a bucket and no database: a file such as `config/vapid.json`, written with `ifGenerationMatch=0`. King's Keep does this (`src/push.js`, `vapidKeys()`). Keep any clean-up rule on the bucket away from it.
  - Load the pair when the server starts, not at the first notification, so a problem shows up straight away.
- **Don't put them in Secret Manager.** There's nothing to set up, nothing for a deploy to copy, and no cost: Secret Manager is only free up to six secret versions across the whole project. If a game has keys in Secret Manager from before, have its server save those to its storage when it finds none there. Deploy that, check the pair is saved, then remove the secrets in Terraform (a deletion, so it needs the **allow_destroy** run).
- **Devices** (each browser's subscription: a push service URL and its keys) go in the same storage, keyed by that URL, so a device belongs to whoever turned notifications on there last. Only accept `https` URLs on named hosts, since the server sends to them. Forget a device when its push service answers 404 or 410.
- **The page** subscribes with the server's public key, and subscribes again when that key changes; a subscription made with an old key gets nothing. Bezique's `notifications` in `public/common.js` is the one to copy. Offer it as a "Turn on notifications" button, never on page load. On an iPhone, notifications only work once the game is on the Home Screen.
- **Who's told:** only players who aren't looking at the game, meaning its page is shown **and** in focus. An open page or live connection doesn't count: a game left open in a background tab, behind another app or on a locked phone would never be told. The game page posts `{ tab, looking }` to the game's `/looking` every 15 seconds while `document.visibilityState === 'visible' && document.hasFocus()`, and straight away on `blur`, `visibilitychange` and `pagehide` (with `keepalive`); the server forgets a page after 30 seconds, so a phone locked without saying soon stops counting. King's Keep (`reportLooking` in `public/game.js`, `Rooms.look`) and Bezique (`watchLooking` in `public/common.js`, `createLooking` in `notify.js`) are the ones to copy. With notifications on, a page can still close its live connection while hidden, to save the phone's battery. Never notify bots. A server that loads saved games treats their state as already told, so a deploy doesn't repeat anything.
- **Send before replying.** Cloud Run slows a game's CPU once a reply has gone (`cpu_idle`), so a notification sent after the reply, or as a background task, may never get out. Send the notifications a change sets off before replying to the request that made it (Bezique's `notifier.idle()`, Bartenders' `_after_action`).
- **The service worker** shows each notification, one per game at a time (`tag`), and opens the game when it's tapped. A game page's service worker must still never cache the game itself.

The libraries are `web-push` for Node and `pywebpush` for Python. The packages are the only dependency; nothing in this repo changes for a game to send notifications.

## A leaderboard

If the game has a score worth beating, it can have a leaderboard. Build it this way, and **always with the notification for losing a top place**: The Elf, The Cook, The Pirates, The Boxer and Spell Battle all have it.

The board:
- **Show this week and all time** where that makes sense, best first, with one line for each player (their best), the top 10, and the player's own place if they're lower down.
- **Signed-in players only,** or guests clearly marked as guests. The player is always the login cookie's (`auth.player(req)`), never a name or id the page sends. Key scores by account `id`, and **never send an `id` to a page:** send names, and which line is `you`.
- **Keep it in the game's bucket** as one JSON file, written with a generation check and tried again if another server wrote first, so no score is lost.
- **Don't trust a score from the browser** further than you must. If the rules run on the server, score there. If they run in the page, have the server turn away scores the rules couldn't give (`possible()` in The Elf's `src/leaderboard.js`).
- Ties go to whoever got there first.

The notification ("Ann beat you in The Elf", "They took your number 2 spot on the leaderboard"):
- **It's a setting on the leaderboard itself, off until the player turns it on:** a "Tell me if I'm beaten" button, which becomes "Tell me if I'm beaten: on" and turns it off again. Never ask on page load. Signed-out players and browsers that can't do notifications don't see it. A player who blocks notifications when asked is told they're blocked.
- **Who's told:** a player who was in the top three of the all-time board and whom somebody has just passed. Not for lower places, not the player who scored, not somebody passed by a player who was already ahead of them, and not anyone looking at the game right now.
- Work out who lost a place inside the same save that adds the score, by comparing the board before and after, so two servers can't both tell them or both miss it.
- If a score changes little by little, like gold in Spell Battle, hold back: at most one a day for each player.
- Tapping it opens the leaderboard (`/?board`).
- **Send it before replying** to the request that saved the score, and never let a failure to send stop the score being saved.

Copy these, rather than writing them again:

| File | What it is |
| --- | --- |
| The Elf's `src/leaderboard.js` and `src/store.js` | The board, who lost a place (`add` returns them), and the bucket. Tests in `test/leaderboard.test.js`. |
| The Cook's `push.js` | Everything on the server for the notification: the keys, the devices, who's looking, `push.tell(playerId, ...)`, and the `/api/notifications` and `/api/looking` routes (`push.serve`). Needs the `web-push` package, and `push.js` in the Dockerfile's `COPY`. Tests in `test/push.test.js`. |
| The Cook's `public/alerts.js` | The button (`LeaderAlerts.button(element)`), and telling the server when the game is being looked at (`LeaderAlerts.start()`). |
| The end of The Cook's `public/sw.js` | Shows the notification, and opens the game when it's tapped. |

It follows the rules in [Notifications](#notifications): the server makes the keys and keeps them in the bucket.

## Your games on the home page

The home page lists the signed-in player's games in progress, and whether it's their turn, for the turn-based games (`site/games.js`; the page calls `/api/my-games`). It reads each game's saved tables directly and read-only, so it doesn't wake the game's server: King's Keep, The Football, Last Known Position and Secret Mermaids from their buckets, Bezique and Bartenders from their Supabase projects. The home page's account is granted that access in `terraform/site.tf`.

This isn't the best design: the tidy way is for each game to answer for itself, with no copy of its rules here. It's done this way because asking the games would wake their servers, which is slow (Bartenders and Bezique especially). It also means the home page holds the Supabase secret keys, so `CLAUDE.md` has rules for keeping them safe, and a game's "whose turn" logic and saved data are copied into `site/games.js`: **changing either in a game means changing `site/games.js` here too.**

A new turn-based game that saves its tables should be added there: a source in `site/games.js` that returns the player's games (`id`, `url`, `with`, `yourTurn`, `updated`), and the read access in `site.tf`. Supabase projects can take a minute to wake, so a source is never waited on for long: the page shows what's ready, and asks again until every game has answered.

## If something goes wrong

- **The merge run here fails with "Caller is not authorized to administer the domain":**
  - `github-terraform` isn't a verified owner of `cheetahmoongames.com`. Add it (README → Set up by hand → Domain ownership), then re-run the failed jobs.
- **The game's deploy job is skipped:**
  - The run isn't a push to `main`. Pull requests never deploy.
  - Or the commit message has `[skip ci]`, like the skeleton's first commit.
- **"Permission denied" or "unable to acquire impersonated credentials" at sign-in:**
  - This repo's pull request isn't merged and applied yet.
  - Or `github_repo` in `games.tf` doesn't match the repo exactly (`owner/name`).
  - Or `SERVICE_ACCOUNT` names another game's account.
  - Or the job isn't running on a branch in `deploy_branches` (default `main`). That's by design for pull requests; for a real deploy branch, add it to the game's entry.
- **"Permission denied" on push or deploy:**
  - `REPOSITORY`, `SERVICE_NAME` or `SERVICE_ACCOUNT` in the game's workflow probably doesn't match `name` in `games.tf`. The deploy account can only push to its own registry and deploy its own service.
- **The smoke test fails but the page looks fine:**
  - The page no longer shows `PAGE_MARKER`. Update it in the game's `.github/workflows/ci-cd.yml`.
- **The merge run here fails at "Refuse deletions unless allowed":**
  - The plan deletes or replaces something. Read the list it prints. If that's intended, re-run by hand with **allow_destroy**; if not, fix the change.
- **The certificate stays pending for hours:**
  - The `describe` command above says why.
  - Check `dig +short snap.cheetahmoongames.com CNAME` returns `ghs.googlehosted.com.`

## If the game gets an MCP server

AI agents sign players in through the one shared issuer,
`auth.cheetahmoongames.com` (`auth/README.md`); a game never runs its own
OAuth. To take its tokens:

1. Add the game's MCP URL to `oauth_resources` in `terraform/auth.tf`.
2. On every call, check the token as Bartenders does
   (bartenders-of-corfu `app/oauth_tokens.py`, `app/mcp_auth.py`): ES256
   `at+jwt` from `https://auth.cheetahmoongames.com/oauth/jwks`, `aud`
   exactly the MCP URL, no `cnf`, the grant still there (`oauth_grant`), and
   a Poppy-Session when `client_auth` is `private_key_jwt`.
3. Serve `/.well-known/oauth-protected-resource` (and `/<path>` for the MCP
   URL) naming the issuer, and `/.well-known/poppy.json`, behind
   `poppy_enabled` (bartenders-of-corfu `app/discovery.py`). The issuer lists
   the game's origin in its `protected_resources` once it's in
   `oauth_resources`.
