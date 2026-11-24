# Read-only test proxy for browser checks of the V3 web build against the lab OpsX through the owner's tunnel.
#   http://localhost:5190/        -> files from web/dist (SPA: unknown paths get index.html)
#   http://localhost:5190/api/... -> http://127.0.0.1:15180/api/...  GET and HEAD only; every other method gets 405,
#                                    so nothing on the server can change from these tests.
param(
  [string]$Dist = '\\wsl.localhost\ubuntu\home\stone\OpsX-Next\web\dist',
  [string]$Api = 'http://127.0.0.1:15180',
  [int]$Port = 5190
)
Add-Type -AssemblyName System.Net.Http
$handler = New-Object System.Net.Http.HttpClientHandler
$handler.UseCookies = $false
$handler.AllowAutoRedirect = $false
$client = New-Object System.Net.Http.HttpClient($handler)
$listener = New-Object System.Net.HttpListener
$listener.Prefixes.Add("http://localhost:$Port/")
$listener.Start()
Write-Output "read-only proxy on http://localhost:$Port (api: $Api, dist: $Dist)"
$types = @{ '.html'='text/html; charset=utf-8'; '.js'='text/javascript'; '.css'='text/css'; '.svg'='image/svg+xml'; '.json'='application/json'; '.png'='image/png'; '.ico'='image/x-icon'; '.woff2'='font/woff2' }
$skip = @('Host','Connection','Content-Length','Accept-Encoding','Transfer-Encoding','Keep-Alive','Upgrade')
while ($listener.IsListening) {
  $ctx = $listener.GetContext()
  $req = $ctx.Request; $res = $ctx.Response
  try {
    $path = $req.Url.AbsolutePath
    if ($path.StartsWith('/api/')) {
      if ($req.HttpMethod -ne 'GET' -and $req.HttpMethod -ne 'HEAD') {
        $res.StatusCode = 405
        $body = [Text.Encoding]::UTF8.GetBytes('{"message":"Blocked: the read-only test proxy passes GET only"}')
        $res.ContentType = 'application/json'
        $res.OutputStream.Write($body, 0, $body.Length)
        Write-Output "BLOCKED $($req.HttpMethod) $path"
      } else {
        $msg = New-Object System.Net.Http.HttpRequestMessage([System.Net.Http.HttpMethod]::new($req.HttpMethod), "$Api$($req.Url.PathAndQuery)")
        foreach ($k in $req.Headers.AllKeys) { if ($skip -notcontains $k) { [void]$msg.Headers.TryAddWithoutValidation($k, $req.Headers[$k]) } }
        $r = $client.SendAsync($msg).GetAwaiter().GetResult()
        $res.StatusCode = [int]$r.StatusCode
        foreach ($h in $r.Headers) { if ($skip -notcontains $h.Key) { foreach ($v in $h.Value) { $res.Headers.Add($h.Key, $v) } } }
        foreach ($h in $r.Content.Headers) { if ($h.Key -eq 'Content-Type') { $res.ContentType = ($h.Value -join ', ') } }
        $bytes = $r.Content.ReadAsByteArrayAsync().GetAwaiter().GetResult()
        if ($bytes.Length) { $res.OutputStream.Write($bytes, 0, $bytes.Length) }
      }
    } else {
      $file = Join-Path $Dist ($path.TrimStart('/') -replace '/', '\')
      if ($path -eq '/' -or -not (Test-Path -LiteralPath $file -PathType Leaf)) { $file = Join-Path $Dist 'index.html' }
      # Same Content-Security-Policy as production (web/security-headers.conf), so CSP problems show in tests.
      $res.Headers.Add('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'")
      $ext = [IO.Path]::GetExtension($file)
      $res.ContentType = $(if ($types.ContainsKey($ext)) { $types[$ext] } else { 'application/octet-stream' })
      $bytes = [IO.File]::ReadAllBytes($file)
      $res.OutputStream.Write($bytes, 0, $bytes.Length)
    }
  } catch {
    $res.StatusCode = 502
    Write-Output "ERROR $($req.HttpMethod) $($req.Url.PathAndQuery): $($_.Exception.Message)"
  } finally {
    $res.Close()
  }
}
