<#
.SYNOPSIS
  Initialize or update an Obsidian vault's `.obsidian/` configuration with the XPKM theme,
  XPKM Suite plugin, mandatory relative-Markdown-link baseline, and optional 2 community plugins.
#>
[CmdletBinding()]
param(
    [Parameter(Position = 0)]
    [string]$VaultPath = "",

    [switch]$InstallCommunityPlugins
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Definition

if ([string]::IsNullOrWhiteSpace($VaultPath)) {
    $Parent1 = Split-Path -Parent $ScriptDir
    $Parent2 = if ($Parent1) { Split-Path -Parent $Parent1 } else { "" }
    if ((Split-Path -Leaf $ScriptDir) -eq "obsidian" -and (Split-Path -Leaf $Parent1) -eq "setup" -and $Parent2) {
        $VaultPath = $Parent2
    } else {
        throw "Please specify -VaultPath <path-to-obsidian-vault> (or run from <vault>/setup/obsidian/)."
    }
}

# Legacy setup/obsidian, source checkout and assembled vault all have different roots.
$Assets = $ScriptDir
$BaseRoot = $ScriptDir
$TemplatesSrc = Join-Path $ScriptDir "templates"
$ThemeSrc = Join-Path $ScriptDir "themes\XPKM"
if ((Split-Path -Leaf $ScriptDir) -eq "installers") {
    $Kit = Split-Path -Parent $ScriptDir
    $Root = Split-Path -Parent $Kit
    $BaseRoot = $Kit
    if (Test-Path -LiteralPath (Join-Path $Kit "obsidian-base")) {
        $Assets = $Root
        $ThemeSrc = Join-Path $Root "themes\xpkm"
        $TemplatesSrc = Join-Path $Kit "templates"
        if (-not (Test-Path -LiteralPath (Join-Path $Root "plugins\xpkm-suite\main.js"))) {
            $Assets = Join-Path $Root "demo\.obsidian"
        }
    } else {
        $Assets = Join-Path $Root ".obsidian"
        $TemplatesSrc = Join-Path $Root "@templates"
        $ThemeSrc = Join-Path $Assets "themes\XPKM"
    }
}
$PluginSrc = Join-Path $Assets "plugins\xpkm-suite"
foreach ($File in @("manifest.json", "main.js", "styles.css")) {
    $SrcFile = Join-Path $PluginSrc $File
    if (-not (Test-Path -LiteralPath $SrcFile)) {
        throw "Missing built plugin artifact: $SrcFile (run 'npm run build' in plugins/xpkm-suite first)"
    }
}

if (-not (Test-Path -LiteralPath $VaultPath)) {
    New-Item -ItemType Directory -Path $VaultPath -Force | Out-Null
}
$VaultRoot = (Resolve-Path -LiteralPath $VaultPath).Path
$ObsDir = Join-Path $VaultRoot ".obsidian"

function Write-Utf8NoBomText {
    param([string]$Path, [string]$Text)
    $TmpPath = "$Path.tmp"
    $Utf8NoBom = New-Object System.Text.UTF8Encoding($false)
    [System.IO.File]::WriteAllText($TmpPath, $Text, $Utf8NoBom)
    Move-Item -LiteralPath $TmpPath -Destination $Path -Force
}

function Write-Utf8NoBomJsonObject {
    param([string]$Path, [object]$Data)
    $Json = ConvertTo-Json -InputObject $Data -Depth 10
    Write-Utf8NoBomText -Path $Path -Text ($Json + "`n")
}

function Write-Utf8NoBomJsonStringArray {
    param([string]$Path, [string[]]$Items)
    # RFC 8259 JSON string-array serializer immune to PS 5.1 / PS 7 0-or-1-element pipeline unwrapping!
    if ($null -eq $Items -or $Items.Count -eq 0) {
        Write-Utf8NoBomText -Path $Path -Text "[]`n"
        return
    }
    $Escaped = foreach ($Item in $Items) {
        $JsonStr = ConvertTo-Json -InputObject ([string]$Item) -Compress
        "  $JsonStr"
    }
    $Body = "[`n" + ($Escaped -join ",`n") + "`n]`n"
    Write-Utf8NoBomText -Path $Path -Text $Body
}

function Read-RawTrimmedUtf8 {
    param([string]$Path)
    if (-not (Test-Path -LiteralPath $Path)) { return "" }
    $Raw = [System.IO.File]::ReadAllText($Path, [System.Text.Encoding]::UTF8)
    return $Raw.Trim([char]0xFEFF).Trim()
}

function Read-JsonHashtable {
    param([string]$Path)
    $Table = [ordered]@{}
    $Trimmed = Read-RawTrimmedUtf8 -Path $Path
    if (-not [string]::IsNullOrWhiteSpace($Trimmed)) {
        if (-not $Trimmed.StartsWith("{")) {
            throw "Expected JSON object in $Path"
        }
        $Obj = $Trimmed | ConvertFrom-Json
        foreach ($Prop in $Obj.PSObject.Properties) {
            $Table[$Prop.Name] = $Prop.Value
        }
    }
    return $Table
}

function Read-JsonStringArray {
    param([string]$Path)
    $Result = [System.Collections.Generic.List[string]]::new()
    $Trimmed = Read-RawTrimmedUtf8 -Path $Path
    if ([string]::IsNullOrWhiteSpace($Trimmed)) { return ,$Result.ToArray() }
    if (-not $Trimmed.StartsWith("[") -or -not $Trimmed.EndsWith("]")) {
        throw "Expected JSON array in $Path"
    }
    # 1. Strictly parse standalone top-level JSON first so injected fragments like `["a"], "b":[]` fail!
    [void](ConvertFrom-Json -InputObject $Trimmed)
    # 2. Wrap inside a single-key object so PS 5.1 / 7 pipeline output never unwraps or drops [null]!
    $Wrapper = ConvertFrom-Json -InputObject ('{"items":' + $Trimmed + '}')
    if (@($Wrapper.PSObject.Properties).Count -ne 1) {
        throw "Expected single top-level JSON array in $Path"
    }
    $ItemsProp = $Wrapper.PSObject.Properties["items"].Value
    if ($null -eq $ItemsProp -or ($ItemsProp -isnot [System.Collections.IList])) {
        throw "Expected JSON array in $Path"
    }
    for ($Idx = 0; $Idx -lt $ItemsProp.Count; $Idx++) {
        $Elem = $ItemsProp[$Idx]
        if ($null -eq $Elem -or ($Elem -isnot [string]) -or [string]::IsNullOrWhiteSpace($Elem)) {
            throw "Expected non-empty string elements in JSON array $Path"
        }
        [void]$Result.Add($Elem)
    }
    return ,$Result.ToArray()
}

# Pre-flight validate all existing .obsidian JSON files BEFORE creating directories or copying files!
$PreAppPath = Join-Path $ObsDir "app.json"
$PreCorePath = Join-Path $ObsDir "core-plugins.json"
$PreAppearancePath = Join-Path $ObsDir "appearance.json"
$PreTemplatesPath = Join-Path $ObsDir "templates.json"
$PreCommPath = Join-Path $ObsDir "community-plugins.json"
$BaseAppJson = Join-Path $BaseRoot "obsidian-base\app.json"
$BaseCoreJson = Join-Path $BaseRoot "obsidian-base\core-plugins.json"

if (Test-Path -LiteralPath $BaseAppJson) { [void](Read-JsonHashtable -Path $BaseAppJson) }
if (Test-Path -LiteralPath $PreAppPath) { [void](Read-JsonHashtable -Path $PreAppPath) }
if (Test-Path -LiteralPath $PreAppearancePath) { [void](Read-JsonHashtable -Path $PreAppearancePath) }
if (Test-Path -LiteralPath $PreTemplatesPath) { [void](Read-JsonHashtable -Path $PreTemplatesPath) }
if (Test-Path -LiteralPath $PreCommPath) { [void](Read-JsonStringArray -Path $PreCommPath) }
foreach ($CoreCandidate in @($BaseCoreJson, $PreCorePath)) {
    if (Test-Path -LiteralPath $CoreCandidate) {
        $RawCore = Read-RawTrimmedUtf8 -Path $CoreCandidate
        if (-not [string]::IsNullOrWhiteSpace($RawCore)) {
            if ($RawCore.StartsWith("[")) { [void](Read-JsonStringArray -Path $CoreCandidate) }
            elseif ($RawCore.StartsWith("{")) { [void](Read-JsonHashtable -Path $CoreCandidate) }
            else { throw "Expected JSON object or array in $CoreCandidate" }
        }
    }
}

Write-Host "==> Initializing XPKM Obsidian frontend in: $VaultRoot" -ForegroundColor Cyan

foreach ($RelDir in @(".obsidian", ".obsidian\themes\XPKM", ".obsidian\plugins\xpkm-suite", "@attachments", "@local")) {
    $FullDir = Join-Path $VaultRoot $RelDir
    if (-not (Test-Path -LiteralPath $FullDir)) {
        New-Item -ItemType Directory -Path $FullDir -Force | Out-Null
    }
}

# 1. Copy Theme `XPKM`
$ThemeDst = Join-Path $ObsDir "themes\XPKM"
if ((Test-Path -LiteralPath $ThemeSrc) -and $ThemeSrc -ne $ThemeDst) {
    foreach ($File in @("manifest.json", "theme.css", "screenshot.png")) {
        $SrcFile = Join-Path $ThemeSrc $File
        if (Test-Path -LiteralPath $SrcFile) {
            Copy-Item -LiteralPath $SrcFile -Destination (Join-Path $ThemeDst $File) -Force
        }
    }
    Write-Host "  [+] Installed XPKM theme -> .obsidian/themes/XPKM/" -ForegroundColor Green
}

# 2. Copy Modular Plugin `xpkm-suite`
$PluginDst = Join-Path $ObsDir "plugins\xpkm-suite"
foreach ($File in @("manifest.json", "main.js", "styles.css")) {
    if ($PluginSrc -ne $PluginDst) {
        Copy-Item -LiteralPath (Join-Path $PluginSrc $File) -Destination (Join-Path $PluginDst $File) -Force
    }
}
Write-Host "  [+] Installed XPKM Suite plugin -> .obsidian/plugins/xpkm-suite/" -ForegroundColor Green

# 2.5 Copy bundled `.woff2` vault fonts (`obsidian-base/fonts/*.woff2` -> `.obsidian/fonts/`)
$FontsSrc = Join-Path $BaseRoot "obsidian-base\fonts"
if (-not (Test-Path -LiteralPath $FontsSrc)) { $FontsSrc = Join-Path $Assets "fonts" }
if ((Test-Path -LiteralPath $FontsSrc) -and $FontsSrc -ne (Join-Path $ObsDir "fonts")) {
    $FontAssets = @(Get-ChildItem -LiteralPath $FontsSrc -Filter "*.woff2" -File)
    if ($FontAssets.Count -gt 0) {
        $FontsDst = Join-Path $ObsDir "fonts"
        if (-not (Test-Path -LiteralPath $FontsDst)) {
            New-Item -ItemType Directory -Path $FontsDst -Force | Out-Null
        }
        foreach ($FontFile in $FontAssets) {
            Copy-Item -LiteralPath $FontFile.FullName -Destination (Join-Path $FontsDst $FontFile.Name) -Force
        }
        Write-Host "  [+] Installed $($FontAssets.Count) bundled vault fonts -> .obsidian/fonts/" -ForegroundColor Green
    }
}

# 3. Enforce mandatory `app.json` relative Markdown link baseline
$AppJsonPath = Join-Path $ObsDir "app.json"
$AppTable = [ordered]@{}
if (Test-Path -LiteralPath $BaseAppJson) {
    $AppTable = Read-JsonHashtable -Path $BaseAppJson
}
$ExistingApp = Read-JsonHashtable -Path $AppJsonPath
foreach ($Key in $ExistingApp.Keys) {
    $AppTable[$Key] = $ExistingApp[$Key]
}
$AppTable["useMarkdownLinks"] = $true
$AppTable["newLinkFormat"] = "relative"
$AppTable["alwaysUpdateLinks"] = $true
$AppTable["attachmentFolderPath"] = "@attachments"
$AppTable["showFrontmatter"] = $false
$AppTable["showInlineTitle"] = $false
if (-not $AppTable.Contains("propertiesInDocument")) {
    $AppTable["propertiesInDocument"] = "visible"
}
Write-Utf8NoBomJsonObject -Path $AppJsonPath -Data $AppTable
Write-Host "  [+] Enforced app.json baseline (useMarkdownLinks=true, newLinkFormat=relative, @attachments)" -ForegroundColor Green

# 4. Enforce `core-plugins.json` baseline (preserving existing array vs object top-level shape!)
$CoreJsonPath = Join-Path $ObsDir "core-plugins.json"
$MandatoryCore = @(
    "file-explorer", "global-search", "switcher", "graph", "backlink",
    "canvas", "outgoing-link", "tag-pane", "bases", "properties",
    "page-preview", "templates", "note-composer",
    "command-palette", "editor-status", "bookmarks", "outline",
    "word-count", "file-recovery", "workspaces"
)

$ExistingCoreTrimmed = Read-RawTrimmedUtf8 -Path $CoreJsonPath
if ($ExistingCoreTrimmed.StartsWith("[")) {
    $MergedSet = [System.Collections.Generic.List[string]]::new()
    foreach ($Item in (Read-JsonStringArray -Path $CoreJsonPath)) {
        if (-not $MergedSet.Contains($Item)) { [void]$MergedSet.Add($Item) }
    }
    foreach ($Req in $MandatoryCore) {
        if (-not $MergedSet.Contains($Req)) { [void]$MergedSet.Add($Req) }
    }
    Write-Utf8NoBomJsonStringArray -Path $CoreJsonPath -Items $MergedSet.ToArray()
} elseif ($ExistingCoreTrimmed.StartsWith("{")) {
    $CoreMap = Read-JsonHashtable -Path $CoreJsonPath
    foreach ($Req in $MandatoryCore) { $CoreMap[$Req] = $true }
    Write-Utf8NoBomJsonObject -Path $CoreJsonPath -Data $CoreMap
} elseif (Test-Path -LiteralPath $BaseCoreJson) {
    $BaseCoreTrimmed = Read-RawTrimmedUtf8 -Path $BaseCoreJson
    if ($BaseCoreTrimmed.StartsWith("[")) {
        $MergedSet = [System.Collections.Generic.List[string]]::new()
        foreach ($Item in (Read-JsonStringArray -Path $BaseCoreJson)) {
            if (-not $MergedSet.Contains($Item)) { [void]$MergedSet.Add($Item) }
        }
        foreach ($Req in $MandatoryCore) {
            if (-not $MergedSet.Contains($Req)) { [void]$MergedSet.Add($Req) }
        }
        Write-Utf8NoBomJsonStringArray -Path $CoreJsonPath -Items $MergedSet.ToArray()
    } else {
        $CoreMap = Read-JsonHashtable -Path $BaseCoreJson
        foreach ($Req in $MandatoryCore) { $CoreMap[$Req] = $true }
        Write-Utf8NoBomJsonObject -Path $CoreJsonPath -Data $CoreMap
    }
} else {
    $CoreMap = [ordered]@{}
    foreach ($Req in $MandatoryCore) { $CoreMap[$Req] = $true }
    Write-Utf8NoBomJsonObject -Path $CoreJsonPath -Data $CoreMap
}
Write-Host "  [+] Enforced core-plugins.json baseline (workspaces=true, bases=true, outline=true, templates=true)" -ForegroundColor Green

# 5. Copy standalone CSS snippets (`obsidian-base/snippets/*.css`) & configure `appearance.json` -> theme `XPKM`
$SnippetsSrc = Join-Path $BaseRoot "obsidian-base\snippets"
$SnippetsDst = Join-Path $ObsDir "snippets"
if (Test-Path -LiteralPath $SnippetsSrc) {
    New-Item -ItemType Directory -Path $SnippetsDst -Force | Out-Null
    Copy-Item -Path (Join-Path $SnippetsSrc "*.css") -Destination $SnippetsDst -Force
} elseif ($Assets -ne $ObsDir) {
    # In an assembled vault, transfer only the bundled snippet.
    $Bundled = Join-Path $Assets "snippets\awesome-brain-manager.css"
    if (Test-Path -LiteralPath $Bundled -PathType Leaf) {
        New-Item -ItemType Directory -Path $SnippetsDst -Force | Out-Null
        Copy-Item -LiteralPath $Bundled -Destination $SnippetsDst -Force
    }
}
$AppearancePath = Join-Path $ObsDir "appearance.json"
$Appearance = Read-JsonHashtable -Path $AppearancePath
if (Test-Path -LiteralPath (Join-Path $ThemeDst "theme.css")) {
    $Appearance["cssTheme"] = "XPKM"
}
if (-not $Appearance.Contains("theme")) {
    $Appearance["theme"] = "obsidian"
}
if (Test-Path -LiteralPath (Join-Path $SnippetsDst "awesome-brain-manager.css")) {
    $SnipList = [System.Collections.Generic.List[string]]::new()
    if ($Appearance.Contains("enabledCssSnippets") -and $null -ne $Appearance["enabledCssSnippets"]) {
        foreach ($S in @($Appearance["enabledCssSnippets"])) {
            if (-not [string]::IsNullOrWhiteSpace([string]$S) -and -not $SnipList.Contains([string]$S)) {
                [void]$SnipList.Add([string]$S)
            }
        }
    }
    if (-not $SnipList.Contains("awesome-brain-manager")) {
        [void]$SnipList.Add("awesome-brain-manager")
    }
    $Appearance["enabledCssSnippets"] = $SnipList.ToArray()
}
Write-Utf8NoBomJsonObject -Path $AppearancePath -Data $Appearance

# 6. Seed `@templates/` system template directory & configure `templates.json`
$VaultTemplatesDst = Join-Path $VaultRoot "@templates"
if ((Test-Path -LiteralPath $TemplatesSrc) -and -not (Test-Path -LiteralPath $VaultTemplatesDst)) {
    New-Item -ItemType Directory -Path $VaultTemplatesDst -Force | Out-Null
    Copy-Item -Path (Join-Path $TemplatesSrc "*") -Destination $VaultTemplatesDst -Recurse -Force
}
$TemplatesJsonPath = Join-Path $ObsDir "templates.json"
$TemplatesCfg = Read-JsonHashtable -Path $TemplatesJsonPath
if (Test-Path -LiteralPath $VaultTemplatesDst) {
    $TemplatesCfg["folder"] = "@templates"
} elseif (Test-Path -LiteralPath (Join-Path $VaultRoot "@template")) {
    $TemplatesCfg["folder"] = "@template"
} elseif (Test-Path -LiteralPath (Join-Path $VaultRoot "setup\obsidian\templates")) {
    $TemplatesCfg["folder"] = "setup/obsidian/templates"
} elseif (Test-Path -LiteralPath (Join-Path $VaultRoot "templates")) {
    $TemplatesCfg["folder"] = "templates"
}
$TemplatesCfg["dateFormat"] = "YYYY-MM-DD"
$TemplatesCfg["timeFormat"] = "HH:mm:ss"
Write-Utf8NoBomJsonObject -Path $TemplatesJsonPath -Data $TemplatesCfg

# 6.5 Pre-seed Dataview `data.json` baseline from `obsidian-base` if not yet present
$BaseDvData = Join-Path $BaseRoot "obsidian-base\plugins\dataview\data.json"
$TargetDvDir = Join-Path $ObsDir "plugins\dataview"
$TargetDvData = Join-Path $TargetDvDir "data.json"
if ((Test-Path -LiteralPath $BaseDvData) -and -not (Test-Path -LiteralPath $TargetDvData)) {
    New-Item -ItemType Directory -Path $TargetDvDir -Force | Out-Null
    Copy-Item -LiteralPath $BaseDvData -Destination $TargetDvData -Force
}

# 7. Optional download of the 2 clean community plugins
$CommunityRepos = @(
    @{ Id = "obsidian-style-settings"; Repo = "mgmeyers/obsidian-style-settings"; Files = @("manifest.json", "main.js", "styles.css") },
    @{ Id = "dataview"; Repo = "blacksmithgu/obsidian-dataview"; Files = @("manifest.json", "main.js", "styles.css") }
)

if ($InstallCommunityPlugins) {
    foreach ($PluginInfo in $CommunityRepos) {
        $TargetDir = Join-Path $ObsDir ("plugins\" + $PluginInfo.Id)
        $StageDir = Join-Path $ObsDir ("plugins\.tmp-" + $PluginInfo.Id + "-" + $PID)
        if (Test-Path -LiteralPath $StageDir) { Remove-Item -LiteralPath $StageDir -Recurse -Force }
        New-Item -ItemType Directory -Path $StageDir -Force | Out-Null
        Write-Host "  [*] Fetching latest release for $($PluginInfo.Id) ($($PluginInfo.Repo))..." -ForegroundColor Yellow
        try {
            $BaseUrl = "https://github.com/$($PluginInfo.Repo)/releases/latest/download"
            foreach ($Asset in $PluginInfo.Files) {
                $OutAsset = Join-Path $StageDir $Asset
                try {
                    Invoke-WebRequest -Uri "$BaseUrl/$Asset" -OutFile $OutAsset -UseBasicParsing -TimeoutSec 25
                } catch {
                    if ($Asset -ne "styles.css") { throw }
                    if (Test-Path -LiteralPath $OutAsset) { Remove-Item -LiteralPath $OutAsset -Force }
                }
            }
            if (-not (Test-Path -LiteralPath (Join-Path $StageDir "manifest.json")) -or -not (Test-Path -LiteralPath (Join-Path $StageDir "main.js"))) {
                throw "Incomplete release assets for $($PluginInfo.Id)"
            }
            New-Item -ItemType Directory -Path $TargetDir -Force | Out-Null
            foreach ($Staged in (Get-ChildItem -LiteralPath $StageDir -File)) {
                Move-Item -LiteralPath $Staged.FullName -Destination (Join-Path $TargetDir $Staged.Name) -Force
            }
            Write-Host "  [+] Installed community plugin: $($PluginInfo.Id)" -ForegroundColor Green
        } catch {
            Write-Warning "Could not auto-download $($PluginInfo.Id) from GitHub ($($_.Exception.Message)). You can install it via Obsidian Community Plugins."
        } finally {
            if (Test-Path -LiteralPath $StageDir) { Remove-Item -LiteralPath $StageDir -Recurse -Force }
        }
    }
}

# 8. Update `community-plugins.json` (strictly serialized as JSON string array!)
$CommJsonPath = Join-Path $ObsDir "community-plugins.json"
$EnabledPlugins = [System.Collections.Generic.List[string]]::new()
if (Test-Path -LiteralPath $CommJsonPath) {
    foreach ($P in (Read-JsonStringArray -Path $CommJsonPath)) {
        if (-not $EnabledPlugins.Contains($P)) {
            [void]$EnabledPlugins.Add($P)
        }
    }
}
if (-not $EnabledPlugins.Contains("xpkm-suite")) {
    [void]$EnabledPlugins.Add("xpkm-suite")
}
foreach ($CommId in @("obsidian-style-settings", "dataview")) {
    $ManifestCheck = Join-Path $ObsDir "plugins\$CommId\manifest.json"
    $MainCheck = Join-Path $ObsDir "plugins\$CommId\main.js"
    if ((Test-Path -LiteralPath $ManifestCheck) -and (Test-Path -LiteralPath $MainCheck)) {
        if (-not $EnabledPlugins.Contains($CommId)) {
            [void]$EnabledPlugins.Add($CommId)
        }
    }
}
Write-Utf8NoBomJsonStringArray -Path $CommJsonPath -Items $EnabledPlugins.ToArray()

# 9. Final Health Audit (separating .obsidian non-font core < 2.50 MB from bundled .obsidian/fonts/)
$ObsFiles = @(Get-ChildItem -LiteralPath $ObsDir -Recurse -File -Force)
$FontsPrefix = (Join-Path $ObsDir "fonts") + [System.IO.Path]::DirectorySeparatorChar
$CoreBytes = 0
$FontBytes = 0
$FontCount = 0
foreach ($F in $ObsFiles) {
    if ($F.FullName.StartsWith($FontsPrefix, [System.StringComparison]::OrdinalIgnoreCase)) {
        $FontBytes += $F.Length
        $FontCount++
    } else {
        $CoreBytes += $F.Length
    }
}
$CoreMB = [math]::Round($CoreBytes / 1MB, 2)
$FontMB = [math]::Round($FontBytes / 1MB, 2)
$Conflicts = @($ObsFiles | Where-Object { $_.Name -like "*sync-conflict*" })

Write-Host ""
Write-Host "==> XPKM Obsidian Setup Complete!" -ForegroundColor Cyan
Write-Host "    .obsidian core size  : $CoreMB MB (target < 2.50 MB)"
Write-Host "    .obsidian/fonts size : $FontMB MB ($FontCount bundled .woff2 files)"
Write-Host "    sync-conflict files  : $($Conflicts.Count)"
Write-Host "    enabled plugins      : $($EnabledPlugins -join ', ')"

foreach ($CommId in @("obsidian-style-settings", "dataview")) {
    if (-not (Test-Path -LiteralPath (Join-Path $ObsDir "plugins\$CommId\main.js"))) {
        Write-Host "    [Tip] Install '$CommId' in Obsidian -> Community Plugins (or re-run with -InstallCommunityPlugins)." -ForegroundColor DarkYellow
    }
}
