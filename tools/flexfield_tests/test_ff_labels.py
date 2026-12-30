"""FLEX Field: 🏷 Area label here (a name where the camera is), and renaming, moving and removing labels, those the map came
with too: kept in the project's log, undone from the change log, found by 🔍 Find, still there when the map is opened again.
Synthetic export only."""
import os, sys; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _work import WORK
import asyncio, subprocess, time
from pathlib import Path
from playwright.async_api import async_playwright

ROOT = Path(WORK) / 'labels'
PORT = 8776
if not (ROOT / 'export' / 'caves.json').exists():
    subprocess.run([sys.executable, str(Path(__file__).resolve().parent.parent / 'make_synthetic_export.py'), str(ROOT / 'export')], check=True, stdout=subprocess.DEVNULL)
fails, passes = [], 0
def ok(label, cond, info=''):
    global passes
    if cond: passes += 1
    else: fails.append(label); print('FAIL', label, info)

LABELS = "areaLabelGroup.children.map(s => [s.userData.text, ...s.position.toArray().map(v => Math.round(v * 10) / 10)])"
AT = "camera.position.toArray().map(v => Math.round(v * 10) / 10)"
near = lambda a, b, d=0.25: len(a) == len(b) and all(abs(x - y) <= d for x, y in zip(a, b))

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'])
        ctx = await b.new_context(viewport={'width': 412, 'height': 860}, device_scale_factor=1, has_touch=True)
        errs = []
        async def open_map():
            page = await ctx.new_page()
            page.on('pageerror', lambda e: errs.append(str(e)))
            await page.goto(f'http://localhost:{PORT}/viewer.html')
            await page.wait_for_function('typeof stationMap !== "undefined" && stationMap.size > 5 && _dispRestored', timeout=60000)
            return page
        page = await open_map(); ev = page.evaluate
        press = lambda text: page.click(f'.ff-modal button:text-is("{text}")')
        gone = lambda: page.wait_for_function('!document.querySelector(".ff-modal")')
        await page.click('.ff-modal button:has-text("New project")')
        await page.fill('.ff-modal input', 'Cave Ridge area'); await press('Create')
        await page.wait_for_function('ffReady')
        await ev('ffSetAuthor("Tester One"); typeof dismissHelp === "function" && dismissHelp()')
        was = await ev(LABELS)
        ok('the label of the map is drawn', len(was) == 1 and was[0][0] == 'Big Room', was)

        # Add: the camera's own place, when the row was tapped.
        fly = lambda st, dz: ev(f'(() => {{ const q = stationMap.get("Cave Ridge|{st}").pos; controls.target.set(q.x, q.y + 3, q.z); camera.position.set(q.x + 1, q.y, q.z + {dz}); controls.update(); }})()')
        await fly('A8', 2); at = await ev(AT)
        await page.click('#tb-tools'); await page.click('.sh-row:has-text("Area label here")')
        await page.wait_for_selector('.ff-modal input')
        ok('the window says how far from which station', 'from A8' in await ev('document.querySelector(".ff-modal").innerText'))
        await page.screenshot(path=os.path.join(WORK, 'shots', 'label_add.png'))
        await press('Add'); await gone()
        ok('no name: nothing is added', len(await ev(LABELS)) == 1)
        await page.click('#tb-tools'); await page.click('.sh-row:has-text("Area label here")')
        await page.fill('.ff-modal input', '  Crystal   alcove '); await fly('A2', 40)
        await press('Add'); await page.wait_for_function('areaLabelGroup.children.length === 2')
        got = await ev(LABELS)
        ok('added where the camera was', got[1][0] == 'Crystal alcove' and near(got[1][1:], at), (got, at))
        e = await ev('ffEntries.proj[ffEntries.proj.length - 1]')
        ok('logged with its cave and its place on the globe', e['op'] == 'arealabel.set' and e['cave'] == await ev('ffLinks.byName["Cave Ridge"]') and set(e['at']) == {'lat', 'lon', 'h'} and e['who'] == 'Tester One' and e['prev'] is None, e)
        ok('drawn once more only when a label changes', await ev('(() => { const s = areaLabelGroup.children[0]; ffReplay(); return s === areaLabelGroup.children[0]; })()'))

        # The card by a tap; the map's own label renamed, moved, undone, removed.
        await ev('(() => { const q = areaLabelGroup.children.find(s => s.userData.text === "Big Room").position; controls.target.copy(q); camera.position.set(q.x, q.y - 30, q.z + 5); controls.update(); camera.updateMatrixWorld(); })()')
        await page.wait_for_timeout(400)
        await ev('(() => { const r = renderer.domElement.getBoundingClientRect(), q = areaLabelGroup.children.find(s => s.userData.text === "Big Room").position.clone().project(camera); onPointerTap({ clientX: r.left + (q.x + 1) / 2 * r.width, clientY: r.top + (1 - q.y) / 2 * r.height }); })()')
        ok('a tap on a label opens its card', await page.inner_text('#info-title') == 'Big Room' and await page.is_visible('#al-card'))
        await page.screenshot(path=os.path.join(WORK, 'shots', 'label_card.png'))
        await page.click('#al-card button:has-text("Edit")'); await page.fill('.ff-modal input', 'Great <b>Room'); await press('Save'); await gone()
        got = {x[0]: x[1:] for x in await ev(LABELS)}
        ok('renamed in place, and there once', len(got) == 2 and near(got.get('Great <b>Room', []), was[0][1:]), got)
        ok('…its card too', await page.inner_text('#info-title') == 'Great <b>Room')
        await fly('A5', 3); at = await ev(AT)
        await page.click('#al-card button:has-text("Move")'); await press('Move'); await gone()
        got = {x[0]: x[1:] for x in await ev(LABELS)}
        ok('moved to the camera', len(got) == 2 and near(got['Great <b>Room'], at), (got, at))
        ok('both kinds of change name the same label', await ev('new Set(ffEntries.proj.filter(e => e.op === "arealabel.set").map(e => e.label)).size') == 2)
        ok('🔍 Find knows the new names', await ev('[findSearch("great").length, findSearch("crystal").length, findSearch("big room").length]') == [1, 1, 0])
        ok('the change log says what happened', await ev('ffLog.filter(e => e.op === "arealabel.set").map(ffDescribe)') == ['Area label “Crystal alcove”', 'Renamed area label “Big Room” to “Great <b>Room”', 'Moved area label “Great <b>Room”'], await ev('ffLog.filter(e => e.op === "arealabel.set").map(ffDescribe)'))
        await ev('ffUndo(ffLog.filter(e => e.op === "arealabel.set").pop())')
        got = {x[0]: x[1:] for x in await ev(LABELS)}
        ok('undo puts it back', near(got['Great <b>Room'], was[0][1:]), got)
        await page.click('#al-card button:has-text("Edit")'); await press('Remove'); await gone()
        ok('removed, and its card closed', [x[0] for x in await ev(LABELS)] == ['Crystal alcove'] and not await ev('infoPanel.classList.contains("open")'))
        await ev('ffUndo(ffLog.filter(e => e.op === "arealabel.set").pop())')
        ok('undo brings it back', sorted(x[0] for x in await ev(LABELS)) == ['Crystal alcove', 'Great <b>Room'])
        ok('a sync file carries them', await ev('FL.selectForSync(ffEntries.proj, ffEntries.docs, ffP, ffD, null, "all").entries[FL.projScope(ffPid)].filter(e => e.op === "arealabel.set").length') == 6)

        # A label of another map of the project, outside this one.
        await ev('ffRecord("arealabel.set", { label: "far", cave: ffLinks.byName["Cave Ridge"], text: "Far away", at: areaLabelAt({ x: 90000, y: 0, z: 0 }), prev: null })')
        ok('a label off the map is not drawn', len(await ev(LABELS)) == 2)
        # The GPS test mode moves the map's place on the globe: not the labels'.
        ok('test mode does not move a label', await ev('(() => { const s = _areaLabelsSig; gpsOriginOverride = { lat: 10, lon: 10 }; areaLabelsSync(); const r = s === _areaLabelsSig; gpsOriginOverride = null; return r; })()'))
        ok('the drawing goes to sleep again', await page.wait_for_function('!_loopRaf && !_loopTimer', timeout=30000))
        keep = sorted(await ev(LABELS)); await page.wait_for_timeout(300); await page.close()

        page = await open_map()
        await page.wait_for_function('ffReady && areaLabelGroup.children.length === 2', timeout=30000)
        ok('opened again: the same labels', sorted(await page.evaluate(LABELS)) == keep)
        ok('no errors', not errs, errs)
        await b.close()

srv = subprocess.Popen([sys.executable, '-m', 'http.server', str(PORT), '-d', str(ROOT / 'export')], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(0.8)
try: asyncio.run(main())
finally: srv.terminate()
print(f'labels: {passes} passed, {len(fails)} failed')
sys.exit(1 if fails else 0)
