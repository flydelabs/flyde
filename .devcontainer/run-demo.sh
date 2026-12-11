#!/usr/bin/env bash
# Runs inside a Codespace only: unit tests + demo generation for PR #322,
# then pushes demo assets + log back to the branch.
cd /workspaces/flyde || cd "$(pwd)"
mkdir -p /tmp/demo-out docs
LOG=/tmp/demo-out/run.log
exec > >(tee -a "$LOG") 2>&1
set -x

push_results() {
  set +e
  {
    echo "===== unit test log ====="
    cat /tmp/demo-out/test-log.txt 2>/dev/null
    echo
    echo "===== demo log ====="
    cat /tmp/demo-out/demo-log.txt 2>/dev/null
    echo
    echo "===== run log (tail) ====="
    tail -n 120 "$LOG"
  } > docs/demo-verify-log.txt
  git config user.name "musebyforest"
  git config user.email "muse-forest@agentmail.to"
  git add docs/demo-verify-log.txt docs/demo-rename.gif docs/demo-rename.mp4 2>/dev/null
  git commit -m "docs: add rename-imports demo + verification log" || true
  git push origin HEAD:fix-imports-on-rename || true
}
trap push_results EXIT

sudo apt-get update -qq
sudo apt-get install -y -qq ffmpeg fonts-dejavu-core python3 python3-pip >/dev/null
pip3 install --quiet --break-system-packages pillow || pip3 install --quiet --user pillow

cat > vitest.demo.config.ts <<'EOF'
import { defineConfig } from "vitest/config";
export default defineConfig({ test: { globals: true, include: ["vscode/src/updateImportsOnRename.spec.ts"] } });
EOF
npx -y vitest@1.6.0 run --config vitest.demo.config.ts --reporter=verbose 2>&1 | tee /tmp/demo-out/test-log.txt
echo "VITEST_EXIT=${PIPESTATUS[0]}" >> /tmp/demo-out/test-log.txt

npx -y tsx@4.19.2 .devcontainer/demo.ts 2>&1 | tee /tmp/demo-out/demo-log.txt
DEMO_EXIT=${PIPESTATUS[0]}
echo "DEMO_EXIT=$DEMO_EXIT" >> /tmp/demo-out/demo-log.txt
if [ "$DEMO_EXIT" != "0" ]; then echo "demo assertions failed"; exit 1; fi

python3 .devcontainer/render.py
ffmpeg -y -f concat -safe 0 -i /tmp/demo-out/concat.txt -vf "fps=30,format=yuv420p" -c:v libx264 -movflags +faststart docs/demo-rename.mp4
ffmpeg -y -i docs/demo-rename.mp4 -vf "fps=12,scale=900:-1:flags=lanczos,palettegen=max_colors=128" /tmp/demo-out/palette.png
ffmpeg -y -i docs/demo-rename.mp4 -i /tmp/demo-out/palette.png -lavfi "fps=12,scale=900:-1:flags=lanczos[x];[x][1:v]paletteuse=dither=bayer" docs/demo-rename.gif
ls -lh docs/demo-rename.mp4 docs/demo-rename.gif
echo "ALL_DONE"
