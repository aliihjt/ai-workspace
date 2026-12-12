# AI Workspace command. In a terminal:  aiw.ps1 <command>   (the Start menu shortcuts use it too)
param([string]$Command = 'help', [Parameter(ValueFromRemainingArguments = $true)][string[]]$Rest)
. (Join-Path $PSScriptRoot 'common.ps1')

function Show-Help {
    @'
aiw status      which version you have, Claude Code's version, daily updates on or off
aiw update      get the newest AI Workspace and Claude Code now
aiw ask         ask Claude to do something on this PC (Ctrl+Alt+A opens it in a window)
aiw claude      open the Claude app
aiw undo        remove AI Workspace from this PC (keeps your AI folder and Fedora Pad)
'@ | Write-Host
}

switch ($Command) {
    'status' {
        $ver = Join-Path $App 'version.txt'
        if (Test-Path $ver) { Write-Host "AI Workspace $((Get-Content $ver -Raw).Trim())" } else { Write-Host 'AI Workspace (local copy)' }
        $exe = Join-Path $Bin 'claude.exe'
        if (Test-Path $exe) { Write-Host "Claude Code $((& $exe --version | Out-String).Trim())" } else { Write-Host 'Claude Code: not installed' }
        $t = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
        if ($t) { Write-Host "Daily updates: $($t.State)" } else { Write-Host 'Daily updates: off' }
        if (Find-ClaudeApp) { Write-Host 'Claude app: official app' } else { Write-Host 'Claude app: Edge window' }
        if (Test-Path (Join-Path $FedoraPad 'windows')) { Write-Host "Fedora Pad: $FedoraPad" } else { Write-Host 'Fedora Pad: not installed' }
    }
    'update' {
        New-Item -ItemType Directory -Force $Data | Out-Null
        Start-Transcript -Path (Join-Path $Data 'update-log.txt') -Force | Out-Null
        $zip = Join-Path $Data 'update.zip'
        $tmp = Join-Path $Data 'update'
        try {
            Download $ReleaseZip $zip
            Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue
            Expand-Archive $zip -DestinationPath $tmp -Force
            Copy-Item (Join-Path $tmp 'app\*') $App -Recurse -Force
            Ok 'AI Workspace is up to date'
        } catch {
            Warn "Could not get the newest AI Workspace: $($_.Exception.Message)"
        } finally {
            Remove-Item $zip, $tmp -Recurse -Force -ErrorAction SilentlyContinue
        }
        Install-ClaudeCode | Out-Null
        Stop-Transcript | Out-Null
    }
    'ask' {
        Initialize-AIFolder
        Set-Location $AI
        & (Join-Path $Bin 'claude.exe') @Rest
    }
    'ask-window' {
        Initialize-AIFolder
        $exe = Join-Path $Bin 'claude.exe'
        if (Get-Command wt.exe -ErrorAction SilentlyContinue) {
            Start-Process wt.exe -ArgumentList @('-d', "`"$AI`"", '--title', '"Ask Claude"', "`"$exe`"")
        } else {
            Start-Process cmd.exe -ArgumentList "/k title Ask Claude && cd /d `"$AI`" && `"$exe`""
        }
    }
    'claude' {
        $app = Find-ClaudeApp
        if ($app) { Start-Process $app }
        else {
            $edge = Find-Edge
            if ($edge) { Start-Process $edge -ArgumentList '--app=https://claude.ai/new' }
            else { Start-Process 'https://claude.ai/new' }
        }
    }
    'undo' {
        Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction SilentlyContinue
        $desktop = [Environment]::GetFolderPath('Desktop')
        Remove-Item (Join-Path $desktop 'Ask Claude.lnk'), (Join-Path $desktop 'Claude.lnk') -ErrorAction SilentlyContinue
        Remove-Item $Programs -Recurse -Force -ErrorAction SilentlyContinue
        Remove-UserPath $Bin
        [Environment]::SetEnvironmentVariable('DISABLE_AUTOUPDATER', $null, 'User')
        Write-Host 'AI Workspace is removed. Kept: your AI folder, Claude Code in' $Bin ', Git in' $Git ', Fedora Pad and Vazirmatn.'
        Write-Host "To delete the rest too, delete the folder $Data."
    }
    default { Show-Help }
}
