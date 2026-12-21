"""FLEX Field: caches off the map (inventories at "place:<where>", as FLEX's
"A cache off the map"): ⋯ More → 📦 Caches off the map adds one and lists
them, the card says where, there is no chest on the map, 🔍 Find finds it and
opens its card, a second cache is offered the place already used, one that
came from another device (a sync) shows too, and undo takes one back.
Synthetic export only (run_all.py makes it)."""
import os, sys; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _work import WORK
import asyncio, subprocess, time
from playwright.async_api import async_playwright

EXPORT = os.path.join(WORK, 'export')
SHOTS = os.path.join(WORK, 'shots'); os.makedirs(SHOTS, exist_ok=True)
PORT = 8769
srv = subprocess.Popen([sys.executable, '-m', 'http.server', str(PORT), '-d', EXPORT],
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(0.8)
fails, passes = [], 0
def ok(label, cond, info=''):
    global passes
    if cond: passes += 1
    else: fails.append(f'{label} {info}'); print('FAIL', label, info)

async def modal_text(page):
    return await page.evaluate('[...document.querySelectorAll(".ff-modal")].map(m => m.innerText).join("\\n")')
async def click_modal(page, text):
    await page.click(f'.ff-modal button:has-text("{text}") >> nth=-1')
    await page.wait_for_timeout(250)

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'])
        ctx = await b.new_context(viewport={'width': 412, 'height': 860}, device_scale_factor=1, has_touch=True)
        page = await ctx.new_page()
        errs = []
        page.on('pageerror', lambda e: errs.append(str(e)))
        page.on('console', lambda m: errs.append(m.text) if m.type == 'error' and 'Failed to load resource' not in m.text else None)
        await page.goto(f'http://localhost:{PORT}/viewer.html')
        await page.wait_for_function('typeof stationMap !== "undefined" && stationMap.size > 5', timeout=60000)
        await page.wait_for_timeout(800)
        await click_modal(page, 'New project')
        await page.fill('.ff-modal input', 'Cave Ridge area')
        await click_modal(page, 'Create')
        await page.wait_for_function('ffReady', timeout=10000)
        await page.evaluate('ffSetAuthor("Tester One")')
        chests0 = await page.evaluate('ViewerInv.sprites().length')

        # 1) The way in: ⋯ More.
        await page.evaluate('openSheet("more")')
        await page.wait_for_timeout(200)
        t = await page.evaluate('sheetEl.innerText')
        ok('⋯ More has Caches off the map', 'Caches off the map' in t and 'add one' in t, t[-400:])
        await page.click('#ui-sheet .sh-row:has-text("Caches off the map")')
        await page.wait_for_timeout(300)
        t = await modal_text(page)
        ok('dialog explains and offers a new one', 'storage unit' in t and 'New cache off the map' in t, t)
        await click_modal(page, 'New cache off the map')
        await page.fill('.ff-modal input', 'Storage unit')
        await click_modal(page, 'Next')
        await page.fill('.ff-modal .inv-name-in', 'Spare rope')
        await page.fill('.ff-modal .inv-desc-in', 'Blue bin, top shelf')
        await click_modal(page, 'Save')
        await page.wait_for_timeout(300)
        rec = await page.evaluate('Object.values(ffP.inventories).filter(r => !r.deleted).map(r => ({ id: r.id, target: r.target, name: r.name }))')
        ok('recorded at place:Storage unit', len(rec) == 1 and rec[0]['target'] == 'place:Storage unit' and rec[0]['name'] == 'Spare rope', rec)
        iid = rec[0]['id'] if rec else ''
        ok('its card is open and says where', await page.evaluate('ViewerInv.isOpen()') and 'Storage unit (off the map)' in await page.inner_text('#inv-card'))
        ok('no chest drawn for it', await page.evaluate('ViewerInv.sprites().length') == chests0)
        await page.screenshot(path=f'{SHOTS}/offmap_card.png')
        await page.evaluate('ViewerInv.closeCard()')

        # 2) Find by name: opens the card (nowhere to fly).
        m = await page.evaluate('ViewerInv.findMatches("spare rope").map(h => ({ inv: h.e.inv, sub: h.e.sub }))')
        ok('Find lists it with its place', any(x['inv'] == iid and 'off the map' in x['sub'] for x in m), m)
        await page.evaluate(f'ViewerInv.go("{iid}")')
        ok('go opens its card', await page.evaluate(f'ViewerInv.isOpen() && document.getElementById("inv-card").innerText.includes("Spare rope")'))
        await page.evaluate('ViewerInv.closeCard()')

        # 3) A second one: the place already used is offered; the list shows both.
        await page.evaluate('void ViewerInv.offMapDialog()')
        await page.wait_for_timeout(200)
        t = await modal_text(page)
        ok('list shows the first cache with its place', 'Spare rope' in t and 'Storage unit' in t, t)
        await click_modal(page, 'New cache off the map')
        ok('known place offered', 'Storage unit' in await modal_text(page))
        await page.click('.ff-modal .ff-modal-list button:has-text("Storage unit")')
        await click_modal(page, 'Next')
        await page.fill('.ff-modal .inv-name-in', 'Bolting kit')
        await click_modal(page, 'Save')
        await page.wait_for_timeout(300)
        ok('two caches off the map', await page.evaluate('ViewerInv.offMap().length') == 2)
        await page.evaluate('ViewerInv.closeCard()')

        # 4) One made on another device (as a sync file brings it): shown the same way.
        await page.evaluate('ffRecord("inv.set", { inv: "othr12345678", target: FL.T.place("Truck"), fields: { name: "Truck box", desc: "", mode: "log", list: "" }, prev: null })')
        await page.wait_for_timeout(200)
        await page.evaluate('void ViewerInv.offMapDialog()')
        await page.wait_for_timeout(200)
        t = await modal_text(page)
        ok('a cache at another place is listed', 'Truck box' in t and 'Truck' in t, t)
        await click_modal(page, 'Truck box')
        ok('choosing one opens its card', 'Truck (off the map)' in await page.inner_text('#inv-card'))
        await page.evaluate('ViewerInv.closeCard()')
        await page.evaluate('openSheet("more")')
        ok('⋯ More counts them', '3 · gear kept' in await page.evaluate('sheetEl.innerText'))
        await page.evaluate('closeSheet()')
        ok('export data says where', await page.evaluate('ViewerInv.exportData().filter(x => /off the map/.test(x.at)).length') == 3)

        # 5) Undo takes the new one back.
        await page.evaluate('ffUndo([...ffLog].reverse().find(e => e.op === "inv.set" && e.inv === "othr12345678"))')
        await page.wait_for_timeout(300)
        ok('undo removes it', await page.evaluate('ViewerInv.offMap().length') == 2)

        ok('no page errors', not errs, errs[:5])
        await b.close()

try:
    asyncio.run(main())
finally:
    srv.terminate()
print(f'{passes} passed, {len(fails)} failed')
sys.exit(1 if fails else 0)
