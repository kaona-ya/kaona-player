# Environment for the Android build of Kaona Video Player, for this PowerShell session only.
#
#   . .\scripts\android-env.ps1
#   node node_modules/@tauri-apps/cli/tauri.js android dev

if (-not $env:ANDROID_HOME) { $env:ANDROID_HOME = Join-Path $env:LOCALAPPDATA 'Android\Sdk' }
if (-not (Test-Path $env:ANDROID_HOME)) { throw "SDK Android introuvable : $env:ANDROID_HOME" }

if (-not $env:NDK_HOME) {
    $ndk = Get-ChildItem (Join-Path $env:ANDROID_HOME 'ndk') -Directory -ErrorAction SilentlyContinue |
        Sort-Object { [version]$_.Name } | Select-Object -Last 1
    if (-not $ndk) { throw "Aucun NDK dans $env:ANDROID_HOME\ndk" }
    $env:NDK_HOME = $ndk.FullName
}

if (-not $env:JAVA_HOME) {
    foreach ($jbr in @("$env:ProgramFiles\Android\Android Studio\jbr", "$env:LOCALAPPDATA\Programs\Android Studio\jbr")) {
        if (Test-Path "$jbr\bin\java.exe") { $env:JAVA_HOME = $jbr; break }
    }
    if (-not $env:JAVA_HOME) { throw 'JDK introuvable : installer Android Studio ou définir JAVA_HOME' }
}

$env:ADB_MDNS_OPENSCREEN = "1"
$env:Path = $env:Path -replace '"', ''
$env:Path = @(
    "C:\Program Files\nodejs",
    "$env:JAVA_HOME\bin",
    "$env:ANDROID_HOME\platform-tools",
    "$env:ANDROID_HOME\emulator",
    "$env:ANDROID_HOME\cmdline-tools\latest\bin",
    "$env:USERPROFILE\.cargo\bin",
    $env:Path
) -join ';'

Write-Host "ANDROID_HOME = $env:ANDROID_HOME"
Write-Host "NDK_HOME     = $env:NDK_HOME"
Write-Host "JAVA_HOME    = $env:JAVA_HOME"
