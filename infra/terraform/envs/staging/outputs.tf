# Read by deploy-staging.yml and by whoever checks the apply. None of them is secret (plans are public).

output "repository_urls" {
  value = module.ecr.repository_urls
}

output "instance_id" {
  value = module.compute.instance_id
}

output "cloudfront_domain" {
  value = module.cdn.domain_name
}
