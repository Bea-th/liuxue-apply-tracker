$ErrorActionPreference = 'Stop'
$executable = Join-Path $PSScriptRoot 'bin\Liuxue Apply Tracker.exe'
if (-not (Test-Path -LiteralPath $executable -PathType Leaf)) {
    throw 'Run desktop/build.ps1 before installing the shortcut.'
}
$desktop = [Environment]::GetFolderPath('DesktopDirectory')
$shortcutPath = Join-Path $desktop 'Liuxue Apply Tracker.lnk'
$shell = New-Object -ComObject WScript.Shell
try {
    $link = $shell.CreateShortcut($shortcutPath)
    if ((Test-Path -LiteralPath $shortcutPath) -and $link.TargetPath -ne $executable) {
        throw 'A shortcut with this name already belongs to another installation. It was not changed.'
    }
    $link.TargetPath = $executable
    $link.WorkingDirectory = Split-Path -Parent $PSScriptRoot
    $link.Arguments = ''
    $link.Description = 'Liuxue Apply Tracker'
    $link.WindowStyle = 1
    $link.Save()
    $identity = Start-Process -FilePath $executable -ArgumentList @('--shortcut-app-id', ('"' + $shortcutPath + '"')) -WindowStyle Hidden -PassThru -Wait
    if ($identity.ExitCode -ne 0) { throw 'Could not set the shortcut AppUserModelID.' }
    Write-Output "Created $shortcutPath"
} finally {
    [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($shell)
}
