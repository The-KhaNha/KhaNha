# A deleted private photo must not live on for 30 days as an old version. Mocked provider, no AWS. When this fails,
# Terraform 1.16 may panic while printing the failure ("value has marks"): read error_message below.

mock_provider "aws" {}

variables {
  bucket         = "khanha-media-test-123456789012"
  upload_origins = ["https://example.test"]
}

run "a_deleted_private_photo_is_gone_after_a_day" {
  command = apply

  assert {
    condition = nonsensitive(anytrue([
      for r in aws_s3_bucket_lifecycle_configuration.this.rule :
      r.id == "private-old-versions" && r.filter[0].prefix == "private/" && r.noncurrent_version_expiration[0].noncurrent_days == 1
    ]))
    error_message = "private/ needs its own rule expiring old versions after 1 day."
  }
}
