# Run from a normal, non-elevated PowerShell session on Windows x64.
$ErrorActionPreference = 'Stop'
$compilerDir = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319'
$compiler = Join-Path $compilerDir 'csc.exe'
if (-not (Test-Path -LiteralPath $compiler -PathType Leaf)) {
    throw 'The .NET Framework 4.8 x64 compiler is required.'
}

$sdkVersion = '1.0.4191.47'
$expectedHash = 'F492BBF547D0DA329553B6727435B677579B1E9F91CC9E4A1AD029366D5F23D0'
$cache = Join-Path $PSScriptRoot '.packages'
$output = Join-Path $PSScriptRoot 'bin'
[void][IO.Directory]::CreateDirectory($cache)
[void][IO.Directory]::CreateDirectory($output)
$package = Join-Path $cache "Microsoft.Web.WebView2.$sdkVersion.nupkg"
if (-not (Test-Path -LiteralPath $package -PathType Leaf)) {
    $uri = "https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/$sdkVersion/microsoft.web.webview2.$sdkVersion.nupkg"
    $previousProtocol = [Net.ServicePointManager]::SecurityProtocol
    try {
        [Net.ServicePointManager]::SecurityProtocol = $previousProtocol -bor [Net.SecurityProtocolType]::Tls12
        Invoke-WebRequest -Uri $uri -OutFile $package -UseBasicParsing
    } finally {
        [Net.ServicePointManager]::SecurityProtocol = $previousProtocol
    }
}
if ((Get-FileHash -LiteralPath $package -Algorithm SHA256).Hash -ne $expectedHash) {
    throw 'WebView2 package hash mismatch. Remove the invalid file in desktop/.packages and retry.'
}

Add-Type -AssemblyName System.IO.Compression.FileSystem
$entries = @{
    'lib/net462/Microsoft.Web.WebView2.Core.dll' = 'Microsoft.Web.WebView2.Core.dll'
    'lib/net462/Microsoft.Web.WebView2.WinForms.dll' = 'Microsoft.Web.WebView2.WinForms.dll'
    'runtimes/win-x64/native/WebView2Loader.dll' = 'WebView2Loader.dll'
    'LICENSE.txt' = 'WebView2-LICENSE.txt'
}
$archive = [IO.Compression.ZipFile]::OpenRead($package)
try {
    foreach ($entry in $entries.GetEnumerator()) {
        $destination = Join-Path $output $entry.Value
        [IO.Compression.ZipFileExtensions]::ExtractToFile($archive.GetEntry($entry.Key), $destination, $true)
    }
} finally {
    $archive.Dispose()
}

$executable = Join-Path $output 'Liuxue Apply Tracker.exe'
$buildArgs = @(
    '/nologo', '/target:winexe', '/platform:x64', '/optimize+', '/codepage:65001',
    "/out:$executable", "/win32manifest:$(Join-Path $PSScriptRoot 'app.manifest')",
    '/reference:System.dll', '/reference:System.Core.dll', '/reference:System.Drawing.dll',
    '/reference:System.Windows.Forms.dll', '/reference:System.Web.Extensions.dll',
    "/reference:$(Join-Path $compilerDir 'Microsoft.VisualBasic.dll')",
    "/reference:$(Join-Path $output 'Microsoft.Web.WebView2.Core.dll')",
    "/reference:$(Join-Path $output 'Microsoft.Web.WebView2.WinForms.dll')",
    (Join-Path $PSScriptRoot 'StudyTracker.cs'), (Join-Path $PSScriptRoot 'Native.cs')
)
& $compiler @buildArgs
if ($LASTEXITCODE -ne 0) { throw 'Desktop compilation failed.' }
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'app.config') -Destination "$executable.config" -Force
Write-Output "Built $executable"
