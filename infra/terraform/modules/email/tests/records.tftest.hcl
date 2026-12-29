# Mail that fails DKIM, SPF or DMARC lands in spam, and a password reset in spam is an account nobody can recover.
# Mocked provider, no AWS.

mock_provider "aws" {
  override_resource {
    target = aws_sesv2_email_identity.this
    values = {
      dkim_signing_attributes = { tokens = ["tok1", "tok2", "tok3"] }
    }
  }
}

variables {
  domain  = "example.test"
  zone_id = "Z123"
  region  = "ap-south-1"
}

run "dkim_mail_from_and_dmarc_are_published" {
  command = apply

  assert {
    condition = toset([for r in aws_route53_record.dkim : r.name]) == toset([
      "tok1._domainkey.example.test", "tok2._domainkey.example.test", "tok3._domainkey.example.test",
    ])
    error_message = "Each DKIM token needs its <token>._domainkey CNAME."
  }

  assert {
    condition     = aws_route53_record.dkim[0].records == toset(["tok1.dkim.amazonses.com"])
    error_message = "A DKIM CNAME points at <token>.dkim.amazonses.com."
  }

  assert {
    condition = (
      aws_sesv2_email_identity_mail_from_attributes.this.mail_from_domain == "mail.example.test" &&
      aws_route53_record.mail_from_mx.records == toset(["10 feedback-smtp.ap-south-1.amazonses.com"]) &&
      aws_route53_record.mail_from_spf.name == "mail.example.test"
    )
    error_message = "The MAIL FROM subdomain needs SES's regional bounce MX and an SPF record on the same name."
  }

  assert {
    condition     = aws_route53_record.dmarc.name == "_dmarc.example.test"
    error_message = "DMARC is published at _dmarc.<domain>."
  }

  # Security scan F14: p=none rejects nothing, so mail forged as the domain kept arriving.
  assert {
    condition     = aws_route53_record.dmarc.records == toset(["v=DMARC1; p=quarantine"])
    error_message = "DMARC must quarantine mail that fails it (p=quarantine), never p=none."
  }
}

run "the_apex_carries_spf_and_the_other_proofs" {
  command = apply

  variables {
    apex_txt = ["google-site-verification=abc"]
  }

  assert {
    condition = (
      aws_route53_record.apex_txt.name == "example.test" &&
      aws_route53_record.apex_txt.records == toset(["v=spf1 include:amazonses.com -all", "google-site-verification=abc"])
    )
    error_message = "The apex has one TXT set: SPF that allows only SES (-all), plus every proof passed in apex_txt."
  }
}

run "a_second_spf_policy_is_refused" {
  command = plan

  variables {
    apex_txt = ["V=SPF1 include:example.com ~all"]
  }

  expect_failures = [var.apex_txt]
}
