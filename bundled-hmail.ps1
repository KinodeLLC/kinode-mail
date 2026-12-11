$ErrorActionPreference = 'Stop'
function Find-Domain($app, [string]$name) {
    for ($i = 0; $i -lt $app.Domains.Count; $i++) {
        $domain = $app.Domains.Item($i)
        if ([string]$domain.Name -ieq $name) { return $domain }
    }
    return $null
}
function Find-Account($domain, [string]$address) {
    for ($i = 0; $i -lt $domain.Accounts.Count; $i++) {
        $account = $domain.Accounts.Item($i)
        if ([string]$account.Address -ieq $address) { return $account }
    }
    return $null
}
try {
    $request = [Console]::In.ReadToEnd() | ConvertFrom-Json
    $app = New-Object -ComObject hMailServer.Application
    if ([string]$request.action -eq 'probe') {
        @{ ok = $true; data = @{ version = [string]$app.Version } } | ConvertTo-Json -Depth 8 -Compress
        exit 0
    }
    $admin = $app.Authenticate('Administrator', [string]$request.password)
    if ($null -eq $admin -or [int]$admin.AdminLevel -ne 2) { throw 'Invalid hMailServer Administrator password' }

    switch ([string]$request.action) {
        'ping' { $result = @{ version = [string]$app.Version } }
        'list' {
            $domains = @()
            for ($i = 0; $i -lt $app.Domains.Count; $i++) {
                $domain = $app.Domains.Item($i)
                $accounts = @()
                for ($j = 0; $j -lt $domain.Accounts.Count; $j++) {
                    $account = $domain.Accounts.Item($j)
                    $accounts += @{ address = [string]$account.Address; active = [bool]$account.Active }
                }
                $domains += @{ name = [string]$domain.Name; active = [bool]$domain.Active; accounts = $accounts }
            }
            $result = @{ domains = $domains }
        }
        'ensure-domain' {
            $name = [string]$request.domain
            if ($name -notmatch '^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$') { throw 'Invalid domain name' }
            $domain = Find-Domain $app $name
            if ($null -eq $domain) {
                $domain = $app.Domains.Add()
                $domain.Name = $name
                $domain.Active = $true
                $domain.Save()
            } elseif (!$domain.Active) {
                throw 'Existing domain is disabled in hMailServer'
            }
            $result = @{ domain = $name }
        }
        'add-domain' {
            $name = [string]$request.domain
            if ($name -notmatch '^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$') { throw 'Invalid domain name' }
            if ($null -ne (Find-Domain $app $name)) { throw 'Domain already exists' }
            $domain = $app.Domains.Add()
            $domain.Name = $name
            $domain.Active = $true
            $domain.Save()
            $result = @{ domain = $name }
        }
        'add-account' {
            $address = [string]$request.address
            $domainName = [string]$request.domain
            if ($address -notmatch '^[a-z0-9][a-z0-9._+-]{0,63}@[a-z0-9.-]+$' -or $address -notlike "*@$domainName") { throw 'Invalid email address' }
            if ([string]$request.newPassword -notmatch '^.{12,}$') { throw 'Password must be at least 12 characters' }
            $domain = Find-Domain $app $domainName
            if ($null -eq $domain) { throw 'Domain not found' }
            if ($null -ne (Find-Account $domain $address)) { throw 'Mailbox already exists' }
            $account = $domain.Accounts.Add()
            $account.Address = $address
            $account.Password = [string]$request.newPassword
            $account.Active = $true
            $account.Save()
            $result = @{ address = $address }
        }
        'ensure-account' {
            $address = [string]$request.address
            $domainName = [string]$request.domain
            if ($address -notmatch '^[a-z0-9][a-z0-9._+-]{0,63}@[a-z0-9.-]+$' -or $address -notlike "*@$domainName") { throw 'Invalid email address' }
            if ([string]$request.newPassword -notmatch '^.{12,}$') { throw 'Password must be at least 12 characters' }
            $domain = Find-Domain $app $domainName
            if ($null -eq $domain) { throw 'Domain not found' }
            $account = Find-Account $domain $address
            if ($null -ne $account) {
                $existing = $app.Authenticate($address, [string]$request.newPassword)
                if ($null -eq $existing -or !$account.Active) { throw 'Mailbox already exists with different credentials or is disabled' }
            } else {
                $account = $domain.Accounts.Add()
                $account.Address = $address
                $account.Password = [string]$request.newPassword
                $account.Active = $true
                $account.Save()
            }
            $result = @{ address = $address }
        }
        'set-password' {
            $domain = Find-Domain $app ([string]$request.domain)
            if ($null -eq $domain) { throw 'Domain not found' }
            if ([string]$request.newPassword -notmatch '^.{12,}$') { throw 'Password must be at least 12 characters' }
            $account = Find-Account $domain ([string]$request.address)
            if ($null -eq $account) { throw 'Mailbox not found' }
            $account.Password = [string]$request.newPassword
            $account.Save()
            $result = @{ address = [string]$request.address }
        }
        'delete-account' {
            $domain = Find-Domain $app ([string]$request.domain)
            if ($null -eq $domain) { throw 'Domain not found' }
            $account = Find-Account $domain ([string]$request.address)
            if ($null -eq $account) { throw 'Mailbox not found' }
            $account.Delete()
            $result = @{ address = [string]$request.address }
        }
        default { throw 'Unknown action' }
    }
    @{ ok = $true; data = $result } | ConvertTo-Json -Depth 8 -Compress
} catch {
    @{ ok = $false; error = [string]$_.Exception.Message } | ConvertTo-Json -Compress
    exit 1
}
