# Reads playlists and songs from Spotify's own window through Windows accessibility (what screen
# readers use) and presses the Play buttons there. Windows' media controls know nothing about them.
# Runs apart from media-bridge.ps1 so a long list never holds up the player. English Spotify only.
# One JSON command per line on stdin, one JSON message per line on stdout; exits when stdin closes.
$ErrorActionPreference = 'Stop'
$utf8 = New-Object Text.UTF8Encoding $false
$out = New-Object IO.StreamWriter ([Console]::OpenStandardOutput()), $utf8
$out.AutoFlush = $true
$in = New-Object IO.StreamReader ([Console]::OpenStandardInput()), $utf8
function Send($msg) { $out.WriteLine((ConvertTo-Json $msg -Compress -Depth 6)) }

Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
Add-Type -Namespace GlassPlayer -Name Win -MemberDefinition '
[DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int cmd);
[DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
[DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int w, int t, uint flags);
[DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
[DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
[DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr h, uint which);
[DllImport("user32.dll")] static extern void mouse_event(uint flags, int x, int y, uint data, UIntPtr extra);
// Windows only lets a program that just had input change the window in front, so this
// first "moves" the mouse by nothing at all.
public static void GiveBack(IntPtr you) { mouse_event(1, 0, 0, 0, UIntPtr.Zero); SetForegroundWindow(you); }'
$AE = [Windows.Automation.AutomationElement]
$CT = [Windows.Automation.ControlType]
$desc = [Windows.Automation.TreeScope]::Descendants
$raw = [Windows.Automation.TreeWalker]::RawViewWalker
function Is($prop, $value) { New-Object Windows.Automation.PropertyCondition ($prop, $value) }
function Both($a, $b) { New-Object Windows.Automation.AndCondition ($a, $b) }
$isButton = Is $AE::ControlTypeProperty $CT::Button
$isGrid = Is $AE::ControlTypeProperty $CT::DataGrid
# A list's rows and the cells inside them are both data items. Only a cell has a place in the grid of its own.
$isItem = Is $AE::ControlTypeProperty $CT::DataItem
$isRow = Both $isItem (Is $AE::IsGridItemPatternAvailableProperty $false)
$isLink = Is $AE::ControlTypeProperty $CT::Hyperlink
$isLibrary = Both $isGrid (Is $AE::NameProperty 'Your Library')
$script:front = [IntPtr]::Zero
$script:spotify = [IntPtr]::Zero                    # its window, once found
function Press($el) { Use-Quietly { $el.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke() } 400 }
# Links and button presses make Spotify jump to the front. Give the keyboard straight back to the
# window you were using, and put Spotify back where it was in the pile.
function Use-Quietly([scriptblock]$do, $ms) {
  $h = $script:spotify
  $you = [GlassPlayer.Win]::GetForegroundWindow()
  if ($you -eq [IntPtr]::Zero) { $you = $script:front } else { $script:front = $you }     # between two windows
  $above = [GlassPlayer.Win]::GetWindow($h, 3)
  & $do
  if ($h -eq [IntPtr]::Zero -or $you -eq [IntPtr]::Zero -or $you -eq $h) { return }
  $clock = [Diagnostics.Stopwatch]::StartNew()
  $back = $false
  while ($clock.ElapsedMilliseconds -lt $ms) {
    $now = [GlassPlayer.Win]::GetForegroundWindow()
    if ($now -eq $h) {
      [GlassPlayer.Win]::GiveBack($you)
      if (-not $back) {
        $back = $true
        $ms = $clock.ElapsedMilliseconds + 300      # it sometimes jumps forward twice
        if ($above -ne [IntPtr]::Zero) { $null = [GlassPlayer.Win]::SetWindowPos($h, $above, 0, 0, 0, 0, 0x13) }
      }
      Start-Sleep -Milliseconds 30                  # Windows needs a moment to switch
    }
    Start-Sleep -Milliseconds 10
  }
}

# ---------- Spotify's window ----------
$script:tucked = [IntPtr]::Zero
function Get-SpotifyWindow([switch]$Open) {
  for ($n = 0; $n -lt 16; $n++) {
    $proc = Get-Process Spotify -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
    if ($proc) { $script:spotify = $proc.MainWindowHandle; return $AE::FromHandle($proc.MainWindowHandle) }
    if (-not $Open) { return $null }
    if ($n -eq 0) { Start-Process 'spotify:' }     # closed to the tray: bring it back
    Start-Sleep -Milliseconds 500
  }
  throw 'Spotify''s window didn''t open.'
}
# A minimized Spotify doesn't load pages. Show it behind everything else, without taking focus.
function Show-Behind($win) {
  $h = [IntPtr]$win.Current.NativeWindowHandle
  if ([GlassPlayer.Win]::IsIconic($h)) {
    $script:tucked = $h
    $null = [GlassPlayer.Win]::ShowWindow($h, 4)
    $null = [GlassPlayer.Win]::SetWindowPos($h, [IntPtr]1, 0, 0, 0, 0, 0x13)
    Start-Sleep -Milliseconds 500
  }
}
function Hide-Again {
  if ($script:tucked -ne [IntPtr]::Zero) { $null = [GlassPlayer.Win]::ShowWindow($script:tucked, 7); $script:tucked = [IntPtr]::Zero }
}

function Open-Link($uri) { Use-Quietly { Start-Process $uri } 1500 }

# ---------- library list ----------
# Each library row has two buttons: "<name> <kind>" and then "Play <name>" (or "Pause <name>").
function Get-Library($win) {
  for ($n = 0; $n -lt 8; $n++) {                    # Spotify needs a moment the first time it's asked
    $grid = $win.FindFirst($desc, $isLibrary)
    if ($grid) {
      $b = @($grid.FindAll($desc, $isButton) | ForEach-Object { @{ el = $_; name = $_.Current.Name } })
      $rows = @(for ($k = 0; $k -lt $b.Count - 1; $k++) {
        if ($b[$k + 1].name -cmatch '^(Play|Pause) (.+)$' -and $b[$k].name.StartsWith($Matches[2] + ' ')) {
          $nm = $Matches[2]
          @{ name = $nm; info = $b[$k].name.Substring($nm.Length + 1) -replace '^Pinned ', ''; open = $b[$k].el; play = $b[$k + 1].el; active = $Matches[1] -eq 'Pause' }
          $k++
        }
      })
      if ($rows.Count) { return $rows }
    }
    Start-Sleep -Milliseconds 400
  }
}
function Find-Row($win, $v) {
  $row = Get-Library $win | Where-Object { $_.name -ceq $v.name -and $_.info -ceq $v.info } | Select-Object -First 1
  if (-not $row) { throw "Couldn't find $($v.name) in Spotify's library list." }
  $row
}
# Presses Play on a row of the library, and makes sure it took: the button then reads "Pause <name>".
function Start-Item($v) {
  $win = Get-SpotifyWindow -Open
  Show-Behind $win                                  # a minimized window ignores the button
  for ($try = 0; $try -lt 2; $try++) {
    $row = Find-Row $win $v
    if ($row.active) { return }
    Press $row.play
    for ($n = 0; $n -lt 12; $n++) {
      Wait-Ms 200
      try { if ((Find-Row $win $v).active) { return } } catch {}      # the list is redrawn as it starts
    }
  }
  throw "Spotify didn't start $($v.name). Try again."
}
# show: a minimized Spotify may be shown behind the other windows for it. When it's closed to the tray it
# stays closed.
function Send-Library($show) {
  $win = Get-SpotifyWindow
  if (-not $win) { return }
  if ($show) { Show-Behind $win }
  $rows = @(Get-Library $win)
  if ($show -and $script:tucked -ne [IntPtr]::Zero) {
    for ($n = 0; $rows.Count -and $n -lt 5; $n++) {   # a window that was just shown is still being drawn
      Start-Sleep -Milliseconds 300
      $more = @(Get-Library $win)
      if ($more.Count -le $rows.Count) { break }
      $rows = $more
    }
    if ([GlassPlayer.Win]::GetForegroundWindow() -eq $script:tucked) { $script:tucked = [IntPtr]::Zero }     # you've opened it yourself meanwhile
  }
  Send @{ type = 'library'; items = @($rows | ForEach-Object { @{ name = $_.name; info = $_.info; on = $_.active } }) }
}

# ---------- a playlist, album or artist page ----------
function Get-PageButtons($win, $name) {
  $names = New-Object Windows.Automation.OrCondition ((Is $AE::NameProperty "Play $name"), (Is $AE::NameProperty "Pause $name"))
  @($win.FindAll($desc, (Both $isButton $names)))
}
function Get-SongGrid($win, $v) {
  $grids = @($win.FindAll($desc, $isGrid) | Where-Object { $_.Current.Name -notin 'Your Library', 'Related music videos' })
  $hit = $grids | Where-Object { $_.Current.Name -ceq $v.name } | Select-Object -First 1
  if ($hit) { return $hit }
  if ($v.info -match '^(Artist|Album)') {           # these pages have an unnamed list
    if ($win.FindFirst($desc, (Both $isButton (Is $AE::NameProperty "More options for $($v.name)")))) {
      return $grids | Where-Object { -not $_.Current.Name } | Select-Object -First 1
    }
  }
}
function Open-Page($win, $v) {
  $grid = Get-SongGrid $win $v
  if ($grid) { return $grid }
  if ($v.uri) {
    if ($v.uri -cnotmatch '^spotify:(playlist|album|artist):[A-Za-z0-9]{22}$') { throw 'Not a Spotify link.' }
    Open-Link $v.uri
  } else { Press (Find-Row $win $v).open }
  for ($n = 0; $n -lt 40; $n++) {
    Wait-Ms 200
    $grid = Get-SongGrid $win $v
    if ($grid -and ((Read-Rows $grid).Count -or $script:odd.Count -or ($n -ge 20 -and (Get-Total $grid) -le 0))) { return $grid }      # or it's empty
  }
  throw "Spotify didn't load $($v.name). If its window is completely covered, bring it into view and try again."
}
# A row reads: "3 Play <title> by <artists> <title> [Explicit] <artists> Add to Liked Songs 2:41 More options for <title> by <artists>"
# The song that's playing leaves out the number and the first "<title> by <artists>".
# Gives back { num, title, artist, len, on }, or nothing when it isn't a song that can be read.
function Read-Row([string]$name) {
  if ($name -cnotmatch '(?s)^(?:(\d+) )?(?:(Play|Pause) )?(.*)$') { return }
  if (-not $Matches[1] -and -not $Matches[2]) { return }     # a row starts with its number, or with the button when it's playing
  $song = @{ num = $Matches[1]; on = $Matches[2] -ceq 'Pause' }
  $body = $Matches[3]; $mark = 'More options for '; $exact = [StringComparison]::Ordinal
  # The last label is the surest one. Titles and artists can contain " by " too, or even the label's own
  # words, so what comes out has to be the title that's shown in the row as well.
  for ($i = $body.LastIndexOf($mark, $exact); $i -ge 0; $i = $(if ($i) { $body.LastIndexOf($mark, $i - 1, $exact) } else { -1 })) {
    $full = $body.Substring($i + $mark.Length); $mid = $body.Substring(0, $i)
    $song.len = if ($mid -match '(\d+(?::\d\d)+) $') { $Matches[1] } else { '' }
    $rest = if ($mid.StartsWith("$full ", $exact)) { $mid.Substring($full.Length + 1) } else { $mid }
    for ($cut = $full.LastIndexOf(' by ', $exact); $cut -gt 0; $cut = $full.LastIndexOf(' by ', $cut - 1, $exact)) {
      $song.title = $full.Substring(0, $cut); $song.artist = $full.Substring($cut + 4)
      if ($song.title.Trim() -and $rest.StartsWith("$($song.title) ", $exact)) { return $song }
      if ($cut -lt 4) { break }
    }
    if ($song.len -and $rest.StartsWith("$full ", $exact)) { $song.title = $full; $song.artist = ''; return $song }     # no artist
  }
  # Otherwise only a row with a length: a song that's gone has none.
  if ($body -cnotmatch '(?s)^(.*?)(\d+(?::\d\d)+) More options for (.+)$') { return }
  $rest = " $($Matches[1])"; $song.len = $Matches[2]; $full = $Matches[3]
  if ($full -cmatch '^by ') { return }
  $song.title = $full; $song.artist = ''
  $cut = $last = $full.LastIndexOf(' by ', $exact)
  while ($cut -gt 0 -and -not $rest.Contains(" $($full.Substring($cut + 4)) ")) { $cut = if ($cut -lt 4) { -1 } else { $full.LastIndexOf(' by ', $cut - 1, $exact) } }
  if ($cut -le 0) { $cut = $last }
  if ($cut -gt 0) { $song.title = $full.Substring(0, $cut); $song.artist = $full.Substring($cut + 4) }
  $song
}
# The songs in the rows that are there now. The numbers of rows that can't be read go in $script:odd: 2 for
# a song that's gone from Spotify (it has "-:--" for a length), 1 for another row with a number, otherwise 0.
$script:odd = @{}; $script:heads = $false           # heads: the row with the names of the columns was there
function Read-Rows($grid, [switch]$Elements) {
  $rows = @(foreach ($r in $grid.FindAll($desc, $isRow)) {
    $name = "$($r.Current.Name)"
    if ($name.StartsWith('#')) { $script:heads = $true; continue }
    $song = Read-Row $name
    if ($song) { $song.el = $r; $song; continue }
    $num = if ($name -match '^(\d{1,6})(?: |$)') { $Matches[1] } else { '' }
    @{ num = $num; odd = $(if ($name -match '-:--') { 2 } elseif ($num) { 1 } else { 0 }) }
  })
  # The song that's playing has no number, so it's the one after the row before it.
  $last = 0; $own = @{}
  foreach ($r in $rows) { if ($r.num -and $r.odd -ne 1) { $own[[int]$r.num] = $true } }
  foreach ($r in $rows) { $r.n = if ($r.num -and ($r.odd -ne 1 -or -not $last)) { [int]$r.num } elseif ($last) { $last + 1 } else { 0 }; $last = $r.n }
  for ($k = $rows.Count - 2; $k -ge 0; $k--) { if (-not $rows[$k].n -and $rows[$k + 1].n) { $rows[$k].n = $rows[$k + 1].n - 1 } }
  if ($rows.Count -and -not $last) { for ($k = 0; $k -lt $rows.Count; $k++) { $rows[$k].n = $k + 1 } }
  $list = New-Object Collections.ArrayList; $script:odd = @{}; $had = @{}
  foreach ($r in $rows) {
    # One number is one row, and a row that says its own number goes first.
    if ($r.n -lt 1 -or $script:odd.ContainsKey($r.n) -or $had.ContainsKey($r.n) -or ($own.ContainsKey($r.n) -and (-not $r.num -or $r.odd -eq 1))) { continue }
    if ($r.ContainsKey('odd')) { $script:odd[$r.n] = $r.odd; continue }
    $song = @{ n = $r.n; title = $r.title; artist = $r.artist; len = $r.len }
    if ($Elements) { $song.el = $r.el; $song.on = $r.on }
    $null = $list.Add($song); $had[$r.n] = $true
  }
  , $list
}
# Something else you picked is waiting, or the app has closed. A look at the library isn't a reason to
# stop: that's done here, in between.
function Test-Picked {
  while ($script:pending.IsCompleted) {
    if ("$($script:pending.Result)" -notmatch '^\{"action":"library"') { return $true }
    try { Send-Library } catch { [Console]::Error.WriteLine("library: $($_.Exception.Message)") }
    $script:pending = $in.ReadLineAsync()
  }
  $false
}
# For the waits that can be long: stops when the app has closed.
function Wait-Ms($ms) {
  Start-Sleep -Milliseconds $ms
  if ($script:pending.IsCompleted -and $null -eq $script:pending.Result) { throw 'Glass Player has closed.' }
}
# The artists' links in a list hold their ids, which is how their photos are found: name -> id.
$withLink = New-Object Windows.Automation.CacheRequest
$withLink.Add($AE::NameProperty)
$withLink.Add([Windows.Automation.ValuePattern]::ValueProperty)
function Get-People($grid) {
  $people = @{}
  try {
    $on = $withLink.Activate()                      # asks once for the whole list, not once per link
    try { $links = $grid.FindAll($desc, $isLink) } finally { $on.Dispose() }
    foreach ($l in $links) {
      if ("$($l.GetCachedPropertyValue([Windows.Automation.ValuePattern]::ValueProperty))" -cmatch '/artist/([A-Za-z0-9]{22})(?![A-Za-z0-9])') { $people[$l.Cached.Name] = $Matches[1] }
    }
  } catch {}                                        # no photos then, but the songs still work
  $people
}
function Get-Scroll($el) {
  while ($el) {
    $sp = $null
    if ($el.TryGetCurrentPattern([Windows.Automation.ScrollPattern]::Pattern, [ref]$sp) -and $sp.Current.VerticallyScrollable) { return $sp }
    $el = $raw.GetParent($el)
  }
}
function Get-Total($grid) { $grid.GetCurrentPattern([Windows.Automation.GridPattern]::Pattern).Current.RowCount - 1 }
# How many songs the page itself says there are ("22 songs, 1 hr 13 min"), or 0 when that isn't clear.
# The ones inside lists, such as your library, are about something else.
$withName = New-Object Windows.Automation.CacheRequest
$withName.Add($AE::NameProperty)
function Get-Said($win) {
  try {
    $on = $withName.Activate()
    try { $texts = $win.FindAll($desc, (Is $AE::ControlTypeProperty $CT::Text)) } finally { $on.Dispose() }
    $said = @(foreach ($t in $texts) {
      if ($t.Cached.Name -cnotmatch '^\W*(\d[\d.,\s]*) songs?(?:,.*)?\s*$') { continue }
      $count = [int]($Matches[1] -replace '\D')
      $up = $raw.GetParent($t)
      while ($up -and $up.Current.ControlType.Id -ne $CT::DataGrid.Id) { $up = $raw.GetParent($up) }
      if (-not $up) { $count }
    }) | Select-Object -Unique
    if (@($said).Count -eq 1) { return [int]@($said)[0] }
  } catch {}
  0
}

function Send-Songs($v) {
  $win = Get-SpotifyWindow -Open
  Show-Behind $win
  $grid = Open-Page $win $v
  if ($v.info -match '^Artist') {                   # popular songs: 5, or 10 after "See more"
    $more = $win.FindFirst($desc, (Both $isButton (Is $AE::NameProperty 'See more')))
    if ($more) { try { Press $more; Start-Sleep -Milliseconds 700; $grid = Get-SongGrid $win $v } catch {} }
  }
  $total = -1; $scroll = $null; $seen = @{}; $at = 0; $idle = 0; $sweeps = 0; $all = $false; $stopped = ''; $script:heads = $false
  $unread = @{}; $unsure = @{}                      # rows that aren't songs, and when the ones that may still be loading were first seen
  $clock = [Diagnostics.Stopwatch]::StartNew()
  $calm = [Diagnostics.Stopwatch]::StartNew()       # since the last change
  while ($clock.Elapsed.TotalSeconds -lt 120) {
    try {
      if (-not $grid) { $grid = Get-SongGrid $win $v }
      $end = $false
      if ($grid) {
        # While the page loads, the number of rows is only what's there so far, and it may not scroll yet.
        $count = Get-Total $grid
        if ($count -ne $total) { $total = $count; $calm.Restart() }
        if (-not $scroll) {
          $scroll = Get-Scroll $grid
          if ($scroll -and $scroll.Current.VerticalScrollPercent -gt 0) { $scroll.SetScrollPercent(-1, 0); Start-Sleep -Milliseconds 350 }
        }
        $ms = $clock.ElapsedMilliseconds
        # The grid's own count is the most there can be. It includes the names of the columns, if there are any.
        $now = @(Read-Rows $grid | ForEach-Object { $_ })
        $most = $total + [int](-not $script:heads)
        $new = @($now | Where-Object { $_.n -le $most -and -not $seen.ContainsKey($_.n) })
        $over = $seen.Count + $new.Count -gt $most -or @($now | Where-Object { $_.n -gt $most }).Count
        foreach ($s in $new) { $seen[$s.n] = $true; $unread.Remove($s.n); $unsure.Remove($s.n) }
        foreach ($k in @($script:odd.Keys)) {
          if ($seen.ContainsKey($k) -or $k -gt $total) { continue }
          if (-not $unread.ContainsKey($k)) { $unsure[$k] = $ms }
          $unread[$k] = $script:odd[$k]
          # A row with "-:--" is a removed song. Any other could still be loading, so it's only believed when
          # it's still like that 5 seconds later.
          if ($unread[$k] -eq 2 -or $ms - $unsure[$k] -ge 5000) { $unsure.Remove($k) }
        }
        if ($new.Count) { $idle = 0; $calm.Restart(); Send @{ type = 'songs'; key = $v.key; id = $v.id; items = $new; people = (Get-People $grid); total = $total; done = $false } } else { $idle++ }
        $known = $seen.Count + $unread.Count
        $end = -not $scroll -or $at -ge 100
        if ($end -and $known -ge $total -and -not $unsure.Count) {
          # Every row that's listed is read. Is that all? The page may say so itself; otherwise only time tells.
          # A page with nothing but rows that can't be read isn't believed at all.
          $said = Get-Said $win; $rest = $calm.ElapsedMilliseconds
          $sure = @($unread.Values | Where-Object { $_ -eq 2 }).Count
          $some = $seen.Count + $sure -gt 0 -and -not $over
          if ($said -gt $known) {
            # Spotify can count a few songs it doesn't list. When it's more than a few, some are missing.
            if ($rest -ge 8000) { $all = $some -and $said - $known -le [Math]::Max(1, $said / 10); break }
          } else {
            if ($rest -ge $(if ($said) { 600 } else { 3000 })) { $all = $some; break }
          }
        }
      }
      if ($calm.ElapsedMilliseconds -ge 9000 -and ($end -or -not $grid)) { break }     # nothing more comes
      if ($grid -and $scroll) {
        if ($at -lt 100 -and ($new.Count -or $idle -ge 2 -or $sweeps)) {
          $at = if ($known -ge $total -and -not $sweeps) { 100 } else { [Math]::Min(100, $at + $scroll.Current.VerticalViewSize * 0.9) }
          $scroll.SetScrollPercent(-1, $at)
        } elseif ($end -and $idle -ge 3 -and $sweeps -lt 3 -and ($known -lt $total -or ($unsure.Count -and -not @($unsure.Values | Where-Object { $ms - $_ -lt 5000 }).Count))) {
          $sweeps++; $idle = 0; $at = 0; $calm.Restart(); $scroll.SetScrollPercent(-1, 0)      # it grew meanwhile, or rows need a second look: once more from the top
        }
      }
    } catch [Windows.Automation.ElementNotAvailableException] { $grid = $null; $scroll = $null }        # the page was drawn again
    if (Test-Picked) { try { $stopped = "$(($script:pending.Result | ConvertFrom-Json).action)" } catch {}; break }
    Start-Sleep -Milliseconds 280
  }
  if ($scroll) { try { $scroll.SetScrollPercent(-1, 0) } catch {} }
  $gone = @($unread.Values | Where-Object { $_ -eq 2 -or ($all -and $_) }).Count
  Send @{ type = 'songs'; key = $v.key; id = $v.id; items = @(); total = [Math]::Max(0, $total); done = $true; complete = $all; gone = $gone; stopped = $stopped }
}

# The Play or Pause button of a row. The other buttons there like the song or open a menu.
function Get-RowButton($row) { $row.el.FindAll($desc, $isButton) | Where-Object { $_.Current.Name -cmatch '^(Play|Pause)( |$)' } | Select-Object -First 1 }
# Presses Play on a song. Says whether Spotify's window then shows it as playing; the app looks further if not.
function Start-Row($hit, $song, [scriptblock]$list) {
  if ($hit.Current.Name -clike 'Pause*') { return $true }
  if (-not $hit.Current.IsEnabled) { throw "Spotify can't play $($song.title) right now." }
  Press $hit
  for ($n = 0; $n -lt 15; $n++) {
    Wait-Ms 200
    try { if (Read-Rows (& $list) -Elements | ForEach-Object { $_ } | Where-Object { $_.on -and $_.title -ceq $song.title -and $_.artist -ceq $song.artist }) { return $true } } catch {}
  }
  $false
}
function Start-Song($v, $song) {
  $win = Get-SpotifyWindow -Open
  Show-Behind $win
  $grid = Open-Page $win $v
  if ($v.info -notmatch '^Artist') { for ($n = 0; $n -lt 25 -and (Get-Total $grid) -lt $song.n; $n++) { Wait-Ms 200 } }       # it may still be loading
  $label = "$($song.title) by $($song.artist)"
  $want = Both $isButton (New-Object Windows.Automation.OrCondition ((Is $AE::NameProperty "Play $label"), (Is $AE::NameProperty "Pause $label")))
  $scroll = Get-Scroll $grid
  $total = [Math]::Max(1, (Get-Total $grid))
  if ($v.info -match '^Artist' -and $song.n -gt $total) {
    $more = $win.FindFirst($desc, (Both $isButton (Is $AE::NameProperty 'See more')))
    if ($more) { Press $more; Start-Sleep -Milliseconds 700; $grid = Get-SongGrid $win $v }
  }
  # Jump to about where the song is, then look a little around it.
  $guess = 100 * ($song.n - 1) / $total
  foreach ($off in $null, 0, -6, 6, -14, 14, -25, 25) {
    if ($null -ne $off) {
      if (-not $scroll) { break }
      $scroll.SetScrollPercent(-1, [Math]::Max(0, [Math]::Min(100, $guess + $off)))
      Wait-Ms 400
    }
    # The same song can be in a list twice, so its number comes first. The list may have changed since, though.
    $same = @(Read-Rows $grid -Elements | ForEach-Object { $_ } | Where-Object { $_.title -ceq $song.title -and $_.artist -ceq $song.artist })
    $row = $same | Where-Object { $_.n -eq $song.n } | Select-Object -First 1
    $hit = $null
    if (-not $row -and ($null -ne $off -or -not $scroll)) { $row = $same | Select-Object -First 1; if (-not $row) { $hit = $grid.FindFirst($desc, $want) } }
    if ($row) { $hit = Get-RowButton $row; if (-not $hit) { throw "Spotify can't play $($song.title) right now." } }
    if ($hit) { return Start-Row $hit $song { $grid } }
  }
  throw "Couldn't find that song in $($v.name). Try refreshing the list."
}
# Says whether it started, or nothing when there was nothing to press.
function Start-Link($v) {
  $win = Get-SpotifyWindow -Open
  Show-Behind $win
  $null = Open-Page $win $v
  $hit = Get-PageButtons $win $v.name | Select-Object -First 1
  if (-not $hit) { return }                         # it's the one that's on already; the app resumes it
  if ($hit.Current.Name -cnotlike 'Play *') { return }
  Press $hit
  for ($n = 0; $n -lt 15; $n++) {
    Wait-Ms 200
    try { if (Get-PageButtons $win $v.name | Where-Object { $_.Current.Name -clike 'Pause *' }) { return $true } } catch {}
  }
  $false
}

# ---------- song search ----------
# Opens Spotify's own search and presses its "Songs" filter. The list there is named: All songs for "<text>".
$isSearchBox = Is $AE::NameProperty 'What do you want to play?'
$isSongsFilter = Both (Is $AE::ControlTypeProperty $CT::Hyperlink) (Is $AE::NameProperty 'Songs')
function Get-Plain($text) { ("$text" -replace '[^\p{L}\p{N}]+', ' ').Trim().ToLowerInvariant() }
function Get-Results($win) {
  $win.FindAll($desc, $isGrid) | Where-Object { $_.Current.Name -clike 'All songs for*' } | Select-Object -First 1
}
# First thing listed on the "All" page of the search.
function Get-FirstResult($win) {
  try {
    $grid = $win.FindFirst($desc, (Both $isGrid (Is $AE::NameProperty 'Search results')))
    if ($grid) { $row = $grid.FindFirst($desc, $isItem); if ($row) { return $row.Current.Name } }
  } catch [Windows.Automation.ElementNotAvailableException] {}
  ''
}
# A newer search is waiting, so nobody needs this one any more.
function Test-Replaced { $pending.IsCompleted -and ($null -eq $pending.Result -or "$($pending.Result)" -match '"action":"search"') }   # or the app has closed

# Shows the results for this text and returns { rows }. Rows is empty when nothing was found.
# Every step is checked against the text, so old results are never mistaken for new ones.
function Open-Search($win, $q) {
  $plain = Get-Plain $q
  if (-not $plain) { return @{ rows = @() } }
  # Symbols such as % : # mean something else in a link, and Spotify's search ignores them anyway.
  $uri = 'spotify:search:' + [uri]::EscapeDataString(($q -replace '[^\p{L}\p{M}\p{N}''&.-]+', ' ').Trim())
  $clock = [Diagnostics.Stopwatch]::StartNew()
  $last = 0; $asked = -1; $since = -1; $pressed = -1; $settle = 1000
  $before = Get-FirstResult $win
  while ($clock.Elapsed.TotalSeconds -lt 13) {
    if (Test-Replaced) { return }
    $ms = $clock.ElapsedMilliseconds
    try {
      $grid = Get-Results $win
      if ($grid -and (Get-Plain $grid.Current.Name) -eq "all songs for $plain") {
        $scroll = Get-Scroll $grid
        if ($scroll -and $scroll.Current.VerticalScrollPercent -gt 0) { $scroll.SetScrollPercent(-1, 0); Start-Sleep -Milliseconds 300 }
        $rows = Read-Rows $grid -Elements
        if ($rows.Count -ge 20 -or ($rows.Count -and $rows.Count -eq $last)) { return @{ rows = $rows } }
        $last = $rows.Count
      } else {
        $box = $win.FindFirst($desc, $isSearchBox)
        $text = $null
        if ($box -and $box.TryGetCurrentPattern([Windows.Automation.ValuePattern]::Pattern, [ref]$text) -and (Get-Plain $text.Current.Value) -eq $plain) {
          # The text changes before the page does, and until then "Songs" still belongs to the last
          # search. So wait for a new first result; it can also stay the same, so not forever.
          if ($since -lt 0) { $since = $ms }
          if ($pressed -lt 0) {
            $first = Get-FirstResult $win
            if (($first -and $first -cne $before -and $settle -eq 1000) -or $ms - $since -gt $settle) {
              $songs = $win.FindFirst($desc, $isSongsFilter)
              if ($songs) { Press $songs; $pressed = $clock.ElapsedMilliseconds }
              elseif ($ms - $since -gt 2500 -and (Test-NoResults $win)) { return @{ rows = @() } }
            }
          } elseif ($ms - $pressed -gt 3500) { $pressed = -1; $since = $ms }
        } elseif ($asked -lt 0 -or $ms - $asked -gt 4000 -or ($pressed -ge 0 -and $ms - $pressed -gt 300)) {
          if ($pressed -ge 0) { $settle = 1600 }        # pressed too early
          $since = -1; $pressed = -1
          Open-Link $uri
          $asked = $clock.ElapsedMilliseconds
        }
      }
    } catch [Windows.Automation.ElementNotAvailableException] { $last = 0 }     # the page changed while it was read
    Start-Sleep -Milliseconds 100
  }
  throw 'Spotify is slow to answer. Try again in a moment.'
}
function Test-NoResults($win) {
  foreach ($t in $win.FindAll($desc, (Is $AE::ControlTypeProperty $CT::Text))) { if ($t.Current.Name -clike 'No results found*') { return $true } }
  $false
}
function Send-Search($v) {
  $win = Get-SpotifyWindow -Open
  Show-Behind $win
  $found = Open-Search $win $v.q
  if (-not $found) { return }
  $items = @($found.rows | ForEach-Object { $_ } | Select-Object -First 20 | ForEach-Object { @{ n = $_.n; title = $_.title; artist = $_.artist; len = $_.len } })
  Send @{ type = 'search'; id = $v.id; items = $items }
}
function Start-Result($v) {
  $win = Get-SpotifyWindow -Open
  Show-Behind $win
  $found = Open-Search $win $v.q
  if (-not $found) { throw 'You searched for something else before it could start.' }
  # The same song can be listed more than once, so its place in the list decides.
  $same = @($found.rows | ForEach-Object { $_ } | Where-Object { $_.title -ceq $v.song.title -and $_.artist -ceq $v.song.artist })
  $row = $same | Where-Object { $_.n -eq $v.song.n } | Select-Object -First 1
  if (-not $row) { $row = $same | Select-Object -First 1 }
  if (-not $row) { throw "Couldn't find $($v.song.title) in Spotify's results. Search again." }
  $hit = Get-RowButton $row
  if (-not $hit) { throw "Spotify won't play $($v.song.title)." }
  Start-Row $hit $v.song { Get-Results $win }
}

try {
while ($true) {
  $pending = $in.ReadLineAsync()
  $line = $pending.Result
  if ($null -eq $line) { break }
  $pending = $null
  try { $c = $line | ConvertFrom-Json } catch { continue }
  $v = $c.value
  # Watch for the next command while this one runs.
  $pending = $in.ReadLineAsync()
  while ($true) {
    try {
      switch ($c.action) {
        'library'  { Send-Library $v.show }
        'songs'    { Send-Songs $v }
        'playitem' { Start-Item $v; Send @{ type = 'played'; ok = $true } }
        'playlink' { $sure = Start-Link $v; Send @{ type = 'played'; ok = $true; sure = $sure -ne $false; resume = $null -eq $sure } }
        'search'   { Send-Search $v }
        'playresult' { $sure = Start-Result $v; Send @{ type = 'played'; ok = $true; song = $true; sure = [bool]$sure } }
        'playsong' { $sure = Start-Song $v.item $v.song; Send @{ type = 'played'; ok = $true; song = $true; sure = [bool]$sure } }
      }
    } catch {
      $text = $_.Exception.Message
      if ($c.action -eq 'songs') { Send @{ type = 'songs'; key = $v.key; id = $v.id; items = @(); total = 0; done = $true; error = $text } }
      elseif ($c.action -eq 'search') { Send @{ type = 'search'; id = $v.id; items = @(); error = $text } }
      elseif ($c.action -like 'play*') { Send @{ type = 'played'; ok = $false; error = $text } }
      else { [Console]::Error.WriteLine("$($c.action): $text") }
    }
    if (-not $pending.IsCompleted) { try { Hide-Again } catch {} }
    $line = $pending.Result
    if ($null -eq $line) { try { Hide-Again } catch {}; exit }
    $pending = $in.ReadLineAsync()
    try { $c = $line | ConvertFrom-Json; $v = $c.value } catch { $c = @{ action = '' } }
  }
}
} finally { try { Hide-Again } catch {} }                 # however this ends, Spotify's window goes back
