# Keep variables, preferences and the working directory local when pasted into PowerShell.
& {
    $ErrorActionPreference = 'Stop'
    $ProgressPreference = 'SilentlyContinue'
    $repo = 'https://github.com/fmflurry/fauve.git'
    if ($env:FAUVE_REPO_URL) { $repo = $env:FAUVE_REPO_URL }
    $dir = if ($env:FAUVE_DIR) { $env:FAUVE_DIR } else { Join-Path $HOME 'fauve' }
    if ($PSScriptRoot -and (Test-Path -LiteralPath "$PSScriptRoot/install.mjs")) {
        $dir = Split-Path -Parent $PSScriptRoot
    }
    for ($i = 0; $i -lt $args.Count; $i++) {
        if ($args[$i] -eq '--dir') { $dir = $args[++$i] }
        elseif ($args[$i] -like '--dir=*') { $dir = $args[$i].Substring(6) }
        if (!$dir -or $dir -like '--*') { throw '--dir needs a folder' }
    }
    $dryRun = $args -contains '--dry-run'
    $help = $args -contains '--help' -or $args -contains '-h'
    $wizard = Join-Path $dir 'scripts/install.mjs'
    if ($help -and (!(Test-Path -LiteralPath $wizard) -or !(Get-Command node -ErrorAction Ignore))) {
        Write-Host 'Usage: install.ps1 [--gateway-only | --with-client | --client-only] [--cli] [--yes] [--pair] [--dir <path>] [--dry-run]'
        return
    }

    if (!(Test-Path -LiteralPath $wizard -PathType Leaf) -or
        !(Test-Path -LiteralPath "$dir/scripts/install-lib.mjs" -PathType Leaf)) {
        if ((Test-Path -LiteralPath $dir) -and
            (!(Test-Path -LiteralPath $dir -PathType Container) -or (Get-ChildItem -LiteralPath $dir -Force))) {
            throw "$dir exists and is not a Fauve checkout. Set FAUVE_DIR to an empty folder."
        }
        if (Get-Command git -ErrorAction Ignore) {
            Write-Host "Cloning $repo into $dir"
            if ($dryRun) { return }
            git clone -- $repo $dir
            if ($LASTEXITCODE) { throw 'git clone failed.' }
        } else {
            if ($env:FAUVE_REPO_URL) { throw 'Install Git to clone FAUVE_REPO_URL.' }
            Write-Host "Downloading Fauve into $dir without Git"
            if ($dryRun) { return }
            $archive = [IO.Path]::GetTempFileName()
            try {
                Invoke-WebRequest -UseBasicParsing https://codeload.github.com/fmflurry/fauve/tar.gz/refs/heads/master -OutFile $archive
                [IO.Directory]::CreateDirectory($dir) | Out-Null
                tar -xzf $archive -C $dir --strip-components=1
                if ($LASTEXITCODE) { throw 'Could not extract Fauve.' }
            } finally {
                Remove-Item -LiteralPath $archive
            }
        }
    }

    function Get-FauveNodeDirectory {
        if (Get-Command node -ErrorAction Ignore) {
            node -e "try { process.exit(require('./scripts/install-lib.mjs').supportsBuildNode(process.version) ? 0 : 1) } catch { process.exit(1) }"
            if (!$LASTEXITCODE) { return }
        }
        if (!(Test-Path -LiteralPath 'scripts/node-shasums.txt' -PathType Leaf)) {
            throw 'This folder predates the one-line installer. Update your checkout or set FAUVE_DIR to an empty folder.'
        }
        $arch = if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64') { 'arm64' } else { 'x64' }
        $entry = Get-Content scripts/node-shasums.txt | Where-Object { $_ -like "*-win-$arch.zip" }
        $hash, $archive = $entry -split '\s+'
        $version = $archive.Split('-')[1]
        $tools = Join-Path $HOME '.fauve/tools'
        $bin = Join-Path $tools ([IO.Path]::GetFileNameWithoutExtension($archive))
        if (!(Test-Path -LiteralPath "$bin/node.exe")) {
            if ($dryRun) {
                Write-Host "Would install $archive in $tools and start the wizard."
                return $bin
            }
            Write-Host "Installing $archive in $tools"
            $temp = Join-Path $tools ([IO.Path]::GetRandomFileName())
            [IO.Directory]::CreateDirectory($temp) | Out-Null
            try {
                $zip = Join-Path $temp $archive
                Invoke-WebRequest -UseBasicParsing "https://nodejs.org/dist/$version/$archive" -OutFile $zip
                if ((Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash -ne $hash) {
                    throw 'Node.js checksum mismatch.'
                }
                tar -xf $zip -C $temp
                if ($LASTEXITCODE) { throw 'Could not extract Node.js.' }
                Move-Item -LiteralPath (Join-Path $temp (Split-Path -Leaf $bin)) -Destination $tools
            } finally {
                Remove-Item -LiteralPath $temp -Recurse -Force
            }
        }
        return $bin
    }

    $oldPath = $env:PATH
    Push-Location -LiteralPath $dir
    try {
        if (!$help) {
            $nodeDir = Get-FauveNodeDirectory
            if ($nodeDir) {
                if ($dryRun -and !(Test-Path -LiteralPath "$nodeDir/node.exe")) { return }
                $env:PATH = "$nodeDir;$env:PATH"
            }
        }
        node scripts/install.mjs @args
        if ($LASTEXITCODE) { throw "Fauve setup exited with code $LASTEXITCODE." }
    } finally {
        Pop-Location
        $env:PATH = $oldPath
    }
} @args
