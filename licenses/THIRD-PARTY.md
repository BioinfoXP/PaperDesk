# Third-party components

PaperDesk is delivered for the user's personal, local use.

- OpenAI Sign-in with ChatGPT DevKit: copyright 2026 OpenAI. See Sign-in-with-ChatGPT-LICENSE.txt and Sign-in-with-ChatGPT-NOTICE.txt. Source copied from the official openai/sign-in-with-chatgpt-devkit repository, with marked multimodal input changes in vendor/siwc/responses.ts and vendor/siwc/types.ts. No commercial rights are granted by that license.
- PyMuPDF / MuPDF: AGPL/commercial dual license. This build uses the AGPL distribution. See PyMuPDF-COPYING.txt. The PDF worker's full application source and build instructions are included with the PaperDesk source package. Upstream source: https://github.com/pymupdf/PyMuPDF and https://mupdf.com/ .
- Python 3.12: Python Software Foundation License. See Python-LICENSE.txt. Upstream source: https://www.python.org/downloads/source/ .
- PyInstaller: GPL with bootloader exception. See PyInstaller-COPYING.txt. Upstream source: https://github.com/pyinstaller/pyinstaller .
- Electron: MIT; Chromium and bundled components: see LICENSE.electron.txt and LICENSES.chromium.html in the portable directory. Upstream source: https://github.com/electron/electron .
- React, React DOM, Lucide React: bundled in the renderer; see renderer dependency license copies.
- @xmldom/xmldom: MIT; parses bounded WebDAV directory listings. See WebDAV-XML-LICENSE.txt. DTDs and external entities are rejected before parsing.
- react-markdown, remark-gfm and their dependency closure: bundled in the renderer; see Renderer-Markdown-LICENSES.txt. Raw HTML is disabled and remote images are not loaded by the Markdown component.
- OpenAI JavaScript SDK, jose, proper-lockfile, yazl and their dependencies retain their licenses in node_modules within app.asar. Dependency versions are recorded in package-lock.json.

The synthetic validation PDF and local test-server summaries are software test fixtures. They are not research findings. Downloaded research papers used during parsing verification are not included in the distribution.

- docx, fflate, image-size and diff: MIT; used for editable manuscript export, bounded table import, image sizing and text differences. Licenses are retained with packaged dependencies.
- Pillow: HPND; WebP preview conversion in the bundled worker. See Pillow-LICENSE.txt.
