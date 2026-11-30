@echo off
rem Runs tribaton.py with the first working Python: python, then the py launcher.
rem "where python" also finds the Microsoft Store stub, so each one is tried before it is chosen.
python -c "import sys; sys.exit(sys.version_info < (3, 9))" >nul 2>nul && goto python
py -3 -c "import sys; sys.exit(sys.version_info < (3, 9))" >nul 2>nul && goto py
echo tribaton: Python 3.9+ was not found on PATH. Install it from python.org. 1>&2
exit /b 9009
:python
python "%~dp0..\tribaton.py" %*
exit /b %errorlevel%
:py
py -3 "%~dp0..\tribaton.py" %*
exit /b %errorlevel%
