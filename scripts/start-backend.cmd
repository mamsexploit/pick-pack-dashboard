@echo off
setlocal
cd /d "%~dp0\.."
if not exist .env (
  echo File .env belum ada. Jalankan npm run setup:public dan isi WMS_COOKIE.
  exit /b 1
)
node --env-file=.env server.mjs --public
