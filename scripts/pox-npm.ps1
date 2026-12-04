$ErrorActionPreference = "Stop"

$projectRoot = Split-Path -Parent $PSScriptRoot
$expectedNodeVersion = (Get-Content -Raw -LiteralPath (Join-Path $projectRoot ".node-version")).Trim()
$packageManifest = Get-Content -Raw -LiteralPath (Join-Path $projectRoot "package.json") | ConvertFrom-Json
$expectedNpmVersion = $packageManifest.engines.npm
$nodeExecutable = (Get-Command node.exe -ErrorAction Stop).Source
$npmExecutable = (Get-Command npm.cmd -ErrorAction Stop).Source
$actualNodeVersion = (& $nodeExecutable --version).Trim().TrimStart("v")
$actualNpmVersion = (& $npmExecutable --version).Trim()

if ($actualNodeVersion -ne $expectedNodeVersion) {
  throw "Project requires Node.js $expectedNodeVersion, but PATH resolves Node.js $actualNodeVersion."
}

if ($actualNpmVersion -ne $expectedNpmVersion) {
  throw "Project requires npm $expectedNpmVersion, but PATH resolves npm $actualNpmVersion."
}

& $npmExecutable @args
exit $LASTEXITCODE
