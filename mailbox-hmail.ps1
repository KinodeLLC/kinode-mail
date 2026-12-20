$ErrorActionPreference = 'Stop'
$addressPattern = '^[A-Za-z0-9][A-Za-z0-9._+-]{0,63}@[A-Za-z0-9](?:[A-Za-z0-9.-]{0,251}[A-Za-z0-9])?$'

# Replies leave as plain ASCII JSON so names and reply text survive the
# console code page between PowerShell and webmail.
function ConvertTo-WebmailJson($value) {
    $json = $value | ConvertTo-Json -Depth 8 -Compress
    [regex]::Replace($json, '[^\x00-\x7F]', { param($match) '\u{0:x4}' -f [int][char]$match.Value })
}

function Get-MailboxOptions($account) {
    $rules = @()
    $list = $account.Rules
    for ($i = 0; $i -lt $list.Count -and $i -lt 200; $i++) {
        $rule = $list.Item($i)
        $criteria = @()
        for ($j = 0; $j -lt $rule.Criterias.Count -and $j -lt 20; $j++) {
            $criterion = $rule.Criterias.Item($j)
            $criteria += @{ predefined = [bool]$criterion.UsePredefined; field = [int]$criterion.PredefinedField; header = [string]$criterion.HeaderField; match = [int]$criterion.MatchType; value = [string]$criterion.MatchValue }
        }
        $actions = @()
        for ($j = 0; $j -lt $rule.Actions.Count -and $j -lt 20; $j++) {
            $step = $rule.Actions.Item($j)
            $type = [int]$step.Type
            $entry = @{ type = $type; folder = ''; to = '' }
            if ($type -eq 4) { $entry.folder = [string]$step.IMAPFolder }
            if ($type -eq 2) { $entry.to = [string]$step.To }
            $actions += $entry
        }
        $rules += @{ id = [int]$rule.ID; name = [string]$rule.Name; active = [bool]$rule.Active; useAnd = [bool]$rule.UseAND; criteria = $criteria; actions = $actions }
    }
    $expiresDate = [string]$account.VacationMessageExpiresDate
    if ($expiresDate.Length -ge 10) { $expiresDate = $expiresDate.Substring(0, 10) }
    @{
        forward = @{ enabled = [bool]$account.ForwardEnabled; address = [string]$account.ForwardAddress; keepOriginal = [bool]$account.ForwardKeepOriginal }
        vacation = @{ on = [bool]$account.VacationMessageIsOn; subject = [string]$account.VacationSubject; message = [string]$account.VacationMessage; expires = [bool]$account.VacationMessageExpires; expiresDate = $expiresDate }
        rules = $rules
    }
}

try {
    $request = [Console]::In.ReadToEnd() | ConvertFrom-Json
    $action = [string]$request.action
    $app = New-Object -ComObject hMailServer.Application
    # Every action signs in as the mailbox itself and changes only that mailbox.
    $login = $app.Authenticate([string]$request.login, [string]$request.password)
    if ($null -eq $login -or !$login.Active) { throw 'Mailbox sign-in failed' }
    $ownAddress = [string]$login.Address
    $ownDomain = $app.Domains.ItemByName($ownAddress.Substring($ownAddress.IndexOf('@') + 1))
    if ($null -eq $ownDomain) { throw 'Mailbox domain not found' }
    $account = $ownDomain.Accounts.ItemByAddress($ownAddress)
    if ($null -eq $account -or [string]$account.Address -ne $ownAddress) { throw 'Mailbox not found' }

    switch ($action) {
        'get-options' { $result = Get-MailboxOptions $account }
        'set-forward' {
            $enabled = [bool]$request.enabled
            $target = ([string]$request.address).Trim()
            if ($enabled -or $target) {
                if ($target.Length -gt 254 -or $target -notmatch $addressPattern) { throw 'Enter one valid forwarding address' }
                if ($target -ieq [string]$account.Address) { throw 'A mailbox cannot forward to itself' }
            }
            $account.ForwardAddress = $target
            $account.ForwardKeepOriginal = [bool]$request.keepOriginal
            $account.ForwardEnabled = $enabled
            $account.Save()
            $result = Get-MailboxOptions $account
        }
        'set-vacation' {
            $subject = [string]$request.subject
            $message = [string]$request.message
            if ($subject.Length -gt 200 -or $message.Length -gt 4000) { throw 'Automatic reply is too long' }
            if ([bool]$request.on -and !$message.Trim()) { throw 'Write the automatic reply before turning it on' }
            $expires = [bool]$request.expires
            if ($expires) {
                $day = [string]$request.expiresDate
                if ($day -notmatch '^\d{4}-\d{2}-\d{2}$') { throw 'Choose a valid last day' }
                $account.VacationMessageExpiresDate = $day
            }
            $account.VacationMessageExpires = $expires
            $account.VacationSubject = $subject
            $account.VacationMessage = $message
            $account.VacationMessageIsOn = [bool]$request.on
            $account.Save()
            $result = Get-MailboxOptions $account
        }
        'add-rule' {
            $name = ([string]$request.name).Trim()
            $criteria = @($request.criteria)
            $actions = @($request.actions)
            if (!$name -or $name.Length -gt 100) { throw 'Invalid filter name' }
            if ($criteria.Count -lt 1 -or $criteria.Count -gt 6 -or $actions.Count -lt 1 -or $actions.Count -gt 3) { throw 'Invalid filter' }
            if ($account.Rules.Count -ge 100) { throw 'This mailbox already has the maximum of 100 filters' }
            foreach ($item in $criteria) {
                if (@(1, 2, 3, 4, 5, 7) -notcontains [int]$item.field -or @(1, 2, 6, 7) -notcontains [int]$item.match) { throw 'Invalid filter condition' }
                $value = [string]$item.value
                if (!$value.Trim() -or $value.Length -gt 200) { throw 'Invalid filter condition' }
            }
            foreach ($item in $actions) {
                $type = [int]$item.type
                if (@(1, 2, 4, 6) -notcontains $type) { throw 'Invalid filter action' }
                if ($type -eq 2 -and ([string]$item.to -notmatch $addressPattern -or [string]$item.to -ieq [string]$account.Address)) { throw 'Invalid forwarding address' }
                if ($type -eq 4 -and [string]$item.folder -notmatch '^[A-Za-z0-9][A-Za-z0-9 _-]{0,39}$') { throw 'Invalid destination folder' }
            }
            $rule = $account.Rules.Add()
            $rule.Name = $name
            $rule.Active = $false
            $rule.UseAND = [bool]$request.useAnd
            $rule.Save()
            try {
                foreach ($item in $criteria) {
                    $criterion = $rule.Criterias.Add()
                    $criterion.UsePredefined = $true
                    $criterion.PredefinedField = [int]$item.field
                    $criterion.MatchType = [int]$item.match
                    $criterion.MatchValue = [string]$item.value
                    $criterion.Save()
                }
                foreach ($item in $actions) {
                    $step = $rule.Actions.Add()
                    $step.Type = [int]$item.type
                    if ([int]$item.type -eq 2) { $step.To = [string]$item.to }
                    if ([int]$item.type -eq 4) { $step.IMAPFolder = [string]$item.folder }
                    $step.Save()
                }
                # The filter starts only after every condition is stored, so a
                # half-built filter never matches all incoming mail.
                $rule.Active = $true
                $rule.Save()
            } catch {
                $rule.Delete()
                throw
            }
            $result = Get-MailboxOptions $account
        }
        'delete-rule' {
            $wanted = [int]$request.id
            $found = $null
            $list = $account.Rules
            for ($i = 0; $i -lt $list.Count; $i++) {
                if ([int]$list.Item($i).ID -eq $wanted) { $found = $list.Item($i); break }
            }
            if ($null -eq $found) { throw 'Filter not found' }
            $found.Delete()
            $result = Get-MailboxOptions $account
        }
        'set-own-password' {
            if ([string]$request.newPassword -notmatch '^.{12,}$') { throw 'Password must be at least 12 characters' }
            $account.Password = [string]$request.newPassword
            $account.Save()
            $result = @{ address = [string]$account.Address }
        }
        default { throw 'Unknown action' }
    }
    ConvertTo-WebmailJson @{ ok = $true; data = $result }
} catch {
    ConvertTo-WebmailJson @{ ok = $false; error = [string]$_.Exception.Message }
    exit 1
}
