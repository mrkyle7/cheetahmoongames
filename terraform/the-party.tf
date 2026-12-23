# ---------------------------------------------------------------------------
# The Party runs in the player's browser and keeps their progress on their own
# device. This bucket is here from the start so saving it against a player's
# account later needs no new infrastructure. Only the-party-run can use it.
# ---------------------------------------------------------------------------

resource "google_storage_bucket" "the_party" {
  name     = "${var.project_name}-the-party"
  location = var.region
  project  = var.project_name

  storage_class               = "STANDARD"
  uniform_bucket_level_access = true
  public_access_prevention    = "enforced"

  labels = {
    env       = var.env
    app       = "the-party"
    sensitive = "false"
  }
}

# Read, write, list and delete objects in this bucket only.
resource "google_storage_bucket_iam_member" "the_party_run" {
  bucket = google_storage_bucket.the_party.name
  role   = "roles/storage.objectUser"
  member = "serviceAccount:${module.game["the-party"].run_service_account}"
}
