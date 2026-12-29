# Sending email from the domain through Amazon SES (P15 PR 01): Supabase Auth's mailer for both Supabase projects
# (password resets, codes, email changes). The identity, its DKIM keys, a MAIL FROM subdomain and DMARC, all in the
# domain's zone. The SMTP credentials are not here: the user creates them in the SES console, so no secret lands in
# the state (docs/DEPLOYMENT.md "Email").

locals {
  mail_from = "mail.${var.domain}"
}

# Easy DKIM, RSA 2048. A verified domain also covers its subdomains, so staging sends through it as well.
resource "aws_sesv2_email_identity" "this" {
  email_identity = var.domain

  dkim_signing_attributes {
    next_signing_key_length = "RSA_2048_BIT"
  }
}

resource "aws_route53_record" "dkim" {
  # Always three tokens; a count known when planning, unlike the tokens themselves.
  count = 3

  zone_id = var.zone_id
  name    = "${aws_sesv2_email_identity.this.dkim_signing_attributes[0].tokens[count.index]}._domainkey.${var.domain}"
  type    = "CNAME"
  ttl     = 1800
  records = ["${aws_sesv2_email_identity.this.dkim_signing_attributes[0].tokens[count.index]}.dkim.amazonses.com"]
}

# Bounces go to mail.<domain>, so SPF passes for an address on our own domain and DMARC aligns on it too.
resource "aws_sesv2_email_identity_mail_from_attributes" "this" {
  email_identity         = aws_sesv2_email_identity.this.email_identity
  mail_from_domain       = local.mail_from
  behavior_on_mx_failure = "USE_DEFAULT_VALUE"
}

resource "aws_route53_record" "mail_from_mx" {
  zone_id = var.zone_id
  name    = local.mail_from
  type    = "MX"
  ttl     = 1800
  records = ["10 feedback-smtp.${var.region}.amazonses.com"]
}

resource "aws_route53_record" "mail_from_spf" {
  zone_id = var.zone_id
  name    = local.mail_from
  type    = "TXT"
  ttl     = 1800
  records = ["v=spf1 include:amazonses.com ~all"]
}

# The apex's one TXT record set: SPF, plus any other provider's proof passed in (a name holds one TXT set). SES is the
# domain's only sender (the user, 28 December 2026), so anything else claiming an @<domain> envelope fails SPF outright.
resource "aws_route53_record" "apex_txt" {
  zone_id = var.zone_id
  name    = var.domain
  type    = "TXT"
  ttl     = 3600
  records = concat(["v=spf1 include:amazonses.com -all"], var.apex_txt)
}

# Mail claiming to be from <domain> that fails DMARC goes to spam (security scan F14). SES mail passes on its DKIM
# signature for <domain>. No rua: the domain has no mailbox yet (the user, 29 December 2026); p=reject waits for reports.
resource "aws_route53_record" "dmarc" {
  zone_id = var.zone_id
  name    = "_dmarc.${var.domain}"
  type    = "TXT"
  ttl     = 1800
  records = ["v=DMARC1; p=quarantine"]
}
