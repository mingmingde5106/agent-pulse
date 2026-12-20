# 在这台 Windows 上编译 AgentPulse，装进 Cursor 或 VS Code，并打开一个普通编辑器窗口。
# 只安装带桌面机器人的编辑器扩展。Codex、WorkBuddy、DeepSeek Harness 不走这条。
# 再跑一次会覆盖安装。-NoLaunch 不打开窗口。-BuildOnly 只编译到 bin\win32，给 CI 用。
# 用法：powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\install-windows.ps1
# 这个文件要保存成带 BOM 的 UTF-8，否则 Windows PowerShell 5.1 会按本机代码页读中文。

param(
  [switch]$NoLaunch,
  [switch]$BuildOnly
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

trap {
  $line = $_.InvocationInfo.ScriptLineNumber
  [Console]::Error.WriteLine("install-windows.ps1:$line $($_.Exception.Message)")
  exit 1
}

function Fail([string]$message) {
  Write-Host $message
  exit 1
}

function Run([string]$file, [string[]]$arguments) {
  & $file @arguments
  if ($LASTEXITCODE -ne 0) {
    Fail ($file + ' ' + ($arguments -join ' ') + ' 失败，退出码 ' + $LASTEXITCODE + '。')
  }
}

if ($env:OS -ne 'Windows_NT') {
  Fail '这个脚本只在 Windows 上运行。macOS 请用 ./scripts/install-macos.sh。'
}

$Root = Split-Path -Parent $PSScriptRoot
Set-Location $Root

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Fail '缺少 node。请安装 Node.js 20 或更新版本：https://nodejs.org'
}
if (-not (Get-Command npm -ErrorAction SilentlyContinue)) {
  Fail '缺少 npm。Node.js 的安装里应该带有 npm。'
}
$nodeMajor = [int](node -p "process.versions.node.split('.')[0]")
if ($nodeMajor -lt 20) {
  Fail ('需要 Node.js 20 及以上，当前是 ' + (node -v) + '。')
}

$runtime = $null
foreach ($base in @('HKLM:\SOFTWARE\WOW6432Node\Microsoft', 'HKLM:\SOFTWARE\Microsoft', 'HKCU:\SOFTWARE\Microsoft')) {
  $key = Join-Path $base 'EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}'
  $value = (Get-ItemProperty -Path $key -Name pv -ErrorAction SilentlyContinue).pv
  if ($value -and $value -ne '0.0.0.0') {
    $runtime = $value
    break
  }
}
$noRuntime = '没有找到 WebView2 Runtime。Windows 11 通常自带，缺了请从这里安装：https://developer.microsoft.com/microsoft-edge/webview2/'
if (-not $runtime) {
  # 编译用不到 Runtime，只有运行机器人时才要。
  if ($BuildOnly) {
    Write-Warning $noRuntime
  } else {
    Fail $noRuntime
  }
}

$csc = $null
foreach ($framework in @('Framework64', 'Framework')) {
  $candidate = Join-Path $env:WINDIR ('Microsoft.NET\' + $framework + '\v4.0.30319\csc.exe')
  if (Test-Path $candidate) {
    $csc = $candidate
    break
  }
}
if (-not $csc) {
  Fail '找不到 .NET Framework 4.8 自带的 csc.exe。请在「启用或关闭 Windows 功能」里打开 .NET Framework 4.8。'
}

Write-Host '安装依赖并编译…'
Run npm @('install')
Run npm @('run', 'compile')
Run node @('scripts/check-skins.js')
Run node @('scripts/check-host.js')

$arch = 'x64'
if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64') {
  $arch = 'arm64'
}
$cache = Join-Path $Root '.cache\win32'
$bin = Join-Path $Root 'bin\win32'
New-Item -ItemType Directory -Force -Path $cache, $bin | Out-Null
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
Add-Type -AssemblyName System.IO.Compression.FileSystem

function Get-Sha256([string]$file) {
  $sha = [System.Security.Cryptography.SHA256]::Create()
  $stream = [System.IO.File]::OpenRead($file)
  try {
    return [BitConverter]::ToString($sha.ComputeHash($stream)).Replace('-', '')
  } finally {
    $stream.Dispose()
    $sha.Dispose()
  }
}

function Get-Pinned([string]$name, [string]$url, [string]$sha256) {
  $file = Join-Path $cache $name
  if ((Test-Path $file) -and (Get-Sha256 $file) -eq $sha256) {
    return $file
  }
  $part = $file + '.part'
  Remove-Item -Force -ErrorAction SilentlyContinue $part
  Write-Host ('下载 ' + $url)
  Invoke-WebRequest -Uri $url -OutFile $part -UseBasicParsing
  $hash = Get-Sha256 $part
  if ($hash -ne $sha256) {
    Remove-Item -Force $part
    Fail ($name + ' 的 SHA-256 是 ' + $hash + '，应为 ' + $sha256 + '。没有使用这个文件。')
  }
  Move-Item -Force $part $file
  return $file
}

function Expand-Entry([string]$zip, [string]$entryName, [string]$target) {
  $archive = [System.IO.Compression.ZipFile]::OpenRead($zip)
  try {
    $entry = $archive.Entries | Where-Object { $_.FullName -eq $entryName } | Select-Object -First 1
    if (-not $entry) {
      Fail ($zip + ' 里没有 ' + $entryName + '。')
    }
    $part = $target + '.part'
    [System.IO.Compression.ZipFileExtensions]::ExtractToFile($entry, $part, $true)
    Move-Item -Force $part $target
  } finally {
    $archive.Dispose()
  }
}

Write-Host '取 WebView2 SDK 和 sqlite3（校验 SHA-256）…'
$webview = Get-Pinned 'microsoft.web.webview2.1.0.4402.50.nupkg' `
  'https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/1.0.4402.50/microsoft.web.webview2.1.0.4402.50.nupkg' `
  'ce932a5fc2e49a050839434eec3d31f8ff0b7cb8e2ffcc79cb541b256f4b1f2b'
$sqliteHash = @{
  'x64' = 'dc37d68b0009281e489531dbd76b078161e5d002a08056ec4f79e6e31542ebfe'
  'arm64' = 'dc60af97fc2ce758519a5a41fae033078e32270dba915da2f01454d3b5cada83'
}
$sqlite = Get-Pinned ('sqlite-tools-win-' + $arch + '-3550000.zip') `
  ('https://sqlite.org/2026/sqlite-tools-win-' + $arch + '-3550000.zip') `
  $sqliteHash[$arch]
Expand-Entry $webview 'lib/net462/Microsoft.Web.WebView2.Core.dll' (Join-Path $bin 'Microsoft.Web.WebView2.Core.dll')
Expand-Entry $webview ('runtimes/win-' + $arch + '/native/WebView2Loader.dll') (Join-Path $bin 'WebView2Loader.dll')
Expand-Entry $webview 'LICENSE.txt' (Join-Path $bin 'WebView2-LICENSE.txt')
Expand-Entry $webview 'NOTICE.txt' (Join-Path $bin 'WebView2-NOTICE.txt')
Expand-Entry $sqlite 'sqlite3.exe' (Join-Path $bin 'sqlite3.exe')

Write-Host '编译透明窗口…'
$overlay = Join-Path $bin 'pet-overlay.exe'
Run $csc @(
  '/nologo', '/target:winexe', '/platform:anycpu', '/optimize+', '/codepage:65001',
  ('/out:' + $overlay + '.part'),
  ('/r:' + (Join-Path $bin 'Microsoft.Web.WebView2.Core.dll')),
  '/r:System.Windows.Forms.dll', '/r:System.Drawing.dll', '/r:System.Web.Extensions.dll',
  (Join-Path $Root 'native\windows\PetOverlay.cs')
)
Move-Item -Force ($overlay + '.part') $overlay

if ($BuildOnly) {
  Write-Host ('已编译到 ' + $bin + '。')
  exit 0
}

Write-Host '打包扩展…'
Get-ChildItem -Path $Root -Filter 'agent-pulse-*.vsix' | Remove-Item -Force
Run npx @('--yes', '@vscode/vsce', 'package')
$vsix = Get-ChildItem -Path $Root -Filter 'agent-pulse-*.vsix' | Select-Object -First 1
if (-not $vsix) {
  Fail '没有打出 VSIX。'
}

function Find-Editor {
  $command = Get-Command cursor -ErrorAction SilentlyContinue
  if ($command) { return $command.Source }
  $file = Join-Path $env:LOCALAPPDATA 'Programs\cursor\resources\app\bin\cursor.cmd'
  if (Test-Path $file) { return $file }
  $command = Get-Command code -ErrorAction SilentlyContinue
  if ($command) { return $command.Source }
  $file = Join-Path $env:LOCALAPPDATA 'Programs\Microsoft VS Code\bin\code.cmd'
  if (Test-Path $file) { return $file }
  return $null
}

$cli = Find-Editor
if (-not $cli) {
  Write-Host ('已打好 ' + $vsix.FullName + '，但这台电脑上没有找到 Cursor 或 VS Code。')
  Write-Host '装好编辑器后，在命令面板执行 Extensions: Install from VSIX...，选这个文件。'
  exit 0
}

Write-Host ('安装到 ' + $cli)
Run $cli @('--install-extension', $vsix.FullName, '--force')

$hint = '如果窗口刚才就已经开着，在里面执行「开发人员: 重新加载窗口」。Agents 对话窗口里不会出现机器人。'
if ($NoLaunch) {
  Write-Host ('已安装。打开一个普通编辑器窗口后，机器人会出现在主屏幕右下角。' + $hint)
  exit 0
}

Write-Host '打开普通编辑器窗口…'
$opened = $false
if ((Split-Path -Leaf $cli) -like 'cursor*') {
  & $cli --classic -n $Root
  $opened = $LASTEXITCODE -eq 0
}
if (-not $opened) {
  Run $cli @('-n', $Root)
}
Write-Host '已安装。请让这个普通窗口留着，机器人会出现在主屏幕右下角。'
Write-Host $hint
