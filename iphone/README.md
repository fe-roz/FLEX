# FLEX Field — iPhone

Opens FLEX map exports offline on an iPhone or iPad: terrain, imagery, cave
surveys, GPS, compass, notes and field survey. It is a web app added to the
Home Screen, so it needs no App Store, Xcode or developer account.

Needs iOS 16.4 or newer.

## Put it online

An iPhone only allows offline storage and GPS on `https` pages, so the app has
to be hosted once. It is a folder of static files; any https host works.

```
node tools/build_iphone_app.js      # writes iphone/dist/
```

Upload `iphone/dist/`. The host only ever holds the app. Imported maps, notes
and tracks stay on the phone.

## Use it

1. Open the address in Safari, tap Share, then **Add to Home Screen**.
2. Open **FLEX Field** from its icon once while online, and wait for "Ready".
3. In FLEX, export an area (Export → portable viewer) and send the zip to the
   phone. Save it to Files.
4. Tap **Import map (zip)**.
5. Turn on airplane mode and open the map once before relying on it underground.

Import from the Home Screen icon, not from Safari: iOS stores them separately.
Deleting the icon deletes its maps and notes, so share your field data first.

## How it works

- `app.js` unpacks the zip's data files into the phone's storage.
- `zip.js` reads the zip piece by piece, because iOS closes pages that use too
  much memory.
- `sw.js` (the service worker) serves the app, the shared viewer from
  `viewer_build/` and the stored maps, with no network.

## Differences from Android

- Imagery is drawn at 4096 px at most, and smaller on maps with many layers or
  tiles, to stay within iOS memory limits.
- Update-only zips are not supported; import the full export again.
- Exports without a `terrain.glb` file inside must be exported again.
- The screen locks as usual; Android keeps it on.

## Tests

```
cd tools/iphone_tests
npm ci && npx playwright install webkit
npm test
```

They run in WebKit, the engine Safari uses, on made-up maps, and on every pull
request (`.github/workflows/iphone.yml`). Making the maps needs Python 3 with
numpy, scipy, Pillow, pygltflib and requests; set `PYTHON` to choose which.
The compass, share sheet and memory limits still need a check on a real phone.
