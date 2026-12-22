# Third-Party Notices

Save Web as PDF is distributed under the repository's MIT License. The built extension also contains the following separately licensed components. Their licenses remain in effect for those components and are copied into `dist/licenses/` and the release ZIP by the build.

## PDF.js (`pdfjs-dist` 6.3.289)

- Project: https://mozilla.github.io/pdf.js/
- Source: https://github.com/mozilla/pdf.js
- License: Apache License 2.0
- Use: locally bundled PDF parsing, rendering, text/annotation inspection, and the local PDF worker used to verify safe final-page bounds
- Distribution notice: the complete Apache License 2.0 text is included as `licenses/pdfjs-apache-2.0.txt`

## pdf-lib 1.17.1

- Project and source: https://github.com/Hopding/pdf-lib
- License: MIT License
- Use: locally bundled update of the final page's PDF page boxes after a safe content boundary is detected
- Copyright: Copyright (c) 2019 Andrew Dillon
- Distribution notice: the complete MIT license text is included as `licenses/pdf-lib-mit.txt`

Neither component is loaded from a network location at runtime. Node.js-only optional packages declared by upstream packages are not included in the Chrome runtime bundle or release ZIP.

## Legacy compatibility and bundled PDF resources

PDF.js's legacy builds include core-js 3.50.0 compatibility code (MIT); its license ships as `licenses/core-js-mit.txt`. Both parser and display code remain inside the local, terminable optimization worker. PDF.js CMaps and standard font data are not shipped: the PDFs it reads are Chrome's own, with every font embedded. WebAssembly/image-decoder paths are disabled; no external decoder is requested.

Upstream PDF.js's advertised legacy support baseline is newer than Chrome 120; the narrower Chrome 120 support claim relies on this project's capability adapter and controlled real-browser tests, and must continue to be checked when PDF.js changes.

## Phosphor Icons 2.1.1

- Project and source: https://github.com/phosphor-icons/core
- License: MIT License
- Copyright: Copyright (c) 2023 Phosphor Icons
- Use: four unmodified icons of the "regular" weight in the popup: `icons/arrow-u-up-left.svg`, `icons/caret-down.svg`, `icons/gear.svg` and `icons/globe.svg`
- Distribution notice: the complete MIT license text is included as `licenses/phosphor-icons-mit.txt`

The other icons are original project assets under the repository's MIT License.

## Noto Sans Regular

- Source: https://github.com/notofonts/noto-fonts/blob/main/hinted/ttf/NotoSans/NotoSans-Regular.ttf (version 2.008)
- Copyright: 2018 The Noto Project Authors
- License: SIL Open Font License 1.1, included unmodified as `fonts/OFL.txt`
- Use: locally loaded, embedded-by-Chromium font for canonical ASCII URLs and ISO-style export timestamps. Unicode source URLs retain valid percent-encoded/punycode characters. Source-page Unicode text is still handled by Chrome's normal print pipeline.
- Modification: since 0.6.0 the font file is reduced to the characters these lines can contain (ASCII and the Latin ligatures), 24 KB instead of 556 KB. The hinting is kept, because without it older Chrome versions space the text differently. It was made with fontTools 4.67.0:

  ```bash
  pyftsubset NotoSans-Regular.ttf --unicodes=U+0020-007E,U+FB00-FB06 --hinting
  ```
