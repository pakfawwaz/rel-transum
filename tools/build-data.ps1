# Converts raw/ OpenStreetMap downloads into the compact data/yogyakarta.json the game loads.
# Usage: powershell -ExecutionPolicy Bypass -File tools\build-data.ps1
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
Add-Type -AssemblyName System.Web.Extensions
$ser = New-Object System.Web.Script.Serialization.JavaScriptSerializer
$ser.MaxJsonLength = [int]::MaxValue
$ser.RecursionLimit = 1000
$inv = [Globalization.CultureInfo]::InvariantCulture

# bbox S,W,N,E -> local metres, x east, y south (screen-like), origin at NW corner
$bS = -7.86; $bW = 110.31; $bN = -7.72; $bE = 110.45
$latMid = ($bS + $bN) / 2
$kx = 111320 * [Math]::Cos($latMid * [Math]::PI / 180)
$ky = 110574
function PX([double]$lon) { [int][Math]::Round(($lon - $bW) * $kx) }
function PY([double]$lat) { [int][Math]::Round(($bN - $lat) * $ky) }

$names = New-Object System.Collections.Generic.List[string]
$nameIdx = @{}
function NameId([string]$nm0) {
  if (-not $nm0) { return -1 }
  if (-not $nameIdx.ContainsKey($nm0)) { $nameIdx[$nm0] = $names.Count; $names.Add($nm0) }
  return $nameIdx[$nm0]
}

# shared node pool for roads + rail
$nodeIdx = @{}            # osm id -> pool index
$nodeXY = New-Object System.Collections.Generic.List[int]
$rawNodes = @{}           # osm id -> [lon, lat]
function Pool($id) {
  if ($nodeIdx.ContainsKey($id)) { return $nodeIdx[$id] }
  $c = $rawNodes[$id]; if (-not $c) { return -1 }
  $i = $nodeXY.Count / 2
  $nodeXY.Add((PX $c[0])); $nodeXY.Add((PY $c[1]))
  $nodeIdx[$id] = $i
  return $i
}
function ReadOsm($file) {
  $j = $ser.DeserializeObject([IO.File]::ReadAllText($file))
  foreach ($el in $j['elements']) {
    if ($el['type'] -eq 'node' -and $null -ne $el['lat']) { $rawNodes[[long]$el['id']] = @([double]$el['lon'], [double]$el['lat']) }
  }
  return $j['elements']
}

# ---- roads ----
$roadCls = @{ motorway = 0; trunk = 0; motorway_link = 0; trunk_link = 0; primary = 1; primary_link = 1; secondary = 2; secondary_link = 2; tertiary = 3; tertiary_link = 3; unclassified = 4; residential = 5; living_street = 5 }
$roads = New-Object System.Collections.Generic.List[object]
$roadEls = New-Object System.Collections.Generic.List[object]
foreach ($f in (Get-ChildItem "$root\raw" -Filter 'roads_*.json')) { foreach ($el in (ReadOsm $f.FullName)) { $roadEls.Add($el) } }
$seenWay = @{}
foreach ($el in $roadEls) {
  if ($el['type'] -ne 'way') { continue }
  if ($seenWay.ContainsKey([long]$el['id'])) { continue }
  $seenWay[[long]$el['id']] = 1
  $t = $el['tags']; $cls = $roadCls[$t['highway']]; if ($null -eq $cls) { continue }
  $ow = 0
  if ($t['oneway'] -eq 'yes' -or $t['oneway'] -eq '1' -or $t['junction'] -eq 'roundabout') { $ow = 1 } elseif ($t['oneway'] -eq '-1') { $ow = -1 }
  $r = New-Object System.Collections.Generic.List[int]
  $r.Add($cls); $r.Add((NameId $t['name'])); $r.Add($ow)
  foreach ($nd in $el['nodes']) { $p = Pool ([long]$nd); if ($p -ge 0) { $r.Add($p) } }
  if ($r.Count -ge 5) { $roads.Add($r.ToArray()) }
}
Write-Output "roads: $($roads.Count) ways"

# ---- rail ----
$railSt = @{ rail = 0; light_rail = 0; subway = 0; narrow_gauge = 0; construction = 1; disused = 2; abandoned = 2 }
$rail = New-Object System.Collections.Generic.List[object]
$stations = New-Object System.Collections.Generic.List[object]
$seenSt = @{}
foreach ($el in (ReadOsm "$root\raw\rail.json")) {
  $t = $el['tags']; if (-not $t) { continue }
  if ($el['type'] -eq 'way') {
    $st = $railSt[$t['railway']]; if ($null -eq $st) { continue }
    if ($t['service'] -in 'yard', 'siding', 'spur', 'crossover' -and $st -eq 0) { $st = 3 }
    $r = New-Object System.Collections.Generic.List[int]
    $r.Add($st); $r.Add((NameId $t['name']))
    foreach ($nd in $el['nodes']) { $p = Pool ([long]$nd); if ($p -ge 0) { $r.Add($p) } }
    if ($r.Count -ge 4) { $rail.Add($r.ToArray()) }
  } elseif ($el['type'] -eq 'node' -and ($t['railway'] -in 'station', 'halt' -or $t['public_transport'] -eq 'station')) {
    if ($t['station'] -eq 'subway' -or $t['train'] -eq 'no' -and $t['railway'] -ne 'station') { continue }
    $nm = if ($t['name']) { $t['name'] } else { $t['name:id'] }
    if (-not $nm -or $seenSt[$nm]) { continue }
    $seenSt[$nm] = 1
    $stations.Add(@((PX $el['lon']), (PY $el['lat']), (NameId $nm), $(if ($t['railway'] -eq 'halt') { 1 } else { 0 })))
  }
}
Write-Output "rail: $($rail.Count) ways, $($stations.Count) stations"

# ---- water (polylines, already have geometry) ----
$water = New-Object System.Collections.Generic.List[object]
$wj = if (Test-Path "$root\raw\water.json") { $ser.DeserializeObject([IO.File]::ReadAllText("$root\raw\water.json")) } else { @{ elements = @() } }
foreach ($el in $wj['elements']) {
  if ($el['type'] -ne 'way' -or -not $el['geometry']) { continue }
  $r = New-Object System.Collections.Generic.List[int]
  $r.Add($(if ($el['tags']['waterway'] -eq 'river') { 0 } else { 1 })); $r.Add((NameId $el['tags']['name']))
  $lx = -99999; $ly = -99999
  foreach ($g in $el['geometry']) {
    $x = PX $g['lon']; $y = PY $g['lat']
    if ([Math]::Abs($x - $lx) + [Math]::Abs($y - $ly) -lt 12) { continue }
    $r.Add($x); $r.Add($y); $lx = $x; $ly = $y
  }
  if ($r.Count -ge 6) { $water.Add($r.ToArray()) }
}
Write-Output "water: $($water.Count) ways"

# ---- buildings: x,y,kind  (0 rumah, 1 toko/komersial, 2 kantor/industri, 3 publik, 4 ibadah) ----
$bld = New-Object System.Text.StringBuilder
$count = 0
$kindOf = @{
  house = 0; residential = 0; detached = 0; apartments = 0; terrace = 0; semidetached_house = 0; dormitory = 0; hut = 0
  commercial = 1; retail = 1; shop = 1; kiosk = 1; hotel = 1; supermarket = 1
  office = 2; industrial = 2; warehouse = 2; government = 2; factory = 2
  school = 3; university = 3; college = 3; hospital = 3; public = 3; civic = 3; kindergarten = 3
  mosque = 4; church = 4; temple = 4; religious = 4
}
$seenB = New-Object 'System.Collections.Generic.HashSet[long]'
$bLines = foreach ($bf in (Get-ChildItem "$root\raw" -Filter 'buildings_*.csv')) { [IO.File]::ReadLines($bf.FullName) }
foreach ($line0 in $bLines) {
  # columns: id|lat|lon|building|amenity|shop|levels  -> drop id after de-duplicating tiles
  $f0 = $line0.Split('|'); if ($f0.Count -lt 4 -or -not $f0[1]) { continue }
  if (-not $seenB.Add([long]$f0[0])) { continue }
  $f = $f0[1..($f0.Count - 1)]
  $x = PX ([double]::Parse($f[1], $inv)); $y = PY ([double]::Parse($f[0], $inv))
  if ($x -lt 0 -or $y -lt 0) { continue }
  $k = $kindOf[$f[2]]
  if ($null -eq $k) {
    if ($f[3] -in 'place_of_worship') { $k = 4 } elseif ($f[3] -in 'school', 'hospital', 'university', 'college', 'clinic') { $k = 3 } elseif ($f[4]) { $k = 1 } elseif ($f[3]) { $k = 1 } else { $k = 0 }
  }
  $lv = 1; if ($f.Count -gt 5 -and $f[5] -match '^\d+') { $lv = [Math]::Min(9, [int]$Matches[0]) }
  if ($count -gt 0) { [void]$bld.Append(',') }
  [void]$bld.Append($x).Append(',').Append($y).Append(',').Append($k * 10 + $lv)
  $count++
}
Write-Output "buildings: $count"

# ---- POIs: x,y,kind,name (kind: 0 school,1 univ,2 hospital,3 market,4 mall,5 office,6 tourism,7 worship,8 other) ----
$pois = New-Object System.Collections.Generic.List[object]
foreach ($line in $(if (Test-Path "$root\raw\pois.csv") { [IO.File]::ReadLines("$root\raw\pois.csv") } else { @() })) {
  # columns: lat|lon|amenity|shop|tourism|office|name
  $f = $line.Split('|'); if ($f.Count -lt 7 -or -not $f[0]) { continue }
  $a = $f[2]; $s = $f[3]
  $k = 8
  if ($a -eq 'school') { $k = 0 } elseif ($a -in 'university', 'college') { $k = 1 } elseif ($a -in 'hospital', 'clinic') { $k = 2 }
  elseif ($a -eq 'marketplace') { $k = 3 } elseif ($s -in 'mall', 'department_store', 'supermarket') { $k = 4 }
  elseif ($f[5]) { $k = 5 } elseif ($f[4]) { $k = 6 } elseif ($a -eq 'place_of_worship') { $k = 7 }
  $nm = $f[6]
  if ($k -ge 7 -and -not $nm) { continue }
  $pois.Add(@((PX ([double]::Parse($f[1], $inv))), (PY ([double]::Parse($f[0], $inv))), $k, (NameId $nm)))
}
Write-Output "pois: $($pois.Count)"

# ---- place labels: x,y,rank,name ----
$places = New-Object System.Collections.Generic.List[object]
$rankOf = @{ city = 0; town = 1; suburb = 1; village = 2; quarter = 2; neighbourhood = 3 }
if (Test-Path "$root\raw\places.csv") {
  foreach ($line in [IO.File]::ReadLines("$root\raw\places.csv")) {
    $f = $line.Split('|'); if ($f.Count -lt 4 -or -not $f[3]) { continue }
    $rk = $rankOf[$f[2]]; if ($null -eq $rk) { continue }
    $places.Add(@((PX ([double]::Parse($f[1], $inv))), (PY ([double]::Parse($f[0], $inv))), $rk, (NameId $f[3])))
  }
}
Write-Output "places: $($places.Count)"

$out = [ordered]@{
  name = 'Yogyakarta'; bbox = @($bS, $bW, $bN, $bE); kx = $kx; ky = $ky
  w = (PX $bE); h = (PY $bS)
  names = $names.ToArray(); nodes = $nodeXY.ToArray()
  roads = $roads.ToArray(); rail = $rail.ToArray(); stations = $stations.ToArray()
  water = $water.ToArray(); pois = $pois.ToArray(); places = $places.ToArray()
}
$json = $ser.Serialize($out)
$json = $json.Substring(0, $json.Length - 1) + ',"bld":[' + $bld.ToString() + ']}'
[IO.File]::WriteAllText("$root\data\yogyakarta.json", $json, (New-Object Text.UTF8Encoding $false))
Write-Output ("data/yogyakarta.json: {0:N0} bytes" -f (Get-Item "$root\data\yogyakarta.json").Length)
