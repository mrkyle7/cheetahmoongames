# ---------------------------------------------------------------------------
# The Fairies's bucket. Its games are live and never saved; the bucket
# holds only the keys that sign its notifications ("your game is starting"),
# which the game makes itself (config/vapid.json), and the devices players
# turned notifications on for (push/devices.json). See mrkyle7/the-fairies
# src/push.js and src/store.js.
#
# Only the-fairies-run can use it. It's a regional Standard bucket in
# us-east1, which the Cloud Storage free tier covers.
# ---------------------------------------------------------------------------

resource "google_storage_bucket" "the_fairies" {
  name     = "${var.project_name}-the-fairies"
  location = var.region
  project  = var.project_name

  storage_class               = "STANDARD"
  uniform_bucket_level_access = true
  public_access_prevention    = "enforced"

  labels = {
    env       = var.env
    app       = "the-fairies"
    sensitive = "false"
  }
}

# Read, write, list and delete objects in this bucket only.
resource "google_storage_bucket_iam_member" "the_fairies_run" {
  bucket = google_storage_bucket.the_fairies.name
  role   = "roles/storage.objectUser"
  member = "serviceAccount:${module.game["the-fairies"].run_service_account}"
}
