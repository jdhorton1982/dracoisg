# Draco app layer

Puts one of the single-file Draco apps onto the Draco Industrial design system.

```bash
python3 make_layer.py <repo_dir> "<App Name>" <INITIALS> <#accent> <legacy_folder> ["--extra-token: value; ..."]
# e.g.
python3 make_layer.py ../sparkyqc "Sparky QC" SQ "#b54708" 2026-11-26-control-rail-v2
```

It writes `www/draco-design.css` from `template.css`, copies the dragon mark, snapshots the
current `www/index.html` into `legacy/<legacy_folder>/`, adds the Sora/Figtree fonts, the
stylesheet link and the theme toggle, and replaces the sidebar brand with dragon + app name +
"Draco Suite". Run the app's own tests before and after; results should match.

Done on branch `draco-design` (2026-11-26): Hot Pass QC, Sparky QC, Turnaround QC, Millwright QC,
CodeShop QC (CodeShop has a top app bar, so its layer also turns that into the left rail — see its
`www/draco-design.css`).
