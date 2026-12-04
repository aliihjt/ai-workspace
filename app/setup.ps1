# AI Workspace for Windows: turns this PC into a Claude-first computer (double-click Setup.bat).
# Everything it does is written to %LOCALAPPDATA%\AIWorkspace\setup-log.txt
#   -NoFedoraPad   skip Fedora Pad (the tablet tools)
param([switch]$NoFedoraPad)
. (Join-Path $PSScriptRoot 'common.ps1')
New-Item -ItemType Directory -Force $Data | Out-Null
Start-Transcript -Path (Join-Path $Data 'setup-log.txt') -Force | Out-Null
$problems = @()

Write-Host 'AI Workspace: setup. About 10 minutes, needs internet.' -ForegroundColor White
Write-Host 'AI Workspace - راه‌اندازی، حدود ۱۰ دقیقه'

Step '1/6  Copy AI Workspace to this PC'
$src = (Resolve-Path $PSScriptRoot).Path.TrimEnd('\')
if ($src -ne $App.TrimEnd('\')) {
    New-Item -ItemType Directory -Force $App | Out-Null
    Copy-Item (Join-Path $src '*') $App -Recurse -Force
}
Ok $App

Step '2/6  Ask Claude (Claude Code: Claude does things on this PC)'
if (Install-ClaudeCode) {
    Add-UserPath $Bin
    # it updates with AI Workspace (from the npm registry), not through its own updater
    [Environment]::SetEnvironmentVariable('DISABLE_AUTOUPDATER', '1', 'User')
    $env:DISABLE_AUTOUPDATER = '1'
} else {
    $problems += 'Claude Code'
}
Refresh-Path
if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
    # Claude Code on Windows runs its commands with Git Bash
    if (Get-Command winget -ErrorAction SilentlyContinue) {
        winget install --id Git.Git -e --silent --accept-source-agreements --accept-package-agreements | Out-Host
        Refresh-Path
    }
    if (Get-Command git -ErrorAction SilentlyContinue) { Ok 'Git' }
    else { $problems += 'Git'; Warn 'Git for Windows is missing: install it from https://git-scm.com/download/win and run Setup again.' }
}
Initialize-AIFolder
Ok "Claude's folder: $AI"

Step '3/6  Claude app'
if (-not (Find-ClaudeApp) -and (Get-Command winget -ErrorAction SilentlyContinue)) {
    winget install --id Anthropic.Claude -e --silent --accept-source-agreements --accept-package-agreements | Out-Host
}
if (Find-ClaudeApp) { Ok 'the official Claude app' }
elseif (Find-Edge) { Ok 'Claude in its own window (Microsoft Edge)' }
else { $problems += 'Claude app'; Warn 'Neither the Claude app nor Microsoft Edge was found.' }

Step '4/6  Start menu, Desktop and the Ctrl+Alt+A shortcut'
New-Item -ItemType Directory -Force $Programs | Out-Null
$ps = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
$aiw = Join-Path $App 'aiw.ps1'
$run = "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$aiw`""
$askIcon = Join-Path $App 'assets\ai-workspace-ask.ico'
$icon = Join-Path $App 'assets\ai-workspace.ico'
$desktop = [Environment]::GetFolderPath('Desktop')
New-Shortcut (Join-Path $Programs 'Ask Claude.lnk') $ps "$run ask-window" $askIcon `
    'Tell Claude what to do on this PC (it asks before each change)' 'CTRL+ALT+A'
New-Shortcut (Join-Path $desktop 'Ask Claude.lnk') $ps "$run ask-window" $askIcon 'Tell Claude what to do on this PC'
if (-not (Find-ClaudeApp)) {
    New-Shortcut (Join-Path $Programs 'Claude.lnk') $ps "$run claude" $icon 'Chat with Claude'
    New-Shortcut (Join-Path $desktop 'Claude.lnk') $ps "$run claude" $icon 'Chat with Claude'
}
New-Shortcut (Join-Path $Programs 'AI Workspace update.lnk') $ps "-NoProfile -ExecutionPolicy Bypass -File `"$aiw`" update" $icon 'Get the newest AI Workspace now'
New-Shortcut (Join-Path $Programs 'Undo AI Workspace.lnk') $ps "-NoProfile -ExecutionPolicy Bypass -File `"$aiw`" undo" $icon 'Remove AI Workspace from this PC'
Ok 'Start menu > AI Workspace, and the Desktop'

Step '5/6  Fedora Pad (the tablet and iPhone tools) and the Persian keyboard'
if ($NoFedoraPad) {
    Warn 'skipped'
} else {
    $fp = Join-Path $FedoraPad 'windows\setup.ps1'
    if (-not (Test-Path $fp)) {
        $zip = Join-Path $Data 'fedora-pad.zip'
        $tmp = Join-Path $Data 'fedora-pad'
        try {
            Download $FedoraPadZip $zip
            Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue
            Expand-Archive $zip -DestinationPath $tmp -Force
            $fp = Join-Path (Get-ChildItem $tmp -Directory | Select-Object -First 1).FullName 'windows\setup.ps1'
        } catch {
            Warn "Fedora Pad download failed: $($_.Exception.Message)"
        } finally {
            Remove-Item $zip -ErrorAction SilentlyContinue
        }
    }
    if (Test-Path $fp) {
        & $ps -NoProfile -ExecutionPolicy Bypass -File $fp
        if ($LASTEXITCODE) { $problems += 'Fedora Pad' }
    } else {
        $problems += 'Fedora Pad'
    }
}

Step '6/6  Vazirmatn (Persian font) and daily updates'
$fonts = Join-Path $env:LOCALAPPDATA 'Microsoft\Windows\Fonts'
if (-not (Get-ChildItem $fonts -Filter 'Vazirmatn-*.ttf' -ErrorAction SilentlyContinue)) {
    $zip = Join-Path $Data 'vazirmatn.zip'
    $tmp = Join-Path $Data 'vazirmatn'
    try {
        $r = (Invoke-WebRequest -UseBasicParsing 'https://github.com/rastikerdar/vazirmatn/releases/latest').BaseResponse
        $final = if ($r.ResponseUri) { $r.ResponseUri.AbsoluteUri } else { $r.RequestMessage.RequestUri.AbsoluteUri }  # PowerShell 5 / 7
        $tag = ($final -split '/')[-1]
        Download "https://github.com/rastikerdar/vazirmatn/releases/download/$tag/vazirmatn-$tag.zip" $zip
        Expand-Archive $zip -DestinationPath $tmp -Force
        New-Item -ItemType Directory -Force $fonts | Out-Null
        $reg = 'HKCU:\Software\Microsoft\Windows NT\CurrentVersion\Fonts'
        Get-ChildItem $tmp -Recurse -Filter 'Vazirmatn-*.ttf' | Where-Object { $_.FullName -match '\\fonts\\ttf\\' } | ForEach-Object {
            Copy-Item $_.FullName $fonts -Force
            New-ItemProperty -Path $reg -Name "$($_.BaseName) (TrueType)" -Value (Join-Path $fonts $_.Name) -Force | Out-Null
        }
        Ok "Vazirmatn $tag"
    } catch {
        Warn "Vazirmatn could not be installed: $($_.Exception.Message)"
    } finally {
        Remove-Item $zip, $tmp -Recurse -Force -ErrorAction SilentlyContinue
    }
} else {
    Ok 'Vazirmatn'
}
try {
    $action = New-ScheduledTaskAction -Execute $ps -Argument "$run update"
    $triggers = @((New-ScheduledTaskTrigger -Daily -At 1pm), (New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME))
    $settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
    Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $triggers -Settings $settings `
        -Description 'Keeps AI Workspace and Claude Code up to date' -Force | Out-Null
    Ok 'AI Workspace checks for updates every day and at every log-in'
} catch {
    $problems += 'daily updates'
    Warn "Could not add the daily update: $($_.Exception.Message)"
}

Write-Host ''
if ($problems.Count -eq 0) {
    Write-Host 'All done. Press Ctrl+Alt+A (or Ask Claude on the Desktop) and tell Claude what to do.' -ForegroundColor Green
    Write-Host 'The first time, type /login and sign in with your Claude account.' -ForegroundColor Green
} else {
    Write-Host "Done, but these had problems: $($problems -join ', '). Check the internet and run Setup again." -ForegroundColor Red
}
Write-Host 'تموم شد. Ctrl+Alt+A رو بزن و به Claude بگو چه کار کنه.'
Stop-Transcript | Out-Null
exit $problems.Count
