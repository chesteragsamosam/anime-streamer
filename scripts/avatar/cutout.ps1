<#
  Turns Trixie's green-screen pictures into the layered PNGs in public/avatar.

  Put the pictures in one folder, named <emotion>_<shape>.png/.jpg/.jpeg:
    neutral_closed, neutral_small, neutral_wide, neutral_round, neutral_blink
  (same for happy, smug, thinking, shocked, sad, angry, scared).

  Usage:  powershell -ExecutionPolicy Bypass -File scripts/avatar/cutout.ps1 -Source C:\path\to\pictures
  Windows only (uses System.Drawing).
#>
param(
  [Parameter(Mandatory = $true)][string]$Source,
  [string[]]$Emotions = @("neutral", "happy", "smug", "thinking", "shocked", "sad", "angry", "scared")
)

$ErrorActionPreference = "Stop"
$root = Resolve-Path (Join-Path $PSScriptRoot "..\..")
$out = Join-Path $root "public\avatar"
Add-Type -Path (Join-Path $PSScriptRoot "AvatarCutout.cs") -ReferencedAssemblies System.Drawing

foreach ($e in $Emotions) {
  [AvatarCutout]::Run((Resolve-Path $Source).Path, $out, $e)
}

# Tell the overlay which layers exist, e.g. { "neutral": ["base", "mouth_small", ...] }.
$manifest = [ordered]@{}
foreach ($f in Get-ChildItem $out -Filter "trixie_*.png" | Sort-Object Name) {
  if ($f.BaseName -match '^trixie_([a-z]+)_(base|mouth_[a-z]+|eyes_closed)$') {
    if (-not $manifest.Contains($Matches[1])) { $manifest[$Matches[1]] = @() }
    $manifest[$Matches[1]] += $Matches[2]
  }
}
$json = $manifest | ConvertTo-Json -Depth 3
[System.IO.File]::WriteAllText((Join-Path $out "manifest.json"), $json + "`n")
"manifest: " + (($manifest.Keys | ForEach-Object { "$_ (" + $manifest[$_].Count + ")" }) -join ", ")
