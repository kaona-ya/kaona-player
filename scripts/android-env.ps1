# Environment for the Android build of Kaona, for this PowerShell session only.
# Nothing is written to the system or user variables.
#
#   . .\scripts\android-env.ps1
#   node node_modules/@tauri-apps/cli/tauri.js android dev
#
# Defaults: the SDK where Android Studio puts it (%LOCALAPPDATA%\Android\Sdk),
# the JDK shipped with Android Studio (jbr), the newest NDK of the SDK. Any of
# ANDROID_HOME, NDK_HOME, JAVA_HOME already set is kept.

if (-not $env:ANDROID_HOME) { $env:ANDROID_HOME = Join-Path $env:LOCALAPPDATA 'Android\Sdk' }
if (-not (Test-Path $env:ANDROID_HOME)) { throw "SDK Android introuvable : $env:ANDROID_HOME" }

if (-not $env:NDK_HOME) {
    $ndk = Get-ChildItem (Join-Path $env:ANDROID_HOME 'ndk') -Directory -ErrorAction SilentlyContinue |
        Sort-Object { [version]$_.Name } | Select-Object -Last 1
    if (-not $ndk) { throw "Aucun NDK dans $env:ANDROID_HOME\ndk (sdkmanager `"ndk;29.0.14206865`")" }
    $env:NDK_HOME = $ndk.FullName
}

if (-not $env:JAVA_HOME) {
    foreach ($jbr in @("$env:ProgramFiles\Android\Android Studio\jbr", "$env:LOCALAPPDATA\Programs\Android Studio\jbr")) {
        if (Test-Path "$jbr\bin\java.exe") { $env:JAVA_HOME = $jbr; break }
    }
    if (-not $env:JAVA_HOME) { throw 'JDK introuvable : installer Android Studio ou définir JAVA_HOME' }
}

# A stray double quote in the machine PATH breaks cmd.exe (npm scripts, the
# Gradle wrapper): drop it for this session only.
$env:Path = $env:Path -replace '"', ''
$env:Path = @(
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
