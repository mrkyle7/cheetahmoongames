# ---------------------------------------------------------------------------
# The Tag keeps each signed-in player's character (gold, clothes, attributes:
# players/<id>.json), the leaderboard and its notification keys in a bucket of
# its own. It writes with a generation check so a save never overwrites one it
# hasn't seen (see mrkyle7/the-tag src/store.js).
#
# Records are kept for good, so there's no lifecycle rule. Only the-tag-run can
# read or write it. It's a regional Standard bucket in us-east1, which the
# Cloud Storage free tier covers.
# ---------------------------------------------------------------------------

resource "google_storage_bucket" "the_tag" {
  name     = "${var.project_name}-the-tag"
  location = var.region
  project  = var.project_name

  storage_class               = "STANDARD"
  uniform_bucket_level_access = true
  public_access_prevention    = "enforced"

  labels = {
    env       = var.env
    app       = "the-tag"
    sensitive = "false"
  }
}

# Read, write, list and delete objects in this bucket only.
resource "google_storage_bucket_iam_member" "the_tag_run" {
  bucket = google_storage_bucket.the_tag.name
  role   = "roles/storage.objectUser"
  member = "serviceAccount:${module.game["the-tag"].run_service_account}"
}
