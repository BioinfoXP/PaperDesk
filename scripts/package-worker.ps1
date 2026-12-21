$ErrorActionPreference = 'Stop'
python -m PyInstaller --noconfirm --clean --onedir --name pdf-worker --distpath worker/dist --workpath worker/build --exclude-module numpy --exclude-module scipy --exclude-module pandas --exclude-module matplotlib --exclude-module tkinter --exclude-module pytest --exclude-module IPython --exclude-module lxml worker/pdf_worker.py
if ($LASTEXITCODE -ne 0) { throw 'PDF worker build failed' }
