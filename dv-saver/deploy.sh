#!/bin/zsh
set -euo pipefail

# 将 DV Saver 推送到 CagyJ/CagyJ.github.io 的 dv-saver/ 子目录
# 运行前请先确保本机 git 已配置 GitHub 凭据（如 Personal Access Token 或 SSH key）

SRC="$(cd "$(dirname "$0")" && pwd)"
WORKDIR="${1:-$HOME/Downloads/CagyJ.github.io}"
REPO="git@github.com:CagyJ/CagyJ.github.io.git"

if [ ! -d "$WORKDIR/.git" ]; then
  git clone "$REPO" "$WORKDIR"
fi

mkdir -p "$WORKDIR/dv-saver"
cp "$SRC/index.html" "$SRC/style.css" "$SRC/app.js" "$SRC/sw.js" "$SRC/icon.svg" \
   "$SRC/README.md" "$SRC/PRIVACY.md" "$SRC/LICENSE" "$SRC/开发档案.md" \
   "$SRC/.nojekyll" "$WORKDIR/dv-saver/"

cd "$WORKDIR"
git add dv-saver
git commit -m "Add DV Saver web app and development dossier" || echo "No changes to commit"
git push origin master

echo "OK: https://cagyj.github.io/dv-saver/"
