# Draco app layer

Puts one of the single-file Draco apps onto the Draco Industrial design system.

```bash
python3 make_layer.py <repo_dir> "<App Name>" <INITIALS> <#accent> <legacy_folder> ["--extra-token: value; ..."]
# e.g.
python3 make_layer.py ../<app-repo> "<App name>" <INITIALS> "<#accent>" <legacy-snapshot-name>
```

It writes `www/draco-design.css` from `template.css`, copies the dragon mark, snapshots the
current `www/index.html` into `legacy/<legacy_folder>/`, adds the Sora/Figtree fonts, the
stylesheet link and the theme toggle, and replaces the sidebar brand with dragon + app name +
"Draco Suite". Run the app's own tests before and after; results should match.

Used on branch `draco-design` of each standalone app (2026-11-26). An app with a top app bar
needs an extra block in its layer that turns the bar into the left rail.