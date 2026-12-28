"""The surface switch (Display → Surface): off, the ground is not drawn, its pictures and shape leave the graphics memory
and a map opened that way never reads them; heights, taps on the ground and the view of the whole map still work; on again,
the map looks as before, with the imagery that was picked. At 0 % opacity the ground is not drawn either. On an ordinary
map and on one with picture tiles (as on Android). Synthetic exports only."""
import os, sys; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _work import WORK
import asyncio, io, subprocess, time
from pathlib import Path
from PIL import Image, ImageChops
from playwright.async_api import async_playwright

PORT = 8774
ANDROID = 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36'
fails, passes = [], 0
def ok(label, cond, info=''):
    global passes
    if cond: passes += 1
    else: fails.append(label); print('FAIL', label, info)

MAPS = {'ordinary': [], 'tiled': ['--extent-km', '7']}
ROOT = Path(WORK) / 'surface'
def make():
    for name, extra in MAPS.items():
        exp = ROOT / name / 'export'      # in a folder of its own: the maker puts a zip beside it
        if not (exp / 'caves.json').exists():
            subprocess.run([sys.executable, str(Path(__file__).resolve().parent.parent / 'make_synthetic_export.py'), str(exp), *extra], check=True, stdout=subprocess.DEVNULL)

STATE = """(() => { clearInterval(_dotTimer); renderer.render(scene, camera); const i = renderer.info; return { tri: i.render.triangles, tex: i.memory.textures, geo: i.memory.geometries, under: FlexUnder.stats().on }; })()"""
PICTURES = '[terrainTexSat, terrainTexHs].filter(Boolean).length'
# A ray straight down on the ground, as a tap makes it, and the two height look-ups.
HEIGHTS = """(() => { const o = []; for (const [x, y] of [[0, 0], [120, -80], [-200, 150]]) { _tapRay.ray.origin.set(x, y, 99999); _tapRay.ray.direction.set(0, 0, -1); const h = terrainTapHit(); o.push(gridZAt(x, y), terrainZAt(x, y), h && h.point.z); } return o; })()"""

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'])
        for name in MAPS:
            tiled = name == 'tiled'
            kind = 'hs' if tiled else 'sat'                        # the ordinary one has the aerial only
            loaded = 'terrainTexSat && terrainTexHs && TT.sat.size === 4 && TT.hs.size === 4' if tiled else '!!terrainTexSat'
            ctx = await b.new_context(viewport={'width': 412, 'height': 860}, device_scale_factor=1, has_touch=True, user_agent=ANDROID)
            await ctx.add_init_script("Object.defineProperty(Navigator.prototype, 'deviceMemory', { get: () => 8 })")
            errs, asked = [], []
            async def open_map():
                page = await ctx.new_page(); asked.clear()
                page.on('pageerror', lambda e: errs.append(str(e)))
                page.on('console', lambda m: errs.append(m.text) if 'texture failed' in m.text or 'sharp aerial off' in m.text else None)
                page.on('request', lambda r: asked.append(r.url.rsplit('/', 1)[-1]) if '/tex_' in r.url else None)
                await page.goto(f'http://localhost:{PORT}/{name}/export/viewer.html')
                await page.wait_for_function('typeof stationMap !== "undefined" && stationMap.size > 5 && _dispRestored', timeout=60000)
                await page.evaluate('document.querySelectorAll(".ff-modal").forEach(m => m.remove()); typeof dismissHelp === "function" && dismissHelp()')
                return page
            async def rest(page):
                await page.wait_for_timeout(300)
                await page.wait_for_function('!_loopRaf && !_loopTimer && !_modeTimer && !SHARP.busy', timeout=60000)
            async def shot(page):
                await page.evaluate('clearInterval(_dotTimer); renderer.render(scene, camera)')
                return Image.open(io.BytesIO(await page.screenshot())).convert('RGB').crop((60, 200, 340, 560))
            async def press(page, text):          # the switch as a finger finds it
                await page.evaluate('openSheet("display")') if not await page.evaluate('sheetOpen') else None
                await page.evaluate("""t => { const h = [...sheetEl.querySelectorAll('.sh-h')].find(e => e.textContent === 'Surface'); [...h.nextElementSibling.querySelectorAll('button')].find(b => b.textContent === t).click(); }""", text)
            slider = lambda page, v: page.evaluate('v => { const s = document.getElementById("terrain-opacity-slider"); s.value = v; s.dispatchEvent(new Event("input", { bubbles: true })); }', v)

            page = await open_map(); ev = page.evaluate
            await page.wait_for_function(loaded, timeout=60000)
            await ev(f'setTexMode("{kind}")'); await rest(page)
            full, high = await ev(STATE), await ev(HEIGHTS); seen = await shot(page)
            ok(f'{name}: (heights are found)', all(isinstance(v, (int, float)) for v in high), high)

            await slider(page, 0); await rest(page); zero = await ev(STATE)
            ok(f'{name}: at 0 % the ground is not drawn', zero['tri'] < full['tri'] / 2 and not zero['under'], (full, zero))
            if tiled:
                await ev('setTexMode("sat"); const z = gridZAt(900, 600); controls.target.set(900, 600, z); camera.position.set(900, 580, z + 60); controls.update(); requestRender(); wakeRender()')
                await rest(page); ok('tiled: …and no sharp part is read for it', not await ev('!!SHARP.tex'))
                await ev('setTexMode("hs"); fitCamera(); requestRender(); wakeRender()')
            ok(f'{name}: …and its height still answers', await ev(HEIGHTS) == high)
            await slider(page, 70); await ev('fitCamera(); requestRender(); wakeRender()'); await rest(page); seen = await shot(page)

            await press(page, 'Off'); await rest(page); off = await ev(STATE)
            ok(f'{name}: off: not drawn', off['tri'] == zero['tri'] and not off['under'], (zero, off))
            ok(f'{name}: …its pictures and shape are out of the graphics memory', off['tex'] <= full['tex'] - (8 if tiled else 1) and off['geo'] < full['geo'] and await ev(PICTURES) == 0 and await ev('[...TT.sat, ...TT.hs].length') == 0, (full, off))
            ok(f'{name}: …heights and taps on the ground are the same', await ev(HEIGHTS) == high)
            ok(f'{name}: …the imagery buttons go too', 'Imagery' not in await ev('sheetEl.innerText.replace(/imagery/i, "Imagery")'))
            await page.wait_for_timeout(400); await page.close()

            page = await open_map(); ev = page.evaluate
            await rest(page)
            ok(f'{name}: opened again: still off, and no picture was read', not await ev('groundOn') and not asked, asked)
            ok(f'{name}: …heights and taps work', await ev(HEIGHTS) == high)
            ok(f'{name}: …the whole map still fits the screen', await ev('fitCamera(), isFinite(camera.position.z) && camera.position.z > 0'))
            await press(page, 'On'); await page.wait_for_timeout(250)
            await page.wait_for_function(loaded + f' && texMode === "{kind}"', timeout=60000)
            await ev('closeSheet(); requestRender()'); await rest(page)
            d = ImageChops.difference(seen, await shot(page)).convert('L').point(lambda v: 255 if v > 24 else 0).histogram()[255] / (280 * 360)
            ok(f'{name}: on again: the same map, with the imagery picked before', d < 0.01, d)

            await ev('setGround(false); setGround(true); setGround(false)'); await page.wait_for_timeout(2500)
            ok(f'{name}: off while the pictures are on their way: none stays', await ev(PICTURES) == 0 and await ev('[...TT.sat, ...TT.hs].length') == 0)
            await slider(page, 0); await ev('setGround(true)'); await page.wait_for_function(loaded + f' && texMode === "{kind}"', timeout=60000)
            ok(f'{name}: on at 0 % opacity: it can be seen', await ev('terrainGroup.visible && terrainMaterials.every(m => m.opacity > 0.5 && m.map)'))
            ok(f'{name}: no errors', not errs, errs); await ctx.close()
        await b.close()

make()
srv = subprocess.Popen([sys.executable, '-m', 'http.server', str(PORT), '-d', str(ROOT)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(0.8)
try: asyncio.run(main())
finally: srv.terminate()
print(f'surface: {passes} passed, {len(fails)} failed')
sys.exit(1 if fails else 0)
