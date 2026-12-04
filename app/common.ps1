# AI Workspace for Windows: shared by setup.ps1 and aiw.ps1 (dot-sourced).
$ErrorActionPreference = 'Continue'
$ProgressPreference = 'SilentlyContinue'  # much faster downloads in Windows PowerShell
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$Data = Join-Path $env:LOCALAPPDATA 'AIWorkspace'
$App = Join-Path $Data 'app'
$Bin = Join-Path $Data 'bin'
$AI = Join-Path $HOME 'AI'
$Programs = Join-Path ([Environment]::GetFolderPath('Programs')) 'AI Workspace'
$ReleaseZip = 'https://github.com/aliihjt/ai-workspace/releases/download/windows-latest/AI-Workspace.zip'
$FedoraPadZip = 'https://github.com/aliihjt/Android-as-ubuntu-keyboard/archive/refs/heads/main.zip'
$FedoraPad = Join-Path $HOME 'Android-as-ubuntu-keyboard'
$TaskName = 'AI Workspace update'

function Step($m) { Write-Host ''; Write-Host "==> $m" -ForegroundColor Cyan }
function Ok($m) { Write-Host "    OK: $m" -ForegroundColor Green }
function Warn($m) { Write-Host "    $m" -ForegroundColor Yellow }

function Refresh-Path {
    $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' +
                [Environment]::GetEnvironmentVariable('Path', 'User') + ";$env:LOCALAPPDATA\Microsoft\WinGet\Links"
}

function Add-UserPath($dir) {
    $cur = [Environment]::GetEnvironmentVariable('Path', 'User')
    $parts = @($cur -split ';' | Where-Object { $_ })
    if ($parts -notcontains $dir) {
        [Environment]::SetEnvironmentVariable('Path', (($parts + $dir) -join ';'), 'User')
    }
    Refresh-Path
}

function Remove-UserPath($dir) {
    $cur = [Environment]::GetEnvironmentVariable('Path', 'User')
    $parts = @($cur -split ';' | Where-Object { $_ -and $_ -ne $dir })
    [Environment]::SetEnvironmentVariable('Path', ($parts -join ';'), 'User')
}

function Download($url, $out) {
    Invoke-WebRequest -Uri $url -OutFile $out -UseBasicParsing -UserAgent 'AIWorkspace-setup'
}

# Claude Code ("Ask Claude") straight from the npm registry: no Node.js and no Google servers.
# Returns $true when the newest claude.exe is in $Bin.
function Install-ClaudeCode {
    New-Item -ItemType Directory -Force $Bin | Out-Null
    $exe = Join-Path $Bin 'claude.exe'
    try {
        $v = (Invoke-RestMethod -UseBasicParsing 'https://registry.npmjs.org/@anthropic-ai/claude-code/latest').version
    } catch {
        Warn "Could not reach the npm registry: $($_.Exception.Message)"
        return (Test-Path $exe)
    }
    if (Test-Path $exe) {
        $have = (& $exe --version 2>$null | Out-String).Trim()
        if ($have -like "$v*") { Ok "Claude Code $v"; return $true }
    }
    $arch = 'win32-x64'
    if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64') { $arch = 'win32-arm64' }
    $tgz = Join-Path $Data "claude-$v.tgz"
    $tmp = Join-Path $Data 'claude-unpack'
    try {
        Write-Host "    Downloading Claude Code $v (about 100 MB)..."
        Download "https://registry.npmjs.org/@anthropic-ai/claude-code-$arch/-/claude-code-$arch-$v.tgz" $tgz
        Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue
        New-Item -ItemType Directory -Force $tmp | Out-Null
        tar -xzf $tgz -C $tmp                      # tar.exe is part of Windows 10 and 11
        Copy-Item (Join-Path $tmp 'package\claude.exe') $exe -Force
        Ok "Claude Code $v"
        return $true
    } catch {
        Warn "Claude Code download failed: $($_.Exception.Message)"
        return (Test-Path $exe)
    } finally {
        Remove-Item $tgz, $tmp -Recurse -Force -ErrorAction SilentlyContinue
    }
}

# The official Claude app if it is installed, otherwise Claude in its own Edge window
function Find-ClaudeApp {
    foreach ($p in @("$env:LOCALAPPDATA\AnthropicClaude\claude.exe", "$env:LOCALAPPDATA\Programs\Claude\Claude.exe")) {
        if (Test-Path $p) { return $p }
    }
    return $null
}

function Find-Edge {
    foreach ($p in @("${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
                     "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe")) {
        if (Test-Path $p) { return $p }
    }
    return $null
}

function New-Shortcut($path, $target, $arguments, $icon, $description, $hotkey) {
    $shell = New-Object -ComObject WScript.Shell
    $lnk = $shell.CreateShortcut($path)
    $lnk.TargetPath = $target
    if ($arguments) { $lnk.Arguments = $arguments }
    if ($icon) { $lnk.IconLocation = "$icon,0" }
    if ($description) { $lnk.Description = $description }
    if ($hotkey) { $lnk.Hotkey = $hotkey }
    $lnk.WorkingDirectory = $HOME
    $lnk.WindowStyle = 7   # minimised: the PowerShell helper never flashes a window
    $lnk.Save()
}

# Claude's folder: its PC guide comes from the app, so it updates with the app
function Initialize-AIFolder {
    New-Item -ItemType Directory -Force (Join-Path $AI '.claude') | Out-Null
    $md = Join-Path $AI 'CLAUDE.md'
    if (-not (Test-Path $md)) {
        $text = "@~/AppData/Local/AIWorkspace/app/claude/CLAUDE.md`r`n`r`n# My own notes for Claude (add anything here)`r`n"
        [IO.File]::WriteAllText($md, $text, (New-Object Text.UTF8Encoding $false))
    }
    $settings = Join-Path $AI '.claude\settings.json'
    if (-not (Test-Path $settings)) {
        Copy-Item (Join-Path $App 'claude\.claude\settings.json') $settings
    }
}
