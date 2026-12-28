# FLEX Field — iPhone

Opens FLEX map exports offline on an iPhone or iPad: terrain, imagery, cave
surveys, GPS, compass, notes and field survey. It is a web app added to the
Home Screen, so it needs no App Store, Xcode or developer account.

Needs iOS 16.4 or newer.

An iPhone only allows offline storage and GPS on `https` pages it trusts, so the
app has to come from a web address once. Your own Mac can be that address: only
devices on your wifi can reach it, and nothing is put on the internet. After
that the app runs from the phone, with the Mac off.

## Set up the Mac

You need [Node](https://nodejs.org) 18 or newer and a copy of this repo. In
Terminal, from the repo's folder:

```
node tools/host_iphone_app.js
```

If macOS asks whether `node` may accept incoming connections, click **Allow**.
It prints the app's address and where its certificate is. Leave it running
until the phones are set up, then stop it with Ctrl+C.

## Set up each iPhone

The phone must be on the same wifi as the Mac. Guest networks often keep
devices apart, so use a normal one.

**Trust the Mac (once)**

1. In Finder, press Cmd+Shift+G, enter `~/.flex-iphone`, and AirDrop
   **`FLEX-iPhone.crt`** to the phone. Never send `mac.key`; it is private.
2. On the phone, open **Settings > Profile Downloaded** and tap **Install**. If
   it is not there, look in **General > VPN & Device Management**.
3. In **Settings > General > About > Certificate Trust Settings**, switch on
   **FLEX iPhone app on ...**.

Only install a certificate from someone you know. This one works for one Mac's
address and nothing else: the key that could sign others is deleted when it is
made.

**Install the app**

4. In Safari, open the address the Mac printed, like
   `https://your-mac.local:8443/`.
5. Tap Share, then **Add to Home Screen**.
6. Open **FLEX Field** from its icon while still on the wifi, and wait for
   "Ready".

## Use it

1. In FLEX, export an area (Export → portable viewer) and AirDrop the zip to the
   phone. Save it to Files.
2. In FLEX Field, tap **Import map (zip)**.
3. Turn on airplane mode, close the app, and open the map again before relying
   on it underground.

Import from the Home Screen icon, not from Safari: iOS stores them separately.
Deleting the icon deletes its maps and notes, so share your field data first.

## Update it

Pull the repo, run `node tools/host_iphone_app.js` again, and open the app on the
same wifi. Tap **Get latest version** at the top right; the app downloads it and
reloads, and the button turns green. If it cannot reach the Mac, it says what to
check. Maps and notes are kept. (Without the button, a new version also arrives
by itself: it is downloaded when the app opens and shown the next time.)

## Version number

The top right of the map list shows something like `v2.9 · 69fb` (`v2.9` on Android):

- `2.9` is the FLEX Field version, the same number on both.
- `69fb` changes by itself whenever any file of the iPhone app changes. Two
  phones showing the same text have the same app.

**When you change something, bump the number like this:**

- **You changed the viewer (`viewer_build/`) or the Android app:** in
  `android/app/build.gradle.kts`, raise `versionName` (`"2.9"` to `"3.0"`) and
  add 1 to `versionCode`. Commit that with your change. Both apps use it.
- **You only changed the iPhone app (`iphone/`):** leave the number alone, or
  Android users are told to update for nothing. The code after it changes for you.

A phone shows the new text once it has the update (see "Update it" above).

## If something goes wrong

- **Safari cannot find the Mac:** check that both are on the same wifi, the Mac
  is awake, the command is still running, and any VPN is off.
- **"This Connection Is Not Private":** step 3 was missed, or the certificate was
  replaced after the phone installed it.
- **"This Mac is now called ...":** the phone's maps belong to the old name.
  Change the Mac's name back, or run the command with `--new-certificate` and set
  up the phones from the start.
- **The certificate ran out** (after about two years): run the command with
  `--new-certificate` and repeat steps 1 to 3. Installed apps and maps keep
  working either way; only updates need it.

## Host it somewhere else

`node tools/build_iphone_app.js` writes the app to `iphone/dist/`, a folder of
static files that works on any https host. The host only ever holds the app;
maps, notes and tracks stay on the phone.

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
- The screen locks as usual; Android keeps it on for 5 minutes after the last
  touch, and as long as a track is being recorded or Follow is on.

## Tests

```
cd tools/iphone_tests
npm ci && npx playwright install webkit
npm test
```

They run in WebKit, the engine Safari uses, on made-up maps, and on every pull
request that can affect them ([`tools/ci/README.md`](../tools/ci/README.md)). Making the maps needs Python 3 with
numpy, scipy, Pillow, pygltflib and requests; set `PYTHON` to choose which.
Apple's own check of the certificate only runs on a Mac, so GitHub skips it.
The compass, share sheet and memory limits still need a check on a real phone.
