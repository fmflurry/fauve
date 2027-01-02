# Keep variables, preferences and the working directory local when pasted into PowerShell.
& {
    $ErrorActionPreference = 'Stop'
    $ProgressPreference = 'SilentlyContinue'
    function Install-FauveClient {
        $arch = if ($env:PROCESSOR_ARCHITEW6432) { $env:PROCESSOR_ARCHITEW6432 } else { $env:PROCESSOR_ARCHITECTURE }
        if ($arch -ne 'AMD64') {
            throw "No prebuilt client for Windows $arch. Use --source --client-only to build locally."
        }
        $release = 'https://github.com/fmflurry/fauve/releases/download/client-v0.249.0'
        $file = 'Fauve-Client-windows-x64.exe'
        $folder = Join-Path $env:LOCALAPPDATA 'Fauve Client'
        $app = Join-Path $folder 'Fauve Client.exe'
        Write-Host "Downloading $release/$file to install Fauve Client in $folder"
        if ($dryRun) { return }

        [IO.Directory]::CreateDirectory($folder) | Out-Null
        $temp = Join-Path $folder ([IO.Path]::GetRandomFileName())
        try {
            $sums = Invoke-RestMethod -Uri "$release/SHA256SUMS"
            if ($sums -is [byte[]]) { $sums = [Text.Encoding]::ASCII.GetString($sums) }
            # sha256sum marks binary files with an asterisk on Windows.
            $pattern = '^([a-fA-F0-9]{64}) [ *]' + [regex]::Escape($file) + '$'
            $entry = @($sums -split '\r?\n' | Where-Object { $_ -match $pattern })
            if ($entry.Count -ne 1) { throw "Missing or invalid checksum for $file." }
            $expected = $entry[0].Substring(0, 64)
            Invoke-WebRequest -UseBasicParsing -Uri "$release/$file" -OutFile $temp
            if ((Get-FileHash -LiteralPath $temp -Algorithm SHA256).Hash -ne $expected) {
                throw 'Fauve Client checksum mismatch.'
            }
            if (Test-Path -LiteralPath $app) {
                [IO.File]::Replace($temp, $app, [NullString]::Value)
            } else {
                [IO.File]::Move($temp, $app)
            }
        } finally {
            if (Test-Path -LiteralPath $temp) { Remove-Item -LiteralPath $temp -Force }
        }
        $programs = [Environment]::GetFolderPath('Programs')
        $shortcut = (New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path $programs 'Fauve Client.lnk'))
        $shortcut.TargetPath = $app
        $shortcut.Save()
        Write-Host "Installed Fauve Client in $folder"
        if (!$yes) { Start-Process -FilePath $app }
    }

    $sourceInstall = $args[0] -eq '--source'
    if ($sourceInstall) { $args = @($args | Select-Object -Skip 1) }
    $client = $args -contains '--client-only'
    $yes = $args -contains '--yes' -or $args -contains '-y'
    $dryRun = $args -contains '--dry-run'
    if ($args -contains '--help' -or $args -contains '-h') {
        Write-Host 'Usage: install.ps1 [--client-only] [--yes] [--dry-run]'
        Write-Host 'Download and open Fauve Client. Use --yes to install without opening it.'
        Write-Host 'Source wizard: install.ps1 --source [--gateway-only | --with-client | --client-only] [--cli] [--yes] [--pair] [--dir <path>] [--dry-run]'
        return
    }
    $repo = 'https://github.com/fmflurry/fauve.git'
    if ($env:FAUVE_REPO_URL) { $repo = $env:FAUVE_REPO_URL }
    $dir = if ($env:FAUVE_DIR) { $env:FAUVE_DIR } else { Join-Path $HOME 'fauve' }
    if ($PSScriptRoot -and (Test-Path -LiteralPath "$PSScriptRoot/install.mjs")) {
        $dir = Split-Path -Parent $PSScriptRoot
    }
    for ($i = 0; $i -lt $args.Count; $i++) {
        if ($args[$i] -eq '--dir' -or $args[$i] -like '--dir=*') {
            if (!$client) { $sourceInstall = $true }
            if ($args[$i] -eq '--dir') { $dir = $args[++$i] }
            else { $dir = $args[$i].Substring(6) }
        } elseif ($args[$i] -notin '--client-only', '--yes', '-y', '--dry-run') {
            $sourceInstall = $true
        }
        if (!$dir -or $dir -like '--*') { throw '--dir needs a folder' }
    }
    if (!$sourceInstall) {
        Install-FauveClient
        return
    }
    $wizard = Join-Path $dir 'scripts/install.mjs'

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
        $nodeDir = Get-FauveNodeDirectory
        if ($nodeDir) {
            if ($dryRun -and !(Test-Path -LiteralPath "$nodeDir/node.exe")) { return }
            $env:PATH = "$nodeDir;$env:PATH"
        }
        node scripts/install.mjs @args
        if ($LASTEXITCODE) { throw "Fauve setup exited with code $LASTEXITCODE." }
    } finally {
        Pop-Location
        $env:PATH = $oldPath
    }
} @args
