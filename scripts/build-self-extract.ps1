param(
  [Parameter(Mandatory = $true)]
  [string]$InputPath,
  [Parameter(Mandatory = $true)]
  [string]$OutputPath,
  [string]$AppName = "Standalone app",
  [string]$AppNameJa = "Standalone app",
  [string]$InflaterBase64 = ""
)

$ErrorActionPreference = "Stop"
Set-StrictMode -Version Latest

if (-not (Test-Path $InputPath)) { throw "Input HTML was not found: $InputPath" }
if (-not [System.IO.Path]::IsPathRooted($InputPath)) { $InputPath = [System.IO.Path]::GetFullPath($InputPath) }
if (-not [System.IO.Path]::IsPathRooted($OutputPath)) { $OutputPath = [System.IO.Path]::GetFullPath($OutputPath) }

$inputBytes = [System.IO.File]::ReadAllBytes($InputPath)
if ($inputBytes.Length -eq 0) { throw "Input HTML is empty: $InputPath" }
$inputHtml = [System.Text.Encoding]::UTF8.GetString($inputBytes)

function Get-Sha256Hex([byte[]]$Bytes) {
  $algorithm = [System.Security.Cryptography.SHA256]::Create()
  try {
    return (($algorithm.ComputeHash($Bytes) | ForEach-Object { $_.ToString("x2") }) -join "")
  } finally {
    $algorithm.Dispose()
  }
}

function ConvertTo-AsciiHtmlFragment([string]$Value) {
  $builder = New-Object System.Text.StringBuilder
  for ($index = 0; $index -lt $Value.Length; $index += 1) {
    $character = $Value[$index]
    $codePoint = [int][char]$character
    if ([char]::IsHighSurrogate($character) -and ($index + 1) -lt $Value.Length -and [char]::IsLowSurrogate($Value[$index + 1])) {
      $codePoint = [char]::ConvertToUtf32($character, $Value[$index + 1])
      $index += 1
    }

    if ($codePoint -le 0x7f) {
      [void]$builder.Append([char]$codePoint)
    } else {
      [void]$builder.Append(("&#x{0:X};" -f $codePoint))
    }
  }
  return $builder.ToString()
}

function ConvertTo-AsciiHtmlText([string]$Value) {
  return ConvertTo-AsciiHtmlFragment ([System.Net.WebUtility]::HtmlEncode($Value))
}

function Get-EmbeddedFaviconTag([string]$Html) {
  $linkMatches = [regex]::Matches(
    $Html,
    '<link\b[^>]*>',
    [System.Text.RegularExpressions.RegexOptions]::IgnoreCase
  )

  foreach ($linkMatch in $linkMatches) {
    $tag = $linkMatch.Value
    $relMatch = [regex]::Match(
      $tag,
      '\brel\s*=\s*(["''])(?<rel>.*?)\1',
      [System.Text.RegularExpressions.RegexOptions]::IgnoreCase
    )
    if (-not $relMatch.Success) { continue }

    $relTokens = @($relMatch.Groups["rel"].Value -split '\s+' | Where-Object { -not [string]::IsNullOrWhiteSpace($_) })
    $hasIconRel = $false
    foreach ($token in $relTokens) {
      if ($token.Equals("icon", [StringComparison]::OrdinalIgnoreCase)) {
        $hasIconRel = $true
        break
      }
    }
    if (-not $hasIconRel) { continue }

    $hrefMatch = [regex]::Match(
      $tag,
      '\bhref\s*=\s*(["''])(?<href>.*?)\1',
      [System.Text.RegularExpressions.RegexOptions]::IgnoreCase
    )
    if (-not $hrefMatch.Success) { continue }

    $href = [System.Net.WebUtility]::HtmlDecode($hrefMatch.Groups["href"].Value)
    if (-not $href.StartsWith("data:", [StringComparison]::OrdinalIgnoreCase)) {
      throw "The source favicon must be embedded as a data: URL for a standalone build."
    }

    return ConvertTo-AsciiHtmlFragment $tag
  }

  throw 'The source HTML must contain an embedded <link rel="icon" href="data:..."> favicon.'
}

$compressedBuffer = New-Object System.IO.MemoryStream
try {
  $gzip = New-Object System.IO.Compression.GZipStream -ArgumentList @(
    $compressedBuffer,
    [System.IO.Compression.CompressionMode]::Compress,
    $true
  )
  try {
    $gzip.Write($inputBytes, 0, $inputBytes.Length)
  } finally {
    $gzip.Dispose()
  }
  $compressedBytes = $compressedBuffer.ToArray()
} finally {
  $compressedBuffer.Dispose()
}

$sourceSha256 = Get-Sha256Hex $inputBytes
$gzipSha256 = Get-Sha256Hex $compressedBytes
$payloadBase64 = [Convert]::ToBase64String($compressedBytes)
$encodedAppNameJa = ConvertTo-AsciiHtmlText $AppNameJa
if ($AppNameJa -ne $AppName) { $encodedAppNameJa += " / " + (ConvertTo-AsciiHtmlText $AppName) }
$faviconTag = Get-EmbeddedFaviconTag $inputHtml
$sourceBytes = $inputBytes.Length
$gzipBytes = $compressedBytes.Length

# The same early guard handles stalled and interrupted transfers in both
# variants. HTML character references do not work inside a script element.
$sourceRoot = Join-Path (Split-Path -Parent $PSScriptRoot) "src"
$startupCss = [IO.File]::ReadAllText((Join-Path $sourceRoot "startup.css"), [Text.Encoding]::UTF8)
$startupHtml = [IO.File]::ReadAllText((Join-Path $sourceRoot "startup.html"), [Text.Encoding]::UTF8)
$scriptOffset = $startupHtml.IndexOf('<script data-startup>', [StringComparison]::Ordinal)
if ($scriptOffset -lt 0) { throw "Missing early startup script" }
$startup = ConvertTo-AsciiHtmlFragment $startupHtml.Substring(0, $scriptOffset)
$startup += [regex]::Replace($startupHtml.Substring($scriptOffset), '[^\x00-\x7f]', {
  param($m)
  return '\u{0:x4}' -f [int][char]$m.Value
})
$wrapper = @"
<!doctype html>
<html lang="ja">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
  <meta http-equiv="Content-Security-Policy" content="default-src 'self' data: blob:; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data: blob:; media-src 'self' data: blob:; worker-src 'self' blob:; connect-src 'none'; object-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'">
  <meta name="robots" content="noindex,nofollow">
  <meta name="generator" content="single-html-app-template self-extract builder">
  <meta name="self-extract-source-sha256" content="$sourceSha256">
  <meta name="self-extract-gzip-sha256" content="$gzipSha256">
  <meta name="self-extract-source-bytes" content="$sourceBytes">
  <meta name="self-extract-gzip-bytes" content="$gzipBytes">
  <meta name="theme-color" content="#f5f5f2">
  <title>$encodedAppNameJa</title>
  $faviconTag
  <style>
    :root { color-scheme:light;--text:#20211f;--accent:#16624f;--muted:#666963;--danger:#b3261e;
      background:#f5f5f2;color:var(--text);font-family:system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif; }
    * { box-sizing:border-box; }
    body { margin:0;min-height:100vh;min-height:100dvh;display:grid;place-items:center; }
    main { width:min(390px,100% - 32px);padding:23px;border-radius:14px;border:1px solid #dadbd6;background:white; }
    .brand { display:flex;align-items:center;gap:10px; }
    img { border-radius:10px; }
    h1 { font-size:17px;margin:0; }
    $startupCss
    #startup { margin-bottom:0; }
  </style>
</head>
<body data-starting="packed">
  <main>
    <div class="brand"><img id="packedIcon" width="34" height="34" alt=""><h1 id="brandName">$encodedAppNameJa</h1></div>
    $startup
  </main>
  <div id="self-extract-payload" hidden>$payloadBase64</div>
  <script>
  (() => {
    "use strict";

    document.dispatchEvent(new Event("spotlight:unpack"));

    const decodeBase64 = (base64) => {
      if (typeof Uint8Array.fromBase64 === "function") {
        return new Blob([Uint8Array.fromBase64(base64)], { type: "application/gzip" });
      }
      const clean = base64;
      const byteChunks = [];
      const base64ChunkSize = 32768;
      for (let offset = 0; offset < clean.length; offset += base64ChunkSize) {
        const binary = atob(clean.slice(offset, offset + base64ChunkSize));
        const bytes = new Uint8Array(binary.length);
        for (let index = 0; index < binary.length; index += 1) {
          bytes[index] = binary.charCodeAt(index);
        }
        byteChunks.push(bytes);
      }
      return new Blob(byteChunks, { type: "application/gzip" });
    };

    // The readable app carries the same module. The small independent
    // bootstrap copy is needed before that HTML can be opened.
    const expand = async (blob) => {
      if (typeof DecompressionStream === "function") {
        try {
          const stream = blob.stream().pipeThrough(new DecompressionStream("gzip"));
          return await new Response(stream).text();
        } catch { /* Use the embedded inflater if this stream rejects gzip. */ }
      }
      const source = decodeBase64("$InflaterBase64");
      const url = URL.createObjectURL(new Blob([source], { type: "text/javascript" }));
      try {
        const { gunzipSync } = await import(url);
        return new TextDecoder().decode(gunzipSync(new Uint8Array(await blob.arrayBuffer())));
      } finally { URL.revokeObjectURL(url); }
    };

    const unpack = async () => {
      const node = document.getElementById("self-extract-payload");
      const payload = node.textContent;
      node.remove();
      if (payload.length !== 4 * Math.ceil($gzipBytes / 3)) throw new Error("Incomplete HTML");
      const html = await expand(decodeBase64(payload));

      if (!/^\s*<!doctype html>/i.test(html)) {
        throw new Error("The restored payload is not an HTML document.");
      }

      document.open("text/html", "replace");
      document.write(html);
      document.close();
    };

    unpack().catch(() => document.dispatchEvent(new Event("spotlight:unpack-failed")));
  })();
  </script>
</body>
</html>
"@

$wrapperBytes = [System.Text.Encoding]::UTF8.GetBytes($wrapper)
if ($wrapper -match '[^\x00-\x7f]') {
  throw "The generated self-extracting wrapper must remain ASCII-only."
}

$outputDirectory = Split-Path -Parent $OutputPath
New-Item -ItemType Directory -Force -Path $outputDirectory | Out-Null
[System.IO.File]::WriteAllBytes($OutputPath, $wrapperBytes)

$manifestPath = Join-Path $outputDirectory "self-extract-manifest.json"
$manifest = [ordered]@{
  schemaVersion = 1
  generatedAtUtc = [DateTime]::UtcNow.ToString("o")
  source = [ordered]@{
    path = [System.IO.Path]::GetFileName($InputPath)
    bytes = $sourceBytes
    sha256 = $sourceSha256
  }
  compressedPayload = [ordered]@{
    format = "gzip"
    bytes = $gzipBytes
    sha256 = $gzipSha256
    encoding = "base64"
  }
  output = [ordered]@{
    path = [System.IO.Path]::GetFileName($OutputPath)
    bytes = (Get-Item $OutputPath).Length
    sha256 = (Get-Sha256Hex $wrapperBytes)
    loaderEncoding = "ascii"
    faviconInherited = $true
  }
  runtime = [ordered]@{
    decompressor = "DecompressionStream"
    fallbackDecompressor = "fflate"
    networkRequired = $false
  }
}
[System.IO.File]::WriteAllText($manifestPath, ($manifest | ConvertTo-Json -Depth 10), (New-Object System.Text.UTF8Encoding($false)))

& (Join-Path $PSScriptRoot "verify-self-extract.ps1") -Path $OutputPath -ExpectedSourcePath $InputPath

$ratio = if ($sourceBytes -eq 0) { 0 } else { [Math]::Round(((Get-Item $OutputPath).Length / $sourceBytes) * 100, 1) }
Write-Host "[OK] Self-extracting HTML: $OutputPath" -ForegroundColor Green
Write-Host "[OK] Wrapper size is $ratio% of the original HTML size."
