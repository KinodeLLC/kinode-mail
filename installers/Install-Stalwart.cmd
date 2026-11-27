@echo off
setlocal
if /i "%~1"=="--dry-run" goto :preview
where docker >nul 2>&1
if errorlevel 1 goto :missing
docker container inspect kinode-mail-stalwart >nul 2>&1
if not errorlevel 1 goto :occupied
for %%V in (kinode-mail-stalwart_config kinode-mail-stalwart_messages) do (
  docker volume inspect %%V >nul 2>&1
  if not errorlevel 1 goto :occupied
)
set "apply=docker compose --project-name kinode-mail-stalwart -f - up --detach"
goto :manifest
:preview
set "apply=findstr .*"
:manifest
(
echo name: kinode-mail-stalwart
echo services:
echo   mail:
echo     image: docker.io/stalwartlabs/stalwart@sha256:ed3153af935f0125ed0424b2a6d7d5891915a9249189dda76860a27f906b64ea
echo     container_name: kinode-mail-stalwart
echo     init: true
echo     restart: unless-stopped
echo     ports:
echo       - "25:25"
echo       - "127.0.0.1:8443:443"
echo       - "465:465"
echo       - "993:993"
echo       - "127.0.0.1:8081:8080"
echo     volumes:
echo       - config:/etc/stalwart
echo       - messages:/var/lib/stalwart
echo volumes:
echo   config: {}
echo   messages: {}
) | %apply%
if errorlevel 1 goto :failed
if /i "%~1"=="--dry-run" exit /b 0
echo Open http://127.0.0.1:8081/admin on the Docker host.
echo Run docker logs kinode-mail-stalwart locally for the temporary administrator password.
pause
exit /b 0
:missing
echo Install Docker with Linux containers and the Compose v2 plugin, then run this launcher again.
goto :error
:occupied
echo A mail container or data volume already exists for this installation. Manage it with Docker.
goto :error
:failed
echo Docker Compose could not start Stalwart. Check Docker access and port availability.
:error
pause
exit /b 1
