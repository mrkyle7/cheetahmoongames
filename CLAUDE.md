# cheetahmoongames

The Cheetah Moon Games home page (`site/`), the shared sign-in, and the Terraform for every game's infrastructure (`terraform/`). Read **ADDING_A_GAME.md** and README.md before changing how games get onto the site.

**When asked for a new game, find out whether it's turn-based or live** before starting it (`scripts/new-game.sh --kind`); ask if the request doesn't say. Live games need a pause and the break reminder hooks; turn-based games need "your turn" notifications ("Turn-based or live" in ADDING_A_GAME.md).

**Every game's logo has the Cheetah Moon in it** (gold, with a cheetah's dark spots): its icon, app icons and home page card. Check this before opening a new game's pull request ("The Cheetah Moon" in ADDING_A_GAME.md). `site/test/server.test.js` checks new cards: never add a new game to its list of older ones.

**Break reminders** (`site/public/break.js`, `site/breaks.js`, served at `/break.js` and `/api/breaks`) are loaded by every game's pages, so a change there changes every game at once: keep `site/test/break.test.js` passing, keep it free of dependencies and old-browser safe, and never make it wait on Bartenders. The settings live in Bartenders (`app/breaks.py`).

```sh
cd site && npm test    # unit tests (also run in CI)
```

**Usage** (`site/usage.js`, `/admin/usage`, and the reporting in `break.js`) is every player's activity, children's included. Only Bartenders decides who sees it: an admin whose browser is unlocked by an emailed link (`__Host-bocadmin`, a cookie with no Domain, so no game is sent it). Never add these routes to `GAME_ROUTES` except `/api/usage` (which only records), never answer another origin on `/api/admin/*`, never put data in the page itself, and take the game from the request's Origin, not its body. Reporting must never slow or break a game. The one public part is `/api/hot` (`site/hot.js`), the order of the most played games: never add times, counts or players to it.

## "Your games" holds secrets: keep it that way

The home page's "Your games" section (`site/games.js`, `/api/my-games`, `terraform/site.tf`) gives this **public** service the **secret keys** of Bezique's and Bartenders' Supabase projects (full read and write on their data, Bartenders' being the accounts database), and read access to the King's Keep, The Football, Last Known Position and Secret Mermaids buckets. Each key is already held by its own game; this makes the home page a third place that holds it, so a bug here is a leak of every player's data. When touching `site/games.js`, `site/server.js`, `site/account.js` or the `site.tf` access:

- **Never put a key, token or settings value in a response, header, log line, error message, thrown `Error` or test snapshot.** Errors name the table and the status, never the key or the URL's query. Don't log request headers or `init` objects.
- **Only ever read the signed-in player's own games.** The player is the verified login cookie's `id` (`accounts.verifyCookie`), never a query string, header or body. Every games query must filter by that id. Never add a route that lists games, players or tables for anyone else, and never read a table other than `games` (and Bartenders' `users`, only for opponents' display names).
- **Only a plain account id goes into a query** (`safeId`). Don't build queries from anything else a player sends, and don't loosen `safeId`.
- **Send each key only to its own database,** and the bucket token only to `storage.googleapis.com`.
- **Read-only.** No inserts, updates, deletes, RPC calls or writes to a bucket. Keep the IAM in `site.tf` to `objectViewer` and `secretAccessor` on exactly these buckets and secrets.
- **Return only what the page shows** (`game, title, id, url, with, yourTurn, waiting, joined, max, updated`). Don't pass saved game state, hands or other players' ids to the browser.
- `site/test/games-secrets.test.js` checks all of this. If it fails, fix the code: never loosen or delete a test to get green. Add a test for any new way a key or another player's data could leave the server.

## "Your games" mirrors each game's own rules: check here when you change them

"Your games" reads each game's saved data and works out whose turn it is itself, so it has copies of rules that live in the game repos:

- **Secret Mermaids:** `mermaidsAwaiting()` in `site/games.js` is `Game#awaiting()` (`src/Game.js`), applied to a saved game file. Its saved files carry no "whose turn" data. Waiting to start is `!started && !over`.
- **Bezique:** your turn is `cardsSelectableForTrick || cardsSelectableForMeld` on the player in the saved state (`src/bezique/snapshot.js`); in progress is `started && !gameOver`, and waiting to start is `!started`.
- **Bartenders:** `latest_state.player_turn`, `latest_state.winner` and `status` (`STARTED`, or `NEW` for waiting to start) in the `games` table, and `seats` (how many players the host chose, or null for up to four).
- **King's Keep:** the object metadata its store writes (`players`, `names`, `status` (`playing`, or `lobby` for waiting to start), `turn`, `updated`: `summary()` in `src/rooms.js`).
- **The Football:** the same object metadata as King's Keep, except whose move it is is a JSON list, `turns` (both managers pick teams at once): `summary()` in `src/rooms.js`.
- **Last Known Position:** the same object metadata as The Football (both sides place their fleets at once): `summary()` in `cheetahmoon/game/src/match.js` in jpsleigh-create/last-known-position.

**When you change core game logic, the shape of what a game saves, the bucket file or metadata, or a Supabase table or column in one of these games, update `site/games.js` (and its tests) in this repo in the same piece of work, and open a pull request here too.** The maximum players it shows for each game (`max` in `site/games.js`) is copied too: King's Keep `MAX_PLAYERS`, The Football `MAX_PLAYERS` (2), Last Known Position 2, Secret Mermaids `MAX_SEATS`, Bartenders 4 (or the game's `seats`), Bezique 2. Otherwise the home page shows the wrong turn, or nothing, with no error in the game itself. Each game's own CLAUDE.md says the same.

## Reading buckets and databases directly isn't the best way

Reading each game's storage from the home page is a shortcut, not the ideal design. The tidy way is for each game to answer "this player's games and whose turn it is" itself (an endpoint on the game, which owns its own rules and storage, and no copy of them here). It's done this way only because calling the games would **wake their Cloud Run services** (and Bartenders and Bezique can take a long time to start), so the home page would be slow or time out. If the games ever stay warm, or the list is kept somewhere shared (say, a small table the games update as turns change), move to that and delete the copied rules and the extra access in `site.tf`.

Supabase projects can also take a minute to wake, so a source is never waited on for long: `/api/my-games` answers with what's ready and marks the rest "pending", the slow source keeps retrying in the background, and the page keeps asking until every game has answered. Keep that: don't make a request wait for a sleeping database.

## Agent sign-in (auth/) is the one issuer for every game

`auth/` is `auth.cheetahmoongames.com`, the OAuth 2.1 / Poppy authorization server every game's MCP server trusts (read **auth/README.md**). Its rules:

- **One issuer, one grant per player and agent.** A game that adds an MCP server takes this issuer's tokens (listed in `oauth_resources` in `terraform/auth.tf`); it never runs its own OAuth.
- **The player is the verified login cookie's, confirmed by Bartenders** before any grant is made. Never take an account id from a request body, query or agent.
- **Keep it dark until switched on:** discovery answers 404 unless `POPPY_ENABLED`. Missing or bad secrets make it answer 503 but never stop it starting.
- **Never log or return a token, key, cookie or setting value.** Errors name the setting, never its value.
- **Agents play as AI bots, never as the player,** for a resource with `bots: true`: the bot is one of the player's own, re-checked with Bartenders on approve, kept as a `GrantActor` row beside the grant and carried as the token's `bot_id`. Never take a bot id the player's Bartenders account doesn't list.
- Its storage is Bartenders' `oauth.artifacts`, reached only as role `oauth_server`; the migration and its security tests live in bartenders-of-corfu.
- `auth/test/` runs the real provider end to end. Don't loosen a test to get green.

