#!/usr/bin/env bash
# Update (or check) visual regression baselines.
#
# Run this after an intentional styling change to commit new reference images.
# Every image it writes will be diffed on the next CI run; review the diff
# before committing so an unintended change is not silently accepted.
#
# Usage (from frontend/):
#   ./scripts/update-snapshots.sh                 # main screens (playwright.config.ts)
#   ./scripts/update-snapshots.sh sheets          # creator and grace-period sheets
#   ./scripts/update-snapshots.sh sheets --check  # compare only, exactly as CI does
#
# screens: runs on this machine. Installs Playwright's Chromium if it is not
# already present (a one-time download of roughly 150 MB).
#
# sheets: builds the sheet harness here (npm run build:sheets, so run npm ci
# first), then takes the screenshots in the Playwright Docker image below, the
# same image the `screenshots` job in .github/workflows/ci.yml uses, so the
# browser build and the fonts match CI pixel for pixel. Needs Docker. The
# image's own dependencies go in a named volume, so your node_modules is
# never touched.

set -euo pipefail
cd "$(dirname "$0")/.."

# Keep in step with @playwright/test in package.json and the `screenshots`
# job's container in .github/workflows/ci.yml.
PLAYWRIGHT_IMAGE="mcr.microsoft.com/playwright:v1.47.2-noble@sha256:f640d04686ef8fcca228955dc73f36b86ccd2228eda488fb2b32f3f037639f09"

suite="screens"
check=0
for arg in "$@"; do
  case "$arg" in
    screens | sheets) suite="$arg" ;;
    --check) check=1 ;;
    -h | --help)
      sed -n '2,20p' "$0" | sed 's/^# \{0,1\}//'
      exit 0
      ;;
    *)
      echo "Unknown argument: $arg (expected screens, sheets or --check)" >&2
      exit 2
      ;;
  esac
done

if [ "$suite" = "screens" ]; then
  if [ "$check" -eq 1 ]; then
    echo "--check is only available for the sheets suite; run npm run screenshots instead." >&2
    exit 2
  fi
  echo "==> Installing Playwright browsers (skipped if already installed)"
  npx playwright install chromium --with-deps

  echo "==> Updating screenshot baselines"
  npm run screenshots:update

  echo ""
  echo "Baselines updated. Review the diff with:"
  echo "  git diff --stat tests/screenshots/"
  echo "Then commit the images you intended to change."
  exit 0
fi

if ! command -v docker >/dev/null 2>&1; then
  echo "The sheets suite runs in Docker so its pixels match CI, and docker is not on PATH." >&2
  echo "Install Docker, or push and let the screenshots job in CI run it." >&2
  exit 1
fi

# The image's Node is older than Vite needs, so the harness is built here.
echo "==> Building the sheet harness"
npm run --silent build:sheets -- --logLevel warn

if [ "$check" -eq 1 ]; then
  npm_script="screenshots:sheets"
  echo "==> Checking the sheet screenshots against the committed baselines"
else
  npm_script="screenshots:sheets:update"
  echo "==> Updating the sheet screenshot baselines"
fi

# Inside the container: install only when package-lock.json has changed since
# the volume was filled, then run the suite. Exit 3 means the install failed,
# so it is not reported as a screenshot difference.
inner='
lock=$(sha256sum package-lock.json | cut -d" " -f1)
if [ "$(cat node_modules/.package-lock.sha256 2>/dev/null)" != "$lock" ]; then
  npm ci --no-audit --no-fund --loglevel=error || exit 3
  echo "$lock" > node_modules/.package-lock.sha256
fi
npm run --silent "$1"
'

status=0
docker run --rm --ipc=host \
  -v "$PWD":/work \
  -v milepost-sheets-node-modules:/work/node_modules \
  -w /work \
  -e CI=1 \
  "$PLAYWRIGHT_IMAGE" \
  bash -c "$inner" bash "$npm_script" || status=$?

# The container runs as root; give the files it wrote back to you.
docker run --rm -v "$PWD":/work -w /work "$PLAYWRIGHT_IMAGE" \
  chown -R "$(id -u):$(id -g)" tests/screenshots dist-sheets test-results playwright-report 2>/dev/null || true

if [ "$status" -eq 3 ]; then
  echo "Installing dependencies in the Playwright image failed (see above); no screenshot was compared." >&2
  exit 3
fi

if [ "$check" -eq 1 ]; then
  if [ "$status" -ne 0 ]; then
    echo ""
    echo "Sheet screenshots differ from the baselines. Open playwright-report/index.html"
    echo "for the diffs. If the change is intended, run ./scripts/update-snapshots.sh sheets."
  fi
  exit "$status"
fi

if [ "$status" -ne 0 ]; then
  echo "Updating the sheet baselines failed (exit $status)." >&2
  exit "$status"
fi

echo ""
echo "Baselines updated. Review the diff with:"
echo "  git status tests/screenshots/sheet-screenshots.spec.ts/"
echo "Then commit the images you intended to change."
