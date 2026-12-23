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
$isRow = Is $AE::ControlTypeProperty $CT::DataItem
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
      Start-Sleep -Milliseconds 200
      try { if ((Find-Row $win $v).active) { return } } catch {}      # the list is redrawn as it starts
    }
  }
  throw "Spotify didn't start $($v.name). Try again."
}
function Send-Library {
  $win = Get-SpotifyWindow
  if ($win) { Send @{ type = 'library'; items = @(Get-Library $win | ForEach-Object { @{ name = $_.name; info = $_.info; on = $_.active } }) } }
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
    Start-Sleep -Milliseconds 200
    $grid = Get-SongGrid $win $v
    if ($grid -and (Read-Rows $grid).Count) { return $grid }
  }
  throw "Spotify didn't load $($v.name). If its window is completely covered, bring it into view and try again."
}
# A row reads: "3 Play <title> by <artists> <title> [Explicit] <artists> Add to Liked Songs 2:41 More options for <title> by <artists>"
# The song that's playing leaves out the number and the first "<title> by <artists>".
function Read-Rows($grid, [switch]$Elements) {
  $list = New-Object Collections.ArrayList
  foreach ($r in $grid.FindAll($desc, $isRow)) {
    $name = $r.Current.Name
    if ($name -cnotmatch '^(?:(\d+) )?(?:Play|Pause) (.*?)(?:(\d+(?::\d\d)+) )?More options for (.+)$') { continue }
    $num = $Matches[1]; $mid = $Matches[2]; $len = $Matches[3]; $full = $Matches[4]
    $rest = if ($mid.StartsWith($full + ' ')) { $mid.Substring($full.Length + 1) } else { $mid }
    $cut = $full.LastIndexOf(' by ')                      # titles can contain " by " too
    while ($cut -gt 0 -and -not $rest.StartsWith($full.Substring(0, $cut) + ' ')) { $cut = $full.LastIndexOf(' by ', $cut - 1) }
    if ($cut -le 0) { continue }
    $n = if ($num) { [int]$num } elseif ($list.Count) { $list[$list.Count - 1].n + 1 } else { 0 }
    if ($list.Count -and $list[$list.Count - 1].n -eq 0) { $list[$list.Count - 1].n = [Math]::Max(1, $n - 1) }
    $song = @{ n = $n; title = $full.Substring(0, $cut); artist = $full.Substring($cut + 4); len = "$len" }
    if ($Elements) { $song.el = $r }
    $null = $list.Add($song)
  }
  if ($list.Count -eq 1 -and $list[0].n -eq 0) { $list[0].n = 1 }
  , $list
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

function Send-Songs($v) {
  $win = Get-SpotifyWindow -Open
  Show-Behind $win
  $grid = Open-Page $win $v
  if ($v.info -match '^Artist') {                   # popular songs: 5, or 10 after "See more"
    $more = $win.FindFirst($desc, (Both $isButton (Is $AE::NameProperty 'See more')))
    if ($more) { try { Press $more; Start-Sleep -Milliseconds 700; $grid = Get-SongGrid $win $v } catch {} }
  }
  $total = Get-Total $grid
  $scroll = Get-Scroll $grid
  $seen = @{}; $at = 0; $idle = 0
  $clock = [Diagnostics.Stopwatch]::StartNew()
  if ($scroll -and $scroll.Current.VerticalScrollPercent -gt 0) { $scroll.SetScrollPercent(-1, 0); Start-Sleep -Milliseconds 350 }
  while ($true) {
    $new = @(Read-Rows $grid | ForEach-Object { $_ } | Where-Object { -not $seen.ContainsKey($_.n) })
    foreach ($s in $new) { $seen[$s.n] = $true }
    $full = $seen.Count -ge $total
    if ($new.Count) { $idle = 0; Send @{ type = 'songs'; key = $v.key; items = $new; people = (Get-People $grid); total = $total; done = $false } } else { $idle++ }
    if ($full -or -not $scroll -or ($at -ge 100 -and $idle -ge 2) -or $clock.Elapsed.TotalSeconds -gt 120) { break }
    if ($pending.IsCompleted) { break }             # you've picked something else meanwhile
    if ($new.Count -or $idle -ge 2) { $at = [Math]::Min(100, $at + $scroll.Current.VerticalViewSize * 0.9); $scroll.SetScrollPercent(-1, $at) }
    Start-Sleep -Milliseconds 280
  }
  if ($scroll) { try { $scroll.SetScrollPercent(-1, 0) } catch {} }
  Send @{ type = 'songs'; key = $v.key; items = @(); total = $total; done = $true; complete = $seen.Count -ge $total }
}

function Start-Song($v, $song) {
  $win = Get-SpotifyWindow -Open
  Show-Behind $win
  $grid = Open-Page $win $v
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
      Start-Sleep -Milliseconds 400
    }
    $hit = $grid.FindFirst($desc, $want)
    if (-not $hit) {                                # the current song's button is just "Play" or "Pause"
      $row = Read-Rows $grid -Elements | ForEach-Object { $_ } | Where-Object { $_.title -ceq $song.title -and $_.artist -ceq $song.artist } | Select-Object -First 1
      if ($row) { $hit = $row.el.FindFirst($desc, $isButton) }
    }
    if ($hit) { if ($hit.Current.Name -cnotlike 'Pause*') { Press $hit }; return }
  }
  throw "Couldn't find that song in $($v.name). Try refreshing the list."
}
function Start-Link($v) {
  $win = Get-SpotifyWindow -Open
  Show-Behind $win
  $null = Open-Page $win $v
  $hit = Get-PageButtons $win $v.name | Select-Object -First 1
  if (-not $hit) { return }                         # it's the one that's on already; the app resumes it
  if ($hit.Current.Name -clike 'Play *') { Press $hit }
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
    if ($grid) { $row = $grid.FindFirst($desc, $isRow); if ($row) { return $row.Current.Name } }
  } catch [Windows.Automation.ElementNotAvailableException] {}
  ''
}
# A newer search is waiting, so nobody needs this one any more.
function Test-Replaced { $pending.IsCompleted -and "$($pending.Result)" -match '"action":"search"' }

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
  $hit = $row.el.FindAll($desc, $isButton) | Where-Object { $_.Current.Name -cmatch '^(Play|Pause)( |$)' } | Select-Object -First 1
  if (-not $hit) { throw "Spotify won't play $($v.song.title)." }
  if ($hit.Current.Name -cnotlike 'Pause*') { Press $hit }
}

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
        'library'  { Send-Library }
        'songs'    { Send-Songs $v }
        'playitem' { Start-Item $v; Send @{ type = 'played'; ok = $true } }
        'playlink' { Start-Link $v; Send @{ type = 'played'; ok = $true; resume = $true } }
        'search'   { Send-Search $v }
        'playresult' { Start-Result $v; Send @{ type = 'played'; ok = $true; song = $true } }
        'playsong' { Start-Song $v.item $v.song; Send @{ type = 'played'; ok = $true; song = $true } }
      }
    } catch {
      $text = $_.Exception.Message
      if ($c.action -eq 'songs') { Send @{ type = 'songs'; key = $v.key; items = @(); total = 0; done = $true; error = $text } }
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
