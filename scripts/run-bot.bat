@echo off
rem Chay bot va TU CHAY LAI neu bot dung bat thuong (ma 0 = dung binh thuong / da co bot khac chay, ma 2 = cau hinh sai).
rem Duoc goi boi "Dieu khien bot\1. Chay bot.vbs" va muc tu chay khi mo may. Nhat ky: bot.log (node tu ghi).
cd /d "%~dp0.."
set "BOT_LOG=%cd%\bot.log"
:loop
node src\bot.js
set "CODE=%errorlevel%"
if "%CODE%"=="0" goto end
if "%CODE%"=="2" goto end
rem Cho 10 giay roi chay lai (ping thay cho timeout vi cua so chay an)
ping -n 11 127.0.0.1 >nul
goto loop
:end
