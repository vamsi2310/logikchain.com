#!/usr/bin/env bash
# Build and deploy the Logikchain web app (app/dist) to Firebase Hosting.
# Usage:
#   ./app/scripts/deploy.sh [dev|test|prod] [--project <id|alias>] [--channel <name>] [--clean] [--skip-build] [--force] [--interactive]
set -euo pipefail

APP_DIR="$(cd "$(dirname "$0")/.." && pwd)"
REPO_ROOT="$(cd "$APP_DIR/.." && pwd)"

ENV_NAME="dev"
PROJECT_OVERRIDE=""
CHANNEL=""
CLEAN=0
SKIP_BUILD=0
FORCE=0
INTERACTIVE=0

if [[ $# -gt 0 && "${1:-}" != --* ]]; then
  ENV_NAME="$1"
  shift
fi

while [[ $# -gt 0 ]]; do
  case "$1" in
    --project) PROJECT_OVERRIDE="${2:?Missing value for --project}"; shift 2 ;;
    --channel) CHANNEL="${2:?Missing value for --channel}"; shift 2 ;;
    --clean) CLEAN=1; shift ;;
    --skip-build) SKIP_BUILD=1; shift ;;
    --force) FORCE=1; shift ;;
    --interactive) INTERACTIVE=1; shift ;;
    -h|--help)
      sed -n '2,4p' "$0"
      exit 0
      ;;
    *) echo "Unknown argument: $1" >&2; exit 1 ;;
  esac
done

case "$ENV_NAME" in
  dev|test|prod) ;;
  *) echo "Error: environment must be dev, test, or prod (got '$ENV_NAME')." >&2; exit 1 ;;
esac

TARGET_PROJECT="${PROJECT_OVERRIDE:-$ENV_NAME}"
BUILD_SCRIPT="build:$ENV_NAME"

echo "=========================================================="
echo " Logikchain Web App -> Firebase Hosting"
echo " Env: $ENV_NAME | Project: $TARGET_PROJECT${CHANNEL:+ | Channel: $CHANNEL}"
echo "=========================================================="

if [[ "$ENV_NAME" == "prod" && -z "$CHANNEL" && "$FORCE" -ne 1 ]]; then
  echo "WARNING: You are about to deploy to PRODUCTION live hosting!"
  read -r -p "Type 'yes' to continue: " confirm
  if [[ "$confirm" != "yes" ]]; then
    echo "Deployment aborted."
    exit 0
  fi
fi

if [[ "$SKIP_BUILD" -ne 1 ]]; then
  cd "$APP_DIR"
  if [[ ! -d "node_modules" ]]; then
    echo "Installing dependencies in app/..."
    npm install
  fi
  if [[ "$CLEAN" -eq 1 && -d "dist" ]]; then
    echo "Cleaning app/dist..."
    rm -rf dist
  fi
  echo "Running npm run $BUILD_SCRIPT..."
  npm run "$BUILD_SCRIPT"
else
  echo "Skipping build (--skip-build)."
fi

if [[ ! -f "$APP_DIR/dist/index.html" ]]; then
  echo "Error: $APP_DIR/dist/index.html not found. Run without --skip-build first." >&2
  exit 1
fi

if ! command -v firebase >/dev/null 2>&1; then
  echo "Error: Firebase CLI ('firebase') not found in PATH. Install with: npm install -g firebase-tools" >&2
  exit 1
fi

if [[ -n "$CHANNEL" ]]; then
  FIREBASE_ARGS=("hosting:channel:deploy" "$CHANNEL" "--project" "$TARGET_PROJECT")
else
  FIREBASE_ARGS=("deploy" "--project" "$TARGET_PROJECT" "--only" "hosting")
fi

if [[ "$INTERACTIVE" -ne 1 ]]; then
  FIREBASE_ARGS+=("--non-interactive")
fi

cd "$REPO_ROOT"
echo "Running: firebase ${FIREBASE_ARGS[*]}"
exec firebase "${FIREBASE_ARGS[@]}"
