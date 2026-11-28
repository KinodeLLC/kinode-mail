$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = New-Object Text.UTF8Encoding($false)
function Get-MailFolder($account, $folderPath, $delimiter) {
    $folders = $account.IMAPFolders
    foreach ($name in $folderPath.Split(@([string]$delimiter), [StringSplitOptions]::None)) {
        $folder = $folders.ItemByName($name)
        if ($null -eq $folder) { throw 'Folder not found' }
        $folders = $folder.SubFolders
    }
    return $folder
}
try {
    $request = [Console]::In.ReadToEnd() | ConvertFrom-Json
    $snapshot = $request.snapshot
    if ($request.action -notin @('preview', 'empty') -or !$request.login -or !$request.password) { throw 'Invalid request' }
    # For a configurable installation, verify that this exact local listener
    # belongs to hMailServer before using its mailbox API.
    if ($request.port) {
        $service = Get-CimInstance Win32_Service -Filter "Name='hMailServer'"
        $listeners = @(Get-NetTCPConnection -State Listen -LocalPort ([int]$request.port) -ErrorAction SilentlyContinue | Where-Object {
            $_.LocalAddress -in @('0.0.0.0', '::', [string]$request.address)
        })
        if (!$service -or !$listeners.Count -or @($listeners | Where-Object OwningProcess -ne $service.ProcessId).Count) {
            @{ unsupported = $true } | ConvertTo-Json -Compress
            exit
        }
    }
    $app = New-Object -ComObject hMailServer.Application
    $account = $app.Authenticate([string]$request.login, [string]$request.password)
    if (!$account -or !$account.Active -or $account.Address -ine $request.login) { throw 'Mailbox authentication failed' }
    $folder = Get-MailFolder $account $snapshot.physicalPath $snapshot.delimiter
    $trash = Get-MailFolder $account $snapshot.physicalTrash $snapshot.trashDelimiter
    if (($folder.ID -eq $trash.ID) -ne [bool]$snapshot.permanent) { throw 'Invalid destination' }
    if ($request.action -eq 'preview') {
        $data = @{ folderID = $folder.ID; trashID = $trash.ID }
    } else {
        if ($folder.ID -ne $snapshot.native.folderID -or $trash.ID -ne $snapshot.native.trashID) {
            @{ stale = $true } | ConvertTo-Json -Compress
            exit
        }
        $messages = $folder.Messages
        $count = 0
        # Iterate backwards because DeleteByDBID updates this folder's collection.
        for ($i = $messages.Count - 1; $i -ge 0; $i--) {
            $message = $messages.Item($i)
            $uid = [long]$message.UID
            if ($uid -lt 1 -or [long]$message.ID -lt 1) { throw 'Invalid message identity' }
            if ($uid -gt [long]$snapshot.maxUid) { continue }
            if (!$snapshot.permanent) { $message.Copy($trash.ID) }
            $messages.DeleteByDBID($message.ID)
            $count++
        }
        $data = @{ count = $count }
    }
    @{ ok = $true; data = $data } | ConvertTo-Json -Compress
} catch {
    @{ ok = $false } | ConvertTo-Json -Compress
    exit 1
}
