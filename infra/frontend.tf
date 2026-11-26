############################################
# React frontend: private S3 bucket + CloudFront (OAC, HTTPS, caching)
############################################

resource "aws_s3_bucket" "frontend" {
  bucket        = "${local.name}-frontend-${local.account_id}"
  force_destroy = true
}

resource "aws_s3_bucket_public_access_block" "frontend" {
  bucket                  = aws_s3_bucket.frontend.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_ownership_controls" "frontend" {
  bucket = aws_s3_bucket.frontend.id
  rule {
    object_ownership = "BucketOwnerEnforced"
  }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "frontend" {
  bucket = aws_s3_bucket.frontend.id
  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

resource "aws_s3_bucket_versioning" "frontend" {
  bucket = aws_s3_bucket.frontend.id
  versioning_configuration {
    status = "Enabled"
  }
}

resource "aws_s3_bucket_lifecycle_configuration" "frontend" {
  bucket = aws_s3_bucket.frontend.id

  rule {
    id     = "expire-old-versions"
    status = "Enabled"
    filter {}
    noncurrent_version_expiration {
      noncurrent_days = 30
    }
  }

  depends_on = [aws_s3_bucket_versioning.frontend]
}

resource "aws_cloudfront_origin_access_control" "frontend" {
  name                              = "${local.name}-frontend-oac"
  description                       = "CloudFront -> private S3 bucket"
  origin_access_control_origin_type = "s3"
  signing_behavior                  = "always"
  signing_protocol                  = "sigv4"
}

data "aws_cloudfront_cache_policy" "caching_optimized" {
  name = "Managed-CachingOptimized"
}

data "aws_cloudfront_response_headers_policy" "security_headers" {
  name = "Managed-SecurityHeadersPolicy"
}

locals {
  use_custom_domain = var.domain_name != "" && var.acm_certificate_arn != ""
  use_cloudfront    = var.frontend_hosting == "cloudfront"
  use_amplify       = var.frontend_hosting == "amplify"
}

resource "aws_cloudfront_distribution" "frontend" {
  count = local.use_cloudfront ? 1 : 0

  enabled             = true
  is_ipv6_enabled     = true
  comment             = "${local.name} React frontend"
  default_root_object = "index.html"
  price_class         = "PriceClass_100" # cheapest edge set (NA + EU)
  http_version        = "http2and3"
  aliases             = local.use_custom_domain ? [var.domain_name] : []

  origin {
    domain_name              = aws_s3_bucket.frontend.bucket_regional_domain_name
    origin_id                = "s3-frontend"
    origin_access_control_id = aws_cloudfront_origin_access_control.frontend.id
  }

  default_cache_behavior {
    target_origin_id           = "s3-frontend"
    viewer_protocol_policy     = "redirect-to-https"
    allowed_methods            = ["GET", "HEAD", "OPTIONS"]
    cached_methods             = ["GET", "HEAD"]
    compress                   = true
    cache_policy_id            = data.aws_cloudfront_cache_policy.caching_optimized.id
    response_headers_policy_id = data.aws_cloudfront_response_headers_policy.security_headers.id
  }

  # SPA routing: unknown paths return index.html
  custom_error_response {
    error_code            = 403
    response_code         = 200
    response_page_path    = "/index.html"
    error_caching_min_ttl = 0
  }

  custom_error_response {
    error_code            = 404
    response_code         = 200
    response_page_path    = "/index.html"
    error_caching_min_ttl = 0
  }

  restrictions {
    geo_restriction {
      restriction_type = "none"
    }
  }

  viewer_certificate {
    cloudfront_default_certificate = !local.use_custom_domain
    acm_certificate_arn            = local.use_custom_domain ? var.acm_certificate_arn : null
    ssl_support_method             = local.use_custom_domain ? "sni-only" : null
    minimum_protocol_version       = local.use_custom_domain ? "TLSv1.2_2021" : "TLSv1"
  }
}

# Only this CloudFront distribution may read the bucket; plain HTTP is denied.
# (With Amplify hosting the bucket stays fully private and only stores release archives.)
data "aws_iam_policy_document" "frontend_bucket" {
  dynamic "statement" {
    for_each = local.use_cloudfront ? [1] : []
    content {
      sid       = "AllowCloudFrontOAC"
      actions   = ["s3:GetObject"]
      resources = ["${aws_s3_bucket.frontend.arn}/*"]

      principals {
        type        = "Service"
        identifiers = ["cloudfront.amazonaws.com"]
      }

      condition {
        test     = "StringEquals"
        variable = "AWS:SourceArn"
        values   = [aws_cloudfront_distribution.frontend[0].arn]
      }
    }
  }

  statement {
    sid       = "DenyInsecureTransport"
    effect    = "Deny"
    actions   = ["s3:*"]
    resources = [aws_s3_bucket.frontend.arn, "${aws_s3_bucket.frontend.arn}/*"]

    principals {
      type        = "*"
      identifiers = ["*"]
    }

    condition {
      test     = "Bool"
      variable = "aws:SecureTransport"
      values   = ["false"]
    }
  }
}

resource "aws_s3_bucket_policy" "frontend" {
  bucket     = aws_s3_bucket.frontend.id
  policy     = data.aws_iam_policy_document.frontend_bucket.json
  depends_on = [aws_s3_bucket_public_access_block.frontend]
}

############################################
# Alternative frontend hosting: AWS Amplify Hosting (manual deployments, no Git connection).
# Amplify serves the app through its own managed CDN with an *.amplifyapp.com TLS certificate,
# so it also works while a new account is still waiting for CloudFront verification.
############################################

resource "aws_amplify_app" "frontend" {
  count    = local.use_amplify ? 1 : 0
  name     = "${local.name}-frontend"
  platform = "WEB"

  # SPA routing: every path that is not a static file returns index.html
  custom_rule {
    source = "</^[^.]+$|\\.(?!(css|gif|ico|jpg|jpeg|js|json|map|png|svg|txt|webp|woff|woff2|ttf)$)([^.]+$)/>"
    target = "/index.html"
    status = "200"
  }

  # Caching + security headers (same policy as the CloudFront setup).
  # JSON form matches what the Amplify API returns, so plans stay clean.
  custom_headers = jsonencode([
    {
      pattern = "**"
      headers = [
        { key = "Strict-Transport-Security", value = "max-age=31536000; includeSubDomains" },
        { key = "X-Content-Type-Options", value = "nosniff" },
        { key = "X-Frame-Options", value = "DENY" },
        { key = "Referrer-Policy", value = "strict-origin-when-cross-origin" },
      ]
    },
    {
      pattern = "assets/**"
      headers = [{ key = "Cache-Control", value = "public, max-age=31536000, immutable" }]
    },
    {
      pattern = "index.html"
      headers = [{ key = "Cache-Control", value = "no-cache" }]
    },
    {
      pattern = "config.json"
      headers = [{ key = "Cache-Control", value = "no-cache" }]
    },
  ])
}

resource "aws_amplify_branch" "main" {
  count             = local.use_amplify ? 1 : 0
  app_id            = aws_amplify_app.frontend[0].id
  branch_name       = "main"
  stage             = "PRODUCTION"
  enable_auto_build = false
}

locals {
  frontend_url = (
    local.use_custom_domain ? "https://${var.domain_name}" :
    local.use_cloudfront ? "https://${aws_cloudfront_distribution.frontend[0].domain_name}" :
    "https://main.${aws_amplify_app.frontend[0].default_domain}"
  )
}

############################################
# Deployment bucket for the Serverless Framework (Lambda artifacts)
############################################

resource "aws_s3_bucket" "sls_deploy" {
  bucket        = "${local.name}-sls-deploy-${local.account_id}"
  force_destroy = true
}

resource "aws_s3_bucket_public_access_block" "sls_deploy" {
  bucket                  = aws_s3_bucket.sls_deploy.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_server_side_encryption_configuration" "sls_deploy" {
  bucket = aws_s3_bucket.sls_deploy.id
  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}
