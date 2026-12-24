# Installs the optional Spicetify extension that links Spotify to Glass Player.
# Glass Player works without it. To run this, open a command window in this folder and type:
#   powershell -ExecutionPolicy Bypass -File install-extension.ps1
#
# What it does:
#   1. Joins src\romanise.js and spicetify\glassbridge.js into one file, glassbridge.js
#   2. Puts that file in Spicetify's Extensions folder and turns it on in Spicetify's settings
#   3. Asks whether to apply it now, because that restarts Spotify
$ErrorActionPreference = 'Stop'
$name = 'glassbridge.js'

# Shows a message, waits so it can be read, and ends the script.
function Close-Script([string]$text, [int]$code) {
  Write-Host ''
  Write-Host $text
  Write-Host ''
  $null = Read-Host 'Press Enter to close'
  exit $code
}

try {
  # ---------- the two parts of the extension ----------
  $parts = @((Join-Path $PSScriptRoot 'src\romanise.js'), (Join-Path $PSScriptRoot 'spicetify\glassbridge.js'))
  foreach ($part in $parts) {
    if (-not (Test-Path -LiteralPath $part -PathType Leaf)) {
      Close-Script "This file is missing: $part`nKeep this script in the Glass Player folder, together with everything that came with it." 1
    }
  }

  # ---------- Spicetify ----------
  $command = Get-Command spicetify -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
  $spicetify = if ($command) { $command.Source } else { Join-Path $env:LOCALAPPDATA 'spicetify\spicetify.exe' }
  if (-not (Test-Path -LiteralPath $spicetify -PathType Leaf)) {
    Close-Script "Spicetify isn't installed, so there is nothing to add the extension to. Nothing was changed.`n`nGlass Player works without it. If you want the extras, install Spicetify first`n(https://spicetify.app) and then run this again." 1
  }
  $me = New-Object Security.Principal.WindowsPrincipal ([Security.Principal.WindowsIdentity]::GetCurrent())
  if ($me.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    Close-Script "Spicetify shouldn't be run as administrator. Nothing was changed.`nOpen a normal command window and run this again." 1
  }

  # ---------- copy it and turn it on ----------
  # Spicetify says where its folder is. If that can't be read, it's the usual place.
  $folder = & $spicetify path userdata | ForEach-Object { "$_".Trim() } |
    Where-Object { $_ -match '^[A-Za-z]:\\' -and [IO.Directory]::Exists($_) } | Select-Object -Last 1
  if (-not $folder) { $folder = Join-Path $env:APPDATA 'spicetify' }
  $extensions = Join-Path $folder 'Extensions'
  $null = New-Item -ItemType Directory -Force -Path $extensions

  $utf8 = New-Object System.Text.UTF8Encoding $false
  $code = ($parts | ForEach-Object { [IO.File]::ReadAllText($_, $utf8) }) -join "`n"
  $target = Join-Path $extensions $name
  [IO.File]::WriteAllText($target, $code, $utf8)
  Write-Host "Copied to $target"

  & $spicetify config extensions $name
  if ($LASTEXITCODE -ne 0) {
    Close-Script "Spicetify couldn't turn the extension on. Its message is above.`nYou can try it yourself with:  spicetify config extensions $name" 1
  }

  # ---------- apply it, only if you say so ----------
  Write-Host ''
  Write-Host 'The extension is ready. Spotify only starts using it once Spicetify applies it.'
  Write-Host 'Applying RESTARTS SPOTIFY: it closes and opens again, and the music stops.'
  Write-Host ''
  $answer = Read-Host 'Apply it and restart Spotify now? Type Y for yes, or just press Enter for no'
  if ($answer -notmatch '^\s*y(es)?\s*$') {
    Close-Script "Spotify was left alone. When it suits you, finish with:  spicetify apply" 0
  }

  & $spicetify apply
  if ($LASTEXITCODE -ne 0) {
    Close-Script "Spicetify couldn't apply it. Its message is above and usually names the command to run.`nIf you have never applied Spicetify before, that is:  spicetify backup apply" 1
  }
  Close-Script "Done. Open Glass Player and look in Settings, under Connection to Spotify.`nIt should say: Connected through Spicetify" 0
} catch {
  Close-Script "That didn't work: $($_.Exception.Message)" 1
}
