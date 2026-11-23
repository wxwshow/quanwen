@echo off
cd /d "%~dp0"
call npm run start
if errorlevel 1 pause
