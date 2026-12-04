@echo off
rem Starts PhysioCoach (server + website) and opens it in the browser.
rem If the server is already running it is restarted, so it always runs the latest code.
cd /d "%~dp0physio-system"
for /f "tokens=5" %%P in ('netstat -ano ^| findstr /r /c:":8080 .*LISTENING"') do (
  echo Stopping the old PhysioCoach server ^(process %%P^)...
  taskkill /F /PID %%P >nul 2>&1
)
start "PhysioCoach backend" cmd /k "call .claude\run-backend.cmd"
netstat -ano | findstr /r /c:":5173 .*LISTENING" >nul || start "PhysioCoach website" cmd /k "cd frontend && npm run dev"
echo Starting PhysioCoach... the browser opens in about 40 seconds.
timeout /t 40 /nobreak >nul
start "" http://localhost:5173/
