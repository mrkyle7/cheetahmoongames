# ---------------------------------------------------------------------------
# Games deployed from their own repos, one entry each. Adding an entry here
# creates the Cloud Run service, <subdomain>.cheetahmoongames.com and the DNS
# record, and lets that repo deploy. See ADDING_A_GAME.md.
#
# Bartenders of Corfu is not in this list: it needs secrets and a database,
# so it has its own file (bartenders.tf).
# ---------------------------------------------------------------------------

locals {
  # Lets a game's auth.js read login keys from Bartenders' database, so a
  # sleeping Bartenders can't make signed-in players look signed out (see
  # "Players and signing in" in ADDING_A_GAME.md). Empty until both are set.
  keys_from_supabase = var.accounts_supabase_url != "" && var.accounts_supabase_publishable_key != "" ? {
    KEYS_SUPABASE_URL = var.accounts_supabase_url
    KEYS_SUPABASE_KEY = var.accounts_supabase_publishable_key
  } : {}

  games = {
    boxer = {
      name        = "the-boxer"
      subdomain   = "boxer"
      github_repo = "mrkyle7/the-boxer"

      # Fights are WebSocket connections: let a whole match fit in one request,
      # and keep both fighters on the single instance that holds their room.
      timeout          = "3600s"
      session_affinity = true
      concurrency      = 1000
      max_instances    = 1

      # Login keys from Bartenders' database (see local.keys_from_supabase),
      # and the adventure leaderboard's bucket (the-boxer.tf).
      env = merge(local.keys_from_supabase, { SCORES_BUCKET = "${var.project_name}-the-boxer" })
    }

    bezique = {
      name        = "bezique"
      subdomain   = "bezique"
      github_repo = "mrkyle7/bezique"

      # Games live in memory, so both players must reach the same instance.
      # Each open page keeps a server-sent events stream open for updates:
      # let one last an hour (the page reconnects after) and let one
      # instance hold many.
      max_instances = 1
      timeout       = "3600s"
      concurrency   = 1000

      # Games are saved in the bezique Supabase project. The workflow in
      # mrkyle7/bezique fills these in from its GitHub secrets. The keys that
      # sign its notifications are in that database, made by the server.
      secrets = ["SUPABASE_URL", "SUPABASE_KEY"]

      # Login keys from Bartenders' database (see local.keys_from_supabase).
      # Its own database is the bezique project above.
      env = local.keys_from_supabase
    }

    catch-the-flag = {
      name        = "catch-the-flag"
      subdomain   = "catch-the-flag"
      github_repo = "mrkyle7/catch-the-flag"

      # Races are WebSocket connections and rooms live in memory: let a
      # connection last an hour, and keep both players on one instance.
      timeout          = "3600s"
      session_affinity = true
      concurrency      = 1000
      max_instances    = 1
    }

    kings-keep = {
      name        = "kings-keep"
      subdomain   = "kings-keep"
      github_repo = "mrkyle7/kings-keep"

      # Tables live in memory, so every player must reach the same instance.
      # Each open page keeps a server-sent events stream open for updates:
      # let one last an hour (the page reconnects after) and let one
      # instance hold many.
      max_instances = 1
      timeout       = "3600s"
      concurrency   = 1000

      # Tables are saved here at the end of every turn (kings-keep.tf). Login
      # keys from Bartenders' database.
      env = merge({ GAMES_BUCKET = "${var.project_name}-kings-keep" }, local.keys_from_supabase)
    }

    the-football = {
      name        = "the-football"
      subdomain   = "the-football"
      github_repo = "mrkyle7/the-football"

      # Tables live in memory, so both managers must reach the same instance.
      # Each open page keeps a server-sent events stream open for updates:
      # let one last an hour (the page reconnects after) and let one
      # instance hold many.
      max_instances = 1
      timeout       = "3600s"
      concurrency   = 1000

      # Tables are saved here at the end of every turn (the-football.tf).
      # Login keys from Bartenders' database.
      env = merge({ GAMES_BUCKET = "${var.project_name}-the-football" }, local.keys_from_supabase)
    }

    football-shootout = {
      name        = "football-shootout"
      subdomain   = "football-shootout"
      github_repo = "mrkyle7/football-shootout"

      # Online games live in memory, so both players must reach the same
      # instance. Each open page keeps a server-sent events stream open for
      # updates: let one last an hour (the page reconnects after) and let one
      # instance hold many.
      max_instances = 1
      timeout       = "3600s"
      concurrency   = 1000
    }

    slow-chess = {
      name        = "slow-chess"
      subdomain   = "slow-chess"
      github_repo = "mrkyle7/slow-chess"

      # Online games live in memory, so both players must reach the same
      # instance. Each game page keeps a server-sent events stream open for
      # updates: let one last an hour (the page reconnects after) and let one
      # instance hold many.
      max_instances = 1
      timeout       = "3600s"
      concurrency   = 1000

      # Turn-by-turn games are saved here after every move (slow-chess.tf).
      env = { GAMES_BUCKET = "${var.project_name}-slow-chess" }
    }

    hide-and-seek = {
      name        = "hide-and-seek"
      subdomain   = "hide-and-seek"
      github_repo = "mrkyle7/hide-and-seek"

      # Live games are WebSocket connections and rooms live in memory: let a
      # connection last an hour, and keep both players on one instance.
      timeout          = "3600s"
      session_affinity = true
      concurrency      = 1000
      max_instances    = 1
    }

    spell-battle = {
      name        = "spell-battle"
      subdomain   = "spell-battle"
      github_repo = "mrkyle7/spell-battle"

      # Like Hide And Seek: live games are WebSocket connections and rooms
      # live in memory, so every wizard in a room must reach one instance.
      timeout          = "3600s"
      session_affinity = true
      concurrency      = 1000
      max_instances    = 1

      # Players' records: the spells they've learned (spell-battle.tf). Login
      # keys from Bartenders' database.
      #
      # ANTHROPIC_*: the Quill Room asks Claude to mark children's typed
      # answers (src/marker.js there), signing in with this service's own
      # Google identity (Workload Identity Federation). They're ids, not
      # secrets: only spell-battle-run's identity can use them.
      env = merge({
        PLAYERS_BUCKET               = "${var.project_name}-spell-battle"
        ANTHROPIC_FEDERATION_RULE_ID = "fdrl_012gjGcs19YeDLvhjaab6Wrg"
        ANTHROPIC_ORGANIZATION_ID    = "fa3bb6be-8afc-4946-999c-c859b431e5ae"
        ANTHROPIC_SERVICE_ACCOUNT_ID = "svac_018WDJksYYT4fhxdM6eHvydN"
        ANTHROPIC_WORKSPACE_ID       = "wrkspc_01JaPLLdqgJ8fPjLJ4Xet11j"
      }, local.keys_from_supabase)
    }

    fish-tales = {
      name        = "fish-tales"
      subdomain   = "fish-tales"
      github_repo = "mrkyle7/fish-tales"

      # Like Hide And Seek: live games are WebSocket connections and rooms
      # live in memory, so every player in a room must reach one instance.
      timeout          = "3600s"
      session_affinity = true
      concurrency      = 1000
      max_instances    = 1
    }

    secret-mermaids = {
      name        = "secret-mermaids"
      subdomain   = "secret-mermaids"
      github_repo = "mrkyle7/secret-mermaids"

      # Games live in memory, so every player must reach the same instance.
      # Each open page keeps a server-sent events stream open for updates:
      # let one last an hour (the page reconnects after) and let one
      # instance hold many.
      max_instances = 1
      timeout       = "3600s"
      concurrency   = 1000

      # Games are saved here turn by turn (secret-mermaids.tf). Login keys
      # from Bartenders' database.
      env = merge({ GAMES_BUCKET = "${var.project_name}-secret-mermaids" }, local.keys_from_supabase)
    }

    the-cars = {
      name        = "the-cars"
      subdomain   = "cars"
      github_repo = "mrkyle7/the-cars"

      # Like The Boxer: races are WebSocket connections and rooms live in
      # memory, so every driver in a room must reach one instance.
      timeout          = "3600s"
      session_affinity = true
      concurrency      = 1000
      max_instances    = 1

      # Players' records: their car's colour and banked points (the-cars.tf).
      env = { PLAYERS_BUCKET = "${var.project_name}-the-cars" }
    }

    the-pirates = {
      name        = "the-pirates"
      subdomain   = "pirates"
      github_repo = "mrkyle7/the-pirates"

      # Games live in memory, so every captain in a game must reach the same
      # instance. Each open page keeps a server-sent events stream open for
      # updates: let one last an hour (the page reconnects after) and let one
      # instance hold many.
      max_instances = 1
      timeout       = "3600s"
      concurrency   = 1000

      # Its leaderboard is saved here (the-pirates.tf).
      env = { GAMES_BUCKET = "${var.project_name}-the-pirates" }
    }

    the-builder = {
      name        = "the-builder"
      subdomain   = "builder"
      github_repo = "mrkyle7/the-builder"

      # Builders' progress is cached in memory between saves, so every player's
      # requests should reach the same instance.
      max_instances = 1

      # Each builder's profile (money, tools, jobs done) is saved here
      # (the-builder.tf).
      env = { GAMES_BUCKET = "${var.project_name}-the-builder" }
    }

    the-leaves = {
      name        = "the-leaves"
      subdomain   = "the-leaves"
      github_repo = "mrkyle7/the-leaves"

      # A single-player counting game: nothing is shared between players, so the
      # defaults do. Its bucket is made now, ready for saving players' hearts later
      # (the-leaves.tf).
      env = { GAMES_BUCKET = "${var.project_name}-the-leaves" }
    }

    crazy-science = {
      name        = "crazy-science"
      subdomain   = "crazy-science"
      github_repo = "mrkyle7/crazy-science"

      # Like The Boxer: labs are WebSocket connections and rooms live in
      # memory, so every scientist in a lab must reach one instance.
      timeout          = "3600s"
      session_affinity = true
      concurrency      = 1000
      max_instances    = 1

      # Login keys from Bartenders' database (see local.keys_from_supabase).
      env = local.keys_from_supabase
    }

    # The Shapes runs in the browser and keeps nothing on the server, so
    # the defaults suit it.
    the-shapes = {
      name        = "the-shapes"
      subdomain   = "shapes"
      github_repo = "mrkyle7/the-shapes"

      # Login keys from Bartenders' database (see local.keys_from_supabase).
      env = local.keys_from_supabase
    }

    # Claude's Compaction. It isn't on the home page. It runs in the
    # browser and keeps nothing on the server, so the defaults suit it.
    claude = {
      name        = "claude"
      subdomain   = "claude"
      github_repo = "mrkyle7/claude"
    }

    # Etymon runs in the browser; its server only keeps each signed-in
    # player's record (etymon.tf). Players never need the same instance, so
    # the defaults suit it.
    etymon = {
      name        = "etymon"
      subdomain   = "etymon"
      github_repo = "mrkyle7/etymon"

      # Players' records: best scores, endings found and games played.
      env = { GAMES_BUCKET = "${var.project_name}-etymon" }
    }

    # Guess What It Is: detective stories. Nothing is kept in memory between
    # requests, so players never need the same instance and the defaults
    # suit it.
    guess-what-it-is = {
      name        = "guess-what-it-is"
      subdomain   = "guess-what-it-is"
      github_repo = "mrkyle7/guess-what-it-is"

      # Each player's place in each story (guess-what-it-is.tf). Login keys
      # from Bartenders' database.
      env = merge({ GAMES_BUCKET = "${var.project_name}-guess-what-it-is" }, local.keys_from_supabase)
    }

    # My Life: a life simulator, from newborn up. The game runs on the server
    # and every move is saved, with a generation check, so players can land
    # on any instance and the defaults suit it.
    my-life = {
      name        = "my-life"
      subdomain   = "my-life"
      github_repo = "mrkyle7/my-life"

      # Each player's life (my-life.tf). Login keys from Bartenders' database.
      env = merge({ GAMES_BUCKET = "${var.project_name}-my-life" }, local.keys_from_supabase)
    }

    # The Adventure: an adventure that runs in the browser, which up to three
    # friends can play together. Their rooms live in memory, so everyone must
    # reach the same instance. Each open page keeps a server-sent events
    # stream open for its room: let one last an hour (the page reconnects
    # after) and let one instance hold many.
    the-adventure = {
      name        = "the-adventure"
      subdomain   = "the-adventure"
      github_repo = "mrkyle7/the-adventure"

      max_instances    = 1
      timeout          = "3600s"
      concurrency      = 1000
      session_affinity = true

      # Each signed-in player's journey (the-adventure.tf). Login keys from
      # Bartenders' database.
      env = merge({ SAVES_BUCKET = "${var.project_name}-the-adventure" }, local.keys_from_supabase)
    }

    # The Dusty Maze: a live 3D maze for four explorers in two teams. Games
    # are WebSocket connections and live in memory (nothing is saved), so
    # every explorer must reach the same instance: let a connection last an
    # hour, and let one instance hold many.
    the-dusty-maze = {
      name        = "the-dusty-maze"
      subdomain   = "the-dusty-maze"
      github_repo = "mrkyle7/the-dusty-maze"

      timeout          = "3600s"
      session_affinity = true
      concurrency      = 1000
      max_instances    = 1

      # Its bucket (the-dusty-maze.tf): only its notification keys and devices.
      # Login keys from Bartenders' database.
      env = merge({ GAMES_BUCKET = "${var.project_name}-the-dusty-maze" }, local.keys_from_supabase)
    }

    # The Fairies: a live 3D forest game for humans and fairies. Games are
    # WebSocket connections and live in memory (nothing is saved), so
    # every player must reach the same instance: let a connection last an
    # hour, and let one instance hold many.
    the-fairies = {
      name        = "the-fairies"
      subdomain   = "the-fairies"
      github_repo = "mrkyle7/the-fairies"

      timeout          = "3600s"
      session_affinity = true
      concurrency      = 1000
      max_instances    = 1

      # Its bucket (the-fairies.tf): only its notification keys and devices.
      # Login keys from Bartenders' database.
      env = merge({ GAMES_BUCKET = "${var.project_name}-the-fairies" }, local.keys_from_supabase)
    }

    the-cook = {
      name        = "the-cook"
      subdomain   = "the-cook"
      github_repo = "mrkyle7/the-cook"

      # A one-player cooking game: nothing is shared between players, so the
      # defaults do. Its bucket is made now, ready for saving players' days later
      # (the-cook.tf). Login keys from Bartenders' database.
      env = merge({ GAMES_BUCKET = "${var.project_name}-the-cook" }, local.keys_from_supabase)
    }

    the-shapeshifter = {
      name        = "the-shapeshifter"
      subdomain   = "the-shapeshifter"
      github_repo = "mrkyle7/the-shapeshifter"

      # A one-player stealth game that runs in the player's browser: nothing is
      # shared between players, so the defaults do. Progress is kept on the
      # player's device; its bucket is made now, ready for saving it against
      # their account later (the-shapeshifter.tf).
      env = merge({ GAMES_BUCKET = "${var.project_name}-the-shapeshifter" }, local.keys_from_supabase)
    }

    micro-racer = {
      name        = "micro-racer"
      subdomain   = "micro-racer"
      github_repo = "jpsleigh-create/Micro-racer" # exactly as GitHub spells it: the sign-in rule is case sensitive

      # Deploys from its author's own repo: the cheetahmoon/ folder in it.
      # The racing runs in the player's browser. Online races are WebSocket
      # connections, with their rooms in memory: keep everyone in a room on the
      # one instance, and let a connection outlast a few races. Its bucket is
      # in micro-racer.tf.
      timeout       = "3600s"
      concurrency   = 1000
      max_instances = 1

      env = merge({ GAMES_BUCKET = "${var.project_name}-micro-racer" }, local.keys_from_supabase)
    }

    last-known-position = {
      name        = "last-known-position"
      subdomain   = "last-known-position"
      github_repo = "jpsleigh-create/last-known-position"

      # Deploys from its author's own repo: the cheetahmoon/ folder in it.
      # The server keeps open games, and who's looking at theirs, in memory
      # for a moment, so both players must reach the same instance. Pages ask
      # for news every few seconds: let one instance answer many.
      max_instances = 1
      concurrency   = 1000

      # Games are saved here after every order (last-known-position.tf).
      # Login keys from Bartenders' database.
      env = merge({ GAMES_BUCKET = "${var.project_name}-last-known-position" }, local.keys_from_supabase)
    }

    tabletop-railway = {
      name        = "tabletop-railway"
      subdomain   = "tabletop-railway"
      github_repo = "jpsleigh-create/tabletop-railway"

      # Deploys from its author's own repo. A one-player game that runs in the
      # player's browser: nothing is shared between players, so the defaults
      # do. Signed-in players' railways and stars are saved in its bucket
      # (tabletop-railway.tf). Login keys from Bartenders' database.
      env = merge({ GAMES_BUCKET = "${var.project_name}-tabletop-railway" }, local.keys_from_supabase)
    }

    the-elf = {
      name        = "the-elf"
      subdomain   = "the-elf"
      github_repo = "mrkyle7/the-elf"

      # Friends playing together are WebSocket connections and their rooms live
      # in memory: let a connection last an hour, and keep everyone in a room
      # on one instance. A game for one runs in the player's browser. Its
      # bucket is in the-elf.tf.
      timeout          = "3600s"
      session_affinity = true
      concurrency      = 1000
      max_instances    = 1

      env = merge({ GAMES_BUCKET = "${var.project_name}-the-elf" }, local.keys_from_supabase)
    }

    the-birdwatcher = {
      name        = "the-birdwatcher"
      subdomain   = "the-birdwatcher"
      github_repo = "mrkyle7/the-birdwatcher"

      # A one-player game that runs in the player's browser: nothing is shared
      # between players, so the defaults do. Its bucket is in the-birdwatcher.tf.
      env = merge({ GAMES_BUCKET = "${var.project_name}-the-birdwatcher" }, local.keys_from_supabase)
    }

    the-plants = {
      name        = "the-plants"
      subdomain   = "the-plants"
      github_repo = "mrkyle7/the-plants"

      # A one-player game that runs in the player's browser: nothing is shared
      # between players, so the defaults do. Its bucket is in the-plants.tf.
      env = merge({ GAMES_BUCKET = "${var.project_name}-the-plants" }, local.keys_from_supabase)
    }

    the-party = {
      name        = "the-party"
      subdomain   = "the-party"
      github_repo = "mrkyle7/the-party"

      # A one-player fractions game for young children that runs in the
      # player's browser: nothing is shared between players, so the defaults do.
      # Its bucket is in the-party.tf.
      env = merge({ GAMES_BUCKET = "${var.project_name}-the-party" }, local.keys_from_supabase)
    }

    the-music-festival = {
      name        = "the-music-festival"
      subdomain   = "the-music-festival"
      github_repo = "mrkyle7/the-music-festival"

      # Rooms live in memory, so everyone in one must reach the same instance.
      # Each open page keeps a server-sent events stream open for updates:
      # let one last an hour (the page reconnects after) and let one
      # instance hold many.
      max_instances = 1
      timeout       = "3600s"
      concurrency   = 1000

      # Rooms are saved here soon after every change (the-music-festival.tf).
      # Login keys from Bartenders' database.
      env = merge({ GAMES_BUCKET = "${var.project_name}-the-music-festival" }, local.keys_from_supabase)
    }

    the-tag = {
      name        = "the-tag"
      subdomain   = "the-tag"
      github_repo = "mrkyle7/the-tag"

      # Everyone playing together is a WebSocket connection to a game that runs
      # in this server's memory: let a connection last an hour, and keep
      # everyone on one instance. Its bucket is in the-tag.tf.
      timeout          = "3600s"
      session_affinity = true
      concurrency      = 1000
      max_instances    = 1

      env = merge({ GAMES_BUCKET = "${var.project_name}-the-tag" }, local.keys_from_supabase)
    }

    climbing-stacks = {
      name        = "climbing-stacks"
      subdomain   = "climbing-stacks"
      github_repo = "mrkyle7/climbing-stacks"

      # A one-player climbing game for young children that runs in the
      # player's browser. The server's memory only holds who's looking at the
      # game (so they aren't sent a notification), which needs one instance.
      # Its bucket is in climbing-stacks.tf.
      max_instances = 1

      env = merge({ GAMES_BUCKET = "${var.project_name}-climbing-stacks" }, local.keys_from_supabase)
    }
  }
}

module "game" {
  source   = "./modules/game"
  for_each = local.games

  name        = each.value.name
  subdomain   = each.value.subdomain
  github_repo = each.value.github_repo

  deploy_branches = try(each.value.deploy_branches, null)

  min_instances    = try(each.value.min_instances, null)
  max_instances    = try(each.value.max_instances, null)
  timeout          = try(each.value.timeout, null)
  session_affinity = try(each.value.session_affinity, null)
  concurrency      = try(each.value.concurrency, null)
  cpu              = try(each.value.cpu, null)
  memory           = try(each.value.memory, null)
  env              = try(each.value.env, null)
  secrets          = try(each.value.secrets, null)

  project          = var.project_name
  region           = var.region
  domain           = var.domain_name
  dns_zone         = var.dns_zone
  github_pool_name = google_iam_workload_identity_pool.github.name

  depends_on = [google_project_service.cloudrun, google_project_service.secretmanager]
}
