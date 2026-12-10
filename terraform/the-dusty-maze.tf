# ---------------------------------------------------------------------------
# The Dusty Maze's bucket. Its games are live and never saved; the bucket
# holds only the keys that sign its notifications ("your game is starting"),
# which the game makes itself (config/vapid.json), and the devices players
# turned notifications on for (push/devices.json). See mrkyle7/the-dusty-maze
# src/push.js and src/store.js.
#
# Only the-dusty-maze-run can use it. It's a regional Standard bucket in
# us-east1, which the Cloud Storage free tier covers.
# ---------------------------------------------------------------------------

resource "google_storage_bucket" "the_dusty_maze" {
  name     = "${var.project_name}-the-dusty-maze"
  location = var.region
  project  = var.project_name

  storage_class               = "STANDARD"
  uniform_bucket_level_access = true
  public_access_prevention    = "enforced"

  labels = {
    env       = var.env
    app       = "the-dusty-maze"
    sensitive = "false"
  }
}

# Read, write, list and delete objects in this bucket only.
resource "google_storage_bucket_iam_member" "the_dusty_maze_run" {
  bucket = google_storage_bucket.the_dusty_maze.name
  role   = "roles/storage.objectUser"
  member = "serviceAccount:${module.game["the-dusty-maze"].run_service_account}"
}
