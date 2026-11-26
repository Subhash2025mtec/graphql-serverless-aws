#!/usr/bin/env bash
# Builds a Docker image, trying equivalent mirrors of the official Node.js base image in turn.
# Public registries sometimes throttle anonymous pulls from shared CI runners (HTTP 429).
#   usage: docker-build.sh <context-dir> <tag> [<tag> ...]
set -uo pipefail

CONTEXT="$1"; shift
TAG_ARGS=()
for tag in "$@"; do TAG_ARGS+=(-t "$tag"); done

BASE_IMAGES=(
  "public.ecr.aws/docker/library/node:22-alpine"   # AWS ECR Public mirror of Docker Official Images
  "mirror.gcr.io/library/node:22-alpine"           # Google's Docker Hub mirror
  "docker.io/library/node:22-alpine"               # Docker Hub
)

for round in 1 2; do
  for image in "${BASE_IMAGES[@]}"; do
    echo "==> build (round $round) with base image $image"
    if docker build --build-arg "NODE_IMAGE=$image" "${TAG_ARGS[@]}" "$CONTEXT"; then
      echo "Built with base image $image"
      exit 0
    fi
    echo "::warning::build with $image failed"
  done
  sleep 30
done

echo "::error::docker build failed with every base image mirror"
exit 1
