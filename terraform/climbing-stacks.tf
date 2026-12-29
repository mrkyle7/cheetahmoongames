# ---------------------------------------------------------------------------
# Climbing Stacks keeps each player's game (food, gold, clothes, the night they're
# on: players/<id>.json), the leaderboard and its notification keys in a bucket of
# its own. It writes with a generation check so a save never overwrites one it
# hasn't seen (see mrkyle7/climbing-stacks src/store.js).
#
# Records are kept for good, so there's no lifecycle rule. Only climbing-stacks-run can
# read or write it. It's a regional Standard bucket in us-east1, which the
# Cloud Storage free tier covers.
# ---------------------------------------------------------------------------

resource "google_storage_bucket" "climbing_stacks" {
  name     = "${var.project_name}-climbing-stacks"
  location = var.region
  project  = var.project_name

  storage_class               = "STANDARD"
  uniform_bucket_level_access = true
  public_access_prevention    = "enforced"

  labels = {
    env       = var.env
    app       = "climbing-stacks"
    sensitive = "false"
  }
}

# Read, write, list and delete objects in this bucket only.
resource "google_storage_bucket_iam_member" "climbing_stacks_run" {
  bucket = google_storage_bucket.climbing_stacks.name
  role   = "roles/storage.objectUser"
  member = "serviceAccount:${module.game["climbing-stacks"].run_service_account}"
}
