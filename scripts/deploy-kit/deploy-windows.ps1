# 麦田 · Windows 一键部署（离线包版，不需要 git、不需要 GitHub、不需要管理员）
# 由部署包顶层的「一键部署-Windows.bat」调用。
# 做的事：拷代码到 %USERPROFILE%\maitian\mdldm-maitian → 没有 Node 22.5+ 就下载一份到 %USERPROFILE%\maitian\node →
#   生成 config.json（已有就保留）→ 开机自启（「启动」文件夹里放一个隐藏窗口的启动器）→ 打开看板 → 打开专用 Chrome 登录
# 重复运行 = 升级：config.json、data\、chrome-profile\ 都保留。换目录：先设环境变量 MAITIAN_HOME。
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$Src  = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$Base = if ($env:MAITIAN_HOME) { $env:MAITIAN_HOME } else { Join-Path $HOME 'maitian' }
$Dest = Join-Path $Base 'mdldm-maitian'
function Say($t) { Write-Host "`n== $t" -ForegroundColor Green }
function Ok($t)  { Write-Host "  OK $t" }
function Tip($t) { Write-Host "  ·  $t" -ForegroundColor Yellow }

try {
Say "麦田 · 一键部署（装到 $Dest）"

# ---------- 1. 代码 ----------
Say '一、拷贝麦田程序'
New-Item -ItemType Directory -Force -Path $Dest | Out-Null
if ($Src -ne $Dest) {
  robocopy $Src $Dest /E /NFL /NDL /NJH /NJS /NP /XD data chrome-profile /XF config.json config.json.bak *.local.mjs | Out-Null
  if ($LASTEXITCODE -ge 8) { throw "拷贝程序失败（robocopy 返回 $LASTEXITCODE）" }
}
Ok "程序在 $Dest"

# ---------- 2. Node.js >= 22.5 ----------
Say '二、检查 Node.js（需要 22.5 以上）'
function NodeOk($exe) {
  if (-not $exe -or -not (Test-Path $exe)) { return $false }
  & $exe -e 'const [a,b]=process.versions.node.split(/\./).map(Number);process.exit(a>22||(a===22&&b>=5)?0:1)' 2>$null
  return ($LASTEXITCODE -eq 0)
}
$Node = $null
$cands = @((Join-Path $Base 'node\node.exe'))
$g = Get-Command node -ErrorAction SilentlyContinue; if ($g) { $cands += $g.Source }
foreach ($c in $cands) { if (NodeOk $c) { $Node = $c; break } }
if (-not $Node) {
  $arch = if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64') { 'arm64' } else { 'x64' }
  $tmp = Join-Path $env:TEMP ("maitian-node-" + [guid]::NewGuid())
  New-Item -ItemType Directory -Force -Path $tmp | Out-Null
  $file = $null
  foreach ($m in @('https://nodejs.org/dist', 'https://npmmirror.com/mirrors/node')) {
    try {
      Tip "从 $m 下载 Node.js 22（$arch）…"
      $sums = (Invoke-WebRequest -UseBasicParsing -TimeoutSec 30 "$m/latest-v22.x/SHASUMS256.txt").Content
      if ($sums -is [byte[]]) { $sums = [Text.Encoding]::UTF8.GetString($sums) }
      $line = ($sums -split "`n") | Where-Object { $_ -match "node-v22[.0-9]*-win-$arch\.zip\s*$" } | Select-Object -First 1
      if (-not $line) { throw '没找到安装包' }
      $hash, $file = ($line.Trim() -split '\s+')
      Invoke-WebRequest -UseBasicParsing -TimeoutSec 600 "$m/latest-v22.x/$file" -OutFile (Join-Path $tmp $file)
      if ((Get-FileHash (Join-Path $tmp $file) -Algorithm SHA256).Hash.ToLower() -ne $hash.ToLower()) { throw '校验不通过' }
      break
    } catch { Tip "这个地址不行（$($_.Exception.Message)），换一个"; $file = $null }
  }
  if (-not $file) { throw 'Node.js 下载失败。检查网络，或去 https://nodejs.org 手动装 22 版后重新双击' }
  Expand-Archive -Force (Join-Path $tmp $file) $tmp
  $nodeDir = Join-Path $Base 'node'
  if (Test-Path $nodeDir) { Remove-Item -Recurse -Force $nodeDir }
  Move-Item (Join-Path $tmp ($file -replace '\.zip$','')) $nodeDir
  Remove-Item -Recurse -Force $tmp
  $Node = Join-Path $nodeDir 'node.exe'
  if (-not (NodeOk $Node)) { throw 'Node.js 装好了但跑不起来' }
}
$env:Path = (Split-Path $Node) + ';' + $env:Path
Ok "Node.js $(& $Node -v)（$Node）"

# ---------- 3. Chrome ----------
Say '三、检查 Google Chrome'
function FindChrome { @($env:ProgramFiles, ${env:ProgramFiles(x86)}, $env:LOCALAPPDATA) | Where-Object { $_ } | ForEach-Object { Join-Path $_ 'Google\Chrome\Application\chrome.exe' } | Where-Object { Test-Path $_ } | Select-Object -First 1 }
if (-not (FindChrome)) {
  Tip '没找到 Google Chrome。麦田靠一个专用 Chrome 去各平台填表、采数据，必须装。'
  Start-Process 'https://www.google.com/chrome/'
  Read-Host '  装好 Chrome 后按回车继续'
  if (-not (FindChrome)) { throw '还是没找到 Chrome，装好后重新双击' }
}
Ok 'Google Chrome'

# ---------- 4. 配置 ----------
Say '四、生成配置'
Set-Location $Dest
$info = (& $Node scripts\deploy-kit\make-config.mjs | Select-Object -Last 1) | ConvertFrom-Json
if ($info.created) { Ok '已生成 config.json' } else { Ok '保留原来的 config.json' }
Tip "发布工程文件夹：$($info.rootPath)（每期一个子文件夹，放成片、封面、publish.json）"

# ---------- 5. 开机自启 + 现在启动 ----------
Say '五、开机自启'
$logs = Join-Path $Dest 'logs'; New-Item -ItemType Directory -Force -Path $logs | Out-Null
$vbs = Join-Path $Dest 'maitian-start.vbs'
@"
' 麦田后台启动器（隐藏窗口）。一键部署脚本生成，开机由「启动」文件夹里的快捷方式调用。
Set sh = CreateObject("WScript.Shell")
sh.CurrentDirectory = "$Dest"
sh.Run "cmd /c """"$Node"" src\hub.mjs daemon >> ""$logs\daemon.log"" 2>&1""", 0, False
"@ | Set-Content -Encoding Unicode $vbs
$startup = [Environment]::GetFolderPath('Startup')
$lnk = (New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path $startup '麦田.lnk'))
$lnk.TargetPath = 'wscript.exe'; $lnk.Arguments = "`"$vbs`""; $lnk.WorkingDirectory = $Dest; $lnk.Save()
Ok '已加入开机启动（「启动」文件夹里的「麦田」）'

$port = $info.port
$running = $false
try { Invoke-WebRequest -UseBasicParsing -TimeoutSec 3 "http://127.0.0.1:$port/" | Out-Null; $running = $true } catch { if ($_.Exception.Response) { $running = $true } }
if (-not $running) {
  Start-Process wscript.exe -ArgumentList "`"$vbs`""
  for ($i = 0; $i -lt 20 -and -not $running; $i++) {
    Start-Sleep -Seconds 1
    try { Invoke-WebRequest -UseBasicParsing -TimeoutSec 3 "http://127.0.0.1:$port/" | Out-Null; $running = $true } catch { if ($_.Exception.Response) { $running = $true } }
  }
}
if ($running) { Ok '麦田已在后台运行' } else { Tip "网页 20 秒内没起来，看日志：$logs\daemon.log" }

$url = "http://127.0.0.1:$port/?key=$($info.key)"
@"
麦田看板：$url
（这串 key 就是网页口令，别发给别人）

程序目录：$Dest
发布工程：$($info.rootPath)
日志：$logs\daemon.log
停止麦田：任务管理器里结束 node.exe；再启动：双击 $vbs
重新登录平台：双击 $Base\2-login.bat
检查登录状态：双击 $Base\3-doctor.bat
"@ | Set-Content -Encoding UTF8 (Join-Path $Base '麦田看板地址.txt')
# 双击用的小工具，写死这次用的 node（下载版 node 不在 PATH 里，仓库自带的 .bat 直接调 node 会找不到）
foreach ($pair in @(@('2-login.bat', 'login'), @('3-doctor.bat', 'doctor'))) {
  "@echo off`r`ncd /d `"$Dest`"`r`n`"$Node`" src\hub.mjs $($pair[1]) %*`r`npause`r`n" | Set-Content -Encoding Default (Join-Path $Base $pair[0])
}
Ok "看板地址存在 $Base\麦田看板地址.txt"
Start-Process $url

# ---------- 6. 登录 ----------
Say '六、装发布助手、登录各平台'
Tip '接下来会打开一个「麦田专用」的 Chrome（和你平时用的 Chrome 分开）：'
Tip '  1) 第一个标签是 Chrome 应用商店，点「添加至 Chrome」装上「麦田发布助手」'
Tip '  2) 其余标签是 B站、抖音、小红书、视频号等的登录页，要用哪个平台就登录哪个'
Read-Host '  准备好了按回车打开'
& $Node src\hub.mjs login
if ($LASTEXITCODE -ne 0) { Tip "专用 Chrome 没打开，之后双击 $Base\2-login.bat" }

Say '完成'
Write-Host "  · 看板：$url （已存进 $Base\麦田看板地址.txt）"
Write-Host "  · 平台都登录好以后，双击 $Base\3-doctor.bat 体检一次"
Write-Host '  · 国内平台（B站/抖音/小红书/视频号）麦田只帮你填好，最后的「发布」按钮要你自己点'
} catch {
  Write-Host "`n  X 部署中途出错：$($_.Exception.Message)" -ForegroundColor Red
  Write-Host '  修好后重新双击就行，已装的部分会保留。'
}
Read-Host "`n按回车关闭窗口"
