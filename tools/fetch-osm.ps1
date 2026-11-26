# Fetches raw OpenStreetMap data for the city bbox into raw/. Run once; then run build-data.ps1.
# Heavy layers (roads, buildings) are split into a 3x3 grid of tiles so each Overpass query stays small.
# Re-running skips files already downloaded.  Usage: powershell -ExecutionPolicy Bypass -File tools\fetch-osm.ps1 [-Force]
param([switch]$Force)
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$root = Split-Path $PSScriptRoot -Parent
$bS = -7.86; $bW = 110.31; $bN = -7.72; $bE = 110.45   # Yogyakarta + ring road
$bbox = "$bS,$bW,$bN,$bE"
$mirrors = @(
  'https://overpass.private.coffee/api/interpreter',
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter'
)
$inv = [Globalization.CultureInfo]::InvariantCulture
function Tiles([int]$k) {
  $out = @()
  for ($j = 0; $j -lt $k; $j++) { for ($i = 0; $i -lt $k; $i++) {
    $ts = $bS + ($bN - $bS) * $j / $k; $tn = $bS + ($bN - $bS) * ($j + 1) / $k
    $tw = $bW + ($bE - $bW) * $i / $k; $te = $bW + ($bE - $bW) * ($i + 1) / $k
    $out += , @("$j$i", ('{0},{1},{2},{3}' -f $ts.ToString($inv), $tw.ToString($inv), $tn.ToString($inv), $te.ToString($inv)))
  } }
  return $out
}
$jobs = [ordered]@{
  'rail.json'   = "[out:json][timeout:120];(way[railway~`"^(rail|light_rail|subway|narrow_gauge|construction|disused|abandoned)$`"]($bbox);node[railway~`"^(station|halt)$`"]($bbox););out body;>;out skel qt;"
  'water.json'  = "[out:json][timeout:120];(way[waterway~`"^(river|canal)$`"]($bbox););out geom qt;"
  'places.csv'  = "[out:csv(::lat,::lon,place,name;false;`"|`")][timeout:60];(node[place~`"^(city|town|suburb|village|quarter|neighbourhood)$`"]($bbox););out qt;"
  'pois.csv'    = "[out:csv(::lat,::lon,amenity,shop,tourism,office,name;false;`"|`")][timeout:120];(node[amenity~`"^(school|university|college|hospital|clinic|marketplace|place_of_worship|bank)$`"]($bbox);node[shop~`"^(mall|supermarket|department_store)$`"]($bbox);node[tourism~`"^(attraction|museum|hotel)$`"]($bbox);node[office]($bbox);way[amenity~`"^(school|university|college|hospital|marketplace)$`"]($bbox);way[shop~`"^(mall|department_store)$`"]($bbox););out center qt;"
}
foreach ($t in (Tiles 2)) {
  $jobs["roads_major_$($t[0]).json"] = "[out:json][timeout:180];(way[highway~`"^(motorway|trunk|primary|secondary|tertiary|unclassified|motorway_link|trunk_link|primary_link|secondary_link|tertiary_link)$`"]($($t[1])););out body;>;out skel qt;"
}
foreach ($t in (Tiles 3)) {
  $jobs["roads_minor_$($t[0]).json"] = "[out:json][timeout:180];(way[highway~`"^(residential|living_street)$`"]($($t[1])););out body;>;out skel qt;"
  $jobs["buildings_$($t[0]).csv"] = "[out:csv(::id,::lat,::lon,building,amenity,shop,`"building:levels`";false;`"|`")][timeout:180];(way[building]($($t[1])););out center qt;"
}

$pending = @($jobs.Keys | Where-Object { $Force -or -not (Test-Path (Join-Path $root "raw\$_")) -or (Get-Item (Join-Path $root "raw\$_")).Length -lt 100 })
Write-Output "pending: $($pending.Count) of $($jobs.Count)"
$try = 0
while ($pending.Count -and $try -lt 120) {
  $name = $pending[0]
  if ((Test-Path (Join-Path $root "raw\$name")) -and -not $Force) { $pending = @($pending | Select-Object -Skip 1); continue }
  $out = Join-Path $root "raw\$name"
  $url = $mirrors[$try % $mirrors.Count]
  $try++
  try {
    $sw = [Diagnostics.Stopwatch]::StartNew()
    Invoke-WebRequest -Uri $url -Method Post -Body @{ data = $jobs[$name] } -UserAgent 'rel-transum-game/0.1' -OutFile "$out.part" -UseBasicParsing -TimeoutSec 300
    $fs = [IO.File]::OpenRead("$out.part"); $nb = [Math]::Min(400, $fs.Length); [void]$fs.Seek(-$nb, 'End')
    $buf = New-Object byte[] $nb; [void]$fs.Read($buf, 0, $nb); $len = $fs.Length; $fs.Close()
    $tail = [Text.Encoding]::UTF8.GetString($buf)
    if ($name -like '*.json' -and $tail -notmatch '\]\s*\}\s*$') { throw 'truncated JSON' }
    if ($tail -match 'runtime error|"remark"') { throw 'server remark/runtime error' }
    Move-Item -Force "$out.part" $out
    Write-Output ("OK {0}: {1:N0} bytes from {2} in {3:N0}s ({4} left)" -f $name, $len, $url, $sw.Elapsed.TotalSeconds, ($pending.Count - 1))
    $pending = @($pending | Select-Object -Skip 1)
  } catch {
    Write-Output ("retry {0}: {1}: {2}" -f $name, $url, ($_.Exception.Message -split "`n")[0])
    Remove-Item "$out.part" -ErrorAction SilentlyContinue
    # move the failed job to the back so one stubborn tile doesn't block the rest
    $pending = @($pending | Select-Object -Skip 1) + $name
    Start-Sleep -Seconds 5
  }
}
if ($pending.Count) { Write-Output "GAVE UP on: $($pending -join ', ')" } else { Write-Output 'ALL DONE' }
