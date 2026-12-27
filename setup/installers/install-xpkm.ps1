<#
.SYNOPSIS
    Preview or install XPKM from a checkout or a vault (PowerShell 5.1+, Python 3.10+).
.EXAMPLE
    .\setup\installers\install-xpkm.ps1 -VaultRoot . -DryRun
.EXAMPLE
    .\setup\installers\install-xpkm.ps1 -VaultRoot ..\MyVault -InitVault
.EXAMPLE
    .\setup\installers\install-xpkm.ps1 -VaultRoot ..\MyVault -WithAgents -WithOpenSpec -DryRun
.EXAMPLE
    .\setup\installers\install-xpkm.ps1 -VaultRoot ..\MyVault -SkipUser -WithExamples -DryRun
.EXAMPLE
    .\setup\installers\install-xpkm.ps1 -VaultRoot ..\MyVault -SkipUser -WithoutExamples
.EXAMPLE
    .\setup\installers\install-xpkm.ps1 -VaultRoot ..\LegacyVault -SkipUser -OverwriteTools -DryRun
.EXAMPLE
    .\setup\installers\install-xpkm.ps1 -VaultRoot . -Interactive
.EXAMPLE
    .\setup\installers\install-xpkm.ps1 -GitHub -Components xpkm,xpkm-suite -VaultRoot ..\MyVault -DryRun
.EXAMPLE
    .\setup\installers\install-xpkm.ps1 -GitHub -Components all -VaultRoot ..\MyVault -DemoDir ..\Demo
.EXAMPLE
    .\setup\installers\install-xpkm.ps1 -VaultRoot . -NonInteractive -ModelMode local -JudgeModel none
#>
[CmdletBinding()]
param(
    [string]$VaultRoot,
    [switch]$InitVault,
    [switch]$Syncthing,
    [switch]$SkipEnvPersist,
    [switch]$InstallObsidian,
    [switch]$DryRun,
    [switch]$SkipUser,
    [switch]$SkipRules,
    [string[]]$Clients,
    [switch]$WithAgents,
    [switch]$WithOpenSpec,
    [switch]$WithExamples,
    [switch]$WithoutExamples,
    [switch]$Overwrite,
    [switch]$OverwriteTools,
    [switch]$Interactive,
    [switch]$NonInteractive,
    [ValidateSet("keep", "offline", "local", "remote", "config")]
    [string]$ModelMode,
    [string]$ModelUrl,
    [string]$EmbeddingModel,
    [int]$EmbeddingDim,
    [string]$JudgeModel,
    [switch]$GitHub,
    [string[]]$Components,
    [string]$DemoDir
)

$ErrorActionPreference = "Stop"
$Options = @("-B", (Join-Path $PSScriptRoot "install_xpkm.py"))
if ($PSBoundParameters.ContainsKey("VaultRoot")) {
    if ([string]::IsNullOrWhiteSpace($VaultRoot)) { throw "VaultRoot cannot be empty" }
    $Options += @("--vault", $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($VaultRoot))
}
if ($GitHub)          { $Options += "--github" }
if ($PSBoundParameters.ContainsKey("Components")) { $Options += "--components=$($Components -join ',')" }
if ($PSBoundParameters.ContainsKey("DemoDir")) {
    if ([string]::IsNullOrWhiteSpace($DemoDir)) { throw "DemoDir cannot be empty" }
    $Options += @("--demo-dir", $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($DemoDir))
}
if ($InitVault)       { $Options += "--init" }
if ($Syncthing)       { $Options += "--syncthing" }
if ($SkipEnvPersist)  { $Options += "--skip-persist" }
if ($InstallObsidian) { $Options += "--install-obsidian" }
if ($DryRun)          { $Options += "--dry-run" }
if ($SkipUser)        { $Options += "--skip-user" }
if ($SkipRules)       { $Options += "--skip-rules" }
if ($Clients)         { $Options += @("--clients", ($Clients -join ",")) }
if ($WithAgents)      { $Options += "--with-agents" }
if ($WithOpenSpec)    { $Options += "--with-openspec" }
if ($WithExamples)    { $Options += "--with-examples" }
if ($WithoutExamples) { $Options += "--without-examples" }
if ($Overwrite)       { $Options += "--overwrite" }
if ($OverwriteTools)  { $Options += "--overwrite-tools" }
if ($Interactive)     { $Options += "--interactive" }
if ($NonInteractive)  { $Options += "--non-interactive" }
if ($ModelMode)       { $Options += @("--model-mode", $ModelMode.ToLowerInvariant()) }
if ($PSBoundParameters.ContainsKey("ModelUrl"))       { $Options += "--model-url=$ModelUrl" }
if ($PSBoundParameters.ContainsKey("EmbeddingModel")) { $Options += "--embedding-model=$EmbeddingModel" }
if ($PSBoundParameters.ContainsKey("EmbeddingDim"))   { $Options += "--embedding-dim=$EmbeddingDim" }
if ($PSBoundParameters.ContainsKey("JudgeModel"))     { $Options += "--judge-model=$JudgeModel" }

$Interpreter = $null
foreach ($Python in (Get-Command -Name python,py,python3 -CommandType Application -ErrorAction SilentlyContinue)) {
    $Prefix = @()
    if ($Python.Name -in @("py", "py.exe")) { $Prefix = @("-3") }
    & $Python.Source @Prefix -B -c 'import sys; sys.exit(sys.version_info < (3, 10))'
    if ($LASTEXITCODE -eq 0) {
        $Interpreter = $Python.Source
        break
    }
}
if (-not $Interpreter) { throw "XPKM needs Python 3.10+ on PATH." }
& $Interpreter @Prefix @Options
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
if (-not $GitHub -and -not $DryRun -and -not $SkipUser -and -not $OverwriteTools) {
    if ($VaultRoot) { $env:XPKM_ROOT = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($VaultRoot) }
    elseif (-not $SkipEnvPersist) {
        $RootFile = Join-Path $HOME ".config\xpkm\root"
        if (Test-Path -LiteralPath $RootFile -PathType Leaf) {
            $env:XPKM_ROOT = [System.IO.File]::ReadAllText($RootFile).Trim()
        }
    }
}
