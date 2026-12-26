@echo off
setlocal
title RM Imports - Loja local
set "loja=%~dp0"
if not exist "%loja%scripts\preview-local.mjs" set "loja=%SystemDrive%\dev\projects\RM-Imports\"
if not exist "%loja%scripts\preview-local.mjs" (
  echo Nao encontrei a loja. Abra este arquivo na pasta do projeto RM-Imports.
  goto falha
)
cd /d "%loja%" || goto falha
set "runtime=node.exe"
if exist "%ProgramFiles%\nodejs\node.exe" set "runtime=%ProgramFiles%\nodejs\node.exe"
if not exist "node_modules\vite\package.json" (
  echo Dependencias ausentes. Rode npm install na pasta da loja e tente de novo.
  goto falha
)
echo Iniciando a RM Imports. Deixe esta janela aberta...
if /i "%~1"=="--check" (
  "%runtime%" "scripts\preview-local.mjs" --check
  exit /b
)
"%runtime%" "scripts\preview-local.mjs"
if errorlevel 1 goto falha
exit /b 0

:falha
echo.
echo A loja nao iniciou. Se precisar de ajuda, envie uma foto desta janela.
pause
exit /b 1
