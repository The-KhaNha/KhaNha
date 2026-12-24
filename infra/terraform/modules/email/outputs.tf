output "smtp_host" {
  description = "Supabase Auth's SMTP host (port 587); the credentials come from the SES console."
  value       = "email-smtp.${var.region}.amazonaws.com"
}
