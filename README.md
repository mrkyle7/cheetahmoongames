# Cheetah Moon Games

The home page at **https://cheetahmoongames.com** and the Google Cloud setup behind every game on the site.

| Address | What | Code |
| --- | --- | --- |
| `cheetahmoongames.com` | Home page linking to every game | `site/` in this repo |
| `bartenders.cheetahmoongames.com` | Bartenders of Corfu | [mrkyle7/bartenders-of-corfu](https://github.com/mrkyle7/bartenders-of-corfu) |
| `boxer.cheetahmoongames.com` | The Boxer | [mrkyle7/the-boxer](https://github.com/mrkyle7/the-boxer) |
| `bezique.cheetahmoongames.com` | Bezique | [mrkyle7/bezique](https://github.com/mrkyle7/bezique) |
| `auth.cheetahmoongames.com` | Agent sign-in: lets AI agents use the games' MCP servers for a player (OAuth 2.1, Poppy). Dark for now. | `auth/` in this repo ([auth/README.md](auth/README.md)) |

Every game runs as its own Cloud Run service in the `bartenders-464918` project and deploys from its own repo. This repo owns what they share: the Terraform for every service, domain, DNS record and permission, plus the home page.

## Who can do what

GitHub Actions sign in to Google Cloud without keys, through Workload Identity Federation. Each repo, and for this repo each kind of run, can act as exactly one service account:

| Repo | Acts as | Can |
| --- | --- | --- |
| `mrkyle7/cheetahmoongames`, **default branch only** | `github-terraform` | Apply the Terraform: IAM, service accounts, sign-in, DNS, secrets, every service. Also deploys the home page. |
| `mrkyle7/cheetahmoongames`, pull requests and other branches | `github-terraform-plan` | Read only: the project's configuration and IAM (not secret values) and the Terraform state, enough to show a plan |
| `mrkyle7/bartenders-of-corfu`, `main` only | `bartenders-deploy` | Push to the `docker-us` registry, deploy the `bartenders` service, read and update its two Supabase secrets |
| each game's repo, `main` only, e.g. `mrkyle7/the-boxer` | `<name>-deploy` | Push to the game's own registry, deploy the game's own service, and update the game's own secrets, if it has any |

Every deploy account also has read-only access to Cloud Run, so its rollback step can list revisions. It can see other services but can't change them. Each game has its own image registry, because Google only grants registry access per registry, not per image, so a shared one would let any game overwrite another's images.

Everything above is defined in `terraform/github.tf`, `terraform/bartenders.tf` and `terraform/modules/game`.

### Why a pull request can't apply or deploy anything

The branch rule is enforced by Google Cloud, not by the workflow file, so a pull request that rewrites `.github/workflows/deploy.yml` doesn't get around it.
- GitHub signs a token for every job that says which repo, branch (`ref`) and event it's running for.
- Google only lets a job act as `github-terraform` when that token says `mrkyle7/cheetahmoongames` on `refs/heads/master` (or `main`).
- Pull requests run as `refs/pull/<n>/merge` and other branches as their own ref, so they only get the read-only plan account.
- The deploy accounts work the same way: `bartenders-deploy` and each `<name>-deploy` only accept jobs on `main` of their own repo. A pull request to a game repo that edits its workflow can't deploy anything.
- `pull_request_target` runs with the default branch's ref, so it's refused for every repo.

That leaves each repo's default branch as the way in. Anyone who can push or merge to this repo's default branch can apply anything, and to a game repo's `main` can deploy that game. Protect those branches in GitHub (Settings → Branches → add a rule for `master` here, and `main` in each game repo):
- require a pull request with an approving review before merging
- block force pushes and deletions
- tick "Do not allow bypassing the above settings" if others have admin access

## Adding a game

```sh
scripts/new-game.sh snap --title "Snap"
```

creates `mrkyle7/snap` with a skeleton game, ready to deploy, and prints the `games.tf` entry to add here. **[ADDING_A_GAME.md](ADDING_A_GAME.md)** walks through the whole process.

## Layout

```
site/                  the home page: a small Node server with no dependencies
  public/index.html    the page itself, one card per game
  public/login.html    sign in or create an account, for every game
  server.js            serves the pages; redirects Bartenders' old URLs on this domain
  public/reset-password.html  choose a new password from an emailed link
  public/verify-email.html    verify your email, or approve changing it, from an emailed link
  public/delete-account.html  delete your account from an emailed link
  public/profile.html  your account: change your email or password
  public/family.html   parents and their children: see how they're doing in the games
  family.js            /api/family/*: who's whose parent, passed on to Bartenders
  usage.js             /api/usage, /admin/usage: who's playing what, for admins, kept by Bartenders
  hot.js               /api/hot: the most played games, in order, for the home page's Hot filter
  games.js             /api/my-games: the signed-in player's games in progress, read from each game's storage
  account.js           /api/account/*: sign-in, passed on to Bartenders
auth/                  auth.cheetahmoongames.com: one OAuth issuer for every game's MCP server (see auth/README.md)
terraform/
  games.tf             the list of games (edit this to add one)
  auth.tf              the agent sign-in service, its domain and secrets
  modules/game/        everything one game needs: service, subdomain, DNS, deploy access
  site.tf              the home page service and the apex domain
  bartenders.tf        Bartenders (it has secrets and a database, so it gets its own file)
  github.tf            GitHub Actions sign-in and the CI service account's roles
  shared.tf            APIs, the data bucket, and docker-us (Bartenders' image registry)
  email.tf             DNS records that let Brevo send email as @cheetahmoongames.com
scripts/
  new-game.sh          creates a new game's repo from game-template/
  stamp-updates.js     puts each game's last update on its home page card, for the "Recently updated" sort
  render-icons.js      renders a game's icon.svg into its PNG app icons
  game-template/       the skeleton: Node server, sign-in, icons, install support, Dockerfile, deploy workflow, CLAUDE.md
.github/workflows/deploy.yml
```

## How changes ship

`.github/workflows/deploy.yml` runs on every pull request and on merges to the default branch (`main` or `master`).

- **Pull request:**
  - tests the home page
  - tests the agent sign-in service (`auth/`) and checks its container starts
  - generates a game with `scripts/new-game.sh` and runs its tests, so the skeleton can't quietly break
  - checks Terraform formatting and validity
  - posts the Terraform plan in the run's summary (Actions → the run → Summary). Read it before merging.
- **Merge:** applies the Terraform, then builds `site/`, deploys it to the `cheetahmoongames` Cloud Run service and checks it's live, and does the same for `auth/` (the `auth` service, deployed as `auth-deploy`). A failed deploy rolls back to the last healthy revision.

The workflow won't apply a plan that **deletes or replaces** anything; removing a game or re-creating a domain mapping, for example. In that case the run fails and says what it would delete. To go ahead, run the workflow by hand (Actions → Deploy → Run workflow) with **allow_destroy** ticked.

## The home page

```sh
cd site
npm test
BARTENDERS_URL=https://bartenders.cheetahmoongames.com npm start   # http://localhost:8080
```

**Signing in.** `/login` is where players sign in (with their name and password, or with Google), create an account or ask for a password reset link, for every game. The link in the email opens `/reset-password`. Creating an account doesn't sign the player in: Bartenders emails a link that opens `/verify-email`, and they're signed in once they click it. Until then, signing in with their password sends a new link instead (Google sign-in and a password reset count as verifying). `/profile` is a signed-in player's account page, for changing their email or password (Bartenders' `/profile` redirects here). Every game's server receives the login cookie, so the cookie alone can't change who owns the account: a new email needs a click on a link sent to the current email, then one sent to the new email, and deleting the account needs a click on a link sent to its email (`/delete-account`). `/family` is where parents ask for their children by email, children say yes, and parents see how they're doing in the games (`site/family.js`; see "Families" in [ADDING_A_GAME.md](ADDING_A_GAME.md#families)). `site/account.js` serves `/api/account/*` and passes each request on to Bartenders, which holds the accounts. Two answers don't wait for Bartenders, which sleeps when nobody's about: the keys that check login cookies (`/api/account/keys/<kid>`) come from Bartenders' database first (`KEYS_SUPABASE_URL` and `KEYS_SUPABASE_KEY`, set in `terraform/site.tf`), and the home page shows who's signed in from the cookie itself (`/api/account/me?quick=1`), so a visit after a quiet spell doesn't show you signed out. See "Players and signing in" in [ADDING_A_GAME.md](ADDING_A_GAME.md#players-and-signing-in) for how games use it.

**Usage.** `/admin/usage` shows admins who's playing what, when and for how long, across every game. `break.js`, which every game's pages load, reports a signed-in player's play to `/api/usage`; `site/usage.js` works out the game from the page's address and passes it to Bartenders, which keeps it (its `app/usage.py`). An admin's sign-in isn't enough to see it: Bartenders emails them a link that unlocks the page in that browser for 12 hours, or 90 days if they tick "Trust this device". "Forget all my devices" on the Bartenders admin page ends every unlock.

**Hot 🔥.** The home page can show the games played most this week (the last 7 days) or this month (the last 30), ranked by signed-in players' playing time and how many times they sat down to play (each game's share of both, added up), so a game of quick turns can rank with one played for an hour. `/api/hot` (`site/hot.js`) gives their order, from Bartenders' `/v1/usage/popular`, and keeps it for ten minutes. It's public, so it never says who played or for how long. The page asks only when someone picks the filter, so a visit doesn't wake Bartenders.

**Order.** The home page lists its games A to Z, ignoring "The". "Recommended" adds up how hot a game is this week (`/api/hot`), how lately it was updated, and, for half as much, how much the player plays that author's games. What they play is the games opened from the home page in that browser (`localStorage`, per signed-in name, sent nowhere) and "Your games"; it deliberately doesn't read the usage records, which are only for unlocked admins.

**Recently updated.** The home page can also sort its games by when each last changed. The dates are when each game's own workflow last pushed an image to its registry: `scripts/stamp-updates.js` reads them with `gcloud` and writes them onto the cards (`data-updated`) just before the home page's image is built, on every merge and once a day (04:23 UTC), so they can be a day behind. Nothing wakes a game, and the public service gets no new access. When 6 or more games deploy within half an hour of each other, that's a change rolled out to all of them, and it doesn't count. A game with no date of its own uses its `data-added`. Pull requests print the dates in the "Check update dates" job.

**Login alerts.** The account named by `login_alerts_to` (`terraform/variables.tf`, `kyle`) gets a push notification, on the devices where it turned on Bartenders notifications, when a player turns up after 6+ hours away: signing in, or opening the home page or any game with a saved sign-in. Nothing more until they've been away 6 hours again. Games report the players they see through their `auth.js` to `/api/account/seen`, which passes it to Bartenders; the home page's own visits are counted when it asks Bartenders who's signed in. Guests (people playing The Boxer or Catch the Flag under a typed name) count too, per game and name: the game's server reports them with `auth.guestSeen(name)`, which vouches for them with a Google identity token for the game's Cloud Run service account, passed on by `/api/account/guest-seen`. Bartenders' `app/activity.py` decides who's back. Games can send the owner a notification of their own the same way, with `auth.tellOwner(title, body, path)` (`/api/account/tell-owner`).

Besides that, the server handles traffic for Bartenders, which used to live on this domain:

- Every path other than `/`, `/login`, `/reset-password`, `/verify-email`, `/delete-account`, `/profile`, `/family`, `/admin/usage`, `/api/usage`, `/api/hot`, `/api/admin/*`, `/api/account/*`, `/api/family/*`, `/assets/*`, `/manifest.webmanifest`, `/sw.js` and `/healthz` redirects (307) to the same path on `BARTENDERS_URL`, so old game links, bookmarks and push notifications keep working.
- `/sw.js` serves a service worker that unregisters itself, which clears out the one Bartenders installed on this domain.
- **Installing:** the home page installs as an app that opens without the browser's bar (`site/public/manifest.webmanifest`, `display: standalone`; icons in `site/public/assets/icons/`, rendered from `favicon.svg` with `scripts/render-icons.js`). Every page links the manifest and the Apple icon. Chrome no longer needs a service worker to install, so `/sw.js` still only retires the old one. Games are on their own subdomains, so a game opened from the installed home page shows a slim bar with its address; each game installs as its own app too.
- A Bartenders login cookie from before the move only belongs to this domain. The server moves it onto `COOKIE_DOMAIN` (the whole of `cheetahmoongames.com`), so players stay logged in when they follow a link to the game.

## Working with the Terraform locally

State lives in the `gs://bartenders-464918-tfstate` bucket, so local runs and CI share it. You need to be signed in to Google Cloud as someone with access to the project:

```sh
gcloud auth application-default login
cd terraform
terraform init
terraform plan
```

Prefer letting CI apply changes. If you do apply by hand, commit the same change here straight after, or the next CI run will undo it.

## Set up by hand

Almost everything is in Terraform. These few things aren't, because Terraform needs them before it can run. If the project is ever rebuilt, recreate them first:

- **`github-terraform` service account.** Terraform manages its roles and who can use it (`terraform/github.tf`), but not the account itself.
- **State bucket** `gs://bartenders-464918-tfstate`, versioned:

  ```sh
  gcloud storage buckets create gs://bartenders-464918-tfstate \
    --project=bartenders-464918 --location=us-east1 --uniform-bucket-level-access
  gcloud storage buckets update gs://bartenders-464918-tfstate --versioning
  ```

- **Two APIs** Terraform needs before it can read anything. Service accounts bill API calls to this project, so CI fails without them even if your own `gcloud` login works. `terraform/shared.tf` keeps them, and the other APIs the setup uses, switched on after that.

  ```sh
  gcloud services enable cloudresourcemanager.googleapis.com serviceusage.googleapis.com \
    --project bartenders-464918
  ```

- **Cloud DNS zone** `cheetahmoongames-com`. Terraform adds records to it but doesn't own it.
- **Domain ownership.** Cloud Run only lets a verified owner of a domain create domain mappings for it. Ownership is kept by Google's Site Verification service, not Cloud IAM, so Terraform can't grant it. `github-terraform` must be an owner of `cheetahmoongames.com`; without that, adding a game fails at apply with "Caller is not authorized to administer the domain". To add it, as an account that already owns the domain:

  1. Check which domains your `gcloud` account has verified: `gcloud domains list-user-verified`. If `cheetahmoongames.com` isn't listed, sign `gcloud` in as the account that verified it.
  2. Sign in with the Site Verification permission and read the current owners:

     ```sh
     gcloud services enable siteverification.googleapis.com --project bartenders-464918
     gcloud auth application-default login \
       --scopes=openid,https://www.googleapis.com/auth/userinfo.email,https://www.googleapis.com/auth/cloud-platform,https://www.googleapis.com/auth/siteverification
     TOKEN=$(gcloud auth application-default print-access-token)
     URL="https://www.googleapis.com/siteVerification/v1/webResource/dns%3A%2F%2Fcheetahmoongames.com"
     # User credentials bill API calls to a "quota project": name this one.
     curl -s -H "Authorization: Bearer $TOKEN" -H "x-goog-user-project: bartenders-464918" "$URL"
     ```

  3. Write the owners back with `github-terraform` added. The call replaces the whole list, so **keep every existing owner** from step 2:

     ```sh
     curl -s -X PUT -H "Authorization: Bearer $TOKEN" -H "x-goog-user-project: bartenders-464918" \
       -H "Content-Type: application/json" "$URL" -d '{
       "site": { "type": "INET_DOMAIN", "identifier": "cheetahmoongames.com" },
       "owners": [
         "EXISTING-OWNER@example.com",
         "github-terraform@bartenders-464918.iam.gserviceaccount.com"
       ]
     }'
     ```

  In a browser instead, signed in as an owning account: in [Search Console](https://search.google.com/search-console), add a **Domain** property for `cheetahmoongames.com`. The existing DNS verification should confirm it at once. Then go to Settings → Users and permissions → ⋮ → Manage property owners → **Add an owner**.

## Password reset emails (Brevo)

"Forgot your password?" on `/login` emails a one-time link, valid for an hour. Bartenders sends it through [Brevo](https://www.brevo.com)'s API, from `noreply@cheetahmoongames.com` (`email_from` in `terraform/variables.tf`). Until the steps below are done, the page still works but no email goes out; Bartenders logs `BREVO_API_KEY not set`.

1. **Let Brevo send as cheetahmoongames.com.** Brevo only sends from a domain whose DNS proves it may. Those records are in `terraform/email.tf` (a `brevo-code` TXT, two DKIM CNAMEs and DMARC), so once that's applied, go to Brevo → Senders, Domains & Dedicated IPs → Domains → `cheetahmoongames.com` and press **Authenticate**. If Brevo ever gives new values, update `email.tf`.
2. **Make an API key.** Brevo → SMTP & API → API keys → **Generate a new API key**.
3. **Give it to Bartenders.** In mrkyle7/bartenders-of-corfu: Settings → Secrets and variables → Actions → New repository secret, named `BREVO_API_KEY`. The next deploy of Bartenders copies it into the `brevo-api-key` secret in Secret Manager and starts a revision that uses it. To deploy without a code change, re-run its latest CI/CD run on `main`.

To change the key, update the GitHub secret and deploy Bartenders again. Check it works by asking for a reset link for your own account.

## Sign in with Google

`/login` shows a **Continue with Google** button once `google_client_id` (in `terraform/variables.tf`) is set; until then the page works as before without it. Signing in with Google finds the player's account like this (in Bartenders, `app/google_sign_in.py`):

1. The account already linked to that Google account.
2. Otherwise the account with the same email, which gets linked, so from then on the player can sign in either way. Only if Google says it has verified the email, so nobody can take over an account with an address that isn't theirs.
3. Otherwise a new account, named after the player's Google first name (with a number added if the name's taken) and with no password. The account page tells them how to set one, with a reset link, if they also want to sign in with a password.

The button is Google's own ("Sign in with Google", Google Identity Services), in a popup. Google gives the page an ID token, which `site/account.js` passes to Bartenders, which checks Google's signature on it. So there's no client secret and no redirect URL to keep, only the client ID, which isn't secret.

The OAuth client can't be made with Terraform, so make it by hand, once:

1. In the [Google Cloud console](https://console.cloud.google.com/auth/overview?project=bartenders-464918) for `bartenders-464918`, go to **Google Auth Platform**. If it asks, **Get started**: app name *Cheetah Moon Games*, a support email, audience **External**, and a contact email.
2. **Branding**: add `cheetahmoongames.com` under **Authorized domains**, and optionally the logo and the home page link.
3. **Audience**: **Publish app**, so anyone can sign in, not just test users. Signing in only asks for name and email, so Google doesn't need to review the app.
4. **Clients** → **Create client** → **Web application**, named e.g. *cheetahmoongames.com sign-in*. Under **Authorized JavaScript origins** add `https://cheetahmoongames.com`; for local runs also `http://localhost` and `http://localhost:8080`. No redirect URIs are needed.
5. Copy the **Client ID** (`….apps.googleusercontent.com`) into the `google_client_id` default in `terraform/variables.tf` and merge. The apply gives it to both the home page and Bartenders (`GOOGLE_CLIENT_ID`), and the button appears.

To run it locally, start both with the same ID: `GOOGLE_CLIENT_ID=… uv run …` for Bartenders and `GOOGLE_CLIENT_ID=… BARTENDERS_URL=http://localhost:8000 npm start` in `site/`.
