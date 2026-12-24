# ---------------------------------------------------------------------------
# The Bird Watcher runs in the player's browser and keeps their life list of
# birds on their own device. This bucket is here from the start, so saving the
# list to a player's account later needs no new infrastructure. Only
# the-birdwatcher-run can use it.
# ---------------------------------------------------------------------------

resource "google_storage_bucket" "the_birdwatcher" {
  name     = "${var.project_name}-the-birdwatcher"
  location = var.region
  project  = var.project_name

  storage_class               = "STANDARD"
  uniform_bucket_level_access = true
  public_access_prevention    = "enforced"

  labels = {
    env       = var.env
    app       = "the-birdwatcher"
    sensitive = "false"
  }
}

# Read, write, list and delete objects in this bucket only.
resource "google_storage_bucket_iam_member" "the_birdwatcher_run" {
  bucket = google_storage_bucket.the_birdwatcher.name
  role   = "roles/storage.objectUser"
  member = "serviceAccount:${module.game["the-birdwatcher"].run_service_account}"
}
