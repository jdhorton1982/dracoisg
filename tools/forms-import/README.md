# Forms import

`convert.py <templates-dir> out.json` reads the blank-form HTML sheets of the trade apps
(one folder per app: hotpass, sparky, turnaround, codeshop, millwright, rowqc, each a copy of
that app's `www/templates`) and writes Draco form definitions. The result is keyed and
written to `app/src/lib/formLibraryApps.json`. Needs Python 3 with beautifulsoup4.
