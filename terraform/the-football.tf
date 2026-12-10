# ---------------------------------------------------------------------------
# The Football saves its tables to a bucket of its own, so a restart or deploy
# doesn't lose games in progress. It writes each table as one JSON file at the
# end of every turn, with a generation check so two instances can't overwrite
# each other's moves (see mrkyle7/the-football src/store.js, copied from King's Keep).
#
# It also holds the keys that sign The Football's notifications, which the game
# makes itself, and the devices players turned notifications on for.
#
# Only the-football-run can write it; the home page can read it, for "Your
# games" (site.tf). It's a regional Standard bucket in us-east1, which the
# Cloud Storage free tier covers.
# ---------------------------------------------------------------------------

resource "google_storage_bucket" "the_football" {
  name     = "${var.project_name}-the-football"
  location = var.region
  project  = var.project_name

  storage_class               = "STANDARD"
  uniform_bucket_level_access = true
  public_access_prevention    = "enforced"

  # Every save rewrites a table's file, so its age is the time since the last
  # move. Tables untouched for 90 days are deleted. Only tables: the game also
  # keeps the keys that sign its notifications and the list of players'
  # devices here (config/), which must stay.
  lifecycle_rule {
    condition {
      age            = 90
      matches_prefix = ["tables/"]
    }
    action {
      type = "Delete"
    }
  }

  labels = {
    env       = var.env
    app       = "the-football"
    sensitive = "false"
  }
}

# Read, write, list and delete objects in this bucket only.
resource "google_storage_bucket_iam_member" "the_football_run" {
  bucket = google_storage_bucket.the_football.name
  role   = "roles/storage.objectUser"
  member = "serviceAccount:${module.game["the-football"].run_service_account}"
}
