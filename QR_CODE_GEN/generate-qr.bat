@echo off
cd /d "%~dp0"

set /p BASE_URL="Introduce la URL base (ej: http://192.168.1.50:5173): "

if "%BASE_URL%"=="" (
    echo ERROR: Debes introducir una URL base.
    pause
    exit /b 1
)

echo.
echo Instalando dependencias...
call npm install

echo.
echo Generando codigos QR...
call node generate-qr.js %BASE_URL%

echo.
pause
