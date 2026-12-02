variable "account_id" {
  description = "The AWS account staging shares with production (D1; the AWS_ACCOUNT_ID repository variable in CI)."
  type        = string

  validation {
    condition     = can(regex("^[0-9]{12}$", var.account_id))
    error_message = "account_id must be a 12-digit AWS account ID."
  }
}

variable "region" {
  description = "The region of the Supabase projects (D2)."
  type        = string
  default     = "ap-south-1"
}

# Public values (they reach every browser; client/.env.staging holds the same), so they live here, not in a secret.
variable "supabase_url" {
  description = "The staging Supabase project's URL (docs/DEPLOYMENT.md, environments table)."
  type        = string
  default     = "https://xkddnlxeeizaqpefhqlv.supabase.co"
}

variable "supabase_publishable_key" {
  description = "The staging project's publishable key (public: every browser gets it)."
  type        = string
  default     = "sb_publishable_DrPfncWS6l8j4ZPg8TZ0NQ_lqxJXvF0"
}
