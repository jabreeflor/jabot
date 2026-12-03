# Visor app icon

`src-tauri/icons/app-icon.svg` is now a pure-vector 1024×1024 source for the Visor app icon (anodized graphite hardware chassis, recessed obsidian visor, warm-cream pill eyes, and an amber status LED clipped to a continuous macOS squircle). The obsolete raster `src-tauri/icons/app-icon.png` has been removed.

Regenerate all desktop and web icons with:

```sh
npm run tauri icon -- src-tauri/icons/app-icon.svg --output /tmp/jabot-icons
```

Copy the existing desktop icon filenames (`32x32.png`, `128x128.png`, `128x128@2x.png`, `icon.png`, `icon.icns`, `icon.ico`, `StoreLogo.png`, `Square*Logo.png`) into `src-tauri/icons/`, then copy `128x128.png` to `public/app-icon.png` and `32x32.png` to `public/favicon.png`.

![Actual Chromium screenshot of the served Visor app icon and favicon on dark, purple, and light surfaces](after.png)

All 16 generated PNGs, all 8 PNG entries in `icon.icns`, and all 6 PNG entries in `icon.ico` were verified to have `alpha = 0` at all four corners.
