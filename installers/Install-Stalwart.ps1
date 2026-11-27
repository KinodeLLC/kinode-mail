[CmdletBinding()]
param([switch]$DryRun)

$ErrorActionPreference = 'Stop'
$compose = @'
name: kinode-mail-stalwart
services:
  mail:
    image: docker.io/stalwartlabs/stalwart@sha256:ed3153af935f0125ed0424b2a6d7d5891915a9249189dda76860a27f906b64ea
    container_name: kinode-mail-stalwart
    init: true
    restart: unless-stopped
    ports:
      - "25:25"
      - "127.0.0.1:8443:443"
      - "465:465"
      - "993:993"
      - "127.0.0.1:8081:8080"
    volumes:
      - config:/etc/stalwart
      - messages:/var/lib/stalwart
volumes:
  config: {}
  messages: {}
'@
if ($DryRun) {
    Write-Output $compose
    return
}
Get-Command docker -ErrorAction Stop | Out-Null
$containers = docker container ls --all --format '{{.Names}}'
if ($LASTEXITCODE -ne 0) { throw 'Start Docker before running the launcher.' }
if ($containers -contains 'kinode-mail-stalwart') { throw 'The mail container already exists. Manage it with Docker.' }
$volumes = docker volume ls --format '{{.Name}}'
if ($LASTEXITCODE -ne 0) { throw 'Could not list Docker volumes.' }
if ($volumes -contains 'kinode-mail-stalwart_config' -or $volumes -contains 'kinode-mail-stalwart_messages') {
    throw 'A data volume already exists for this installation. Use the existing deployment or restore it manually.'
}
$compose | docker compose --project-name kinode-mail-stalwart -f - up --detach
if ($LASTEXITCODE -ne 0) { throw 'Docker Compose could not start Stalwart. Check Docker access and port availability.' }
Write-Output 'Open http://127.0.0.1:8081/admin on the Docker host. Run docker logs kinode-mail-stalwart locally for the temporary administrator password.'
