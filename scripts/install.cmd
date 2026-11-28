@echo off
rem Lanceur double-clic : contourne la politique d'execution des scripts pour ce seul appel.
rem Exemples :  install.cmd -Role Server -Lan     |     install.cmd -Role Agent -Server http://192.168.1.10:8731 -Token XXXX
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0install.ps1" %*
exit /b %ERRORLEVEL%
