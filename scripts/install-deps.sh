#!/usr/bin/env bash
# Installs npm dependencies for all three Node projects (runs automatically when the codespace is created).
set -euo pipefail
cd "$(dirname "$0")/.."

for dir in backend graphql-server frontend; do
  echo "==> npm install in $dir"
  (cd "$dir" && npm install --no-audit --no-fund)
done

echo "Done. Tools: node $(node -v), $(terraform -version | head -1), $(aws --version)"
