# ---------------------------------------------------------------------------
# The Plants runs in the player's browser and keeps their room, garden and best
# shifts on their own device. This bucket is here from the start, so saving
# them to a player's account later needs no new infrastructure. Only
# the-plants-run can use it.
# ---------------------------------------------------------------------------

resource "google_storage_bucket" "the_plants" {
  name     = "${var.project_name}-the-plants"
  location = var.region
  project  = var.project_name

  storage_class               = "STANDARD"
  uniform_bucket_level_access = true
  public_access_prevention    = "enforced"

  labels = {
    env       = var.env
    app       = "the-plants"
    sensitive = "false"
  }
}

# Read, write, list and delete objects in this bucket only.
resource "google_storage_bucket_iam_member" "the_plants_run" {
  bucket = google_storage_bucket.the_plants.name
  role   = "roles/storage.objectUser"
  member = "serviceAccount:${module.game["the-plants"].run_service_account}"
}
