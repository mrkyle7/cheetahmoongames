# ---------------------------------------------------------------------------
# The Elf runs in the player's browser and keeps their best score on their own
# device. This bucket is here from the start so saving scores against a player's
# account later needs no new infrastructure. Only the-elf-run can use it.
# ---------------------------------------------------------------------------

resource "google_storage_bucket" "the_elf" {
  name     = "${var.project_name}-the-elf"
  location = var.region
  project  = var.project_name

  storage_class               = "STANDARD"
  uniform_bucket_level_access = true
  public_access_prevention    = "enforced"

  labels = {
    env       = var.env
    app       = "the-elf"
    sensitive = "false"
  }
}

# Read, write, list and delete objects in this bucket only.
resource "google_storage_bucket_iam_member" "the_elf_run" {
  bucket = google_storage_bucket.the_elf.name
  role   = "roles/storage.objectUser"
  member = "serviceAccount:${module.game["the-elf"].run_service_account}"
}
