param(
  [string]$Tag = ""
)
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

$ver = (Get-Content "package.json" -Raw | ConvertFrom-Json).version
if (-not $Tag) { $Tag = "v$ver" }
$zipPath = Join-Path $root "release\PaperDesk-$ver-Windows-x64.zip"
$shaPath = "$zipPath.sha256"

if (!(Test-Path $zipPath)) {
  throw "未找到便携压缩包：$zipPath，请先运行打包脚本。"
}
if (!(Test-Path $shaPath)) {
  $hash = (Get-FileHash -Algorithm SHA256 -Path $zipPath).Hash.ToLower()
  Set-Content -Path $shaPath -Value "$hash  PaperDesk-$ver-Windows-x64.zip" -Encoding Ascii
}

# Check GitHub CLI login
gh auth status 2>$null | Out-Null
if ($LASTEXITCODE -ne 0) {
  Write-Host "请先完成一次 GitHub CLI 登录授权..." -ForegroundColor Yellow
  gh auth login --web -h github.com
}

$notes = @"
### 📥 Windows x64 免安装便携版
1. 下载下方 ``PaperDesk-$ver-Windows-x64.zip`` 并解压至任意可写目录。
2. 双击 ``PaperDesk.exe`` 即可运行（无需安装 Python 或 Node.js）。
3. **无损升级说明**：软件内置自动/手动更新检查（设置 → 关于），升级过程仅替换程序文件，**绝不修改本机 ``data/`` 目录中的文献、笔记与密钥**。
"@

Write-Host "正在发布 GitHub Release $Tag ..." -ForegroundColor Cyan
gh release view $Tag 2>$null | Out-Null
if ($LASTEXITCODE -eq 0) {
  gh release upload $Tag $zipPath $shaPath --clobber
} else {
  gh release create $Tag $zipPath $shaPath --title "PaperDesk $Tag (Windows x64 免安装便携版)" --notes $notes
}
Write-Host "发布成功！请访问 https://github.com/BioinfoXP/PaperDesk/releases/tag/$Tag" -ForegroundColor Green
