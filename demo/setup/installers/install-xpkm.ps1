<#
.SYNOPSIS
    XPKM Cross-Platform Installer & Bootstrapper for Windows (PowerShell 5.1+).
.DESCRIPTION
    1. Distributes `skills/xpkm/` to `$HOME\.agents\skills\xpkm`.
    2. Distributes `agents/xpkm-*.toml` to `$env:CODEX_HOME\agents` (or `$HOME\.codex\agents`).
    3. Optionally runs `xpkm.py init` FIRST, deploys `xpkm.py` + `xpkm_core/` + `mcp_server.py` into `<vault>\setup\tools\xpkm\`
       (without `__pycache__`/`*.pyc`), and ONLY AFTER success persists user-level `XPKM_ROOT`.
    4. Optionally chains `<vault>\setup\obsidian\install-obsidian.ps1` (`-InstallObsidian`) for FnOS Sync Mode A.
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $false)]
    [string]$VaultRoot = "",

    [Parameter(Mandatory = $false)]
    [switch]$InitVault,

    [Parameter(Mandatory = $false)]
    [switch]$SkipEnvPersist,

    [Parameter(Mandatory = $false)]
    [switch]$InstallObsidian
)

$ErrorActionPreference = "Stop"
$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path

$SkillSrc = Join-Path $ScriptDir "skills\xpkm"
$AgentsSrc = Join-Path $ScriptDir "agents"

if (-not (Test-Path $SkillSrc)) {
    throw "Cannot find skills/xpkm directory next to installer: $SkillSrc"
}

function Test-ExactXpkmRoot([string]$CandidateDir) {
    if (-not (Test-Path -LiteralPath $CandidateDir -PathType Container)) {
        return $false
    }
    $ExactNames = [System.IO.Directory]::GetFileSystemEntries($CandidateDir) | ForEach-Object { [System.IO.Path]::GetFileName($_) }
    if (($ExactNames -ccontains "INDEX.md") -and (Test-Path -LiteralPath (Join-Path $CandidateDir "INDEX.md") -PathType Leaf)) {
        $CfgDir = Join-Path $CandidateDir "@config"
        if (Test-Path -LiteralPath $CfgDir -PathType Container) {
            $CfgNames = [System.IO.Directory]::GetFileSystemEntries($CfgDir) | ForEach-Object { [System.IO.Path]::GetFileName($_) }
            if (($CfgNames -ccontains "config.yaml") -and (Test-Path -LiteralPath (Join-Path $CfgDir "config.yaml") -PathType Leaf)) {
                return $true
            }
        }
    }
    return $false
}

function Resolve-SourceToolsDir([string]$BaseScriptDir) {
    $InTools = Join-Path $BaseScriptDir "tools\xpkm"
    if ((Test-Path -LiteralPath (Join-Path $InTools "xpkm.py") -PathType Leaf) -and (Test-Path -LiteralPath (Join-Path $InTools "xpkm_core") -PathType Container)) {
        return $InTools
    }
    $ParentDir = Split-Path -Parent $BaseScriptDir
    if ((Test-Path -LiteralPath (Join-Path $ParentDir "xpkm.py") -PathType Leaf) -and (Test-Path -LiteralPath (Join-Path $ParentDir "xpkm_core") -PathType Container)) {
        return $ParentDir
    }
    return $null
}

function Copy-XpkmToolsClean([string]$SrcToolsDir, [string]$DestToolsDir) {
    New-Item -ItemType Directory -Force -Path $DestToolsDir | Out-Null
    foreach ($TopFile in @("xpkm.py", "mcp_server.py")) {
        $SrcFile = Join-Path $SrcToolsDir $TopFile
        if (Test-Path -LiteralPath $SrcFile -PathType Leaf) {
            Copy-Item -LiteralPath $SrcFile -Destination (Join-Path $DestToolsDir $TopFile) -Force
        }
    }
    $SrcCore = Join-Path $SrcToolsDir "xpkm_core"
    $DstCore = Join-Path $DestToolsDir "xpkm_core"
    New-Item -ItemType Directory -Force -Path $DstCore | Out-Null
    Get-ChildItem -LiteralPath $SrcCore -Filter "*.py" -File | ForEach-Object {
        Copy-Item -LiteralPath $_.FullName -Destination (Join-Path $DstCore $_.Name) -Force
    }
    # Purge any __pycache__ / *.pyc so synced setup/ never carries machine-local bytecode paths
    Get-ChildItem -LiteralPath $DestToolsDir -Recurse -Force -ErrorAction SilentlyContinue |
        Where-Object { $_.Name -eq "__pycache__" -or $_.Extension -eq ".pyc" } |
        Remove-Item -Recurse -Force -ErrorAction SilentlyContinue
}

if ([string]::IsNullOrWhiteSpace($VaultRoot)) {
    if (-not [string]::IsNullOrWhiteSpace($env:XPKM_ROOT)) {
        $VaultRoot = $env:XPKM_ROOT
    } else {
        $CandidateParent = Split-Path -Parent $ScriptDir
        if (Test-ExactXpkmRoot $CandidateParent) {
            $VaultRoot = $CandidateParent
        }
    }
}

# 1. Install `xpkm` Skill to `%USERPROFILE%\.agents\skills\xpkm`
$UserHome = [Environment]::GetFolderPath("UserProfile")
$TargetSkillDir = Join-Path $UserHome ".agents\skills\xpkm"
New-Item -ItemType Directory -Force -Path $TargetSkillDir | Out-Null
Copy-Item -Path (Join-Path $SkillSrc "*") -Destination $TargetSkillDir -Recurse -Force
Write-Host "[XPKM] Installed skill -> $TargetSkillDir" -ForegroundColor Green

# 2. Install `xpkm-*.toml` Agents to `%CODEX_HOME%\agents` (fallback `%USERPROFILE%\.codex\agents`)
if (Test-Path $AgentsSrc) {
    $CodexBase = if (-not [string]::IsNullOrWhiteSpace($env:CODEX_HOME)) { $env:CODEX_HOME } else { Join-Path $UserHome ".codex" }
    $TargetAgentsDir = Join-Path $CodexBase "agents"
    New-Item -ItemType Directory -Force -Path $TargetAgentsDir | Out-Null
    Get-ChildItem -Path $AgentsSrc -Filter "xpkm-*.toml" | ForEach-Object {
        Copy-Item -Path $_.FullName -Destination (Join-Path $TargetAgentsDir $_.Name) -Force
        Write-Host "[XPKM] Installed agent -> $(Join-Path $TargetAgentsDir $_.Name)" -ForegroundColor Green
    }
}

# 3. Validate/Initialize Vault & Deploy `<vault>\setup\tools\xpkm\` FIRST, then persist `XPKM_ROOT`
if (-not [string]::IsNullOrWhiteSpace($VaultRoot)) {
    $ResolvedVault = [System.IO.Path]::GetFullPath($VaultRoot)
    if ((-not $InitVault) -and (-not (Test-Path -LiteralPath $ResolvedVault -PathType Container))) {
        throw "VaultRoot does not exist: $ResolvedVault (pass -InitVault to create and initialize a new vault)."
    }

    $SourceToolsDir = Resolve-SourceToolsDir $ScriptDir
    if ($InitVault) {
        if ($null -eq $SourceToolsDir) {
            throw "Cannot locate xpkm.py and xpkm_core/ to run -InitVault."
        }
        $PyCmd = Get-Command python -ErrorAction SilentlyContinue
        if ($null -eq $PyCmd) {
            throw "Python not found on PATH; cannot execute xpkm.py init."
        }
        $XpkmPy = Join-Path $SourceToolsDir "xpkm.py"
        & $PyCmd.Source -B $XpkmPy init --vault $ResolvedVault
        if ($LASTEXITCODE -ne 0) {
            throw "xpkm.py init failed with exit code $LASTEXITCODE"
        }
    }

    # Ensure `<ResolvedVault>\setup\tools\xpkm\` has `xpkm.py` + `xpkm_core/` (+ `mcp_server.py`) without `.pyc`
    $TargetToolsDir = Join-Path $ResolvedVault "setup\tools\xpkm"
    $TargetXpkmPy = Join-Path $TargetToolsDir "xpkm.py"
    if ((-not (Test-Path -LiteralPath $TargetXpkmPy -PathType Leaf)) -and ($null -ne $SourceToolsDir)) {
        if ([System.IO.Path]::GetFullPath($SourceToolsDir).TrimEnd('\') -ine [System.IO.Path]::GetFullPath($TargetToolsDir).TrimEnd('\')) {
            Copy-XpkmToolsClean -SrcToolsDir $SourceToolsDir -DestToolsDir $TargetToolsDir
            Write-Host "[XPKM] Deployed CLI tools -> $TargetToolsDir" -ForegroundColor Green
        }
    }

    # Persist `XPKM_ROOT` ONLY AFTER Python / `xpkm init` & tool deployment succeed!
    $env:XPKM_ROOT = $ResolvedVault
    if (-not $SkipEnvPersist) {
        [Environment]::SetEnvironmentVariable("XPKM_ROOT", $ResolvedVault, "User")
        $CfgRootFile = Join-Path $UserHome ".config\xpkm\root"
        New-Item -ItemType Directory -Force -Path (Split-Path -Parent $CfgRootFile) | Out-Null
        Set-Content -Path $CfgRootFile -Value $ResolvedVault -Encoding UTF8
        Write-Host "[XPKM] Persisted User XPKM_ROOT = $ResolvedVault" -ForegroundColor Cyan
    }

    # Optional chaining into Obsidian setup (`setup\obsidian\install-obsidian.ps1`) for FnOS Sync Mode A
    $ObsidianPs1 = Join-Path $ResolvedVault "setup\obsidian\install-obsidian.ps1"
    if ($InstallObsidian) {
        if (-not (Test-Path -LiteralPath $ObsidianPs1 -PathType Leaf)) {
            throw "Obsidian installer not found at: $ObsidianPs1"
        }
        Write-Host "[XPKM] Chaining Obsidian setup -> $ObsidianPs1" -ForegroundColor Cyan
        & $ObsidianPs1 -VaultRoot $ResolvedVault
    }
} else {
    Write-Host "[XPKM] Tip: Pass `-VaultRoot <path> -InitVault` to scaffold a vault, deploy tools, and persist XPKM_ROOT." -ForegroundColor Yellow
}

Write-Host ""
Write-Host "==================================================================" -ForegroundColor Yellow
Write-Host " [IMPORTANT] fnOS Sync / Git & Obsidian Isolation Checklist:" -ForegroundColor Yellow
Write-Host "   1. Mode A (Recommended): Exclude `@local/` AND `.obsidian/` in fnOS Selective Sync / `.gitignore`," -ForegroundColor Yellow
Write-Host "      then initialize local Obsidian config via: `<XPKM_ROOT>\setup\obsidian\install-obsidian.ps1` (or `-InstallObsidian`)." -ForegroundColor Yellow
Write-Host "      Mode B (Synced .obsidian): Exclude `@local/` + ignore `workspace*.json` / `workspaces.json`." -ForegroundColor Yellow
Write-Host "   2. Configure device-specific `vault.blocked_paths` in `<XPKM_ROOT>\@local\config.yaml`." -ForegroundColor Yellow
Write-Host "   3. Run `python -B <XPKM_ROOT>\setup\tools\xpkm\xpkm.py doctor` & `index` to build local DB." -ForegroundColor Yellow
Write-Host "==================================================================" -ForegroundColor Yellow
