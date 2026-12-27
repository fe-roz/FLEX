// iphone/sw.js fills in the viewer for each map, and the viewer's iOS-only rules.
// No browser: the service worker runs against in-memory storage.
'use strict';
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const test = require('node:test');
const vm = require('vm');
const { ROOT } = require('./helpers');

const SCOPE = 'https://example.com/flex/';
const viewer = fs.readFileSync(path.join(ROOT, 'viewer_build', 'viewer.html'), 'utf8');
const worker = fs.readFileSync(path.join(ROOT, 'iphone', 'sw.js'), 'utf8').replace('__APP_FILES__', '[]');

/** Loads the worker with one stored map and returns its respond(url). */
function startWorker(mapFiles) {
  const stored = new Map([[SCOPE + 'viewer.html', viewer], [SCOPE + 'libs/three.min.js', 'three']]);
  const files = Object.keys(mapFiles);
  for (const [name, content] of Object.entries({ ...mapFiles, 'map.json': { files } })) {
    stored.set(`${SCOPE}maps/m1/${name}`, typeof content === 'string' ? content : JSON.stringify(content));
  }
  const context = vm.createContext({
    URL, Response, RegExp, JSON,
    self: { addEventListener() {}, registration: { scope: SCOPE } },
    caches: { open: async () => ({ match: async url => (stored.has(url) ? new Response(stored.get(url)) : undefined) }) },
    fetch: async () => new Response('from the network'),
  });
  vm.runInContext(worker, context);
  return address => context.respond(new URL(address, SCOPE));
}

const pageFor = async mapFiles => (await startWorker(mapFiles)('maps/m1/viewer.html')).text();
/** The value the page's scripts give a constant. */
const constant = (page, name) => vm.runInNewContext(`(${new RegExp(`(?:const|window\\.)\\s*${name}\\s*= (.*?);(?: \\})?(?:</script>|\\n)`).exec(page)[1]})`);
const BASIC = { 'terrain.glb': 'glb', 'caves.json': { surveys: [], meta: { name: 'Test' } } };

test('no placeholder is left, including any added to the viewer later', async () => {
  const code = (await pageFor(BASIC)).replace(/<!--[\s\S]*?-->/g, '');
  // Quoted with ' they are the viewer's own "was this filled in?" checks.
  const left = code.match(/(?<!')PLACEHOLDER_[A-Z0-9_]+/g) || [];
  assert.deepEqual(left, [], 'fill these in iphone/sw.js viewerPage()');
});

test('a map with only the basics gets nothing it does not have', async () => {
  const page = await pageFor(BASIC);
  assert.equal(constant(page, 'TERRAIN_GLB_B64'), 'terrain.glb');
  for (const name of ['TEX', 'HS', 'HSB', 'SLOPE', 'WALLS']) assert.equal(constant(page, `TERRAIN_${name}_B64`), '');
  for (const name of ['RIDGE', 'FEATURES', 'TREES', 'BRUSH']) assert.equal(constant(page, name), null);
});

test('a map with everything points at all its files', async () => {
  const page = await pageFor({
    ...BASIC, 'tex_sat.jpg': 'x', 'tex_hs.jpg': 'x', 'tex_hsb.jpg': 'x', 'tex_slope.jpg': 'x', 'walls.bin': 'x', 'features.json': {},
    'trees.bin': 'x', 'trees.json': { viewer: { file: 'trees.bin' } }, 'brush.bin': 'x', 'brush.json': { viewer: { file: 'brush.bin' } },
    'ridge_points.bin': 'x', 'ridge_marks.json': {}, 'ridge.json': { counts: { pits: 3 } },
  });
  assert.equal(constant(page, 'TERRAIN_SLOPE_B64'), 'tex_slope.jpg');
  assert.equal(constant(page, 'TERRAIN_WALLS_B64'), 'walls.bin');
  assert.equal(constant(page, 'FEATURES'), 'features.json');
  assert.equal(constant(page, 'TREES').file, 'trees.bin');
  assert.equal(constant(page, 'BRUSH').file, 'brush.bin');
  const ridge = constant(page, 'RIDGE');
  assert.deepEqual([ridge.points, ridge.patches, ridge.marks, ridge.counts.pits], ['ridge_points.bin', null, 'ridge_marks.json', 3]);
});

test('survey text cannot break out of the page or be taken for a placeholder', async () => {
  const name = '</script><img src=x> $& PLACEHOLDER_DOCS_JSON "PLACEHOLDER_TEX_B64"';
  const page = await pageFor({ ...BASIC, 'caves.json': { surveys: [], meta: { name } } });
  assert.ok(!page.includes('</script><img'));
  assert.equal(constant(page, 'CAVES_DATA').meta.name, name);
});

test('requests go to the right place', async () => {
  const respond = startWorker(BASIC);
  assert.equal(await (await respond('maps/m1/terrain.glb')).text(), 'glb');
  assert.equal(await (await respond('maps/m1/libs/three.min.js')).text(), 'three');
  assert.equal((await respond('maps/m1/docs.json')).status, 404);
  const missing = await respond('maps/gone/viewer.html');
  assert.equal(missing.headers.get('location'), SCOPE);
});

test('imagery stays inside the iOS memory budget however many pictures a map has', () => {
  const rule = /const IOS_PICTURE_BUDGET[\s\S]*?\n\}/.exec(viewer)[0];
  const { side, budget } = new Function(rule + '\nreturn { side: iosTextureSide, budget: IOS_PICTURE_BUDGET };')();
  assert.equal(side(1), 4096);
  assert.equal(side(3), 4096);
  for (let pictures = 1; pictures <= 68; pictures++) {      // 4 kinds x 16 tiles + 4 extra maps
    assert.ok(pictures * side(pictures) ** 2 * 4 <= budget, `${pictures} pictures`);
    assert.ok(side(pictures) >= 512);
  }
});

test('only iPhones and iPads get the iOS rules', () => {
  const rule = /const IS_IOS = [\s\S]*?;\n/.exec(viewer)[0];
  const isIos = (userAgent, maxTouchPoints) => new Function('navigator', rule + 'return IS_IOS;')({ userAgent, maxTouchPoints });
  assert.equal(isIos('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', 5), true);
  assert.equal(isIos('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 5), true, 'iPad');
  assert.equal(isIos('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 0), false, 'Mac');
  assert.equal(isIos('Mozilla/5.0 (Linux; Android 15; Pixel 9)', 5), false);
  assert.equal(isIos('Mozilla/5.0 (Windows NT 10.0; Win64; x64)', 10), false, 'touch laptop');
});
