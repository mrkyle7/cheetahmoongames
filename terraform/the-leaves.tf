# ---------------------------------------------------------------------------
# The Leaves is a single-player counting game. For now it keeps each child's
# hearts on their own device; this bucket is here from the start so saving
# hearts against a player's account later (or notification keys) needs no
# new infrastructure.
#
# Only the-leaves-run can read or write it. It's a regional Standard bucket in
# us-east1, which the Cloud Storage free tier covers.
# ---------------------------------------------------------------------------

resource "google_storage_bucket" "the_leaves" {
  name     = "${var.project_name}-the-leaves"
  location = var.region
  project  = var.project_name

  storage_class               = "STANDARD"
  uniform_bucket_level_access = true
  public_access_prevention    = "enforced"

  labels = {
    env       = var.env
    app       = "the-leaves"
    sensitive = "false"
  }
}

# Read, write, list and delete objects in this bucket only.
resource "google_storage_bucket_iam_member" "the_leaves_run" {
  bucket = google_storage_bucket.the_leaves.name
  role   = "roles/storage.objectUser"
  member = "serviceAccount:${module.game["the-leaves"].run_service_account}"
}
