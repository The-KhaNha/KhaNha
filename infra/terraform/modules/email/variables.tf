variable "domain" {
  description = "The domain mail is sent from, e.g. khanha.in."
  type        = string
}

variable "zone_id" {
  description = "The domain's Route 53 zone (modules/cdn)."
  type        = string
}

variable "region" {
  description = "SES's region: the SMTP endpoint and the bounce MX are regional."
  type        = string
}

variable "apex_txt" {
  description = "Other TXT values the apex must carry besides SPF (another provider's proof of ownership)."
  type        = list(string)
  default     = []

  # A second v=spf1 record makes the apex's SPF a permerror (RFC 7208), so -all would stop applying.
  validation {
    condition     = alltrue([for v in var.apex_txt : !startswith(lower(trimspace(v)), "v=spf1")])
    error_message = "apex_txt must not contain an SPF policy: the module owns the apex SPF record."
  }
}
