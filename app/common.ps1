# AI Workspace for Windows: shared by setup.ps1 and aiw.ps1 (dot-sourced).
$ErrorActionPreference = 'Continue'
$ProgressPreference = 'SilentlyContinue'  # much faster downloads in Windows PowerShell
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$Data = Join-Path $env:LOCALAPPDATA 'AIWorkspace'
$App = Join-Path $Data 'app'
$Bin = Join-Path $Data 'bin'
$Git = Join-Path $Data 'git'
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

# curl.exe (built into Windows 10 1803+ and 11) shows progress, resumes a broken download
# and gives up on a stalled link instead of hanging forever.
function Download($url, $out) {
    $curl = Join-Path $env:SystemRoot 'System32\curl.exe'
    if (-not (Test-Path $curl)) {
        Invoke-WebRequest -Uri $url -OutFile $out -UseBasicParsing -UserAgent 'AIWorkspace-setup'
        return
    }
    Remove-Item $out -Force -ErrorAction SilentlyContinue
    for ($try = 1; $try -le 5; $try++) {
        & $curl -L --fail --connect-timeout 30 --speed-limit 1024 --speed-time 60 -C - -A 'AIWorkspace-setup' -o $out $url
        if ($LASTEXITCODE -eq 0) { return }
        Warn "Download stopped (curl error $LASTEXITCODE), trying again ($try/5)..."
        Start-Sleep -Seconds 3
    }
    throw "download failed: $url"
}

# winget can wait forever on a slow download: stop it after $minutes.
function Invoke-Winget($id, $minutes) {
    $winget = Get-Command winget -ErrorAction SilentlyContinue
    if (-not $winget) { return }
    $wargs = @('install', '--id', $id, '-e', '--silent', '--accept-source-agreements', '--accept-package-agreements')
    $p = Start-Process $winget.Source -ArgumentList $wargs -NoNewWindow -PassThru
    if (-not $p.WaitForExit($minutes * 60000)) {
        Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue
        Warn "winget was still busy with $id after $minutes minutes, so it was stopped."
    }
}

# Git for Windows (Claude Code runs its commands in Git Bash): the portable build from GitHub,
# for this user only (no admin, no winget). Returns $true when git works.
function Install-Git {
    if (Get-Command git -ErrorAction SilentlyContinue) { Ok 'Git'; return $true }
    $bash = Join-Path $Git 'bin\bash.exe'
    if (-not (Test-Path $bash)) {
        $sfx = Join-Path $Data 'PortableGit.7z.exe'
        try {
            $url = $null; $size = ''
            try {
                $rel = Invoke-RestMethod -UseBasicParsing -UserAgent 'AIWorkspace-setup' 'https://api.github.com/repos/git-for-windows/git/releases/latest'
                $asset = $rel.assets | Where-Object { $_.name -match '^PortableGit-.+-64-bit\.7z\.exe$' } | Select-Object -First 1
                if ($asset) { $url = $asset.browser_download_url; $size = " (about $([math]::Round($asset.size / 1MB)) MB)" }
            } catch {
                # GitHub's API allows 60 calls an hour per address: read the tag from the releases page instead
                $r = (Invoke-WebRequest -UseBasicParsing 'https://github.com/git-for-windows/git/releases/latest').BaseResponse
                $final = if ($r.ResponseUri) { $r.ResponseUri.AbsoluteUri } else { $r.RequestMessage.RequestUri.AbsoluteUri }
                $tag = ($final -split '/')[-1]  # v2.56.1.windows.2 -> PortableGit-2.56.1.2-64-bit.7z.exe
                $ver = ($tag -replace '^v', '') -replace '\.windows\.1$', '' -replace '\.windows\.', '.'
                $url = "https://github.com/git-for-windows/git/releases/download/$tag/PortableGit-$ver-64-bit.7z.exe"
            }
            if (-not $url) { throw 'no PortableGit in the newest Git for Windows release' }
            Write-Host "    Downloading Git for Windows$size..."
            Download $url $sfx
            Write-Host '    Unpacking Git...'
            Remove-Item $Git -Recurse -Force -ErrorAction SilentlyContinue
            Start-Process $sfx -ArgumentList "-o`"$Git`"", '-y' -Wait
            $post = Join-Path $Git 'post-install.bat'
            if (Test-Path $post) {
                $p = Start-Process (Join-Path $env:SystemRoot 'System32\cmd.exe') '/c post-install.bat' -WorkingDirectory $Git -WindowStyle Hidden -PassThru
                if (-not $p.WaitForExit(180000)) { Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue }
            }
        } catch {
            Warn "Git could not be installed: $($_.Exception.Message)"
        } finally {
            Remove-Item $sfx -Force -ErrorAction SilentlyContinue
        }
    }
    if (-not (Test-Path $bash)) { return $false }
    Add-UserPath (Join-Path $Git 'cmd')
    [Environment]::SetEnvironmentVariable('CLAUDE_CODE_GIT_BASH_PATH', $bash, 'User')
    $env:CLAUDE_CODE_GIT_BASH_PATH = $bash
    Ok "Git (portable, in $Git)"
    return $true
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
