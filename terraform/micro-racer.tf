# ---------------------------------------------------------------------------
# Micro Racer runs in the player's browser and keeps progress on their own
# device. This bucket is here from the start so saving it against a player's
# account later needs no new infrastructure. Only micro-racer-run can use it.
# ---------------------------------------------------------------------------

resource "google_storage_bucket" "micro_racer" {
  name     = "${var.project_name}-micro-racer"
  location = var.region
  project  = var.project_name

  storage_class               = "STANDARD"
  uniform_bucket_level_access = true
  public_access_prevention    = "enforced"

  labels = {
    env       = var.env
    app       = "micro-racer"
    sensitive = "false"
  }
}

# Read, write, list and delete objects in this bucket only.
resource "google_storage_bucket_iam_member" "micro_racer_run" {
  bucket = google_storage_bucket.micro_racer.name
  role   = "roles/storage.objectUser"
  member = "serviceAccount:${module.game["micro-racer"].run_service_account}"
}
