# TypePage

**English** · [简体中文](README.md) · [繁體中文](README.zh-TW.md) · [日本語](README.ja.md)

TypePage turns EPUB, MOBI, AZW3, and TXT files into searchable PDFs. Edit chapters, change the title, author, or cover, and adjust the layout of the entire book. You can work offline without signing in. TypePage keeps the original file intact and saves your edits in a local draft.

![TypePage workspace](docs/screenshots/workbench.en.png)

[Home in dark mode](docs/screenshots/start.png) · [Home in light mode](docs/screenshots/start-light.png) · [Batch conversion](docs/screenshots/batch.png) · [Batch layout preview](docs/screenshots/batch-preview.en.png) · [Source and preview](docs/screenshots/source.png) · [Cover design](docs/screenshots/cover.png) · [AI layout assistant](docs/screenshots/assistant.png) · [PDF preview](docs/screenshots/pdf.png) · [Sample PDF](docs/edited-sample.pdf)

## Export your first PDF

If the app opens in Chinese, click the palette icon in the upper-right corner and choose **Language → English**.

1. On the home screen, click **Open sample book** or drag an EPUB, MOBI, AZW3, or TXT file into the window.
2. Select a chapter in the left sidebar. Use **Search book** to find text or **Images** to browse illustrations and jump to the chapters that contain them.
3. Choose **Style → Uniform styles**, then go to **Text → Body** to set the font and size. For English text, change the **Latin** font. Body text, chapter headings, and quotations have separate settings.
4. Under **Page**, select A4, A5, B5, or a custom paper size. Set the orientation, margins, binding space, headers, and footers. To reuse these settings, open the presets menu on the toolbar and choose **Save as preset**. In narrow windows, the bookmark icon opens this menu.
5. Switch to **PDF preview** to check the cover, page breaks, illustrations, and page count. Click **Export PDF** and choose where to save it. TypePage waits for the latest layout to finish and checks that the preview is up to date. If you cancel the save dialog, your work stays open.

**Quick preview** shows the current chapter as a continuous scroll, which makes it useful for adjusting fonts and spacing. **PDF preview** shows the printed pages of the entire book. Zoom affects only the view. For books over 120,000 words, TypePage defers full-book layout in Quick preview until you switch to PDF preview or export.

## Batch conversion

1. On the home screen, click **Batch convert** or press `Ctrl+Shift+B`. Choose **Add books** to select multiple files or **Add folder** to include a folder and its subfolders. You can also drag books or folders into the window. Each batch can contain up to 5,000 books. TypePage skips duplicate paths.
2. Before starting, you can remove individual books. If the queue contains several formats, click **Select formats** next to **Clear queue**, check the formats you want, and click **Keep selected formats**. For example, uncheck TXT to skip text notes stored alongside EPUB files. Removing items from the queue leaves the files on disk.
3. A new queue starts with the layout from the single-book workspace and enables **Uniform styles** by default. Use **Text**, **Page**, and **Style** to adjust fonts, sizes, paper, margins, headers, footers, and page breaks, or choose a preset. Changes apply only to the batch. For books in English, set the **Latin** font. Turn on **Use local drafts** to include previous text and cover edits. By default, TypePage reads the original files and detects the encoding of TXT files automatically.
4. Click a **book title** or **Preview** in any row to try the layout on that book. The PDF on the left updates as you change settings. Use the arrows beside the title to switch books, or click the title at the top to search by filename or path. Your trial settings carry over when you switch books.
5. Click **Apply to all** to use the layout for every book in the queue. Choose **Back to queue** to discard your trial changes. Previewing and applying settings leave the output folder untouched.
6. Choose a folder under **Save to** and click **Start conversion**. TypePage processes one book at a time and creates a separate PDF for each. If a filename already exists, TypePage adds a number, as in `Book.pdf` and `Book (2).pdf`. From a completed row, you can open the PDF or show it in its folder.
7. The bottom bar shows how many books TypePage has processed and how many succeeded or failed. The percentage is an estimate based on each book’s processing stage. If a book fails, conversion continues with the next one. Click **Failed only** to investigate, then **Retry failed** after fixing the problem. After canceling, choose **Resume** to process only unfinished books. **Convert all again** creates a new set of PDFs.

TypePage locks the queue and layout while a batch is running. Once the batch finishes, you can return to the single-book workspace. The queue and output folder selection stay available until you close the window. Exported PDFs remain in the destination folder.

### Check the layout

![Batch layout preview](docs/screenshots/batch-preview.en.png)

- The preview opens on the body text. If the cover is enabled, click the cover icon at the bottom to view the first page, then switch back to the text. The bottom controls let you turn pages, enter a page number, fit the whole page, or fit the width. To zoom, hold Ctrl or ⌘ and scroll.
- Preview and export use the same layout engine and draft settings. Wait for the preview to finish updating before applying the layout. If a book is damaged, you can retry it or switch to another book.
- The preview has its own undo and redo history. After applying the layout, undo once in the queue to restore the entire previous layout. You can preview completed or failed books, too. Applying the layout queues every book again and keeps all existing PDFs.
- You can also skip the preview, set the layout directly in the queue, and start converting.

## Language, appearance, and window size

Click the palette icon in the upper-right corner. Under **Language**, choose English, 简体中文 (Simplified Chinese), 繁體中文 (Traditional Chinese), or 日本語 (Japanese). The interface switches immediately and the book stays in its original language.

In the same menu, choose **Light**, **Dark**, or **System** and an accent color. TypePage remembers your choices when you restart. The app theme and editor preview colors leave PDF colors unchanged.

On Windows, the window controls share a row with the app toolbar. Drag an empty part of the bar to move the window. Press the left `Alt` key on its own to open the app menu. See the Windows title bar in [light mode](docs/screenshots/windows-light.png) and [dark mode](docs/screenshots/windows-dark.png).

The minimum window size is 760 × 560. In narrower windows, some toolbar labels collapse into icons. Hover over an icon to see its label. In the single-book workspace, use the toolbar or sidebar to open the table of contents and layout settings. In the batch workspace, when the available width falls below 900 pixels, click **Layout** on the top bar to open the sidebar and press Esc to close it. The preview tries to keep your reading position as you resize the window. See the [narrow window](docs/screenshots/batch-narrow.png) and [batch workspace in dark mode](docs/screenshots/batch-dark.png).

## Edit text and covers

- Click **Edit chapter** on the toolbar. In **Visual** mode, you can edit text, insert paragraphs, and apply bold or italic styling. Pasting inserts plain text only. **Find and replace** works within the current chapter.
- Switch to **Source** to edit the HTML of the chapter body. Keep internal image paths and link anchors intact. TypePage filters out scripts, unsafe attributes, and external resources. Wide windows show a side-by-side preview by default. In narrower windows, you can open it manually. The right pane has its own color and zoom controls.
- Click **Apply changes** to save the current chapter. To change the title, author, or cover, click the cover thumbnail in the table of contents or **Book & cover** on the toolbar. Keep the original cover, choose **Forest**, **Clay**, or **Night**, or upload a JPG, PNG, or WebP image up to 12 MB and 40 megapixels. Click **Save changes**, then use **Style → Show cover** to include or omit the cover in the PDF.

### Local drafts

When you reopen an unchanged book at the same path, TypePage loads its saved draft automatically. Moving, renaming, or replacing the file, or changing TXT import settings, may cause TypePage to use a different draft. For TXT files, check the encoding, **Join wrapped lines**, and **Detect chapter titles** under **Text → Text source** before editing.

Drafts live in `drafts/` under the app’s user data directory and can contain edited chapters and cover images. TypePage stores layout settings, presets, and recent files in `typepage-store.json`. The `user-fonts.json` file records paths to fonts you add, so keep the original font files in place. Clearing recent files leaves drafts intact.

**Book & cover → Restore original → Delete draft** removes all local edits for the current book, including every edited chapter, title, author, and cover. To restore just the cover, choose **Original** and save.

## Adjust the layout with AI

Open a book, then click the sparkles icon labeled **AI layout assistant** in the left sidebar. If `DEEPSEEK_API_KEY` is already set on your device, you can start chatting immediately. Otherwise, enter your [DeepSeek API key](https://platform.deepseek.com/api_keys) and choose **Use for session** or **Encrypt and save on this device**. TypePage uses Electron’s operating system encryption interface to store keys. Clearing a temporary key restores the previous configuration. Your model selection stays on this device.

Try “Set body text to 14 pt, use 1.8 line spacing, and center chapter headings.” Press Enter to send or Shift+Enter for a new line. You can follow up with “Switch to A4 with 20 mm margins on all sides.” TypePage validates and applies the settings, then lists the actual values in the panel. Click **Undo changes** to revert the entire group. You can stop a request while waiting. If you adjust the layout manually, an older reply cannot overwrite your new settings.

- TypePage calls the [DeepSeek chat API](https://api-docs.deepseek.com/) only when you send a message. Choose `deepseek-flash` or `deepseek-v4-pro`. Requests require an internet connection, use your account quota, and may incur charges.
- Each request includes your current message, up to nine recent exchanges, the interface language, and permitted layout parameters. Avoid pasting sensitive information into the chat. TypePage excludes the book, title, cover, local paths, and font list from the data it attaches automatically. Chat history lasts only for the current workspace session.
- The assistant can adjust fonts and spacing for body text, headings, and quotations, as well as paper size, margins, page breaks, and image display. It works with a set of common fonts. If a font is missing and no substitute is available, TypePage skips that change and lets you know. TypePage ignores returned HTML, scripts, and arbitrary file operations. Use the chapter and cover editors to change book content and cover images.

## Keyboard shortcuts

The table uses Windows key names. On macOS, use `⌘` in place of `Ctrl`.

| Where | Shortcut | Action |
| --- | --- | --- |
| Workspace | `Ctrl+O` / `Ctrl+Shift+O` | Open book / Open sample book |
| Home or workspace | `Ctrl+Shift+B` | Batch convert |
| Workspace | `Ctrl+1` / `Ctrl+2` | Quick preview / PDF preview |
| Workspace | `Ctrl+B` | Show or hide the table of contents |
| Workspace | `Ctrl+9` / `Ctrl+8` / `Ctrl+0` | Fit width / Fit page / Actual size |
| Workspace | `Ctrl+E` / `Ctrl+Shift+W` | Export PDF / Close book |
| Workspace or editor | `Ctrl+Z` / `Ctrl+Shift+Z` | Undo / Redo a layout change or edit |
| Chapter editor | `Ctrl+F` / `Ctrl+S` | Find and replace / Apply changes |
| Visual editor | `Ctrl+B` / `Ctrl+I` | Bold / Italic |

## Supported formats and limits

| Input | What TypePage imports |
| --- | --- |
| EPUB | Reflowable EPUB 2 and 3 books, including nested tables of contents, covers, illustrations, and chapter styles |
| MOBI | Text, table of contents, and images from older MOBI files. For hybrid MOBI files with two versions of the text, TypePage prefers the KF8 version to avoid duplicate pages. |
| AZW3 | KF8 chapters, nested tables of contents, stylesheets, covers, and illustrations |
| TXT | Automatic encoding and chapter detection with manual overrides |

- TypePage opens books locally and requires no Calibre installation for conversion. All four formats use the same editing, layout, and PDF export workflow. Edits stay in local drafts and the originals remain unchanged.
- TypePage supports reflowable, DRM-free ebooks. It currently cannot open protected Kindle books, KFX, fixed-layout books, or PDF files, or perform OCR on scans. Text in images remains part of the image. Older MOBI files may lack the structural information needed to preserve font sizes, styles, or nested tables of contents.
- Each input file can be up to 256 MB. EPUB archives can contain up to 6,000 entries and expand to 512 MB. For Kindle books, the limit on decompressed data streams containing text and internal styles is 96 MB. Kindle parsing times out after 90 seconds. Each book can have up to 4,000 chapters and a draft of up to 64 MB.
- If TXT characters look garbled, manually select UTF-8, GB18030 / GBK, or UTF-16 LE / BE. If the book’s styles override a font change, try **Uniform styles**. For missing characters, check whether the font includes the glyphs you need. You can add local TTF, OTF, TTC, or OTC fonts.
- Complex source styles, unusual fonts, and missing images can affect reflow. Review the exported PDF before printing.

## Local development

Use Node.js 22.12 or later and npm. Run the following commands from the project root. The first dependency installation and packaging run may need an internet connection to download Electron and build tools.

```sh
npm ci
npm run sample
npm run icons
npm run dev
```

`npm run sample` generates the sample book and `npm run icons` generates the app icons. TypePage uses Electron, React, TypeScript, and Zustand. Chromium handles layout and printing, and PDF.js displays the preview before export.

### Build and test

```sh
npm run typecheck
npm test
npm run build
npm run test:e2e -- --no-build
npm run test:kindle
npm run test:batch
npm run test:batch-preview
node tests/e2e/batch-workspace.mjs
npm run test:resize
node tests/e2e/edit.mjs
node tests/e2e/appearance.mjs
node tests/e2e/assistant.mjs
node tests/e2e/compatibility.mjs
node tests/e2e/layout.mjs --immediate-quit
```

- `npm run build` runs type checks and writes the build to `out/`. Use `npm start` to launch it.
- `npm run test:e2e` rebuilds the app by default and generates any missing test books. If you pass `--no-build`, make sure `out/` is current. Run `npm run fixtures` to regenerate the test books manually.
- `npm run test:kindle` checks editing, layout, actual font sizes in the PDF, table of contents navigation, and draft recovery after a restart for each of [five original Kindle sample books](tests/fixtures/README.md). Append `-- --exe=release/win-unpacked/TypePage.exe` to test the packaged Windows app. To regenerate these samples during development, install Calibre and run `npm run fixtures:kindle`.
- `npm run test:batch` checks mixed-format queues, text and page dimensions in exported PDFs, filename collisions, cancellation, and retries. `npm run test:batch-preview` checks previewing, switching books, applying and undoing changes, and whether exported page counts match the preview. `node tests/e2e/batch-workspace.mjs "path/to/books"` also checks folder scanning and isolation between the batch and single-book workspaces. `npm run test:resize` checks repeated window resizing and multilingual layouts.
- The optional `node tests/e2e/batch-library.mjs "path/to/books"` test exports every EPUB in the specified folder to a temporary directory, checks each PDF’s page count and first-page dimensions, then removes the test output. Allow enough free disk space for the temporary files.
- On Windows 11, use `node tests/e2e/appearance.mjs --native` to check the home screen title bar colors, draggable area, window control positions, left Alt menu, native dark mode, and theme restoration after a restart.
- The editing and appearance tests cover text, covers, PDF export, themes, and interface languages. End-to-end tests require a graphical desktop. Reports, screenshots, and PDFs in `tests/e2e/artifacts/` may contain material from the test books.
- `node tests/e2e/assistant.mjs` uses temporary keys and simulated responses without calling the live service. Append `--exe=release/win-unpacked/TypePage.exe` to test the packaged Windows app.
- Use `node tests/e2e/real.mjs "path/to/book.epub"` to check fonts, font sizes, and pagination in English-language EPUB, MOBI, and AZW3 books. Replace the example path with one or more local files. This script uses Georgia and Arial.

### Package for each platform

| Build platform | Command | Output |
| --- | --- | --- |
| Windows | `npm run build:win` | x64 NSIS installer |
| macOS | `npm run build:mac` | DMG images for Apple Silicon and Intel |

Packages go to `release/`. After packaging on your machine, run `npm run test:packaged` to check the unpacked app and sample book. You can also run `npm run test:packaged -- "path/to/books"` to test parsing for all EPUB, MOBI, and AZW3 files in a folder and its subfolders. The test also checks PDF export for the first book it finds.

See [electron-builder.yml](electron-builder.yml) for packaging settings. The [acceptance test report (in Simplified Chinese)](docs/ACCEPTANCE.md) lists the platforms tested and the signing and notarization status.

## License

TypePage is licensed under the [GNU General Public License, version 3](LICENSE) only (`GPL-3.0-only`). The full source code is available at [AlwaysApricity/TypePage](https://github.com/AlwaysApricity/TypePage). Third-party dependencies retain their own licenses.
