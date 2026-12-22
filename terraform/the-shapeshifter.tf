# ---------------------------------------------------------------------------
# The Shapeshifter is a one-player stealth game. For now it keeps the missions a
# player has finished on their own device; this bucket is here from the start so
# saving them against a player's account later needs no new infrastructure.
#
# Only the-shapeshifter-run can read or write it. It's a regional Standard bucket in
# us-east1, which the Cloud Storage free tier covers.
# ---------------------------------------------------------------------------

resource "google_storage_bucket" "the_shapeshifter" {
  name     = "${var.project_name}-the-shapeshifter"
  location = var.region
  project  = var.project_name

  storage_class               = "STANDARD"
  uniform_bucket_level_access = true
  public_access_prevention    = "enforced"

  labels = {
    env       = var.env
    app       = "the-shapeshifter"
    sensitive = "false"
  }
}

# Read, write, list and delete objects in this bucket only.
resource "google_storage_bucket_iam_member" "the_shapeshifter_run" {
  bucket = google_storage_bucket.the_shapeshifter.name
  role   = "roles/storage.objectUser"
  member = "serviceAccount:${module.game["the-shapeshifter"].run_service_account}"
}
