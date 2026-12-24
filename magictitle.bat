@echo off
where node >nul 2>&1
if errorlevel 1 (
  echo Node.js 22 or newer is required to run MagicTitle.
  echo Download it from https://nodejs.org/
  exit /b 1
)
for /f "delims=" %%v in ('node -p "process.versions.node.split('.')[0]"') do set NODE_MAJOR=%%v
if %NODE_MAJOR% LSS 22 (
  echo Node.js 22 or newer is required ^(found v%NODE_MAJOR%^).
  echo Download it from https://nodejs.org/
  exit /b 1
)
if exist "%~dp0dist\magictitle.mjs" (
  node "%~dp0dist\magictitle.mjs" %*
) else (
  node "%~dp0src\index.js" %*
)
