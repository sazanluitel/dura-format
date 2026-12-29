# AGENT.md — PDF Sign & Stamp

Read this whole file before doing anything. It is the source of truth for what this project is, what has already been decided, and how to work on it. When this file and your own assumptions disagree, this file wins. When the user's latest instruction disagrees with this file, the user wins, and you update this file to match.

---

## 1. What this project is

A PDF tool for signing, stamping, annotating and rearranging PDF pages. It runs fully offline: no PDF or image ever leaves the user's computer.

**Reference:** a single, working file, `legacy/pdf-sign-stamp.html` (≈720 lines, vanilla JS, no build step). It is the reference implementation. Every feature in it works and has been tested. Since Phase 1 the app itself lives in `src/` (see section 9).

**Goal:** turn it into one codebase that ships as:
1. a **PWA** (installable web app, hosted on the user's own server over HTTPS), and
2. a **Tauri 2 desktop app** for Windows, macOS and Linux that can be set as the **default PDF app**.

Over time it grows into a general PDF toolkit (merge, split, compress, passwords…).

**Direction since 2026-12-16 (user's decision):** Dura Format becomes a **PDF and image super app**, built in two parts:
1. **Viewer first:** a polished PDF viewer and image viewer, opened from a **Home hub** (recent files, drop zone, grid of all tools). Signing, stamping and annotating become an **Edit** mode inside the PDF viewer instead of the first screen.
2. **Tools second:** converting to and from PDF, compressing PDFs, and image tools (compress, resize, convert, crop, strip metadata, batch).

Everything stays offline. The phases are in section 8 (Phase 6 onwards).

The user is an engineer, works on Windows, and is in Nepal. Text input must support **Nepali (Devanagari)**.

---

## 2. Rules for the agent

1. **Work one phase at a time** (section 8). Finish it, show the result, and wait for the user before starting the next.
2. **Feature parity first.** Porting must not change behaviour. If the reference file does something, the new code does the same thing, unless the user says otherwise.
3. **Do not re-add removed features** (section 4). The user removed them deliberately.
4. **Do not add features nobody asked for.** Suggest them in one line, and let the user decide.
5. **Licences:** only permissive dependencies (MIT, Apache-2.0, BSD, ISC). **Never** GPL or AGPL (MuPDF is AGPL, so never use it). Ask before adding any dependency that is more than a small utility.
6. **Keep the UI professional** (section 6). No emoji anywhere in the UI. No playful wording.
7. **Run the tests** before saying something works. For anything visual, check the exported PDF, not only the screen.
8. **Small commits** with clear messages, one logical change each.
9. When you finish a phase, update section 9 (Status) of this file.
10. Explain things to the user in plain language. They are an engineer but want short, direct answers.
11. **Build the Windows installer only when the user asks for it** (user's rule, 2026-12-17). Not after each change, and not as a final step of a task. See section 7.1 for how.

---

## 3. Current features (reference: `pdf-sign-stamp.html`)

### 3.1 Opening and layout
- (Phase 3, user's decision) There is no Open button in the toolbar. A PDF is opened from the empty screen or by dropping it on the window; dropping a PDF while one is open replaces it (since Phase 8 it asks first if there are unsaved changes, like Open with and Home's Choose file).
- Open a PDF with the button in the empty canvas, by dropping a PDF anywhere on the window, or with the folder icon at the far left of the toolbar (to open another PDF later).
- All pages render one below another. Each page is labelled **"Page N of M"**.
- Zoom from 50% to 300% (default 130%).
- (2026-12-16, user's request: "like Acrobat Reader, tools hidden until needed") **Layout:** a narrow **rail** on the left (**Home**, **Pages**, **Tools**, **Sign**, **Annotate**; **Settings** at the bottom) and the document taking the rest of the window. Nothing else is open at start.
  - The rail works like tabs (user's request 2026-12-23): Home is marked only while Home shows with no panel open; clicking **Home** closes any panel and always goes to Home (Back returns to the document). No app mark at the top (removed at the user's request).
  - Pages, Tools, Sign and Settings each open a **panel** (296 px) beside the rail; clicking the same rail button or the panel's × closes it. Only one panel is open at a time. On windows narrower than 760 px the panel floats over the pages. Panels: **All tools** (the tool tiles, section 3.14), **Sign and stamp** (Units switch and the Images library, section 3.2), **Settings** (Theme, "Files stay on this computer"). Adding images (upload or drop) opens the Sign and stamp panel. `src/ui/shell.ts`.
  - **Annotate** shows the annotation tools (select, text, pen, highlighter, line, arrow, rectangle, eraser, colours, tool options, Clear) as a **second row** under the top bar; clicking it again hides them and goes back to Select. Choosing a tool by keyboard (T, P, H, ...) or selecting a text box shows the row too. Disabled with no PDF open and in Multi page view.
- Top bar: the document name on the left; on the right copy-to-all-pages and delete (only when an item is selected), undo, redo, Print, **Save**.

### 3.2 Image library (signatures, stamps, logos — any image)
- **Upload multiple images** at once (PNG, JPG, WebP), via the upload area, the **+ Add** button, or by dropping images on the window or the upload area.
- Images are used **exactly as uploaded**. The only processing: images are scaled to at most 1600 px on the long side, and fully transparent margins are trimmed. *There is no background removal* (it was removed on purpose).
- Shown as a **grid of small square tiles** (4 per row). Hovering a tile shows a small × to delete it (also deletes its copies on the pages).
- A **search box** appears when there are more than 9 images (filters by file name).
- One **size panel** at the top of the library, for the image last clicked: small live preview, name, and **W** and **H** inputs in the current unit. Width and height are independent (no aspect lock). Changing them updates the preview and every placed copy that has not been individually resized.
- Default size for a new image: **40 mm on its long side**, proportional.
- Library and sizes are remembered in the browser (`localStorage` keys: `ss-lib`, `ss-unit`). Older keys `ss-sign`, `ss-stamp`, `ssz-sign`, `ssz-stamp` are migrated into the library once.

### 3.3 Placing images ("carry it on the cursor")
- **Click a tile** to make it **active** (blue ring). The tile is then carried on the cursor: a translucent preview of the image at its real size follows the mouse **only while the mouse is over a page**. The normal cursor is hidden over pages while carrying.
- **Single click** on a page places a copy **once** and releases the image (changed in Phase 3 at the user's request, like Word's Format Painter).
- **Double-click a tile** to keep it active (double blue ring): every click on a page places a copy until it is released.
- **Right-click** on a page places the **last used image** again at that spot, without making it active. The last used image is the one most recently made active or placed; it is kept in memory only (not saved between visits). With no last used image, right-click opens the browser's normal menu.
- **Esc**, clicking the active tile again, or choosing any toolbar tool releases it. Double-clicking a page has no special meaning any more.
- Tiles can also be dragged and dropped onto a page.
- Uploading never makes an image active; the user clicks it first (user's decision in Phase 3).

### 3.4 Placed items (images and text)
- Click to select. Selected items show thin blue corner handles, a round rotate handle above, and a small round delete button.
- **Move:** drag. Arrow keys nudge 1 pt (Shift: 10 pt).
- **Resize:** drag any corner. Free width and height (Shift keeps proportions). The opposite corner stays fixed, including when the item is rotated. Resizing gives that one copy its own size; others keep the library default.
- **Rotate:** drag the rotate handle. It snaps to 0°, 90°, 180° and 270° within 3°; Shift snaps to 15° steps. Keys `[` and `]` rotate 1° (Shift: 15°).
- **Delete:** the × button, Delete or Backspace.
- **Copy to all pages:** copies the selected item (with its position, size and rotation) to every other page.

### 3.5 Text tool
- Click on a page to create a text box, type immediately, Enter for a new line. Empty boxes are removed when you click away.
- Double-click (or Enter when selected) to edit again.
- Options shown in the toolbar while the text tool is active or a text box is selected: font (**Sans** = Inter, **Serif** = Georgia, **Handwriting** = Caveat — all with **Noto Sans Devanagari** as fallback), size in pt, bold, colour. Changing them updates the selected text box.
- Dragging the text box's corner scales the font size.

### 3.6 Drawing tools
- **Pen**, **Highlighter** (35% opacity), **Line**, **Arrow**, **Rectangle**, **Eraser**.
- Colour dots: `#111111`, `#1d3fb8`, `#c81e1e`, `#15803d`, `#facc15`, plus a rainbow dot for any custom colour.
- A size slider, remembered **per tool** (defaults: pen 2, highlighter 14, line/arrow/rect 2, eraser 16, in pt).
- Shift while drawing a line or arrow snaps to 15° steps.
- The **eraser erases only drawings**, never the PDF itself or placed images and text.
- Drawings live on a separate ink layer per page, which is shown and exported with **multiply** blending, so highlights sit under the page text.

### 3.7 Tool cursors
- Pen: pencil icon whose tip is the current colour; the hotspot is at the tip.
- Highlighter: marker icon with a colour bar.
- Text: I-beam with a small coloured "T".
- Eraser: a circle the actual size of the eraser (follows size and zoom).
- Line, arrow, rectangle: crosshair. Select: normal arrow, move cursor over items.
- All cursors are SVG data URLs with a white outline so they stay visible on dark areas.

### 3.8 Page tools
A small vertical column of icon buttons beside each page's top-right corner, sticky while scrolling a tall page; it tucks inside the page edge when there is no room beside it. Tooltips:
- **Delete this page** (×). Disabled when only one page is left.
- **Move page up / Move page down.** Disabled on the first / last page.
- **Rotate page 90°** clockwise. Everything placed or drawn on the page turns with the paper.
- **Save this page** (opens the name dialog, suggested `<name>-page-N`) and **Print this page** (added in Phase 3).
- All page changes work with undo and redo.

### 3.9 Undo / redo
- Toolbar buttons, Ctrl+Z, Ctrl+Y and Ctrl+Shift+Z. Up to 150 steps.
- Covers placing, moving, resizing, rotating, deleting, copy-to-all, text edits, drawing, erasing, Clear, and all page operations.

### 3.10 Keyboard shortcuts
`V` select · `T` text · `P` pen · `H` highlighter · `L` line · `A` arrow · `R` rectangle · `E` eraser · `Esc` back to select / release the carried image. Shortcuts are only shown in tooltips, never as help text in the sidebar.
In Multi page view: `Ctrl+A` select all pages · `Esc` clear the selection (or cancel a drag) · `Del` delete selected pages · arrow keys move the selection (`Shift` extends it) · `Enter` open the selected page in Single page view.

### 3.11 Save
- **Save** downloads a **new file** named `<original name>-signed.pdf`. **The original PDF is never changed.** This is the user's explicit decision. The button reads **Save as** for a PDF or image opened from a file (it is already saved; user's request 2026-12-22) and **Save** for one made in the app and never saved (Images to PDF, a Protect/Unlock/Compress result, a screenshot): `OpenedFile.created`, `isMadeInApp()` in `sources.ts`.
- The export applies page order, deletions and rotations, then draws images, text and the ink layer.
- Text is exported as a high-resolution image (4× scale) so any font and Nepali text look exactly as on screen. The ink layer is exported per page as one image at 3× scale with multiply blending.
- **Print** (a "Print" button beside Save, added in Phase 3 at the user's request): builds the same PDF as Save and opens the browser's print dialog through its PDF viewer in an off-screen frame (vector quality). In Multi page view with pages selected it prints only those pages. If the browser refuses to print from the frame, the PDF opens in a new tab instead.
- **Save as** (chevron beside Save): Save as PDF, Save as JPG, Save as PNG. JPG/PNG save one image per page at 200 dpi (capped at 10000 px per side and 40 megapixels), named `<name>-page-N.jpg`, including everything placed or drawn. In Multi page view with pages selected only those pages are saved. The browser may ask once to allow several downloads. Useful for scanned PDFs, which cannot be turned into Word or Excel.

### 3.12 Zoom and bottom bar (added in Phase 3)
- A bottom bar (like MS Word): "Page N of M" on the left (in Multi page view: "12 pages · 3 selected"), the **Single page / Multi page** switch and the zoom controls on the right. Zoom is no longer in the top toolbar.
- **Ctrl+scroll** (and touchpad pinch) zooms around the mouse pointer. The zoom box accepts typed values such as `85` or `85%` (Enter applies, Esc reverts). Pages stretch at once and are drawn sharp when zooming pauses.
- Pages wider than the window can be scrolled to their left edge at high zoom.

### 3.13 Multi page view (added in Phase 3)
- A grid of small page previews with page numbers. Previews show everything the user placed or drew. Only previews near the viewport are drawn, so it works for long documents.
- Select pages by click, Ctrl+click, Shift+click, Ctrl+A, arrow keys, or by typing numbers into the **Select** box (`4, 6, 9` or `1-3, 7`); the box also shows the current selection.
- **Drag to rearrange** (pointer events, blue insertion line, auto-scroll near the edges). Dragging a selected page moves the whole selection, in order.
- The top toolbar shows page actions instead of the editing tools: **Rotate** and **Delete** the selected pages (one undo step each; at least one page always stays).
- There is one **Save** button (user's decision). In Multi page view with pages selected it reads "Save 3 pages" and opens a small dialog, "Save selected as new file", with just an editable file name (suggested: `<name>-pages-4-6-9` for up to five pages, else `<name>-selected-pages`; `.pdf` is added). Names Windows cannot use are refused. Only the selected pages are saved, in their current order. With no selection (Esc clears it), or in Single page view, Save saves the whole document as before. Print follows the same rule.
- Double-click a preview (or Enter) to open that page in Single page view. In this view the zoom box sets the preview size (10–60%).

### 3.14 Tools (added in Phase 3)
A **Tools** card in the sidebar, above Images. All tools use the same page core and Multi page view:
- **Merge PDFs**: pick several PDFs. With nothing open they open as one document in the order picked; with a document open their pages are added at the end and selected. Undo removes them again. Dropping several PDFs on the window also opens them as one document.
- **Images to PDF**: pick images in any format the browser can read (JPG, PNG, WEBP, GIF, BMP, AVIF; not HEIC in Chrome/Edge). Each image becomes one page at its own size, large images fitted to A4 in their own orientation; phone photo rotation (EXIF) is respected. JPG and PNG are embedded as they are, other formats are converted to PNG. With nothing open they open as a new document (`<first image name>.pdf`); with a document open the pages are added at the end and selected.
- **Split PDF**: a dialog with "Every N pages" or "Ranges" (`1-3, 4-10`, one file per range, in the current page order); shows how many files it will make. Each part is saved as `<name>-part-1.pdf`, … The browser may ask once to allow several downloads.
- **Rearrange**: opens Multi page view.
- **PDF to Word**: saves `<name>.docx` with the text as editable paragraphs (wrapped lines joined; headings, by larger size, in bold), one Word section per page with the page's size and orientation. Table-like lines keep their columns with tab stops.
- **PDF to Excel**: saves `<name>.xlsx`, one sheet per page ("Page 1", ...). Columns are found from the gaps between pieces of text; amounts such as `1,234.50`, `1,23,456` or `(40.50)` become numbers, while codes with leading zeros, long digit strings, dates and percentages stay text.
- Both convert the pages as shown (order, rotation), or only the selected pages in Multi page view. They use the PDF's own text only: placed images, drawings and pictures in the PDF are not included. A PDF with no text (a scan or a picture) gets a message suggesting Save as PDF/JPG/PNG instead; there is no OCR. Text from PDFs with broken font maps (some Nepali PDFs) may come out garbled, because the PDF itself does not say which letters it shows.
- **Split PDF** and **Rearrange** are turned off while the open document has only one page.
- **Text check**: after a PDF opens (or pages are added), every page is checked in the background for real text (`src/document/textCheck.ts`; about 0.6 s for 300 pages). The bottom bar then shows **Text PDF**, **Scanned PDF** or **Partly scanned** (tooltip: how many pages have text). If the check takes longer than 300 ms, the label and the Word/Excel buttons show a pulsing placeholder until it ends. **PDF to Word / PDF to Excel are disabled** when none of the pages they would convert (all pages, or the selection in Multi page view) has text; the tooltip says why. Hidden OCR text in a scan counts as text.
- With no PDF open, a tool asks for one first.

### 3.15 Image viewer (added in Phase 8)
`src/imageview/`. Opens JPG, PNG (also APNG), GIF, WebP, BMP, AVIF, ICO and SVG; animations play. TIFF and HEIC are recognised but browsers cannot draw them, so the viewer says "TIFF images cannot be shown yet" instead of failing. The type always comes from the file's first bytes (`format.ts`), never from its name; an SVG is drawn as a picture (`<img>`), so its scripts never run.
- **Opening:** Home's **Choose file** takes PDFs and images (`openFiles.ts`). Dropped images open in the viewer while Home or the viewer is shown, and go to the Sign library while a PDF is shown (as before). Windows "Open with" and the installed web app's file handling take images too. PDFs and images picked together: the PDFs open and a message says to open the images on their own.
- **Over the PDF:** the viewer covers the PDF area; the PDF stays open underneath and keeps its place. Close (x or Esc) goes back to it, or to Home. Exception (user's request 2026-12-22): images the app was started for (opened from the file manager, so the window was waiting for them) close the app instead, like a photo viewer (`markOpenedAlone`, `close_main`); not for a screenshot (never saved) or when a PDF underneath has unsaved changes. Opening a PDF closes the images; a tool from the Tools panel closes them first. Pages and Annotate are disabled while it is shown, and the PDF's keyboard shortcuts are blocked (the viewer's key handler runs first and stops them).
- **Several images:** the images picked together, or on the desktop the other images of the opened image's folder (naturally sorted: img2 before img10). Arrows / Page keys / Space move (no wrap), Home/End; arrows at the sides of the image; a **filmstrip** of square previews, **off by default for privacy** (user's request 2026-12-17: someone behind could see private photos); the bar button or `T` shows it, the choice is remembered (`df-iv-strip`), and while it is off nothing of the other photos is read or drawn. When shown, previews are drawn only when scrolled into view, two at a time. Only the shown image and its neighbours are kept in memory.
- **Zoom and view:** fitted to the window by default, small images not enlarged; mouse wheel (and pinch) zoom around the pointer; drag to pan when larger than the window; double-click toggles fit / 100%; keys + - 0 (fit) 1 (100%). Rotate (R, Shift+R) and flip (H, V) are view only and reset for the next image. Checkerboard behind transparency; pixels shown sharp from 300%.
- **Info** (I, remembered as `df-iv-info`): name, type, size, dimensions, folder (desktop), and EXIF camera, lens, date taken, exposure, aperture, ISO, focal length, software (`exif.ts`, own parser with bounds checks; JPEG, PNG, WebP). **GPS is never shown until "Show location" is clicked**, again for every image.
- **Slideshow** (F5 or the button): full screen, 5 s per image, loops; Space pauses, arrows move, click next, right-click previous, Esc ends.
- **Recent:** the image that was opened (not the ones browsed to) is added to Recent with a preview and its size in pixels; reopening it on the desktop brings its folder again.
- **Compress** opens the Compress and save panel (section 3.16).
- Desktop folder access: Rust commands `folder_images` and `read_folder_image` (`src-tauri/src/folder.rs`) list and read image files next to a file the page may already read; names must be bare file names with an image extension, files over 200 MB are refused, and nothing is added to the persisted file scope.

### 3.16 Image tools (added in Phase 9)
`src/imagetools/`. In the image viewer, **Compress** opens a side panel (only one of Info / Compress is open); the Tools panel tiles **Compress images** and **Resize or convert images** ask for images first when none are shown.
- **Format:** Same as original (JPEG, PNG, WebP and AVIF stay; GIF, BMP, SVG and ICO become PNG), JPEG, WebP, AVIF, PNG (lossless, packed with OxiPNG). JPEG puts transparent parts on white. GIF animations keep the first frame.
- **Size**, two ways (user's request, 2026-12-17: "let the user feel how much to compress"): **Quality** slider 1 to 100 ("Smaller file" / "Better picture"), or **Size limit** ("Under 100 KB", typed in KB or MB, chips 50 KB / 100 KB / 200 KB / 500 KB / 1 MB). The size limit finds the highest quality that fits (binary search, quality 30 to 92); when even quality 30 is too large it makes the picture smaller in pixels and searches again, and says so. If it still cannot fit, it says "Could not get under …" and offers the smallest it made (`target.ts`).
- **Resize:** keep size, long side in pixels, or percent; never enlarges. Rotate and flip from the viewer apply to the copy.
- **Crop** (added 2026-12-17): the Crop row of the panel, the crop button in the viewer bar, or **C**. A box with 8 handles over the picture (outside dimmed, rule-of-thirds lines, pixel size shown); drag inside or use the arrow keys (Shift: further) to move it. Shapes: Free, Original, 1:1, 4:3, 3:4, 3:2, 2:3, 16:9, 9:16 (in pixels; picking one starts from the largest centred box). **Enter** or Apply crop applies, **Esc** or Cancel cancels (Esc does not close the viewer while cropping), Reset goes back to the whole picture; Remove drops a crop in use. The crop is kept as fractions of the picture as shown (`crop.ts`), so it turns and flips with the picture, and the worker cuts it from the full-size decode before any resize. With a crop in use the panel shows what is cut away, and the compare copy covers just the kept part. A crop belongs to the shown image: it is reset on another image and is not applied by Save all.
- **Live preview:** every change re-encodes (after 250 ms) and the stage shows the original left and the copy right of a draggable split line (arrows move it when focused). The result box shows both sizes, pixel sizes, format, quality and the change in percent; it warns when the copy would be larger.
- **Save copy** (`<name>-compressed.<ext>`), **Save all N images** (the whole set with the same settings, through `saveMany`: one folder on the desktop, downloads on the web; Cancel stops it), and **Remove location only** (JPEG, PNG, WebP: removes EXIF, GPS, XMP, IPTC, comments and text chunks byte for byte without touching the picture, keeps the rotation; `strip.ts`, saved as `<name>-clean.<ext>`). Re-encoded copies never carry camera details either. The original is never changed.
- Codecs: jSquash (Apache-2.0; MozJPEG, libwebp, libavif, OxiPNG and the Lanczos resizer, all permissive), in a module Web Worker (`worker.ts`), loaded the first time a format is used. Jobs run one at a time; the last decoded picture is kept so the size-limit search does not decode again. Cancel terminates the worker (the only way to stop a long AVIF encode). Photos are decoded by the browser with their EXIF rotation applied; SVGs are drawn on the page and sent as pixels.
- Settings are remembered (`df-imgtools`). The offline cache leaves out codec variants the app never loads (multi-threaded AVIF, unused resizers): `scripts/pwa/precache.mjs`.

---

### 3.17 Compress PDF (added in Phase 10)
`src/pdftools/`. Tools panel tile **Compress PDF** opens a dialog (asks for a PDF first when none is open). It works on the PDF as it would be saved (edits, order and turns included; the original file itself when nothing was changed, to skip a rebuild). A copy is saved as `<name>-compressed.pdf`; the original is never changed.
- **Size**, two ways, like the image tools: a **Strength** slider 0 to 100 ("Better quality" / "Smaller file", named Light / Medium / Strong, with the dpi and JPEG quality it means shown under it), or a **Size limit** (typed in KB or MB, chips 500 KB to 25 MB). Strength maps to JPEG quality 85 → 30 and image resolution 300 → 72 dpi (geometric, so the middle is about 150 dpi). The size limit runs full passes: strongest first (if even that does not fit, it says so and offers the smallest), then halves the range, at most 5 passes (`fitLevel`). One pass only when the PDF has no image that can be redone.
- **What changes:** 8-bit gray and RGB images (DCT, Flate with or without PNG/TIFF predictors, or unpacked; DeviceGray/RGB, CalGray/RGB, ICCBased N=1/3) are re-encoded with MozJPEG, gray staying 1-component, and made smaller in pixels to the dpi on the largest page that shows them (forms followed; A4 when no page does). A copy replaces the image only if it saves at least 10 %. Unpacked streams are packed (Flate, lossless), objects nothing points to are dropped (pages removed before saving, old object streams), and the file is written with object streams.
- **Kept as they are:** stencil and colour-key masks, soft masks (transparency), CMYK, Indexed, Lab and other colour spaces, images with /Decode, 1- and 16-bit images, JPX/JBIG2/CCITT, images under 8 KB, images over 50 megapixels (memory), and any image that fails to decode (logged; the rest carry on). Text, fonts and vector drawings are never touched.
- **Honest results:** before → after and the percent; "N of M images made smaller"; for a PDF with no photos or scans it says its size is text, fonts and drawings, which are already compact; "could not be made smaller" hides Save.
- Runs in its own module worker (`worker.ts`: pdf-lib, fflate, jSquash MozJPEG and the Lanczos resizer, shared with the image tools through `imagetools/codecs.ts`). JPEGs are decoded by the browser with no EXIF turn and no colour management (as PDF viewers show them). **Stop** and **Close** terminate the worker at once. Password-protected PDFs are refused with a message. Settings are remembered (`df-pdfcompress`).

### 3.18 Other PDF tools (added in Phase 10)
`src/pdftools/`. Tools panel tiles (mirrored on Home):
- **Protect PDF:** password + repeat (show/hide), saves `<name>-protected.pdf` encrypted with AES-256 (qpdf, revision 6). Owner password = user password, on purpose: permission flags with a separate owner password are only a request that many apps ignore. Short passwords (under 6) are allowed but called out. The password lives only in the dialog fields, cleared on close.
- **Unlock PDF:** saves `<name>-unlocked.pdf`. Encrypted PDFs are now **decrypted with qpdf when opened** (`savableBytes` in `viewer.ts`), with the password just typed (or none, for owner-only restrictions); `Source.protection` says how it was protected, and `bytes` hold the decrypted copy. So saving a protected PDF now works (it used to be refused); the Save toast says the copy has no password and points to Protect. If qpdf fails, `locked` is set and saving as a PDF is refused as before (`refuseLocked`). Unlock on an unprotected PDF says so. Protected files still get no Recent thumbnail.
- **Page numbers:** style (1 / Page 1 / Page 1 of 10 / 1 / 10), six positions, size, first number, "No number on the first page (cover)" ("of N" then counts the numbered pages only). **Watermark:** text (up to 60 characters, any script), gray/red/blue, see-through, size, diagonal (rises bottom left to top right along the page diagonal), with a small live preview. Both are drawn by the browser as images at 4x (like text items, so Devanagari works) and placed with `imageDrawParams`, so turned pages are handled. The result **replaces the open document** (named `-numbered` / `-watermarked`, marked unsaved, history reset; earlier edits are baked in) and Save keeps it. Known limit: the numbers and watermark are pictures, not selectable text.
- **PDF to text:** `.txt`, UTF-8, CRLF, "Page N" before each page, paragraphs from the same layout reader as PDF to Word; columns keep a tab. **PDF to JPG or PNG:** a dialog over the existing page-to-image export (selection in Multi page view, else every page).
- **Multi page view:** **Duplicate** (copy right after each selected page, with its turn and everything placed or drawn on it) and **Insert blank page** (after the last selected page, else at the end; same size as that page as shown). Each is one undo step: the new pages come from a small generated PDF added as a source (`openDocuments` with `append` and `place`).
- qpdf: `@neslinesli93/qpdf-wasm` 0.3.1 (ISC wrapper; qpdf 12.2.0 is Apache-2.0) in its own module worker (`qpdfWorker.ts`), used by **both** web and desktop. Decision: WebAssembly instead of a native qpdf on the Rust side, so there is one code path and no native binary to build, ship and sign per OS (1.3 MB wasm, loaded only when needed). Exit code 0 or 3 (warnings) is success. The command line (with the password) is never logged.

### 3.19 Image mode and marking up images (added after Phase 10)
`src/imageedit/`, `appMode` in `src/ui/shell.ts`.
- **Image mode vs PDF mode:** `body[data-mode]` is `image` while photos are shown or one is being marked up, `pdf` for a PDF, `home` on Home. In image mode the Tools panel lists only image tiles (PDF-only tiles carry `data-pdf`), and Pages, page tools, Single/Multi page, Find, page count and the PDF kind badge are hidden. In PDF mode everything stays as before, except **Mark up image** is hidden in the panel. Home always lists every tool.
- **Mark up image** (viewer bar button, `M`, the tile, or Sign / Annotate on the rail while viewing): the shown image becomes a one-page PDF (`imagesToPdf`) and opens with `openDocuments({made: true})` (not added to Recent), so every PDF tool works on it: text, pen, highlighter, line, arrow, rectangle, eraser, signatures and stamps. The viewer's turn, flip and crop are drawn in first; an untouched JPEG or PNG goes in as it is. Another document with unsaved changes is replaced only after asking.
- **Save** draws the page back to an image of the picture's **own pixel size** (`editSize`; shrunk only past 16384 px a side or 50 MP) in its own format: JPEG (quality 0.92), PNG or WebP; other formats are saved as PNG. Name `<name>-edited.<ext>`; the original is never replaced. The Save menu's JPG/PNG save the same way; Save as PDF still gives a signed PDF. Known limit: a transparent PNG gets a white background.
- **Photos** (top bar) goes back to the viewer. The marked-up image stays open underneath; Mark up on the same image picks it up again with no question. Compress / Resize tiles while marking up go back to the photos first.
- Desktop (Windows): when photos are first viewed and another app opens JPG/PNG, a notice offers to make Dura Format the default image viewer (`image_default_status`, Windows Settings, re-checked on return; "Not now" snoozes 30 days). Settings shows a **Default apps** row for PDFs and photos.

### 3.20 Screenshots (desktop app, Windows; added 2026-12-18)
`src-tauri/src/shot/`, `screenshot.html` + `src/screenshot/`, `src/platform/screenshot.ts`. Like WeChat's Alt+A.
- **Helper** (user's choice: "small helper", not a tray app): `dura-format.exe --shot-helper` stops in `main.rs` before Tauri starts, so no web view (about 1.5 MB of its own memory, 0 CPU when idle). One per user (`Local\DuraFormatShotHelper` mutex). It registers the shortcut with `RegisterHotKey`; on the key it captures **the monitor under the mouse at that moment** (GDI `BitBlt`, per-monitor DPI aware, physical pixels) plus the visible window frames (`EnumWindows`, DWM frame bounds, cloaked and click-through windows skipped), puts them in page-file shared memory `Local\DuraFormatShot-<pid>-<n>` (default security: only this user), and starts `dura-format.exe --screenshot <name>`. **That launch is the editor's own process** (`run_screenshot_editor` in `lib.rs`, stopped in `main.rs` before single instance; no main window): building a WebView2 window inside the running app hung its main thread for good on the user's PC (2026-12-22: the editor's WebView2 never finished creating, so the app would not close and files sent to it never opened). In its own process a stuck editor touches nothing else, and it ends itself if not shown within 15 s. A newer capture closes the previous editor process (WM_CLOSE to "Screenshot" windows of the same exe). The editor process copies the picture, sets `<name>-taken`, and the helper frees it; an unclaimed picture is freed after 60 s. Nothing is written to disk. Reload / quit through `Local\DuraFormatShotReload` / `Quit` events.
- **Turning it on**: Settings > Screenshot (Windows only). On = `HKCU\...\Run` value "Dura Format Screenshot" (start with Windows) + start the helper now; off = remove the value and quit the helper. Shortcut (default **Alt+A**) is recorded from a key press; `shortcut.rs` refuses plain keys, Shift+key and Ctrl+key (they would break typing or copy/paste in other apps), allows PrintScreen alone. Files in `%LOCALAPPDATA%\com.duraformat.desktop\screenshot\`: `shortcut.txt`, `status.txt` ("ok Alt+A" / "taken Alt+A"). **Alt+A is WeChat's shortcut**: when WeChat runs, registration fails and Settings says so (seen on the user's PC). At app start, if the shortcut is on but the helper is not running (after an update), it is started again, and the Run value is pointed at the current exe. The uninstaller removes the Run value.
- **Editor** (own small page, `shot-<n>` window: borderless, always on top, exactly over that monitor, shown only after the picture is drawn; closed after 10 s if the page never shows itself). Dimmed screen; hover outlines the window under the mouse (click takes it; click on nothing takes the whole screen); drag for any area; 8 handles and move; size label; magnifier with position and colour. Tools: rectangle, circle, arrow, pen, highlighter, text (Nepali works), **mosaic** (blocks of 14 view px, for passwords), **blur** (faces, backgrounds), eraser (click a mark), undo/redo, 3 sizes, 6 colours; Shift keeps squares/circles. **Adjusting marks** (user's request 2026-12-23, like Snipaste): a mark just drawn stays selected; click any mark (any tool but the eraser; boxes and circles by their outline) to select it. Drag moves it; boxes, circles, mosaic and blur have 8 handles, arrows a handle on each end, text a corner that scales the font (8 to 400 screen px); pen and highlighter only move. Colour and size buttons restyle the selected mark (and become the default). Double-click text (or click it with the text tool) to edit it; emptying it removes it. Delete removes the selected mark, arrows nudge 1 px (Shift 10), Esc lets go first and closes on the second press. One undo step per drag. The area's handles also work with a tool picked. **Toolbar** (user's request 2026-12-29): starts next to the area (inside its bottom for a full screen), and can be dragged anywhere by its grip or any gap between buttons, so it never blocks what is under it; it stays there until a new area is chosen, double-click on the grip puts it back. **Full screen** button (F, also before an area is chosen) takes the whole screen; again returns to the area before; marks stay. Helpers in `marks.ts` (`markHandleAt`, `pickMark`, `resizeMark`, `moveMark`). Mosaic and blur change the pixels of the result (cannot be removed from the file). Keys: Enter / double-click / Ctrl+C copy and close, Ctrl+S save, Esc cancel, right-click back to choosing, R O A P H T M B E pick tools. **Copy** = `CF_DIB` on the clipboard (so it also lands in Win+V history); **Save** = PNG through the Save dialog (Pictures, `Screenshot YYYY-MM-DD HHMMSS.png`); **Open in Dura Format** = the editor writes the PNG to `%LOCALAPPDATA%\com.duraformat.desktop\screenshot\open-<pid>-<stamp>.png` and starts `dura-format.exe --open-screenshot <file> <name>` (single instance hands it to a running app); the app accepts only that folder and name pattern, reads the file, deletes it, and shows it in the image viewer (through the `open-files` queue). The editor process ends when its window closes.
- Limits: one monitor per screenshot (the one under the mouse); protected video and some banking apps capture black (Windows blocks them); macOS not done (Linux: section 3.21). Not verified on a second monitor with different scaling.
- **Never build a window inside an event handler or sync command on Windows** (the single-instance callback included): WebView2 deadlocks, the app freezes, and every later launch (PDF double-clicks too) is handed to the frozen copy. `receive` runs on its own thread (fixed 2026-12-18 after it happened on the user's PC).

### 3.21 Linux desktop (added 2026-12-18; user runs Zorin OS, probably Wayland)
- **Package**: `.deb` only (user's choice), built in an Ubuntu 22.04 container so it installs on Ubuntu 22.04+ and Zorin 17/18 (section 7.2). Desktop entry from `src-tauri/installer/linux.desktop` lists PDF and every image type the viewer opens; `Exec=dura-format %F`. Depends on `xdg-utils` (xdg-mime) and `libglib2.0-bin` (gsettings). `StartupWMClass=dura-format`: the window's Wayland app id is the program name, and the desktop file is `Dura Format.desktop`, so without it GNOME shows a generic icon in the dock.
- **Opening files**: the same as Windows (command line at launch, single instance afterwards; the window waits for the file, no Home flash).
- **Default apps**: Linux lets the app set them, so the button sets them at once (user's choice: one click, only when clicked) with `xdg-mime default <entry> application/pdf image/...`. Status by `xdg-mime query default` (JPEG and PNG decide "photos"). `default_apps_how` tells the page "direct" (Linux) or "settings" (Windows).
- **Screenshots** (`src-tauri/src/shot/linux.rs`): no background helper. Turning it on adds a custom keyboard shortcut to the desktop's own settings that runs `dura-format --screenshot-now` (works on X11 and Wayland). Since 2026-12-22 (user's request: "uniform for all") for every common desktop, picked from `XDG_CURRENT_DESKTOP` (`linux::keys`): **GNOME** family (GNOME, Ubuntu, Zorin, Pop, Budgie; gsettings `org.gnome.settings-daemon.plugins.media-keys`, path `.../custom-keybindings/dura-format-screenshot/`), **Cinnamon** (`org.cinnamon.desktop.keybindings` `custom-list`, binding is a list), **MATE** (`org.mate.control-center.keybinding` at `/org/mate/desktop/keybindings/dura-format-screenshot/`, key `action`), **XFCE** (`xfconf-query`, channel `xfce4-keyboard-shortcuts`, `/commands/custom/<accel>`; refuses an accelerator already used by another command). Any other desktop (KDE, Sway, Hyprland, ...): Settings shows the command with a Copy button for the user to add in the desktop's keyboard settings (`ShotSettings.manual`). Only GNOME has been tried on a real machine. Capture: **X11** reads the monitor under the mouse directly (x11rb, RandR monitors) with window frames for hover-select (`_NET_CLIENT_LIST_STACKING`, frame and GTK shadow extents); **Wayland** asks the screenshot portal (zbus, `interactive=false`). GNOME 46 asks permission only for the focused app, and the shortcut's app has no window, so it refused every capture (found on the user's Zorin 18, 2026-12-22). With the shortcut on, the app now writes "yes" for itself in the portal's permission store (table and id `screenshot`; app ids from its systemd unit, as the portal reads them, and the program name) unless the user already decided; if still refused it falls back to GNOME's own picker (`interactive=true`), reads its PNG, and deletes that file at once; Wayland gives no window list, so the user drags. The editor window is full screen (covers panels; Wayland cannot place windows). **Copy**: a picture on the Linux clipboard disappears with the program that copied it, so `dura-format --clip-serve` (no window, started by the app, own process group) holds it with arboard until something else is copied, then exits. Dependencies (Linux only, MIT/Apache): `x11rb` 0.13, `zbus` 5 (already in Tauri's tree), `png` 0.18 (already there), `arboard` 3.7.
- Limits: on Wayland with several monitors the whole desktop is captured into one picture and shown on one screen; GNOME's shortcut is not checked for clashes with other shortcuts; uninstalling the .deb cannot remove the per-user GNOME shortcut (it then does nothing; turn it off in the app first, or delete it in GNOME Settings > Keyboard).

### 3.22 Updates (desktop app; added 2026-12-23)
- **What the user sees** (user's choices): when a newer release exists, it is downloaded in the background and an **Update to X.Y.Z** button appears at the top right (on Home over the page, `.updfloat`; with a document, at the end of the top bar). Nothing installs until it is clicked. With unsaved PDF changes it asks first (native dialog). Settings > Updates: **Check for updates automatically** (on by default, `dura.update.auto` = `0` when off; first check 3 s after start (user asked 2026-12-23 for no long wait), then every 6 h), **Check now**, and the installed version. `src/platform/updates.ts`.
- **How**: `tauri-plugin-updater` from Rust (`src-tauri/src/update.rs`: `update_prepare` checks and downloads, `update_install` installs). It reads `https://github.com/<repo>/releases/latest/download/latest.json`, which always names the newest release, so versions in between are skipped (1 goes straight to 3). Windows: the NSIS installer runs passive with `/UPDATE`, closes the app and the screenshot helper, shows the administrator prompt only for an "everyone" install, and starts the app again. Linux: `dpkg -i` through `pkexec` (the system's password window), then the app restarts. Off in debug builds.
- **Signing**: an update installs only with a signature from the project's key, bound to its version (`requireSignedVersion`). Public key in `tauri.conf.json` (`plugins.updater.pubkey`). The private key and its password are on the user's PC in `%USERPROFILE%\.tauri\` (`dura-format-updater.key`, `dura-format-updater.password.txt`), never in the repo, and in the GitHub secrets `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`. Losing the key means installed copies can never update again; replacing it needs a manual reinstall by every user.
- **Settings must survive an update** (user's requirement 2026-12-23). They live outside the install folder: page settings, recent files and the sign library in the webview's data (`%LOCALAPPDATA%\com.duraformat.desktop`, `~/.local/share/com.duraformat.desktop`), the Windows screenshot key in `screenshot\shortcut.txt` there, Windows "screenshot on" as the HKCU Run value (kept in update mode by `hooks.nsh`), Linux shortcuts in the desktop's own settings. **Never change** the bundle `identifier` or the webview's origin (scheme/host), or all of these look lost. `shot::ensure_helper` restarts the helper and re-points the Linux shortcut after an update.
- Copies before the first release with the updater (0.2.2 and older) have no updater: they must install once by hand.

## 4. Removed on purpose: do not add back
- Background removal for images (in any form: auto, colour pick, "smart", strength slider, ink recolour).
- Fixed "Signature" and "Stamp" slots and the "Place on page" button (replaced by the image library and click-to-carry).
- The "Selected item" sidebar panel (rotation input, size inputs).
- The "Adjust" section.
- Keyboard shortcut help text in the sidebar.
- The Open PDF button at the top of the sidebar.
- Emoji anywhere in the UI.

---

## 5. Technical notes (important for a correct port)

### 5.1 Libraries
- **pdf.js** renders pages. The reference file uses 3.11.174 from cdnjs; the new project uses the latest `pdfjs-dist` (6.5.438 at the time of the port) because 3.11.174 has a known flaw where a crafted PDF can run script (CVE-2024-4367). The user chose this.
- **pdf-lib 1.17.1** builds the saved PDF. It has had no release since 2021. It works for everything here, but cannot encrypt or decrypt PDFs; **qpdf** (WebAssembly, section 3.18) does that. It is loaded only when saving.
- Both are bundled from npm. pdf.js data files (CMaps, standard fonts, wasm decoders, ICC profiles) are copied to `public/pdfjs/` by `scripts/copy-pdfjs-assets.mjs`, and the UI fonts come from `@fontsource`, so nothing is fetched from the network.
- **docx** (MIT) writes Word files; it is loaded only when converting. Excel files are written by a small writer in `src/convert/xlsx.ts` on **fflate** (MIT, zip). `write-excel-file` was tried and dropped: it pulls in Node-only packages with known security advisories.
- Storage for the image library is IndexedDB behind the small `ImageStore` interface (`src/library/store.ts`). SQLite was considered and not needed for now; the interface lets it be swapped later (e.g. the Tauri SQL plugin).

### 5.2 Coordinates
- Everything on a page is stored in **PDF points (1/72 inch)**, measured from the **top-left of the page as displayed**, which is after the page's own rotation and any rotation added by the user.
- Screen pixels = points × zoom.
- mm → points: `mm * 72 / 25.4`.
- Page identity: each page keeps its **original index** in the source PDF (`p`). Items and strokes reference `p`. Page order is a separate array (`pord`), and added rotation per page is another (`prot`, 0/90/180/270). Deleted pages are removed from `pord` only, so undo can restore them.
- Rotating a page clockwise maps every point `(x, y)` to `(H − y, x)`, where `H` is the page height before rotating. Item centres move the same way, and each item's own rotation gains +90°.

### 5.3 Export geometry
- Total page rotation `R` = the page's original `/Rotate` + the user's added rotation.
- A displayed point `(dx, dy)` maps to PDF user space using the crop box `cb`:
  - R = 0: `(cb.x + dx, cb.y + cb.height − dy)`
  - R = 90: `(cb.x + dy, cb.y + dx)`
  - R = 180: `(cb.x + cb.width − dx, cb.y + dy)`
  - R = 270: `(cb.x + cb.width − dy, cb.y + cb.height − dx)`
- pdf-lib's `drawImage` rotates around the image's **bottom-left corner**, counter-clockwise. For an item with centre `(cx, cy)` in user space, size `w × h`, on-screen rotation `r` (clockwise), use `θ = R − r` and draw at `x = cx − (w/2)cosθ + (h/2)sinθ`, `y = cy − (w/2)sinθ − (h/2)cosθ`, with `rotate: degrees(θ)`.
- Page order and deletion: remove all pages, then re-add the original page objects in `pord` order, then `setRotation` on each.
- These formulas are verified. Keep them, and keep tests for them (section 7).

### 5.4 Known limits (fix in the phases below, not ad hoc)
- ~~Every page is rendered at once~~ Fixed in Phase 2: only pages near the viewport have canvases. Opening still reads every page's size up front (about 0.4 s for 300 pages), which will be noticeable for documents with thousands of pages.
- ~~The image library lives in `localStorage`~~ Moved to IndexedDB in Phase 1. The old `ss-lib` keys are migrated once and left in place. Browser storage is per address, so images saved by the legacy file opened from disk do not appear in the app served from `localhost` or a server.
- Encrypted PDFs are opened with `ignoreEncryption`; forms are not specially handled.
- The ink layer is exported without multiply blending (same as the reference file), even though 3.6 and 3.11 say multiply. pdf-lib supports `blendMode: Multiply` on `drawImage` if the user wants it.
- Text and drawings are flattened into images on export (by design, for exact Nepali rendering).
- Merged files: only their pages are copied; their bookmarks, form fields and metadata are not. The first opened file stays the base when saving all or selected pages, so its metadata and forms are kept. Split parts are new files built from copied pages, so they carry no metadata, bookmarks or forms (each source file is read once for all parts, so splitting a large file is fast).

---

## 6. Design rules

- Calm, neutral, professional document-tool look: white panels, `#f3f4f6` workspace, `#111827` ink, one blue accent `#2563eb` used only for selection and active states, red `#dc2626` only for delete.
- Font: Inter (UI). Icon-only toolbar buttons with tooltips, 18 px stroke icons, 34 px targets.
- No emoji, no gradients, no playful copy. Labels are short and in sentence case.
- Sidebar ≈ 280 px. Compact controls. Nothing overflows its box at any unit or value.
- Must work on Windows at 100–150% scaling.
- (2026-12-16, user's decision) **Refine, do not replace** this look: cleaner chrome, soft shadows, toolbars that get out of the way in the viewers. Add a **dark theme** that follows the system setting, with a manual Light / Dark / System choice. All colours come from CSS variables in `:root`, so both themes stay in step. PDF pages themselves stay white in dark mode (they are paper).

---

## 7. Testing

- **Unit tests (Vitest):** unit conversion, page-rotation point mapping, export geometry (section 5.3) for R = 0/90/180/270 and item rotations, undo/redo snapshots.
- **End-to-end tests (Playwright, Chromium):** these mirror the checks already done on the reference file:
  1. Open a 3-page PDF, upload images, carry one and place it on pages 1 and 2, resize one copy from a corner, rotate one, save. Rasterize the saved PDF (e.g. `pdftoppm`) and check that the items are where they were on screen.
  2. Rotate a page with an image and a pen stroke on it; check the saved page has `/Rotate 90` and the content turned with it.
  3. Move a page up, delete a page, undo, redo; check the saved page order and count.
  4. Type Nepali text (`नमस्ते`) and check it appears in the saved PDF.
  5. Double-click while carrying an image: the image is released and no extra copy is left.
- Keep small fixture PDFs and PNGs in `tests/fixtures/`.

---

## 7.1 Building the Windows installer (.exe)

Only when the user asks (rule 11 in section 2).

1. Run the checks first: `npm run typecheck`, `npm run lint`, `npm test`, `npm run test:e2e`. Commit before building.
2. If the user wants a new version number, change it in **both** `package.json` (run `npm version X.Y.Z --no-git-tag-version`, which also updates `package-lock.json`) and `src-tauri/Cargo.toml` (`Cargo.lock` follows on the next cargo run). `README.md` and `docs/INSTALL.md` link the fixed-name `releases/latest/download/…` files, so they need no change per version. `tauri.conf.json` reads the version from `package.json`.
3. Build: `npx tauri build --bundles nsis` (about 5 minutes; runs `npm run build` first). Build **only NSIS**: the MSI lacks the Default apps registration and the image "Open with" entries in `src-tauri/installer/hooks.nsh`. Inno Setup is not used.
4. Output: `src-tauri/target/release/bundle/nsis/Dura Format_<version>_x64-setup.exe` (about 11 MB). The release profile in `Cargo.toml` is already tuned (LTO, one codegen unit, `opt-level = "s"`, stripped).
5. Check: `(Get-Item '<setup.exe>').VersionInfo.ProductVersion` shows the new version. Delete older installers in `bundle/nsis/` (and any old `bundle/msi/`) when the user asks to remove old versions.
6. The installer is not code-signed, so Windows SmartScreen warns ("More info" > "Run anyway"). Installing a newer version over an older one upgrades it in place.
7. **Own installer template** (user's request 2026-12-23: no "uninstall first?" question, close the running app without asking): `src-tauri/installer/installer.nsi` is a copy of Tauri CLI 2.13.0's NSIS template (`bundle > windows > nsis > template`), changes marked `Dura:`. With a copy already installed, the installer skips the install-mode, folder and "uninstall before installing?" pages and updates in place (Welcome > Install > Finish); only an old MSI install still gets Tauri's page, since it must be removed first. A running app or screenshot helper is closed without asking (unsaved work in it is lost; the user accepted this). One Start menu shortcut at the top level, no folder page (it duplicated the finish page's desktop-shortcut choice); `hooks.nsh` removes the `Dura Format` folder shortcut of 0.2.2 and older. `@tauri-apps/cli` is pinned to an exact version: when upgrading it, copy its new template (it is embedded in `node_modules/@tauri-apps/cli-win32-x64-msvc/*.node`, starting at `Unicode {{unicode}}`) and apply the `Dura:` changes again. To check the template compiles without a full build: `npx tauri bundle --bundles nsis` (uses the existing release binary; back up `bundle/nsis/` first, as it replaces the setup.exe).

## 7.2 Building the Linux .deb

Only when the user asks (rule 11). Built in Docker inside WSL (the WSL Ubuntu has Docker; Docker Desktop on Windows is not needed), in **Ubuntu 22.04**, so the package needs only glibc 2.35 and installs on Ubuntu 22.04 and newer, Zorin 17 and 18.
1. Builder image (once): a Dockerfile `FROM ubuntu:22.04` with `build-essential curl wget file pkg-config libwebkit2gtk-4.1-dev libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev libxcb1-dev`, Node 24 (tarball from nodejs.org) and Rust (rustup); tag `dura-deb-builder:22.04`.
2. Copy the project into WSL (fast disk, no Windows `node_modules`): `tar --exclude=./node_modules --exclude=./src-tauri/target --exclude=./dist --exclude=./.git -cf - . | tar -xf - -C ~/dura-build/src`.
3. `docker run --rm -v ~/dura-build/src:/src -v dura-cargo:/opt/cargo/registry -v dura-target:/src/src-tauri/target -v dura-node:/src/node_modules dura-deb-builder:22.04 bash -c "npm ci && npx tauri build --bundles deb"` (first build about 20 minutes; the volumes keep caches).
4. Output: `src-tauri/target/release/bundle/deb/Dura Format_<version>_amd64.deb` inside the container; copy it out (`/src/out`, which is `~/dura-build/src/out` in WSL) and to `src-tauri/target/release/bundle/deb/` in the Windows project folder (next to the `.exe`, ignored by git) for the user.
5. Installing on the user's machine: `sudo apt install ./Dura\ Format_<version>_amd64.deb` (apt also installs the dependencies).

## 7.3 Releases on GitHub (CI/CD)

- `.github/workflows/release.yml`: every push to `main` (not docs or `*.md` alone) runs the checks of `ci.yml`, builds the NSIS `.exe` on `windows-latest` and the `.deb` on `ubuntu-22.04`, and publishes a GitHub release `vX.Y.Z` with both, fixed-name copies for `releases/latest/download/…` (`DuraFormat_x64-setup.exe`, `dura-format_amd64.deb`) and `SHA256SUMS`. Nothing is published unless the checks and both builds pass.
- Versions come from the git tags: each push releases the next patch after the latest tag (`scripts/release/version.mjs next`); the version is written into `package.json`/`Cargo.toml` only inside the build, never committed. For a minor or major step, raise `package.json` and `Cargo.toml` by hand and push, or run Release from the Actions tab with a bump. Pushing a tag `vX.Y.Z` releases exactly that version. `dry_run` builds without publishing.
- `ci.yml` runs on pull requests and other branches (and is called by `release.yml`); its clippy job runs on Linux and Windows.
- Each installer is signed in the build job (`tauri signer sign --app-version`, secrets in 3.22); the publish job writes `latest.json` (`scripts/release/manifest.mjs`, platform keys `windows-x86_64-nsis`, `linux-x86_64-deb`) and uploads it with the release. Without the secret the release fails on purpose.
- Local builds (7.1, 7.2) are still only on the user's request.

## 8. Plan

### Target stack
- Vite + TypeScript (strict), no UI framework unless the user agrees (the app is canvas- and DOM-heavy; plain TS modules are enough).
- pdf.js + pdf-lib from npm.
- PWA: a web app manifest, a service worker for offline use (e.g. `vite-plugin-pwa`), and file handling.
- Desktop: **Tauri 2** with the official dialog, fs and single-instance plugins. Check the current Tauri docs for exact APIs and config keys before writing them.

### Target structure
```
pdf-studio/                 (final name to be decided by the user)
  index.html
  src/
    main.ts
    state.ts                app state, history (undo/redo)
    viewer/                 page rendering, zoom, visible-page rendering, thumbnails
    pages/                  delete, move, rotate (later: insert, merge, split)
    annotate/               text, pen, highlighter, shapes, eraser, cursors
    items/                  placed items: select, move, resize, rotate, copy to all
    library/                image library (IndexedDB), carry-on-cursor
    export/                 building the saved PDF (section 5.3)
    platform/
      index.ts              Platform interface
      web.ts                browser / PWA implementation
      tauri.ts              desktop implementation
    ui/                     toolbar, sidebar, toasts, icons, styles
  public/                   manifest, icons
  src-tauri/                Rust shell, tauri.conf.json, capabilities
  tests/                    unit + e2e + fixtures
  .github/workflows/        CI and release builds
  legacy/pdf-sign-stamp.html   the reference file, kept unchanged
```

### Platform interface
Only `platform/` may differ between web and desktop. Everything else calls this:
```ts
interface Platform {
  openPdf(): Promise<OpenedFile | null>;            // file picker
  openPdfs(): Promise<OpenedFile[]>;                 // file picker allowing several PDFs (Merge); [] on cancel
  openImages(): Promise<OpenedFile[]>;               // file picker for images (Images to PDF); [] on cancel
  onExternalOpen(cb: (files: OpenedFile[]) => void): void; // PDFs opened by the OS ("Open with", double-click); several open as one document
  saveCopy(bytes: Uint8Array, suggestedName: string): Promise<string | null>; // one new file; resolves the name used, null on cancel
  saveMany(count: number): Promise<FileSink | null>; // several files of one action (Split, JPG/PNG per page): place chosen once
  printPdf(bytes: Uint8Array): Promise<void>;        // system print dialog for a PDF
}
interface FileSink { write(bytes: Uint8Array, name: string): Promise<string>; } // never replaces a file: "name (2).pdf"
interface OpenedFile { name: string; bytes: Uint8Array; }
```
Save keeps the user's decision: **always a new file, never overwrite the original.** Do not add overwrite unless the user asks.

### Phases
**Phase 1: Port (no new features)**
- Set up the Vite + TS project, ESLint + Prettier, Vitest, Playwright.
- Move `pdf-sign-stamp.html` to `legacy/` unchanged.
- Port every feature in section 3 into the module structure. Bundle pdf.js and pdf-lib.
- Move the image library from `localStorage` to IndexedDB, migrating existing `ss-lib` data.
- Write the unit and e2e tests from section 7.
- Done when: the app behaves the same as the legacy file, all tests pass, and `npm run build` produces a static site.

**Phase 2: Viewer for large PDFs**
- Render only pages near the viewport (placeholders of the right size for the rest); re-render on zoom.
- Optional page thumbnail sidebar (ask the user first).
- Done when: a 300-page PDF opens and scrolls smoothly.

**Phase 3: Web features** (user's decision, 2026-12-10: make the web app complete before packaging it)
- Ctrl+scroll zoom anchored at the pointer; zoom % is a box you can type into; zoom moves to a bottom bar.
- Bottom bar (like MS Word): "Page N of M", Single page / Multi page switch, zoom.
- Multi page view: grid of small pages with page numbers that also show the user's additions; select (click, Ctrl, Shift, typed ranges like `1-3, 7`); drag to rearrange; rotate/delete selected.
- Save selected pages as a new PDF; print all, selected or single pages (user's later decision).
- Tools section: Merge (files open into the editor as one document), Split (every N pages or ranges, one file per part), Extract pages, Rearrange.
- Internally: a page key `p` maps to `{ source file, page index }` so pages can come from several files.
- Done when: all of the above work with undo/redo and are covered by e2e tests.

**Phase 4: PWA + Tauri desktop, together** (user's decision; build the PWA part first, then Tauri)
- PWA: manifest (name, icons, standalone), offline service worker, PDF file handling for "Open with". Deploy instructions for the user's server (nginx and Cloudflare tunnel; HTTPS is required).
- Tauri: native open and save, file association for `.pdf` (so it can be set as the default PDF app), single instance (a second PDF opens in the running app). GitHub Actions matrix builds Windows (.msi/.exe), macOS (.dmg) and Linux (.deb/.AppImage) installers.
- Done when: it installs from Chrome/Edge, works offline and opens PDFs via "Open with"; installers build in CI and double-clicking a PDF opens it in the app on Windows.
**Phase 5: Polish**
- Final app name and icon, About/Licences screen (pdf.js Apache-2.0, pdf-lib MIT, fonts OFL), auto-update (optional), code-signing notes.

**Part 1: Viewer (user's decision, 2026-12-16)**

**Phase 6: App shell and theme**
- Dark theme (section 6) with a Light / Dark / System switch, remembered.
- **Home hub** shown when nothing is open: recent files, a large drop zone, and a grid of every tool (PDF tools and, later, image tools). Opening a file from anywhere goes to the right viewer for its type.
- Recent files: names, type, size, date and a small preview, kept in IndexedDB. The desktop app reopens them by path; the web app reopens them through File System Access handles where the browser supports it, otherwise the entry says the file must be picked again.
- The PDF screen gets a mode switch, **View / Edit**: View hides the editing tools; Edit is today's sign, stamp and annotate toolbar. Everything in section 3 keeps working in Edit.
- Done when: the hub, theme switch and View/Edit switch work on web and desktop, and all existing tests pass.

**Phase 7: PDF viewer**
- Collapsible left panel (user's decision, reverses Phase 2) with **Thumbnails** and **Bookmarks** (the PDF's outline) tabs; open/closed remembered.
- Text layer: select and copy text; clickable links (internal links jump to the page, external links ask before opening).
- **Find** (Ctrl+F): matches highlighted, next/previous, match count.
- Fit width, fit page, actual size; a "go to page" box; full screen / presentation mode (one page at a time, arrow keys).
- Password-protected PDFs: ask for the password instead of `ignoreEncryption`.
- Done when: all of the above have e2e tests and a 300-page PDF still scrolls smoothly.

**Phase 8: Image viewer**
- Opens JPG, PNG, WebP, GIF (animated), BMP, AVIF, SVG (rendered as an image, never as a document, so it cannot run script).
- Zoom (Ctrl+scroll, pinch) and pan, fit, 100%; rotate and flip (view only until saved); checkerboard behind transparency.
- Info panel: file size, dimensions, type, EXIF (camera, date, GPS shown only on request).
- Filmstrip and next/previous: images opened together on the web; on desktop, the other images in the same folder. Slideshow.
- Desktop: register as an image handler and offer "Set as default" like for PDFs.

**Part 2: Tools**

**Phase 9: Image tools** (user's decision: **WASM codecs**, jSquash, Apache-2.0: MozJPEG, OxiPNG, WebP, AVIF; loaded only when a tool is used, and run in a Web Worker so the page never freezes)
- Compress with a quality slider and a before/after split view showing both file sizes.
- Resize (by pixels or percent, keep aspect), convert format, crop and rotate, remove metadata (EXIF/GPS).
- Batch: apply one tool to many images, saved with `saveMany`.

**Phase 10: PDF tools**
- **Compress PDF:** re-encode the images inside the PDF (downscale to a chosen dpi, JPEG quality) and drop unused objects. Text stays text. A PDF without images will barely shrink, and the tool says so instead of pretending.
- Protect / unlock with a password (pdf-lib cannot encrypt: desktop uses qpdf on the Rust side, Apache-2.0; the web needs a permissive WASM option, to be checked before choosing).
- Page numbers, watermark (text or image), insert blank page, duplicate page, PDF to text, PDF to JPG/PNG as a tool card.
- Existing tools (merge, split, images to PDF, PDF to Word/Excel) move into the hub.
- **Not planned:** Word/Excel/PowerPoint to PDF. Doing it properly offline needs LibreOffice (about 300 MB). Ask the user again if this becomes important.

---

## 9. Status
- [x] Reference single-file app complete and tested (`legacy/pdf-sign-stamp.html`).
- [x] Phase 1: Port (done 2026-12-10). Vite + TypeScript (strict), ESLint, Prettier, Vitest, Playwright. All section 3 features ported; library in IndexedDB; 49 unit tests and the 5 e2e checks from section 7 pass; `npm run build` produces a static site in `dist/`.
- [x] Phase 2: Viewer for large PDFs (done 2026-12-10, together with Phase 1 at the user's request). Placeholders for every page, canvases only near the viewport, zoom keeps the page at the top in place. 300-page PDF: first page in about 0.6 s on the production build, 60 fps scrolling with GPU. No thumbnail sidebar (user's decision).

**How to run:** `npm install`, then `npm run dev` (http://localhost:5173). Desktop: `npm run desktop` (dev window, needs Rust), Windows installer: see section 7.1 (`npx tauri build --bundles nsis`, only when the user asks). Tests: `npm test` (unit), `npx playwright install chromium` once, then `npm run test:e2e`. Other scripts: `npm run build`, `npm run preview`, `npm run lint`, `npm run typecheck`, `npm run fixtures`.
- [x] Phase 3: Web features (done 2026-12-10). Ctrl+scroll zoom with a typeable zoom box in a bottom bar; Multi page view with previews, selection, drag to rearrange, rotate/delete selected; Save selected pages; Tools card with Merge, Images to PDF, Split, Rearrange, PDF to Word and PDF to Excel; Save as PDF/JPG/PNG. Pages can come from several files (`src/document/sources.ts`). 100 unit tests and 40 e2e tests pass.
- [x] Phase 4: PWA + Tauri desktop (CI not yet run on GitHub)
  - [x] PWA part (2026-12-10). App name **Dura Format** (user's decision). `public/manifest.webmanifest` (standalone, icons from `scripts/make-icons.mjs`, PDF file handler, `launch_handler: focus-existing`). Own service worker, no plugin (user's decision): `scripts/pwa/sw-template.js`, filled in after each build by `scripts/pwa/plugin.mjs` with every built file (about 6.7 MB) and a content hash as cache version; production builds only. A new version waits until the user presses **Restart** in the update notice (asked first if there are unsaved changes). "Open with" uses the launch queue; if the open PDF has unsaved changes the app asks before replacing it (`src/document/unsaved.ts`, `src/ui/confirm.ts`). Security headers in `scripts/pwa/headers.mjs`, applied by `vite preview` so the `pwa` e2e project runs under the real CSP. Deploy guide: `docs/DEPLOY.md` (nginx + Cloudflare Tunnel).
  - [x] Tauri part (2026-12-10). Tauri 2.13 (Tauri 3 is still alpha). Identifier `com.duraformat.desktop` (permanent). `src/platform/tauri.ts` (chosen at start-up with `isTauri()`): open and save through the dialog and fs plugins; **Save opens the system Save dialog every time** (user's decision), in the original's folder with the suggested name; saving over a file opened in this session is refused; Split and JPG/PNG of several pages ask for a folder once and never replace files there. `.pdf` file association; single instance (a second launch hands its PDF to the open window and exits); `src-tauri/src/lib.rs` queues PDFs from the command line / macOS open events until the page takes them (`take_opened_files` + `open-files` event). File access has no fixed scope: only files picked in a dialog or handed over by the OS are readable. CSP in `tauri.conf.json` (same policy as the web, plus IPC). No service worker in the desktop app. `dragDropEnabled: false` so dropping PDFs/images works as on the web. Windows installers build locally (`npm run desktop:build`: MSI 7.9 MB, setup.exe 7.1 MB). `node tests/desktop/smoke.mjs` drives the built .exe through WebView2's debugging port (Open with, single instance, text check, file scope, CSP): passes. CI: `.github/workflows/ci.yml` (checks, unit, e2e, clippy, cargo test) and `release.yml` (tauri-action: Windows, macOS arm64 + Intel, Linux; draft release on a `v*` tag). **Not yet run on GitHub** (no remote yet), so the macOS and Linux builds are unverified. Printing in the desktop app uses the same frame approach as the web and is not verified there yet. Installer and window (2026-12-11, user's request): NSIS installer with the full wizard (Welcome, Only for me / Anyone, folder, Start menu folder, Finish with desktop shortcut and Run), branded images from `scripts/make-icons.mjs`, `installMode: both`. `src-tauri/installer/hooks.nsh` registers Dura Format in Windows Default apps (RegisteredApplications + Capabilities, ProgId `DuraFormat.Document`) and removes it on uninstall. Windows does not let an app make itself the default, so on Windows the app shows "Set as default" when another app opens PDFs (`src-tauri/src/default_app.rs`, `src/platform/defaultApp.ts`); it opens Settings > Default apps and re-checks when the app gets focus; "Not now" waits 30 days. The window starts hidden and is shown at 1280x820, or at most 90% x 88% of the screen's work area, centred (`fit_size` in `lib.rs`); never maximized. User guide: `docs/INSTALL.md`. PDF file icon (2026-12-11, user's request: PDFs looked like app shortcuts in Explorer): `src-tauri/icons/pdf-file.ico` (page with folded corner, red "PDF" label, pen mark; drawn by `scripts/make-icons.mjs`, packed by `scripts/ico.mjs`) is installed next to the exe and `hooks.nsh` points `DuraFormat.Document\DefaultIcon` at it. NSIS only: the MSI still uses the app icon for PDFs and also lacks the Default apps registration.
- [ ] Phase 5: Polish
- [x] Phase 6: App shell and theme (done 2026-12-17)
  - [x] Dark theme (2026-12-16). Every UI colour is a variable in `:root` (`src/ui/styles.css`); dark values apply on a dark system (media query, so no flash) or when chosen. **Theme** switch (System / Light / Dark) in the sidebar, stored as `df-theme` (`src/ui/theme.ts`); the browser's theme colour follows. Pages, page previews and image checkerboards stay light (paper). The sidebar switch moves into the Home hub later in this phase.
  - [x] Acrobat-style shell (2026-12-16, user's request): rail + closable panels + Annotate row, see section 3.1. This replaces the planned View / Edit switch: viewing is the default, Annotate and Sign are opened when needed.
  - [x] Home hub (2026-12-17). `src/home/`. A **Home** button at the top of the rail; Home is always shown when nothing is open, and from the rail with a document open (a "Back to <name>" button returns; the reading position is kept). Home hides the top and bottom bars. Contents: a drop zone with **Choose file** (`#bOpenEmpty`), **Recent** (up to 12 files, newest first: first-page preview, name, when opened, size, pages, and the folder on the desktop; × removes one, **Clear list** removes all; the files themselves are never touched), and **Tools** (copies of the All tools buttons that click the originals and follow their enabled state; with a document open they act on it and leave Home). Recent entries are kept in their own IndexedDB database `df-recent` (`recentStore.ts`).
    - Reopening: the **desktop** keeps the path and reads it again; `tauri-plugin-persisted-scope` (official, Apache-2.0/MIT) keeps files the user opened readable after a restart, still only those. The **web** keeps a file handle where the browser gives one (Chromium: the Open button uses `showOpenFilePicker`, plus "Open with" and drag and drop) and asks for permission again on reopen if needed; without a handle (Firefox, Safari) the entry says to choose the file again and opens the picker. Automated browsers (`navigator.webdriver`) get the plain file input, because Playwright cannot answer `showOpenFilePicker`, so reopening by handle is not covered by e2e tests.
    - Files of one Merge are all added to the list (previews for the first three). Pages added to an open document are not.
- [x] Phase 7: PDF viewer (done 2026-12-17). `src/viewer/`. 72 e2e tests pass, including the 300-page scrolling checks.
  - Text layer (pdf.js `TextLayer`, CSS adapted from pdf.js, Apache-2.0) for selecting and copying text; it ignores clicks while a drawing or placing tool is active (`overlays.ts`).
  - Links (`links.ts`): internal links and outline entries jump to their page and position; web links ask "Open this link?" first. On the desktop they open through the Rust command `open_link` (`src-tauri/src/link.rs`), which only allows http, https and mailto and passes the URL to the system's opener without a shell.
  - **Find** (Ctrl+F, `find.ts`, `findText.ts`): case-insensitive, matches highlighted (also across text pieces) in the text layer, Enter / Shift+Enter, count; follows page reorders. Scanned pages without text have nothing to find.
  - Fit menu in the bottom bar (fit width Ctrl+2, fit page Ctrl+0, actual size Ctrl+1); click the page number or press Ctrl+G to go to a page (`navigation.ts`).
  - **Pages** panel (`sidePanel.ts`): Thumbnails (rendered only when visible, two at a time; click to go there; current page marked) and Bookmarks (the PDF's outline as a tree). Open/closed and the tab are remembered (`df-pages-panel`, `df-pages-tab`).
  - **Presentation** (F5 or the bottom-bar button, `present.ts`): full screen, one page at a time, arrows / Page keys / Space / click / wheel, Home/End, Esc to leave.
  - Password-protected PDFs: a dialog asks for the password (again, with "Wrong password", if it was wrong); Cancel leaves the current document as it was. The password is handed to pdf.js and to qpdf (to decrypt once, Phase 10) and never stored. Its first page is not stored as a Recent thumbnail. (Saving such a file as a PDF was refused until Phase 10; see section 3.18.)
  - ~~Known gap: a PDF with only an owner password could be saved as unreadable pages.~~ Fixed in Phase 10: it is decrypted with qpdf when opened.
- [x] Phase 8: Image viewer (done 2026-12-17). See section 3.15. 27 new unit tests (format, EXIF, view maths, which view is shown), 9 e2e tests (`imageview.spec.ts`), 3 Rust tests. Decisions: the viewer is a layer over the PDF instead of replacing it, so nothing is lost and no "unsaved changes" question is needed; arrows stop at the ends, the slideshow loops.
  - Windows: images are offered under "Open with" and in Default apps (`hooks.nsh`, ProgId `DuraFormat.Image`), but **not** put in Tauri's `fileAssociations`, which would make Dura Format the handler for image types that have no choice yet. A "Set as default" prompt for images was added later at the user's request (section 3.19). macOS and Linux do not register images yet.
  - Not verified: Open with for images on an installed desktop build, and the web app's image file handler (needs an installed PWA).
- [x] Phase 9: Image tools (done 2026-12-17). See section 3.16. jSquash added (user approved: "use the best version you need"): `@jsquash/jpeg` 1.6.0, `png` 3.1.1, `oxipng` 2.3.0, `webp` 1.5.0, `avif` 2.1.1, `resize` 2.1.1. 18 new unit tests (settings, size-limit search, metadata removal), 6 e2e tests (`imagetools.spec.ts`). Crop was added later the same day (see section 3.16).
- [x] Phase 10: PDF tools (done 2026-12-17)
  - [x] Compress PDF (2026-12-17). See section 3.17. Strength or size limit, as the user asked. 18 unit tests (`compressPdf.test.ts`), 4 e2e tests (`compresspdf.spec.ts`). Tool tile labels now wrap instead of running past the tile.
  - [x] Protect / Unlock (qpdf WebAssembly, user's decision 2026-12-17: "yes use qpdf"), page numbers, watermark, insert blank page, duplicate pages, PDF to text, PDF to JPG/PNG tile. See section 3.18. 14 unit tests (`pdfTools.test.ts`, qpdf itself included), 6 e2e tests (`pdftools.spec.ts`); the password test in `viewer.spec.ts` now expects saving to work.

- [x] Image mode and marking up images (2026-12-17). See section 3.19. User's decisions: "Same tools as PDF" for image editing, "Image tools only" in the sidebar while viewing images. 10 unit tests (`imageEdit.test.ts`, app mode in `shell.test.ts`), 5 e2e tests (`imageedit.spec.ts`); `imageview.spec.ts` and `home.spec.ts` updated. Not verified: the default-image-viewer offer on an installed Windows build.

- [x] Screenshots (2026-12-18). See section 3.20. User's decisions: small background helper (not a tray app), WeChat-like editor, mosaic for private parts; Win+V not rebuilt (Windows' own clipboard history is used; our copies appear in it). Dependency: `windows-sys` 0.61 (Microsoft, MIT/Apache, already in the tree via Tauri); no global-shortcut, clipboard or capture plugin. Tests: 9 Rust (shortcut rules, hand-over format, clipboard bitmap, command line, screen capture), 14 unit (`screenshot.test.ts`), 8 e2e (`screenshot.spec.ts`, a stand-in bridge with a 200% test screen). Checked on the user's PC with a debug build: helper 1.5 MB / 0 CPU idle, Alt+A reported as taken by WeChat, Ctrl+Alt+A captured and opened the editor in 1.8 s, Esc closed it and the app exited, the helper quits on request; clipboard bitmap read back correctly. Bug found and fixed there: with no capture waiting, new input and "picture taken" had the same wait index, so the helper spun at 100% CPU and never read the key. Not verified: the installed release build, Settings toggling it on, two monitors.
- [x] Linux desktop (2026-12-18). See section 3.21 and 7.2: `.deb` (Ubuntu 22.04 base), one-click default apps, screenshots through a GNOME shortcut (X11 direct capture, Wayland portal), clipboard kept by `--clip-serve`. Linux Rust code passes clippy and tests in the container. Also fixed on Windows the same day: the app froze after a second screenshot (window built in the single-instance handler, see 3.20), and a file opened from Explorer flashed Home first (the main window now stays hidden until the page has opened and painted the file, `main_ready`, 4 s fallback). **Not yet tried on the user's Zorin machine.**

## 10. Open decisions (ask the user when you reach them)
- ~~Final app name~~ Decided: **Dura Format**, identifier `com.duraformat.desktop`.
- Whether to add "Save As" (choose folder and name) next to Save in the PWA. Desktop: Save always asks where (user's decision).
- ~~Whether to add a page thumbnail sidebar.~~ Decided 2026-12-16: yes, collapsible, with a Bookmarks tab (Phase 7).
- ~~Start screen~~ Decided 2026-12-16: Home hub. ~~Visual style~~ Decided: refine + dark theme. ~~Image codecs~~ Decided: jSquash WASM codecs.
- ~~Password protection: which library~~ Decided 2026-12-17: qpdf (WebAssembly build, web and desktop).
- Whether to sign installers (Windows certificate, Apple developer account).
