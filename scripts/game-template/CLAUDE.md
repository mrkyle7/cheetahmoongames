# __TITLE__

A game on **cheetahmoongames.com**, served at **https://__SUBDOMAIN__.cheetahmoongames.com** from the `__NAME__` Cloud Run service. This repo was started from the skeleton in [mrkyle7/cheetahmoongames](https://github.com/mrkyle7/cheetahmoongames) by `scripts/new-game.sh`. So far it only serves a placeholder page.

**It's a __KIND__ game** (`--kind __KIND__` when it was made). That decides what it needs for pausing, break reminders and notifications: see "Rules the game must keep" below and "Turn-based or live" in ADDING_A_GAME.md. If the game changes kind, change this line too.

## Read this first

Before any work in this repo, read **[ADDING_A_GAME.md](https://github.com/mrkyle7/cheetahmoongames/blob/master/ADDING_A_GAME.md)** in mrkyle7/cheetahmoongames in full, not only the section you need. It explains how this game gets onto the site, what each step does, and what every game must have: the shared Cheetah Moon sign-in, a link back to cheetahmoongames.com, the "Buy me a coffee" badge, a version number in the footer, its own icons, and being installable as an app. The rules below repeat those; the doc explains them.

The infrastructure is not in this repo. The Cloud Run service, image registry, subdomain, DNS record and this repo's deploy permissions all live in `terraform/` in mrkyle7/cheetahmoongames, and change through pull requests there. That repo's workflow applies them. To change them, clone mrkyle7/cheetahmoongames and open a pull request there. Never create or change Google Cloud resources by hand or from this repo.

## Getting it live

Check what's done before starting. Ask the user if unsure, and update these boxes as steps complete.

- [x] Repo created from the skeleton (`scripts/new-game.sh`)
- [ ] `__NAME__` entry added to `terraform/games.tf` in mrkyle7/cheetahmoongames, with its storage bucket in `terraform/__NAME__.tf` and `GAMES_BUCKET` set, merged, and its workflow applied successfully
- [ ] Card for the game added to `site/public/index.html` in mrkyle7/cheetahmoongames (can be the same pull request)
- [ ] The game's own icon in `public/icon.svg`, with the Cheetah Moon in it, and the PNGs in `public/icons/` rendered from it, and the same art on its home page card
- [ ] A push to `main` deployed successfully (Actions → CI/CD). Every push to `main` deploys; there is no setting or repo variable to turn on, so never tell anyone to set one (an old `DEPLOY_ENABLED` variable is gone).
- [ ] `https://__SUBDOMAIN__.cheetahmoongames.com` loads over HTTPS (the certificate can take 15–60 minutes after the DNS record appears)

## Rules the game must keep

- **Listen on `PORT`.** Cloud Run sets it to 8080; `server.js` reads it.
- **Serve the game at `/`.** It owns the whole subdomain.
- **Keep nothing important on local disk.** It's wiped whenever the instance restarts. Anything that must survive needs a database or other storage. That's new infrastructure, so it goes in mrkyle7/cheetahmoongames; see "Games that need secrets or a database" in ADDING_A_GAME.md.
- **Keep the workflow's `env` block as generated.** `REPOSITORY`, `IMAGE_NAME`, `SERVICE_NAME` and `SERVICE_ACCOUNT` must match the `__NAME__` entry in games.tf. The deploy account can only push to its own registry and deploy its own service.
- **Keep `PAGE_MARKER` current.** It's the text the container and deploy smoke tests look for on `/`. If the page stops showing "__TITLE__", update it in `.github/workflows/ci-cd.yml`.
- **No keys or secrets for Google Cloud in this repo.** GitHub Actions sign in without them. Only jobs on `main` of this repo can deploy; Google Cloud enforces that, not the workflow file.
- **Players are Cheetah Moon accounts.** They sign in once at `https://cheetahmoongames.com/login`, and `auth.js` tells the server who they are (`await auth.player(req)` gives `{ id, name }` or null). If the game lets guests play under a typed name, call `auth.guestSeen(name)` when one starts playing, so the owner's login alerts include them. That page also creates accounts and resets forgotten passwords by email. Don't build a sign-in, sign-up or password reset, or ask for names or passwords, in the game. Key games and records by `id`; `name` is for display and can contain spaces. See "Players and signing in" in ADDING_A_GAME.md.
- **Link back to Cheetah Moon Games.** The game's main page keeps a visible link to `https://cheetahmoongames.com/`, like the "← Cheetah Moon Games" in the skeleton's top bar.
- **If it's a game for children, it speaks, as Alba and Lewis:** the same two recorded voices as Spell Battle and The Party, never others, both credited in the game and the README. See "Voices in children's games" in ADDING_A_GAME.md. Delete this line if the game isn't for children.
- **Buy me a coffee.** The game's main page keeps the "Buy me a coffee" badge linking to `https://buymeacoffee.com/mrkyle7`, like the skeleton's footer. Copy its markup and `.bmc` styles as they are, so the badge looks the same on every game; see "Buy me a coffee" in ADDING_A_GAME.md.
- **A version number in the footer.** The game's version is `version` in `package.json`, shown small beside the "Buy me a coffee" badge (`/api/me` sends it). It's 0.1.0 for the placeholder: make it 1.0.0 when the game goes live, then bump it with every change that goes to `main`: the minor number for something new (1.1.0), the last for a fix (1.0.1). `test/version.test.js` checks the page shows it; keep that test. See "Version number" in ADDING_A_GAME.md.
- **Its own icons.** Replace the placeholder `public/icon.svg` (the favicon) with the game's own art, then render the PNGs in `public/icons/` from it; see "Icons and installing" in ADDING_A_GAME.md. Every page links the favicon, the Apple icon and the manifest.
- **The Cheetah Moon in its logo.** `public/icon.svg`, the PNGs made from it and the home page card always show the Cheetah Moon: a gold moon with a cheetah's dark spots, in a `<g class="cheetah-moon">`. `test/server.test.js` checks the icon; never loosen or delete that test. See "The Cheetah Moon" in ADDING_A_GAME.md.
- **Installable.** Keep `public/manifest.webmanifest` (name and colours in step with the game), `public/sw.js` and `public/offline.html`, and register the service worker on every page. The service worker must not cache the game itself, only the offline page.
- **Don't log, store or forward the `userjwt` cookie.** Only `auth.js` reads it, and it only ever sends it back to the accounts service that issued it (to report the players it sees, for the owner's login alerts, and to ask who a parent's children are, `auth.children(req)`). Keep `auth.js` as it is in the skeleton; fixes to it go in mrkyle7/cheetahmoongames first.
- **Notifications** for what happens while a player isn't looking ("it's your turn", "a friend joined your game"): every game has them. Build them as "Notifications" in ADDING_A_GAME.md describes. The server makes its own Web Push keys and keeps them in the game's bucket; never put them in Secret Manager or GitHub secrets.
- **If it gets a leaderboard,** it comes with the "Tell me if I'm beaten" button on it: a notification, off until the player turns it on, for losing one of the top three places. See "A leaderboard" in ADDING_A_GAME.md, which says what to copy.
- **Break reminders.** Every page a player plays on loads `<script src="https://cheetahmoongames.com/break.js" defer></script>`, which asks players to take a break after a stretch of play (30 minutes unless they or their parent chose otherwise), across all the games. `test/server.test.js` checks every page has it; keep that test. See "Break reminders" in ADDING_A_GAME.md.
- **Live games pause, and never get a reminder mid-level.** If the game is played in real time (it's `live` above), it must have a pause (a "Pause" button and a paused screen to resume from; with several players, pausing pauses it for everyone, or the game holds the reminder back instead) and must:
  - pause when break.js says so: `window.addEventListener('cheetahmoon:pause', pauseGame)`, and stay paused until the player resumes (`cheetahmoon:resume` says the pop-up has gone);
  - say when a player is in the middle of something a pop-up would spoil (a level, a battle, a race, a round): `CheetahMoon.breaks.busy(true)` as it starts, `busy(false)` when it's over, through `window.CheetahMoon && CheetahMoon.breaks && ...` since the game can load first. Reminders then come between levels.
  - say it's live on every page it's played on: `<meta name="cheetahmoon-game" content="live">` (the skeleton's pages have it). Players who turn it on in their settings then see a small countdown to their next break in the top right corner, drawn by break.js. If the game's own buttons are there, move it clear with `:root { --cheetahmoon-clock-top: 60px; }` (or `--cheetahmoon-clock-right`).
  A turn-based game needs none of these: reminders come whenever they're due, and it says `content="turn-based"`.
- **A quit button.** Once the game is more than this placeholder, every screen a player can be on in a game (playing, waiting for others, the results) has a "Quit game" button back to the game's own home screen. Quitting a game in progress tells the server and, if it gives something up, asks first in the game's own pop-up. See "Quitting and pop-ups" in ADDING_A_GAME.md.
- **Pop-ups in the game's own style.** Never `alert()`, `confirm()` or `prompt()`: every question, warning or message is drawn by the game, as a proper dialog. `test/server.test.js` fails if a page or script uses them; keep that test.
- **Its own storage bucket.** `GAMES_BUCKET` names the game's bucket (made in mrkyle7/cheetahmoongames, `terraform/__NAME__.tf`). Keep anything that must last there, read and written with the game's service account and a generation check; see "Give it a storage bucket" in ADDING_A_GAME.md.
- **Opens as the app when linked to.** Keep `launch_handler` and `handle_links` in `public/manifest.webmanifest`, `scope` and `start_url` as `/`, and read anything in a link (like an invite code) when the page loads, since an open window is reused. See "Opening as the app" in ADDING_A_GAME.md.
- **Instances:** by default up to 3 can run, and players may land on different ones. If players must meet on the same server, for example rooms kept in memory, set `max_instances = 1` (and, for WebSockets, `timeout`, `concurrency` and `session_affinity`) in the games.tf entry. The Boxer does this.

## Commands

```sh
npm test            # unit tests
npm start           # http://localhost:8080
docker build -t __NAME__ . && docker run -p 8080:8080 __NAME__   # the container Cloud Run runs
```

## How it deploys

`.github/workflows/ci-cd.yml` runs tests and a container smoke test on every push and pull request. Every push to `main` also deploys it:
1. builds the image and pushes it to `us-east1-docker.pkg.dev/bartenders-464918/__NAME__/__NAME__`
2. deploys it to the `__NAME__` service
3. checks the service serves the page
4. rolls back if the deploy fails
