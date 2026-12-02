variable "name" {
  description = "Prefix for names, e.g. khanha-production."
  type        = string
}

variable "domain" {
  description = "The customer host (D3); staff. and admin. of it are the other two, and www. of it when www is true."
  type        = string
}

variable "www" {
  description = "Also serve www.<domain>, redirected to <domain> (production's apex); staging has none."
  type        = bool
  default     = true
}

variable "zone_id" {
  description = "An existing Route 53 zone the hosts live in (staging: production's zone); null creates the zone for domain."
  type        = string
  default     = null
}

variable "domain_live" {
  description = "false until the registrar points at the zone's name servers; then true attaches the certificate and the hosts."
  type        = bool
  default     = false
}

variable "vpc_id" {
  type = string
}

variable "instance_arn" {
  description = "The host (modules/compute), CloudFront's VPC origin."
  type        = string
}

variable "instance_private_dns" {
  type = string
}

variable "host_security_group_id" {
  description = "The host's group (modules/network), which gains its one inbound rule here."
  type        = string
}

variable "media_bucket" {
  type = string
}

variable "media_bucket_arn" {
  type = string
}

variable "media_regional_domain_name" {
  type = string
}
