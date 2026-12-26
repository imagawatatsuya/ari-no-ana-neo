# Copy only. The user-bound DPAPI key remains a separate recovery dependency.
$ErrorActionPreference = 'Stop'
$stamp = [Guid]::NewGuid().ToString('N')
$owner = [Security.Principal.WindowsIdentity]::GetCurrent().User
foreach ($pair in @(@('AriSnapshots','protected-backup.pgp'),@('AriRecoveryKeys','backup-key.json'))) {
    $root = Join-Path $env:LOCALAPPDATA $pair[0]
    if (!(Test-Path -LiteralPath $root)) { New-Item -ItemType Directory -Path $root | Out-Null }
    if ((Get-Item -LiteralPath $root).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Unexpected link' }
    $folder = Join-Path $root $stamp
    $acl = [Security.AccessControl.DirectorySecurity]::new()
    $acl.SetAccessRuleProtection($true,$false)
    $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($owner,'FullControl','ContainerInherit,ObjectInherit','None','Allow'))
    [IO.FileSystemAclExtensions]::Create([IO.DirectoryInfo]::new($folder), $acl)
    $source = Join-Path $PSScriptRoot "..\.e2e\$($pair[1])"
    if ((Get-Item -LiteralPath $source).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Unexpected link' }
    $target = Join-Path $folder $pair[1]
    [IO.File]::Copy($source,$target,$false)
    if ((Get-FileHash -LiteralPath $source).Hash -ne (Get-FileHash -LiteralPath $target).Hash) { throw 'Copy mismatch' }
    $rules = (Get-Acl -LiteralPath $target).GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier])
    if ($rules.Count -ne 1 -or $rules[0].IdentityReference -ne $owner) { throw 'Unexpected ACL' }
}
Write-Output "Verified copies: $stamp"
