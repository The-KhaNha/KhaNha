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
}
