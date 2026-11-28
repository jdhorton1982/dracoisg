# Forms import

`convert.py <templates-dir> out.json` reads the blank-form HTML sheets of the trade apps
(one folder per app: hotpass, sparky, turnaround, codeshop, millwright, rowqc, each a copy of
that app's `www/templates`) and writes Draco form definitions. The result is keyed and
written to `app/src/lib/formLibraryApps.json`. Needs Python 3 with beautifulsoup4.

`groups.py <templates-dir> app/src/qc app/src/qc/_groups.json` reads the same sheets and, for each
QC section whose fields are the boxes of a sheet, writes the sheet's headings and field order, so the
section's record form is laid out in the same blocks as the paper form.

The converter keeps the sheet's layout: boxes per row (`cols`, `br`), the two halves of a
two-column block (`side`) and how many rows a table is drawn with (`minRows`).
