# Changelog

## v1.0.1 (2026-11-30)

### Fixed
- **Zoom zooms the whole app.** Ctrl + / Ctrl − / Ctrl 0 and Ctrl+scroll now scale the whole interface,
  like any website. In the web app the browser does it; the Linux app does it itself and remembers your
  level. Photos and text redraw sharp at the new size. Each panel zooms with the − / % / + control in its
  corner (click the % to fit again).
- **The line between the post and the zine resizes them.** Drag it, use the arrow keys, or double-click
  to reset. It no longer selects text and buttons while you drag, and the width is remembered.
- **No more sliver of the next slide.** At some window sizes and display scalings (e.g. 125 %), a
  1-pixel edge of the neighbouring slide showed at the side of the Instagram post.
- A carousel drag cut short (switching windows, a cancelled touchpad gesture) now always lands on a
  whole slide instead of stopping between two.

### For developers
- Performance harness (`npm run perf`, `npm run perf:webkitgtk`) and `docs/PERFORMANCE.md` with budgets
  and the 1.0.0 baseline.

## v1.0.0 (2026-11-25)

The first public release, under its new name, Trafika (formerly "Fixer").

### Apps
- A Linux app as an AppImage, which runs on most distros.
- A web app on GitHub Pages: nothing to install, works offline after the first visit.
- Both apps are built from the same code.

### Planning
- **Split view:** the Instagram post (with profile grid) next to the zine (flip, sheet and fold views).
- **Photos:**
  - Single, pair and stacked slides.
  - Separate or linked crops for the post and the print.
  - Separate or linked borders for each side.
- **Covers:**
  - 12 title layouts.
  - Any font, Latin and Cyrillic.
  - Layout grids with snapping.
  - Wraparound covers.
- **Back page:**
  - A note, place, song and your own fields.
  - A movable, recolourable barcode and QR code.
- **Templates:** T1 8-page mini, T2 mini + poster, T4 stapled booklet (8–24 pages), T6 French fold, T7 accordion with glue tab, T8 tri-fold.

### Output
- **Instagram exports:** 1:1, 4:5, 3:4 and 1.91:1 JPEGs, with no camera or GPS data.
- **Print PDFs:** 300 DPI, with guides, per-copy serials and an EAN-13 + 2 barcode for every copy.
- **Collection ledger:** a print log and barcode search.

### Data
- `.zip` backups, for one issue or the whole collection, that open in both apps.

### Privacy
- No network requests, no uploads, no accounts, nothing posted for you.
