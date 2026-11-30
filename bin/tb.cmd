@echo off
rem Runs tribaton.py with the first Python found: python, then the py launcher.
where python >nul 2>nul && goto python
where py >nul 2>nul && goto py
echo tribaton: Python 3.9+ was not found on PATH. Install it from python.org. 1>&2
exit /b 9009
:python
python "%~dp0..\tribaton.py" %*
exit /b %errorlevel%
:py
py -3 "%~dp0..\tribaton.py" %*
exit /b %errorlevel%
