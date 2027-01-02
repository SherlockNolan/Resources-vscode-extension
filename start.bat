@echo off
setlocal
cd /d "%~dp0"
if not exist node_modules call pnpm install --frozen-lockfile
if errorlevel 1 exit /b 1
if /i "%1"=="check" (
 call pnpm run check && call pnpm run build && call pnpm test
 exit /b
)
if /i "%1"=="package" (
 call pnpm run package
 exit /b
)
call pnpm run build
if errorlevel 1 exit /b 1
call code --new-window --extensionDevelopmentPath="%CD%" "%CD%\.vscode\Resources.code-workspace"
