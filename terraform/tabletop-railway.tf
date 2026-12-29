# ---------------------------------------------------------------------------
# Tabletop Railway runs in the player's browser. Signed-in players' stars,
# challenge tracks and railways are kept here, one JSON file per player, written
# with a generation check so two devices can't overwrite each other
# (jpsleigh-create/tabletop-railway, src/players.js). Files are kept for good.
# Only tabletop-railway-run can use it.
# ---------------------------------------------------------------------------

resource "google_storage_bucket" "tabletop_railway" {
  name     = "${var.project_name}-tabletop-railway"
  location = var.region
  project  = var.project_name

  storage_class               = "STANDARD"
  uniform_bucket_level_access = true
  public_access_prevention    = "enforced"

  labels = {
    env       = var.env
    app       = "tabletop-railway"
    sensitive = "false"
  }
}

# Read, write, list and delete objects in this bucket only.
resource "google_storage_bucket_iam_member" "tabletop_railway_run" {
  bucket = google_storage_bucket.tabletop_railway.name
  role   = "roles/storage.objectUser"
  member = "serviceAccount:${module.game["tabletop-railway"].run_service_account}"
}
