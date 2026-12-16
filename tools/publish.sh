#!/bin/sh
# Builds the app and publishes dist/ to the gh-pages branch, which GitHub Pages serves.
set -eu
cd "$(dirname "$0")/.."
npm run -s build
export GIT_DIR="$PWD/.git" GIT_INDEX_FILE="$PWD/.git/pages-index"
rm -f "$GIT_INDEX_FILE"
(cd dist && git --work-tree="$PWD" add -A -f .)
TREE=$(git write-tree); rm -f "$GIT_INDEX_FILE"
COMMIT=$(git commit-tree "$TREE" -m "Publish app

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>")
git ls-tree -r --name-only "$COMMIT"
git push --force origin "$COMMIT:refs/heads/gh-pages"
