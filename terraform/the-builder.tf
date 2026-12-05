# ---------------------------------------------------------------------------
# The Builder keeps each player's builder (money, tools, jobs done) in a bucket
# of its own: one JSON file per player under players/, written with a
# generation check so a save never overwrites one it hasn't seen (see
# mrkyle7/the-builder src/store.js).
#
# Progress is kept for good, so there's no lifecycle rule. Only the-builder-run
# can read or write it. It's a regional Standard bucket in us-east1, which the
# Cloud Storage free tier covers.
# ---------------------------------------------------------------------------

resource "google_storage_bucket" "the_builder" {
  name     = "${var.project_name}-the-builder"
  location = var.region
  project  = var.project_name

  storage_class               = "STANDARD"
  uniform_bucket_level_access = true
  public_access_prevention    = "enforced"

  labels = {
    env       = var.env
    app       = "the-builder"
    sensitive = "false"
  }
}

# Read, write, list and delete objects in this bucket only.
resource "google_storage_bucket_iam_member" "the_builder_run" {
  bucket = google_storage_bucket.the_builder.name
  role   = "roles/storage.objectUser"
  member = "serviceAccount:${module.game["the-builder"].run_service_account}"
}
