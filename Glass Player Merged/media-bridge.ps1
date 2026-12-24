# Glass Player <-> Spotify, through Windows' own media controls (the ones media keys use).
# Prints one JSON message per line on stdout and reads JSON commands from stdin.
# It only ever talks to Spotify's media session, and exits when the app closes stdin.
$ErrorActionPreference = 'Stop'
$utf8 = New-Object Text.UTF8Encoding $false
$out = New-Object IO.StreamWriter ([Console]::OpenStandardOutput()), $utf8
$out.AutoFlush = $true
$in = New-Object IO.StreamReader ([Console]::OpenStandardInput()), $utf8

Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType = WindowsRuntime]
$null = [Windows.Storage.Streams.IRandomAccessStreamWithContentType, Windows.Storage.Streams, ContentType = WindowsRuntime]
$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]
$asStream = [System.IO.WindowsRuntimeStreamExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsStreamForRead' -and $_.GetParameters().Count -eq 1 } | Select-Object -First 1
function Wait-Op($op, $type) {
  $task = $asTask.MakeGenericMethod($type).Invoke($null, @($op))
  if (-not $task.Wait(4000)) { throw 'timed out' }
  $task.Result
}
function Send($msg) { $out.WriteLine((ConvertTo-Json $msg -Compress -Depth 6)) }

function Read-Cover($props) {
  if (-not $props.Thumbnail) { return $null }
  $ras = Wait-Op ($props.Thumbnail.OpenReadAsync()) ([Windows.Storage.Streams.IRandomAccessStreamWithContentType])
  $s = $asStream.Invoke($null, @($ras))
  try {
    $mem = New-Object IO.MemoryStream
    $s.CopyTo($mem)
    [Convert]::ToBase64String($mem.ToArray())
  } finally { $s.Dispose() }
}

$mgrType = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]
$repeatType = [Windows.Media.MediaPlaybackAutoRepeatMode, Windows.Media, ContentType = WindowsRuntime]
$propType = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties]
$mgr = Wait-Op ($mgrType::RequestAsync()) $mgrType
$epoch = New-Object DateTime 1970, 1, 1, 0, 0, 0, ([DateTimeKind]::Utc)
function Now-Ms { [int64]([DateTime]::UtcNow - $epoch).TotalMilliseconds }

# ---------- Spotify's volume (its own row in the Windows volume mixer) ----------
Add-Type -TypeDefinition ([IO.File]::ReadAllText((Join-Path $PSScriptRoot 'AppVolume.cs')))
$script:volKey = ''; $volAt = 0
function Send-Volume([int]$set = -1, [int]$mute = -1, [switch]$Always) {
  $v = [GlassPlayer.AppVolume]::Use('Spotify', $set, $mute)
  if ($Always -or "$v" -ne $script:volKey) { $script:volKey = "$v"; Send @{ type = 'volume'; value = $v[0]; muted = [bool]$v[1] } }
}

$connected = $null; $lastKey = ''; $lastSent = 0; $lastUri = ''; $cover = $null; $coverTimes = @()
$pending = $in.ReadLineAsync()

while ($true) {
  $session = $null
  try { $session = $mgr.GetSessions() | Where-Object { $_.SourceAppUserModelId -match '^Spotify' } | Select-Object -First 1 } catch {}

  # ---------- commands from the app ----------
  if ($pending.Wait(350)) {
    if ($null -eq $pending.Result) { break }   # the app has closed
    try {
      $c = $pending.Result | ConvertFrom-Json
      if ($c.action -eq 'volume') { Send-Volume -set ([Math]::Max(0, [Math]::Min(100, [int]$c.value))) -mute 0 -Always }
      elseif ($c.action -eq 'mute') { Send-Volume -mute ([int]$c.value) -Always }
      elseif ($c.action -eq 'getvolume') { Send-Volume -Always }
      elseif ($session) {
        if ($c.action -eq 'prevsong') {            # 'previous' only restarts a song that's past its first seconds
          $null = Wait-Op ($session.TryChangePlaybackPositionAsync([int64]0)) ([bool])
          Start-Sleep -Milliseconds 250
        }
        $info = $session.GetPlaybackInfo()
        $op = switch ($c.action) {
          'toggle'  { $session.TryTogglePlayPauseAsync() }
          'next'    { $session.TrySkipNextAsync() }
          'prev'    { $session.TrySkipPreviousAsync() }
          'prevsong' { $session.TrySkipPreviousAsync() }
          'seek'    { $session.TryChangePlaybackPositionAsync([int64]([double]$c.value * 10000)) }
          'shuffle' { $session.TryChangeShuffleActiveAsync(-not $info.IsShuffleActive) }
          'repeat'  { $session.TryChangeAutoRepeatModeAsync($repeatType::(@{ 'None' = 'List'; 'List' = 'Track'; 'Track' = 'None' }["$($info.AutoRepeatMode)"])) }
        }
        if ($op) { $ok = Wait-Op $op ([bool]); if (-not $ok) { [Console]::Error.WriteLine("Spotify refused: $($c.action)") } }
        $lastKey = ''
      }
    } catch { [Console]::Error.WriteLine("command failed: $($_.Exception.Message)") }
    $pending = $in.ReadLineAsync()
  }

  # Pick up changes made in the Windows mixer too.
  if ((Now-Ms) - $volAt -gt 2000) { $volAt = Now-Ms; try { Send-Volume } catch {} }

  # ---------- what's playing ----------
  $isOn = [bool]$session
  if ($isOn -ne $connected) { $connected = $isOn; Send @{ type = 'connected'; value = $isOn }; $lastKey = ''; $lastUri = '' }
  if (-not $session) { continue }
  try {
    $p = Wait-Op ($session.TryGetMediaPropertiesAsync()) $propType
    if (-not $p.Title) { continue }            # between two songs
    $i = $session.GetPlaybackInfo()
    $t = $session.GetTimelineProperties()
    $playing = "$($i.PlaybackStatus)" -eq 'Playing'
    $uri = "$($p.Title)|$($p.Artist)|$($p.AlbumTitle)"
    $now = Now-Ms
    if ($uri -ne $lastUri) {
      $lastUri = $uri; $cover = $null
      $coverTimes = @(($now + 200), ($now + 1500), ($now + 4000))   # Windows can lag behind on the cover
    }
    $repeat = @{ 'None' = 0; 'List' = 1; 'Track' = 2 }["$($i.AutoRepeatMode)"]
    $key = "$uri|$playing|$($i.IsShuffleActive)|$repeat|$($t.LastUpdatedTime.UtcTicks)|$($t.EndTime.Ticks)"
    if ($key -ne $lastKey -or ($playing -and $now - $lastSent -gt 2000)) {
      $pos = $t.Position.TotalMilliseconds
      if ($playing -and $t.LastUpdatedTime.Year -gt 2000) { $pos += [Math]::Max(0, ([DateTimeOffset]::UtcNow - $t.LastUpdatedTime).TotalMilliseconds) }
      $dur = $t.EndTime.TotalMilliseconds
      # Not cut to that length: it can be the next song's. The app does that once it knows the real one.
      Send @{
        type = 'state'; ts = $now; position = [int64]$pos; duration = [int64]$dur
        playing = $playing; shuffle = [bool]$i.IsShuffleActive; repeat = [int]$repeat
        track = @{ uri = $uri; name = $p.Title; artist = $p.Artist; album = $p.AlbumTitle; albumUri = "$($p.AlbumArtist)|$($p.AlbumTitle)" }
      }
      $lastKey = $key; $lastSent = $now
    }
    if ($coverTimes.Count -and $now -ge $coverTimes[0]) {
      $coverTimes = @($coverTimes | Select-Object -Skip 1)
      $b64 = Read-Cover $p
      if ($b64 -and $b64 -ne $cover) { $cover = $b64; Send @{ type = 'cover'; uri = $uri; data = $b64 } }
    }
  } catch { [Console]::Error.WriteLine("read failed: $($_.Exception.Message)") }
}
