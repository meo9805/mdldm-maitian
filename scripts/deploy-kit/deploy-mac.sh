#!/bin/bash
# 麦田 · Mac 一键部署（离线包版，不需要 git、不需要 GitHub）
# 由部署包顶层的「一键部署-Mac.command」调用，也可以直接：bash deploy-mac.sh
# 做的事：拷代码到 ~/maitian/mdldm-maitian → 没有 Node 22.5+ 就下载一份放进 ~/maitian/node →
#   生成 config.json（已有就保留）→ 装开机自启 → 打开看板 → 打开专用 Chrome 装发布助手、登录各平台
# 重复运行 = 升级：config.json、data/、chrome-profile/ 都保留。换目录：MAITIAN_HOME=/某处 bash deploy-mac.sh
set -e
SRC=$(cd "$(dirname "$0")/../.." && pwd)            # 部署包里的 maitian/ 目录
BASE=${MAITIAN_HOME:-$HOME/maitian}
DEST="$BASE/mdldm-maitian"
say() { printf '\n== %s\n' "$1"; }
ok()  { printf '  ✅ %s\n' "$1"; }
tip() { printf '  ·  %s\n' "$1"; }
die() { printf '\n  ❌ %s\n\n' "$1"; read -r -p "按回车关闭窗口" _ </dev/tty 2>/dev/null || true; exit 1; }
trap 'die "部署中途出错了（上面有具体报错）。修好后重新双击就行，已装的部分会保留。"' ERR

say "麦田 · 一键部署（装到 $DEST）"
[[ "$(uname)" == "Darwin" ]] || die "这个脚本只给 Mac 用；Windows 请双击「一键部署-Windows.bat」"

# ---------- 1. 代码 ----------
say "一、拷贝麦田程序"
mkdir -p "$DEST"
if [[ "$SRC" != "$DEST" ]]; then
  rsync -a --exclude config.json --exclude config.json.bak --exclude data/ --exclude chrome-profile/ --exclude 'src/*.local.mjs' "$SRC/" "$DEST/"
fi
ok "程序在 $DEST"

# ---------- 2. Node.js ≥ 22.5 ----------
say "二、检查 Node.js（需要 22.5 以上）"
node_ok() { "$1" -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(a>22||(a===22&&b>=5)?0:1)' 2>/dev/null; }
NODE=""
for c in "$BASE/node/bin/node" "$(command -v node 2>/dev/null || true)" /opt/homebrew/bin/node /usr/local/bin/node; do
  [[ -n "$c" && -x "$c" ]] && node_ok "$c" && { NODE="$c"; break; }
done
if [[ -z "$NODE" ]]; then
  case "$(uname -m)" in arm64) ARCH=arm64 ;; x86_64) ARCH=x64 ;; *) die "不认识的 CPU：$(uname -m)" ;; esac
  TMP=$(mktemp -d)
  for MIRROR in https://nodejs.org/dist https://npmmirror.com/mirrors/node; do
    tip "从 $MIRROR 下载 Node.js 22（$ARCH）…"
    if curl -fsSL --connect-timeout 15 "$MIRROR/latest-v22.x/SHASUMS256.txt" -o "$TMP/SUMS"; then
      FILE=$(grep -o "node-v22[.0-9]*-darwin-$ARCH.tar.gz" "$TMP/SUMS" | head -1)
      [[ -n "$FILE" ]] && curl -fL --connect-timeout 15 --progress-bar "$MIRROR/latest-v22.x/$FILE" -o "$TMP/$FILE" && break
    fi
    tip "这个地址不通，换一个"; FILE=""
  done
  [[ -n "$FILE" && -f "$TMP/$FILE" ]] || die "Node.js 下载失败。检查网络，或去 https://nodejs.org 手动装 22 版后重新双击"
  (cd "$TMP" && grep " $FILE\$" SUMS | shasum -a 256 -c - >/dev/null) || die "下载的 Node.js 校验不通过，重新双击再试一次"
  rm -rf "$BASE/node" && mkdir -p "$BASE/node"
  tar -xzf "$TMP/$FILE" -C "$BASE/node" --strip-components 1
  rm -rf "$TMP"
  NODE="$BASE/node/bin/node"
  node_ok "$NODE" || die "Node.js 装好了但跑不起来"
fi
export PATH="$(dirname "$NODE"):$PATH"
ok "Node.js $("$NODE" -v)（$NODE）"

# ---------- 3. Chrome ----------
say "三、检查 Google Chrome"
if [[ -d "/Applications/Google Chrome.app" ]]; then ok "Google Chrome"
else
  tip "没找到 Google Chrome。麦田靠一个专用 Chrome 去各平台填表、采数据，必须装。"
  open "https://www.google.com/chrome/" || true
  read -r -p "  装好 Chrome（拖进「应用程序」）后按回车继续…" _ </dev/tty
  [[ -d "/Applications/Google Chrome.app" ]] || die "还是没找到 /Applications/Google Chrome.app，装好后重新双击"
  ok "Google Chrome"
fi

# ---------- 4. 配置 ----------
say "四、生成配置"
cd "$DEST"
INFO=$("$NODE" scripts/deploy-kit/make-config.mjs | tail -1)
PORT=$("$NODE" -e 'console.log(JSON.parse(process.argv[1]).port)' "$INFO")
KEY=$("$NODE" -e 'console.log(JSON.parse(process.argv[1]).key)' "$INFO")
ROOTP=$("$NODE" -e 'console.log(JSON.parse(process.argv[1]).rootPath)' "$INFO")
CREATED=$("$NODE" -e 'console.log(JSON.parse(process.argv[1]).created)' "$INFO")
[[ "$CREATED" == "true" ]] && ok "已生成 config.json" || ok "保留原来的 config.json"
tip "发布工程文件夹：$ROOTP（每期一个子文件夹，放成片、封面、publish.json）"

# ---------- 5. 开机自启 ----------
say "五、装成开机自启（launchd）"
zsh scripts/install-launchd.sh
URL="http://127.0.0.1:$PORT/?key=$KEY"
for i in $(seq 1 20); do curl -s -o /dev/null "http://127.0.0.1:$PORT/" && break; sleep 1; done
curl -s -o /dev/null "http://127.0.0.1:$PORT/" && ok "麦田已在后台运行" || tip "网页 20 秒内没起来，看日志：~/Library/Logs/maitian/daemon.log"

cat > "$BASE/麦田看板地址.txt" <<EOF
麦田看板：$URL
（这串 key 就是网页口令，别发给别人）

程序目录：$DEST
发布工程：$ROOTP
日志：~/Library/Logs/maitian/daemon.log
重启麦田：launchctl kickstart -k gui/$(id -u)/com.maitian.daemon
重新登录平台：cd "$DEST" && node src/hub.mjs login
检查登录状态：cd "$DEST" && node src/hub.mjs doctor
EOF
ok "看板地址存在 $BASE/麦田看板地址.txt"
[[ -n "$MAITIAN_DEPLOY_TEST" ]] || open "$URL" || true

# ---------- 6. 发布 skill（有 Claude Code 才接） ----------
L="$HOME/.claude/skills/maitian-publish"
if [[ -d "$HOME/.claude/skills" && ! -e "$L" ]]; then ln -s "$DEST/skills/maitian-publish" "$L"; ok "发布 skill 已接到 Claude Code"; fi

# ---------- 7. 登录 ----------
say "六、装发布助手、登录各平台"
tip "接下来会打开一个「麦田专用」的 Chrome（和你平时用的 Chrome 分开）："
tip "  1) 第一个标签是 Chrome 应用商店，点「添加至 Chrome」装上「麦田发布助手」"
tip "  2) 其余标签是 B站、抖音、小红书、视频号等的登录页，要用哪个平台就登录哪个"
if [[ -n "$MAITIAN_DEPLOY_TEST" ]]; then tip "（测试模式，跳过打开专用 Chrome）"
else read -r -p "  准备好了按回车打开…" _ </dev/tty || true; "$NODE" src/hub.mjs login || tip "专用 Chrome 没打开，之后手动跑：cd \"$DEST\" && node src/hub.mjs login"; fi

say "完成"
cat <<EOF
  · 看板：$URL （已存进 $BASE/麦田看板地址.txt）
  · 平台都登录好以后，在看板「系统」页或终端跑一次体检：cd "$DEST" && node src/hub.mjs doctor
  · 国内平台（B站/抖音/小红书/视频号）麦田只帮你填好，最后的「发布」按钮要你自己点
EOF
read -r -p "按回车关闭窗口" _ </dev/tty 2>/dev/null || true
