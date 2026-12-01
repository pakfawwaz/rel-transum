# Fetches OpenStreetMap data for all of DI Yogyakarta into raw/ (prefix diy_), complementing the
# city files fetched by fetch-osm.ps1 (the old city bbox is subtracted from the heavy layers).
# Runs as one of 3 workers, each preferring its own Overpass mirror, so the servers each get
# at most one request from us at a time. A tile that keeps failing is split into 4.
#   powershell -ExecutionPolicy Bypass -File tools\fetch-diy.ps1 -Worker 0   (and 1, 2)
param([int]$Worker = 0, [int]$Workers = 3, [int]$Mirror = -1)
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$root = Split-Path $PSScriptRoot -Parent
$inv = [Globalization.CultureInfo]::InvariantCulture
$mirrors = @(
  'https://overpass-api.de/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter'
)
$dS = -8.22; $dW = 110.00; $dN = -7.53; $dE = 110.85        # DIY
$old = '-7.86,110.31,-7.72,110.45'                          # city already fetched
function F([double]$v) { $v.ToString('0.#####', $inv) }
function BB($b) { '{0},{1},{2},{3}' -f (F $b[0]), (F $b[1]), (F $b[2]), (F $b[3]) }
function Grid([int]$k) {
  $out = @()
  for ($j = 0; $j -lt $k; $j++) { for ($i = 0; $i -lt $k; $i++) {
    $out += , @("$j$i", @(($dS + ($dN - $dS) * $j / $k), ($dW + ($dE - $dW) * $i / $k), ($dS + ($dN - $dS) * ($j + 1) / $k), ($dW + ($dE - $dW) * ($i + 1) / $k)))
  } }
  return $out
}
$HW_MAJOR = 'motorway|trunk|primary|secondary|tertiary|unclassified|motorway_link|trunk_link|primary_link|secondary_link|tertiary_link'
function Query($kind, $b) {
  $bb = BB $b
  switch ($kind) {
    'rail'   { "[out:json][timeout:180];(way[railway~`"^(rail|light_rail|subway|narrow_gauge|tram|monorail|funicular|construction|disused|abandoned)$`"]($bb);node[railway~`"^(station|halt)$`"]($bb););out body;>;out skel qt;" }
    'water'  { "[out:json][timeout:180];(way[waterway~`"^(river|canal)$`"]($bb););out geom qt;" }
    'places' { "[out:csv(::lat,::lon,place,name;false;`"|`")][timeout:90];(node[place~`"^(city|town|suburb|village|quarter|neighbourhood)$`"]($bb););out qt;" }
    'pois'   { "[out:csv(::lat,::lon,amenity,shop,tourism,office,name;false;`"|`")][timeout:180];(node[amenity~`"^(school|university|college|hospital|clinic|marketplace|place_of_worship|bank)$`"]($bb);node[shop~`"^(mall|supermarket|department_store)$`"]($bb);node[tourism~`"^(attraction|museum|hotel)$`"]($bb);node[office]($bb);way[amenity~`"^(school|university|college|hospital|marketplace)$`"]($bb);way[shop~`"^(mall|department_store)$`"]($bb);way[aeroway=aerodrome]($bb););out center qt;" }
    'major'  { "[out:json][timeout:240];(way[highway~`"^($HW_MAJOR)$`"]($bb); - way[highway~`"^($HW_MAJOR)$`"]($old);)->.w;.w out body;node(w.w);out skel qt;" }
    'minor'  { "[out:json][timeout:240];(way[highway~`"^(residential|living_street)$`"]($bb); - way[highway~`"^(residential|living_street)$`"]($old);)->.w;.w out body;node(w.w);out skel qt;" }
    'bld'    { "[out:csv(::id,::lat,::lon,building,amenity,shop,`"building:levels`";false;`"|`")][timeout:240];(way[building]($bb); - way[building]($old););out center qt;" }
  }
}
$whole = @($dS, $dW, $dN, $dE)
$all = @(
  @{ name = 'diy_rail.json'; kind = 'rail'; b = $whole }, @{ name = 'diy_water.json'; kind = 'water'; b = $whole },
  @{ name = 'diy_places.csv'; kind = 'places'; b = $whole }, @{ name = 'diy_pois.csv'; kind = 'pois'; b = $whole }
)
foreach ($t in (Grid 3)) { $all += @{ name = "diy_roads_major_$($t[0]).json"; kind = 'major'; b = $t[1] } }
foreach ($t in (Grid 6)) {
  $all += @{ name = "diy_roads_minor_$($t[0]).json"; kind = 'minor'; b = $t[1] }
  $all += @{ name = "diy_buildings_$($t[0]).csv"; kind = 'bld'; b = $t[1] }
}
# this worker's share
$queue = New-Object System.Collections.Generic.List[object]
for ($k = 0; $k -lt $all.Count; $k++) { if ($k % $Workers -eq $Worker) { $queue.Add($all[$k]) } }

function Done($name) {
  $f = Join-Path $root "raw\$name"
  if (Test-Path $f) { return $true }
  # a tile that was split is done when all its quarters are
  $base = [IO.Path]::GetFileNameWithoutExtension($name); $ext = [IO.Path]::GetExtension($name)
  $parts = 'a', 'b', 'c', 'd' | ForEach-Object { Join-Path $root "raw\$base$_$ext" }
  return (@($parts | Where-Object { Test-Path $_ }).Count -eq 4)
}

$fails = @{}
$tries = 0
while ($queue.Count -gt 0 -and $tries -lt 600) {
  $job = $queue[0]; $queue.RemoveAt(0)
  if (Done $job.name) { continue }
  $out = Join-Path $root "raw\$($job.name)"
  $fc = [int]$fails[$job.name]
  # overpass-api.de is the most reliable and allows 2 slots per client: workers 0 and 1 start there, worker 2 on the others
  $start = if ($Mirror -ge 0) { $Mirror } else { @(0, 0, 1)[$Worker % 3] }
  $url = if ($Mirror -ge 0) { $mirrors[$Mirror] } else { $mirrors[($start + [Math]::Floor($fc / 2)) % $mirrors.Count] }  # -Mirror pins one server
  $tries++
  try {
    $sw = [Diagnostics.Stopwatch]::StartNew()
    Invoke-WebRequest -Uri $url -Method Post -Body @{ data = (Query $job.kind $job.b) } -UserAgent 'rel-transum-game/0.1' -OutFile "$out.part" -UseBasicParsing -TimeoutSec 240
    $fs = [IO.File]::OpenRead("$out.part"); $nb = [Math]::Min(400, $fs.Length); [void]$fs.Seek(-$nb, 'End')
    $buf = New-Object byte[] $nb; [void]$fs.Read($buf, 0, $nb); $len = $fs.Length; $fs.Close()
    $tail = [Text.Encoding]::UTF8.GetString($buf)
    if ($job.name -like '*.json' -and $tail -notmatch '\]\s*\}\s*$') { throw 'truncated JSON' }
    if ($tail -match 'runtime error|"remark"') { throw 'server remark/runtime error' }
    Move-Item -Force "$out.part" $out
    Write-Output ("OK {0}: {1:N0} bytes, {2:N0}s ({3} queued)" -f $job.name, $len, $sw.Elapsed.TotalSeconds, $queue.Count)
  } catch {
    Remove-Item "$out.part" -ErrorAction SilentlyContinue
    $fails[$job.name] = $fc + 1
    $msg = ($_.Exception.Message -split "`n")[0]
    if ($fc + 1 -ge 4 -and $job.kind -in 'minor', 'bld', 'major') {
      # too heavy: split into quarters
      $b = $job.b; $ms = ($b[0] + $b[2]) / 2; $mw = ($b[1] + $b[3]) / 2
      $base = [IO.Path]::GetFileNameWithoutExtension($job.name); $ext = [IO.Path]::GetExtension($job.name)
      $quads = @(@($b[0], $b[1], $ms, $mw), @($b[0], $mw, $ms, $b[3]), @($ms, $b[1], $b[2], $mw), @($ms, $mw, $b[2], $b[3]))
      $q = 0
      foreach ($s in 'a', 'b', 'c', 'd') { $queue.Add(@{ name = "$base$s$ext"; kind = $job.kind; b = $quads[$q] }); $q++ }
      Write-Output "SPLIT $($job.name) after: $msg"
    } else {
      Write-Output ("retry {0} ({1}): {2}" -f $job.name, $url, $msg)
      $queue.Add($job)
      Start-Sleep -Seconds 8
    }
  }
}
if ($queue.Count) { Write-Output "WORKER $Worker GAVE UP with $($queue.Count) queued" } else { Write-Output "WORKER $Worker ALL DONE" }
