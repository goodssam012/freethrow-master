@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo.
echo  =========================================
echo    자유투 마스터 - 웹캠 자세 교정 프로그램
echo  =========================================
echo.
where python >nul 2>nul
if %errorlevel%==0 (
  echo  브라우저가 열리면 카메라를 '허용'해 주세요.
  echo  이 창을 닫으면 프로그램이 종료됩니다.
  start "" http://localhost:8000/index.html
  python -m http.server 8000
) else (
  echo  파이썬이 없어 파일로 바로 엽니다. 크롬이나 엣지를 쓰세요.
  start "" "%~dp0index.html"
)
