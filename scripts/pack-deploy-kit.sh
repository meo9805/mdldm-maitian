#!/bin/bash
# 把麦田打成「发给别人自己部署」的离线压缩包。
#   scripts/pack-deploy-kit.sh [输出目录]     默认输出到 dist/
# 只打包 git 里已提交的代码（git archive HEAD），所以本机的 config.json、data/、chrome-profile/ 不会进包。
# 包里顶层是两个双击入口和一份说明，程序在 maitian/ 下；部署逻辑在 scripts/deploy-kit/。
set -e
ROOT=$(cd "$(dirname "$0")/.." && pwd)
OUT=${1:-$ROOT/dist}
cd "$ROOT"
[[ -z "$(git status --porcelain -- src scripts skills config.example.json)" ]] || { echo "src/ scripts/ skills/ 有没提交的改动，先提交再打包（包里只放已提交的代码）"; exit 1; }
STAMP=$(date +%Y%m%d)
NAME="麦田部署包-$STAMP"
TMP=$(mktemp -d); STAGE="$TMP/$NAME"
mkdir -p "$STAGE/maitian" "$OUT"
git archive HEAD | tar -x -C "$STAGE/maitian"
rm -rf "$STAGE/maitian/.github"

# 评论起草的人设是本机作者自己的，换成通用的
perl -0pi -e 's/你是自媒体账号「[^」]*」的作者本人，在回复自己作品下的评论。[^\n]*/你是这个自媒体账号的作者本人，在回复自己作品下的评论。/' "$STAGE/maitian/src/comments.mjs"
if grep -n -E 'Meo|长夜' "$STAGE/maitian/src/comments.mjs"; then echo "人设没替换干净"; exit 1; fi

# 顶层入口
cp scripts/deploy-kit/先看我.txt "$STAGE/"
cat > "$STAGE/一键部署-Mac.command" <<'EOF'
#!/bin/bash
cd "$(dirname "$0")" && exec bash maitian/scripts/deploy-kit/deploy-mac.sh
EOF
chmod +x "$STAGE/一键部署-Mac.command" "$STAGE/maitian/scripts/deploy-kit/deploy-mac.sh"
printf '@echo off\r\ncd /d "%%~dp0"\r\npowershell -NoProfile -ExecutionPolicy Bypass -File "%%~dp0maitian\\scripts\\deploy-kit\\deploy-windows.ps1"\r\n' > "$STAGE/一键部署-Windows.bat"

# 用 Python 打 zip：中文文件名带 UTF-8 标记（Windows 解压不乱码），保留 .command / .sh 的可执行权限
python3 - "$TMP" "$NAME" "$OUT/$NAME.zip" <<'PY'
import os, sys, zipfile
base, name, out = sys.argv[1:]
with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED) as z:
    for d, _, files in os.walk(os.path.join(base, name)):
        for f in sorted(files):
            if f == '.DS_Store': continue
            p = os.path.join(d, f); arc = os.path.relpath(p, base)
            info = zipfile.ZipInfo.from_file(p, arc); info.compress_type = zipfile.ZIP_DEFLATED
            with open(p, 'rb') as fh: z.writestr(info, fh.read())
PY
rm -rf "$TMP"
echo "$OUT/$NAME.zip"
