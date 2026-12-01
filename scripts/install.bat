@echo off
rem Cai dat lan dau: kiem tra Node.js va cai thu vien cho bot. Goi tu "Dieu khien bot\0. Cai dat lan dau.vbs".
cd /d "%~dp0.."
title Cai dat Shop Bot
echo ==============================================
echo   CAI DAT SHOP BOT (lan dau)
echo ==============================================
echo.
where node >nul 2>nul
if errorlevel 1 (
  echo [LOI] May chua co Node.js.
  echo Hay cai Node.js ban LTS tai https://nodejs.org roi bam lai nut "0. Cai dat lan dau".
  echo.
  pause
  exit /b 3
)
for /f "tokens=1 delims=." %%v in ('node -p "process.versions.node"') do set "NODE_MAJOR=%%v"
if not "%NODE_MAJOR%"=="24" (
  echo [LOI] Phien ban Node.js chua duoc kiem thu. Hay cai Node.js 24 LTS tai https://nodejs.org
  echo.
  pause
  exit /b 4
)
echo Node.js: OK
echo Dang cai thu vien (can mang Internet, khoang 1-3 phut)...
echo.
call npm ci --omit=dev --no-audit --no-fund
if errorlevel 1 (
  echo.
  echo [LOI] Cai thu vien that bai. Kiem tra mang Internet roi thu lai.
  echo Neu van loi, chup man hinh nay gui cho ky thuat.
  echo.
  pause
  exit /b 5
)
echo.
echo ==============================================
echo   XONG! Tiep theo: bam "7. Cai dat ban dau"
echo ==============================================
echo.
pause
exit /b 0
