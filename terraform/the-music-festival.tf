# ---------------------------------------------------------------------------
# The Music Festival keeps its rooms in a bucket of its own, so players can
# come back to them after a restart or a deploy: one JSON file per room
# (rooms/<CODE>.json), rewritten soon after every change. It writes with a
# generation check, so an old instance still draining during a deploy can't
# overwrite a new one's copy (see mrkyle7/the-music-festival src/store.js,
# which follows King's Keep).
#
# Rooms are kept for good, so there's no lifecycle rule. Only
# the-music-festival-run can read or write it. It's a regional Standard bucket
# in us-east1, which the Cloud Storage free tier covers.
# ---------------------------------------------------------------------------

resource "google_storage_bucket" "the_music_festival" {
  name     = "${var.project_name}-the-music-festival"
  location = var.region
  project  = var.project_name

  storage_class               = "STANDARD"
  uniform_bucket_level_access = true
  public_access_prevention    = "enforced"

  labels = {
    env       = var.env
    app       = "the-music-festival"
    sensitive = "false"
  }
}

# Read, write, list and delete objects in this bucket only.
resource "google_storage_bucket_iam_member" "the_music_festival_run" {
  bucket = google_storage_bucket.the_music_festival.name
  role   = "roles/storage.objectUser"
  member = "serviceAccount:${module.game["the-music-festival"].run_service_account}"
}
