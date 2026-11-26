output "frontend_url" {
  description = "Public HTTPS URL of the React app (CloudFront)."
  value       = local.frontend_url
}

output "github_actions_role_arn" {
  description = "Put this in the GitHub repository secret AWS_ROLE_ARN."
  value       = aws_iam_role.github_actions.arn
}

output "ecr_repository_url" {
  value = aws_ecr_repository.server.repository_url
}

output "ecs_cluster" {
  value = aws_ecs_cluster.main.name
}

output "ecs_service" {
  value = aws_ecs_service.server.name
}

output "rds_endpoint" {
  description = "Private endpoint - reachable only from inside the VPC."
  value       = aws_db_instance.main.address
}

output "db_master_secret_arn" {
  value = aws_db_instance.main.master_user_secret[0].secret_arn
}

output "app_secret_arn" {
  value = aws_secretsmanager_secret.app.arn
}

output "graphql_server_internal_url" {
  value = local.graphql_server_url
}

output "frontend_hosting" {
  value = var.frontend_hosting
}

output "cloudfront_distribution_id" {
  value = local.use_cloudfront ? aws_cloudfront_distribution.frontend[0].id : null
}

output "amplify_app_id" {
  value = local.use_amplify ? aws_amplify_app.frontend[0].id : null
}

output "frontend_bucket" {
  value = aws_s3_bucket.frontend.bucket
}

output "alerts_topic_arn" {
  value = aws_sns_topic.alerts.arn
}

output "cloudwatch_dashboard_url" {
  value = "https://${var.aws_region}.console.aws.amazon.com/cloudwatch/home?region=${var.aws_region}#dashboards/dashboard/${aws_cloudwatch_dashboard.main.dashboard_name}"
}
