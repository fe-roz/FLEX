"""A map of more than 5 km on Android: the aerial's tiles together stay inside one memory budget, whatever their size in
the file; where the map comes to rest near the ground, a quarter of a tile is shown at full detail, one at a time, in
the right place; the pictures come back after Android took the graphics memory; a phone with little memory gets smaller
tiles and no sharp part; a computer loads the tiles as they are. Synthetic export only (made here, 7 km)."""
import os, sys; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _work import WORK
import asyncio, io, subprocess, time
from pathlib import Path
from PIL import Image, ImageChops, ImageDraw
from playwright.async_api import async_playwright

PORT = 8773
EXP = Path(WORK) / 'bigmap' / 'export'         # in a folder of its own: the maker puts a zip beside it
TILE = (1500, 1200)                       # the tiles in the file
BUDGET = 4 * 600 * 600 * 4                # …and what the test lets them have: 600 px a side for each of the four
ANDROID = 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36'
fails, passes = [], 0
def ok(label, cond, info=''):
    global passes
    if cond: passes += 1
    else: fails.append(label); print('FAIL', label, info)

def make():
    if not (EXP / 'caves.json').exists():
        subprocess.run([sys.executable, str(Path(__file__).resolve().parent.parent / 'make_synthetic_export.py'), str(EXP), '--extent-km', '7'], check=True, stdout=subprocess.DEVNULL)
    for r in range(2):                    # big blocks of colour, so a part drawn in the wrong place shows
        for c in range(2):
            im = Image.new('RGB', TILE); d = ImageDraw.Draw(im)
            for j in range(8):
                for i in range(10):
                    d.rectangle([i * 150, j * 150, i * 150 + 149, j * 150 + 149], fill=(40 + 20 * i, 60 + 22 * j, 60 + 90 * ((i + j + c + r) % 2)))
            im.save(EXP / f'tex_sat_{c}_{r}.jpg', quality=95)

SIZES = """[...TT.sat.values()].map(t => t._full ? [Math.round(t._full.w * t._full.k), Math.round(t._full.h * t._full.k)] : [t.image.width, t.image.height])"""
MESHES = """(() => { const o = []; terrainGroup.traverse(m => { if (m.isMesh) o.push({ t: m.userData.tile, map: !!m.material.map, sharp: !!SHARP.tex && m.material.map === SHARP.tex }); }); return o; })()"""

async def main():
    make()
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'])
        async def open_map(ua, memory):
            ctx = await b.new_context(viewport={'width': 412, 'height': 860}, device_scale_factor=1, has_touch=True, **({'user_agent': ua} if ua else {}))
            page = await ctx.new_page(); page.errs = []
            page.on('pageerror', lambda e: page.errs.append(str(e)))
            page.on('console', lambda m: page.errs.append(m.text) if 'texture failed' in m.text or 'sharp aerial off' in m.text else None)
            await page.add_init_script(f"Object.defineProperty(Navigator.prototype, 'deviceMemory', {{ get: () => {memory} }})")
            await page.add_init_script('''window.__main = 0; const make = window.createImageBitmap; window.createImageBitmap = (...a) => { __main++; return make(...a); };
                const src = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src');
                Object.defineProperty(HTMLImageElement.prototype, 'src', { ...src, set(v) { if (/tex_(sat|hs)_\\d/.test(v)) __main++; src.set.call(this, v); } });''')
            async def small_budget(route):
                r = await route.fetch(); t = await r.text(); n = t.replace('const ANDROID_PICTURE_BUDGET = 1024 * 1048576;', f'const ANDROID_PICTURE_BUDGET = {BUDGET};')
                assert n != t
                await route.fulfill(response=r, body=n)
            await page.route('**/viewer.html', small_budget)
            await page.goto(f'http://localhost:{PORT}/viewer.html')
            await page.wait_for_function('typeof stationMap !== "undefined" && stationMap.size > 5 && TT.sat.size === 4 && TT.hs.size === 4', timeout=60000)
            await page.evaluate('document.querySelectorAll(".ff-modal").forEach(m => m.remove()); typeof dismissHelp === "function" && dismissHelp()')
            return ctx, page
        async def rest(page):
            await page.wait_for_timeout(300)
            await page.wait_for_function('!_loopRaf && !_loopTimer && !_modeTimer && !SHARP.busy', timeout=60000)
        look = lambda page, x, y, up: page.evaluate('([x, y, up]) => { const z = gridZAt(x, y) || 0; controls.target.set(x, y, z); camera.position.set(x, y - up * 0.05, z + up); controls.update(); requestRender(); wakeRender(); }', [x, y, up])
        def differ(a, b, by):             # the share of the picture where one of the colours is this much off
            r, g, bl = ImageChops.difference(a, b).split()
            d = ImageChops.lighter(ImageChops.lighter(r, g), bl).point(lambda v: 255 if v > by else 0)
            return d.histogram()[255] / (d.width * d.height)
        async def shot(page):
            await page.evaluate('clearInterval(_dotTimer); renderer.render(scene, camera)')
            return Image.open(io.BytesIO(await page.screenshot())).convert('RGB').crop((60, 200, 340, 560))

        ctx, page = await open_map(ANDROID, 8); ev = page.evaluate
        sizes = await ev(SIZES)
        ok('all tiles together stay inside the budget', sum(w * h * 4 for w, h in sizes) <= BUDGET, sizes)
        ok('…and use it: no smaller than they must be', all(max(s) == 600 for s in sizes), sizes)
        await look(page, 0, 0, 9000); await rest(page)
        m = await ev(MESHES)
        ok('every part of the ground has its picture', len(m) == 16 and all(x['map'] for x in m), m)
        ok('from high up nothing is sharpened: it would not show', not any(x['sharp'] for x in m), m)

        X, Y = 1000, 700                                          # tile 1_0 (north-east), its lower left quarter
        await ev('SHARP.on = false'); await look(page, X, Y, 700); await rest(page); low = await shot(page)
        await ev('SHARP.on = true; requestRender()'); await page.wait_for_function('!!SHARP.tex', timeout=30000); await rest(page); high = await shot(page)
        m = [x['t'] for x in await ev(MESHES) if x['sharp']]
        ok('at rest near the ground: the quarter you look at is sharp, only that one', m == [{'c': 1, 'r': 0, 'sc': 0, 'sr': 1}], m)
        ok('…at the detail of the file', await ev('Math.round(TT.sat.get("1_0")._full.w * SHARP.tex.repeat.x ** -1)') == TILE[0] // 2)
        d = differ(low, high, 30)
        ok('…in the right place: only the edges of the blocks differ', d < 0.03, d); print('sharp against small:', round(d, 4))
        ok('(the picture is not empty)', len(high.resize((28, 36)).getcolors()) > 20)

        key = await ev('SHARP.key')
        await look(page, -60, Y, 700); await rest(page)
        ok('just past its edge it stays', await ev('SHARP.key') == key)
        await look(page, -1500, -1200, 700); await page.wait_for_function('SHARP.key === "0_1_1_0" && !!SHARP.tex', timeout=30000); await rest(page)
        m = await ev(MESHES)
        ok('somewhere else: that part instead, the old one let go', sum(x['sharp'] for x in m) == 1 and all(x['map'] for x in m), m)

        await ev('setTexMode("hs")'); await rest(page)
        ok('another map picked: no aerial left on the ground', not any(x['sharp'] for x in await ev(MESHES)))
        await ev('setTexMode("sat")'); await rest(page)
        ok('back to the aerial: sharp again', sum(x['sharp'] for x in await ev(MESHES)) == 1)

        before = await shot(page)
        await ev('window.__lose = renderer.getContext().getExtension("WEBGL_lose_context"); __lose.loseContext()'); await page.wait_for_timeout(300)
        await ev('__lose.restoreContext()'); await page.wait_for_timeout(300)
        await page.wait_for_function('TT.sat.size === 4', timeout=30000); await ev('requestRender()')
        await page.wait_for_function('!!SHARP.tex', timeout=30000); await rest(page)
        d = differ(before, await shot(page), 24)
        ok('graphics memory taken away and given back: the same picture', d < 0.01, d)
        ok('no big picture was unpacked in the thread that draws: the map would stop for a second', await ev('__main') == 0, await ev('__main'))
        ok('no errors', not page.errs, page.errs); await ctx.close()

        ctx, page = await open_map(ANDROID, 4)
        sizes = await page.evaluate(SIZES); await look(page, X, Y, 700); await rest(page)
        ok('little memory: half the budget, no sharp part', sum(w * h * 4 for w, h in sizes) <= BUDGET / 2 and not await page.evaluate('!!SHARP.tex'), sizes)
        ok('…and every tile is there', len(m := await page.evaluate(MESHES)) == 4 and all(x['map'] for x in m), m)
        ok('no errors (little memory)', not page.errs, page.errs); await ctx.close()

        ctx, page = await open_map(None, 8)
        ok('a computer: the tiles as they are in the file', await page.evaluate(SIZES) == [list(TILE)] * 4 and not await page.evaluate('SHARP.on'))
        ok('(that count sees a picture read in the drawing thread)', await page.evaluate('__main') >= 4)
        await ctx.close(); await b.close()

make()
srv = subprocess.Popen([sys.executable, '-m', 'http.server', str(PORT), '-d', str(EXP)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(0.8)
try: asyncio.run(main())
finally: srv.terminate()
print(f'big map: {passes} passed, {len(fails)} failed')
sys.exit(1 if fails else 0)
