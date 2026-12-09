# ---------------------------------------------------------------------------
# auth.cheetahmoongames.com: signs players in to AI agents (OAuth 2.1 and the
# Personal Agent Protocol, "Poppy") for every game's MCP server. One issuer for
# the whole site. Code in auth/ in this repo, deployed by this repo's
# workflow; see auth/README.md.
#
# It's a game-shaped service (its own service, subdomain, registry and
# runtime account), so it uses the same module as the games.
# ---------------------------------------------------------------------------

module "auth" {
  source = "./modules/game"

  name            = "auth"
  subdomain       = "auth"
  github_repo     = var.site_github_repo
  deploy_branches = ["master", "main"]

  # Measured at about 90 MB after a burst of sign-ins (auth/README.md);
  # the module's 512Mi leaves plenty of room. Two instances at most: limits
  # are kept in memory per instance.
  max_instances = 2

  env = merge(local.keys_from_supabase, {
    ISSUER         = "https://auth.${var.domain_name}"
    BARTENDERS_URL = "https://${local.bartenders_host}"
    # Off: the discovery documents answer 404 until everything is ready.
    POPPY_ENABLED = var.poppy_enabled ? "true" : "false"
    # Each game whose MCP server takes this issuer's tokens.
    OAUTH_RESOURCES = jsonencode(var.oauth_resources)
    # Agents shown as Verified on the consent page (a badge, never a gate).
    OAUTH_VERIFIED_AGENTS = jsonencode(var.oauth_verified_agents)
  })

  # Filled in by hand (auth/README.md, "Owner steps"); each starts as
  # "not-set", and the service answers 503 until all are set.
  secrets = ["OAUTH_DATABASE_URL", "OAUTH_DATABASE_CA", "OAUTH_JWKS", "OAUTH_COOKIE_KEYS"]

  project          = var.project_name
  region           = var.region
  domain           = var.domain_name
  dns_zone         = var.dns_zone
  github_pool_name = google_iam_workload_identity_pool.github.name
}

variable "poppy_enabled" {
  type        = bool
  default     = false
  description = "Turns agent sign-in on everywhere: the issuer's discovery, Bartenders' /mcp OAuth path and its discovery documents (auth/README.md). Off until the secrets are set."
}

variable "oauth_resources" {
  type = list(object({
    url  = string
    name = string
    bots = optional(bool, false)
  }))
  default = [
    { url = "https://bartenders.cheetahmoongames.com/mcp", name = "Bartenders of Corfu", bots = true },
  ]
  description = "Each game's MCP URL that takes auth.cheetahmoongames.com's tokens, its name for the consent page, and whether its agents play as one of the player's AI bots (chosen on the consent page)."
}

variable "oauth_verified_agents" {
  type = map(object({
    name = string
    logo = string
  }))
  default     = {}
  description = "Agents (by host) shown as Verified, with their logo, on the consent page. Never a gate."
}

output "auth" {
  value = {
    url                    = module.auth.url
    deploy_service_account = module.auth.deploy_service_account
    image_repository       = module.auth.image_repository
  }
  description = "The agent sign-in service: its URL, and what this repo's workflow deploys it as and pushes to"
}
