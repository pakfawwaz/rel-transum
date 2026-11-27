# Static server for local play: powershell -ExecutionPolicy Bypass -File serve.ps1  (then open http://localhost:8791)
# Dev extras for tools/build.html: GET /__ls?dir=raw lists files; PUT /data/<name> saves a built data file.
param([int]$Port = $(if ($env:PORT) { [int]$env:PORT } else { 8791 }))
$root = $PSScriptRoot
$listener = New-Object System.Net.HttpListener
$listener.Prefixes.Add("http://localhost:$Port/")
$listener.Start()
Write-Output "Rel Transum running at http://localhost:$Port/"
$types = @{ '.html' = 'text/html; charset=utf-8'; '.js' = 'application/javascript; charset=utf-8'; '.css' = 'text/css; charset=utf-8'; '.json' = 'application/json'; '.csv' = 'text/plain; charset=utf-8'; '.bin' = 'application/octet-stream' }
while ($listener.IsListening) {
  $ctx = $listener.GetContext()
  $req = $ctx.Request; $res = $ctx.Response
  try {
    $path = [Uri]::UnescapeDataString($req.Url.AbsolutePath.TrimStart('/'))
    if ($path -eq '__ls') {
      $dir = Join-Path $root ($req.QueryString['dir'] -replace '[^a-zA-Z0-9_-]', '')
      $names = @(Get-ChildItem $dir -File | Where-Object { $_.Extension -ne '.part' } | ForEach-Object { $_.Name })
      $bytes = [Text.Encoding]::UTF8.GetBytes((ConvertTo-Json -InputObject $names -Compress))
      $res.ContentType = 'application/json'
      $res.OutputStream.Write($bytes, 0, $bytes.Length)
    } elseif ($req.HttpMethod -eq 'PUT' -and $path -match '^data/[a-zA-Z0-9_.-]+$') {
      $file = Join-Path $root $path
      $fs = [IO.File]::Create($file); $req.InputStream.CopyTo($fs); $fs.Close()
      Write-Output "saved $path ($((Get-Item $file).Length) bytes)"
      $res.StatusCode = 204
    } else {
      if ($path -eq '') { $path = 'index.html' }
      $file = [IO.Path]::GetFullPath((Join-Path $root $path))
      if ($file.StartsWith($root) -and (Test-Path $file -PathType Leaf)) {
        $ext = [IO.Path]::GetExtension($file)
        $res.ContentType = if ($types[$ext]) { $types[$ext] } else { 'application/octet-stream' }
        $res.Headers.Add('Cache-Control', 'no-cache')
        $fs = [IO.File]::OpenRead($file); $res.ContentLength64 = $fs.Length; $fs.CopyTo($res.OutputStream); $fs.Close()
      } else { $res.StatusCode = 404 }
    }
  } catch { try { $res.StatusCode = 500 } catch {} }
  try { $res.Close() } catch {}
}
