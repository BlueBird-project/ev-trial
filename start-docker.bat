@echo off
REM Inicia la aplicación con Docker Compose
cd /d "%~dp0"

REM Verificar si Docker está corriendo
echo Verificando Docker Desktop...
docker ps >nul 2>&1
if errorlevel 1 (
    echo.
    echo ============================================
    echo ERROR: Docker Desktop no está iniciado
    echo ============================================
    echo.
    echo Por favor:
    echo 1. Inicia Docker Desktop
    echo 2. Espera a que esté completamente listo
    echo 3. Ejecuta este script de nuevo
    echo.
    pause
    exit /b 1
)

echo Docker está corriendo. Iniciando servicios con Docker Compose...
docker compose up -d --build

echo.
echo Esperando a que los servicios estén listos (15 segundos)...
timeout /t 15 /nobreak

echo.
echo Abriendo la aplicación web en el navegador...
start http://localhost:5173

echo.
echo ============================================
echo Servicios iniciados correctamente
echo.
echo Frontend: http://localhost:5173
echo Backend API: http://localhost:3001/api
echo.
echo Para detener los servicios, ejecuta:
echo   docker compose down
echo ============================================
pause
