# Tests

GitHub runs the tests by itself (`.github/workflows/tests.yml`):

- **On a pull request:** only the tests your change can affect.
- **On a push to `main`:** all of them, in case the picking missed something.

A red cross does not stop anyone from merging, for now.

| Suite | What it tests | Runs when you change |
|---|---|---|
| `js` | server, project library, map tools, phone viewer rules | a file one of its tests needs |
| `python` | terrain, LiDAR, exports, trees, routes | a file one of its tests needs |
| `browser` | the phone viewer and the Android map list, in Chromium | a file one of its tests needs |
| `iphone` | the iPhone app, in Safari's engine | the same, or anything in `iphone/` |
| `android` | the Android app builds; its Kotlin rules | anything in `android/` |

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
python -m playwright install chromium
```

If Python has another name on your computer, set `PYTHON` to it.

## Add a test

Name it `tools/test_<something>.js` or `.py`, and exit with an error code when it fails. That is all: it is found
by its name. Use made-up places and caves only. This repo is public.

## How tests are picked

`test_picker.js` reads the code. A test needs every repo file it names (imports, and file names in quotes), and
everything those files load in turn. If a changed file is among them, the test runs. A change to this folder, the
workflow or `package.json` runs everything.

The summary of a run lists changed files that no test looks at.

## Make them block merging

On GitHub: Settings → Branches → add a rule for `main` → Require status checks to pass → **Tests passed**. That one
check is always there and stands for all suites, also when a change needs none of them.
