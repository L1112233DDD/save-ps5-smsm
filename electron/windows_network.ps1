[CmdletBinding()]
param(
    [ipaddress]$ConsoleAddress,
    [uint32]$ExpectedIndex,
    [guid]$ExpectedGuid = [guid]::Empty,
    [string]$ExpectedProfileName,
    [ValidateSet('Public', 'Private')][string]$NetworkCategory
)

$changing = [bool]$NetworkCategory
if ($changing) { $env:PSModulePath = [IO.Path]::Combine($PSHOME, 'Modules') }
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)

try {
    $route = Find-NetRoute -RemoteIPAddress $ConsoleAddress.IPAddressToString | Select-Object -First 1
    if (!$route) { throw 'Windows could not find a route to the selected PS5.' }
    $adapter = Get-NetAdapter -InterfaceIndex $route.InterfaceIndex
    if ($changing -and ($adapter.ifIndex -ne $ExpectedIndex -or [guid]$adapter.InterfaceGuid -ne $ExpectedGuid)) {
        exit 20
    }

    $profiles = @(Get-NetConnectionProfile -InterfaceIndex $adapter.ifIndex -ErrorAction SilentlyContinue)
    $profile = if ($profiles.Count -eq 1) { $profiles[0] }
    $category = if ($profile) { [string]$profile.NetworkCategory } else { 'Unknown' }
    if ($NetworkCategory) {
        if ($category -notin @('Public', 'Private')) { exit 24 }
        if ([string]$profile.Name -cne $ExpectedProfileName) { exit 26 }
        if ($category -ne $NetworkCategory) {
            Set-NetConnectionProfile -InputObject $profile -NetworkCategory $NetworkCategory -Confirm:$false
        }
        exit 0
    }

    $name = [Management.Automation.WildcardPattern]::Escape($adapter.Name)
    $binding = @(Get-NetAdapterBinding -Name $name -ComponentID ms_tcpip6 -ErrorAction SilentlyContinue |
        Where-Object { $_.Name -eq $adapter.Name })
    if ($binding.Count -gt 1) { throw 'Windows could not identify the IPv6 binding on this adapter.' }
    $bindingAvailable = $binding.Count -eq 1
    $bindingEnabled = $bindingAvailable -and [bool]$binding[0].Enabled

    $registryPath = 'HKLM:\SYSTEM\CurrentControlSet\Services\Tcpip6\Parameters'
    try { $registry = Get-ItemProperty -LiteralPath $registryPath -ErrorAction Stop }
    catch [Management.Automation.ItemNotFoundException] { $registry = $null }
    $disabledComponents = if ($null -ne $registry) { [uint32]([int64]$registry.DisabledComponents -band 4294967295) } else { [uint32]0 }
    $systemDisabled = ($disabledComponents -band 16) -ne 0
    $linkLocal = if ($bindingEnabled) {
        Get-NetIPAddress -InterfaceIndex $adapter.ifIndex -AddressFamily IPv6 -AddressState Preferred -ErrorAction SilentlyContinue |
            Where-Object { ([ipaddress]$_.IPAddress).IsIPv6LinkLocal } |
            Select-Object -ExpandProperty IPAddress -First 1
    }
    [ordered]@{
        interfaceIndex = [uint32]$adapter.ifIndex
        interfaceGuid = ([guid]$adapter.InterfaceGuid).ToString()
        interfaceAlias = [string]$adapter.Name
        profile = $category
        profileName = [string]$profile.Name
        ipv6Enabled = [bool]$bindingEnabled
        ipv6BindingAvailable = [bool]$bindingAvailable
        ipv6SystemDisabled = [bool]$systemDisabled
        linkLocalAddress = [string]$linkLocal
    } | ConvertTo-Json -Compress
} catch {
    [Console]::Error.WriteLine($_.Exception.Message)
    exit 1
}
