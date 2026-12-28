# Tests

GitHub runs the tests by itself (`.github/workflows/tests.yml`):

- **Pull request into `main`:** all tests. They must be green to merge.
- **Pull request into another branch, such as `dev`:** only the tests your change can affect. They do not block.
- **Push to `main` or `dev`:** all tests.

| Suite | What it tests | Picked when you change |
|---|---|---|
| `js` | server, project library, map tools, phone viewer rules | a file one of its tests needs |
| `python` | terrain, LiDAR, exports, trees, routes | a file one of its tests needs |
| `browser` | the desktop app, the phone viewer and the Android map list, in Chromium | a file one of its tests needs |
| `desktop` | the desktop app one feature at a time (`tools/browser_menu/check_*.js`): clicks on a cave, scans, leads, rigging, menus | a file one of its checks needs |
| `iphone` | the iPhone app, in Safari's engine | the same, or anything in `iphone/` |
| `android` | the Android app builds; how it stores and imports maps, notes, pages and sync files (`android/app/src/test`); its Kotlin rules | anything in `android/` |

The desktop checks are slow on GitHub's computers, so up to three of them share the work (`desktop 1/3` and so on).

## Run them yourself

```
node tools/run_tests.js --changed       # what GitHub would run for your changes
node tools/run_tests.js                 # everything except the Android build
node tools/run_tests.js weather         # tests with "weather" in their name
```

You need Node 22, Python 3.9 or newer, and once:

```
npm ci
pip install -r tools/ci/requirements.txt
npm ci --prefix tools/iphone_tests
npx --prefix tools/iphone_tests playwright install chromium webkit
npm install --prefix ~/flex-tests cesium@1.122 bootstrap@4.0.0 http-proxy playwright@1.66.1
python -m playwright install chromium
(cd PotreeCopied && npm ci --ignore-scripts && npm run build)
```

The `~/flex-tests` line is for the desktop checks that need a real globe: use the Cesium version of `index.html` and the
Playwright version of `tools/iphone_tests/package.json`. Without it those are skipped, and without the last line the test
of the desktop app (`tools/test_app_page.js`) is too.

If Python has another name on your computer, set `PYTHON` to it.

## Add a test

Name it `tools/test_<something>.js` or `.py`, or `tools/browser_menu/check_<something>.js` for a check of one desktop
feature in the browser, and exit with an error code when it fails. That is all: it is found
by its name. Use made-up places and caves only. This repo is public. A test that needs the server or the whole desktop
app starts a copy of FLEX with `tools/flex_copy.js`, so your own files stay out of it.

Tests of the Android app's own code are Kotlin, in `android/app/src/test`. They run on a computer: Robolectric stands in
for the phone. With the Android SDK: `cd android && ./gradlew testDebugUnitTest`.

## How tests are picked

`test_picker.js` reads the code. A test needs every repo file it names (imports, and file names in quotes), and
everything those files load in turn. If a changed file is among them, the test runs. A change to this folder, the
workflow or `package.json` runs everything.

A test that fails gets one more try, with nothing beside it: GitHub's computers are slow, and a busy one can make a good
test fail. If it passes then, the run is green with a warning. A test that keeps getting that warning needs fixing: wait
for what you expect, not for a fixed time.

The summary of a run lists changed files that no test looks at. Why a test failed is shown on the page of the run and in
the pull request.

## The rule that blocks merging

An admin of the repo sets this once on GitHub: Settings → Branches → Add branch ruleset.

1. Name it `main`, set Enforcement status to **Active**, and leave the bypass list empty.
2. Target branches: include the default branch.
3. Tick **Require a pull request before merging** (0 approvals is fine).
4. Tick **Require status checks to pass** and **Require branches to be up to date before merging**, then add the
   check **Tests passed**. It stands for all suites.

From then on nobody can push straight to `main`.
