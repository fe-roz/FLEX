"""FLEX Field: import a survey file from a station (✎ Edit → Survey from here →
Import a file). A made-up Therion file is tied to A8 of the synthetic export
("Cave Ridge"): the tie station, a station ticked as the same as the map's A9,
one unticked clash renamed with a prefix, splays (hidden until switched on),
team and the original file kept, closure reported, undo. Then a CSV that does
not say its unit. Synthetic export only (run_all.py makes it)."""
import os, sys; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _work import WORK
import asyncio, subprocess, time
from playwright.async_api import async_playwright

EXPORT = os.path.join(WORK, 'export')
SHOTS = os.path.join(WORK, 'shots'); os.makedirs(SHOTS, exist_ok=True)
PORT = 8767
srv = subprocess.Popen([sys.executable, '-m', 'http.server', str(PORT), '-d', EXPORT],
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(0.8)
fails, passes = [], 0
def ok(label, cond, info=''):
    global passes
    if cond: passes += 1
    else: fails.append(f'{label} {info}'); print('FAIL', label, info)

TH = """# made-up practice survey
survey practice
  centreline
    date 2026.11.08
    team "Ana Example"
    team "Bo Sample"
    units length meters
    data normal from to length compass clino
    0 1 4.0 90 0
    1 2 3.0 0 0
    2 B1 2.0 45 0
    2 A9 5.0 180 -10
    1 - 1.5 0 0
    2 . 1.0 270 10
  endcentreline
endsurvey
"""
CSV = """# date 1995.06.01
from,to,tape,compass,clino
0,1,3,10,0
1,2,2,20,0
"""

async def modal_text(page):
    return await page.evaluate('[...document.querySelectorAll(".ff-modal")].map(m => m.innerText).join("\\n")')
async def click_modal(page, text):
    await page.click(f'.ff-modal button:has-text("{text}") >> nth=-1')
    await page.wait_for_timeout(250)

async def start_import(page, station, path):
    await page.evaluate(f'ffClosePanel(); selectStation(stationMap.get("Cave Ridge|{station}"))')
    await page.wait_for_timeout(200)
    if not await page.evaluate('ffCardEdit'):
        await page.click('#ff-edit-btn')
        await page.wait_for_timeout(200)
    await page.click('#info-rows .ff-card button:has-text("Survey from here")')
    async with page.expect_file_chooser() as fc:
        await click_modal(page, 'Import a file')
    await (await fc.value).set_files(path)
    await page.wait_for_timeout(400)

async def main():
    th_path = os.path.join(WORK, 'practice.th'); open(th_path, 'w').write(TH)
    csv_path = os.path.join(WORK, 'shots.csv'); open(csv_path, 'w').write(CSV)
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'])
        ctx = await b.new_context(viewport={'width': 412, 'height': 860}, device_scale_factor=1, has_touch=True)
        page = await ctx.new_page()
        errs = []
        page.on('pageerror', lambda e: errs.append(str(e)))
        page.on('console', lambda m: errs.append(m.text) if m.type == 'error' else None)
        missing = []
        page.on('response', lambda r: missing.append(r.url) if r.status == 404 else None)
        await page.goto(f'http://localhost:{PORT}/viewer.html')
        await page.wait_for_function('typeof stationMap !== "undefined" && stationMap.size > 5', timeout=60000)
        await page.wait_for_timeout(800)
        await click_modal(page, 'New project')
        await page.fill('.ff-modal input', 'Cave Ridge area')
        await click_modal(page, 'Create')
        await page.wait_for_function('ffReady', timeout=10000)
        await page.evaluate('ffSetAuthor("Tester One")')

        # 1) The way in: only on the station, in the new-survey dialog.
        await page.evaluate('selectStation(stationMap.get("Cave Ridge|A8"))')
        await page.wait_for_timeout(200)
        await page.click('#ff-edit-btn')
        await page.wait_for_timeout(200)
        await page.click('#info-rows .ff-card button:has-text("Survey from here")')
        t = await modal_text(page)
        ok('new survey dialog offers Import a file', 'Import a file' in t, t)
        await click_modal(page, 'Cancel')

        # 2) Therion file tied at A8.
        await start_import(page, 'A8', th_path)
        t = await modal_text(page)
        ok('asks which station of the file is A8', 'A8 (the station you selected) is which station of the file?' in t, t)
        ok('file\'s first station suggested', await page.evaluate('document.querySelector(".ff-modal select").value') == '0')
        ok('no unit asked (file says metres)', await page.evaluate('document.querySelectorAll(".ff-modal select").length') == 1)
        await click_modal(page, 'Next')
        t = await modal_text(page)
        ok('names the cave has are listed', 'A9' in t and 'B1' in t, t)
        boxes = await page.evaluate('[...document.querySelectorAll(".ff-modal .fi-row")].map(r => [r.innerText.split("\\n")[0].trim(), r.querySelector("input").checked])')
        ok('non-number names ticked by default', all(c for _, c in boxes), boxes)
        # B1 here is not the map's B1: untick it, so it gets the prefix.
        await page.evaluate('[...document.querySelectorAll(".ff-modal .fi-row")].find(r => /B1/.test(r.innerText)).querySelector("input").click()')
        await click_modal(page, 'Next')
        t = await modal_text(page)
        ok('summary: shots, splays, team, declination', '4 shots' in t and '2 splays' in t and 'Ana Example, Bo Sample' in t and 'Declination' in t, t)
        ok('summary: declination rough outside 2025-2030 not flagged for 2026', 'rough' not in t, t)
        await page.screenshot(path=f'{SHOTS}/import_summary.png')
        await click_modal(page, 'Import')
        await page.wait_for_timeout(500)
        sv = await page.evaluate('(() => { const s = Object.values(ffState.surveys)[0]; return s && { tie: s.tie, shots: s.shots.map(x => x.from + ">" + x.to), splays: s.splays.length, team: s.team, file: s.source && s.source.file, text: !!(s.source && s.source.text), unit: s.lenUnit, date: s.date }; })()')
        ok('survey stored, tied at A8', sv and sv['tie'] == 'A8', sv)
        ok('names: tie mapped, others prefixed, A9 kept', sv and sv['shots'] == ['A8>N1', 'N1>N2', 'N2>NB1', 'N2>A9'], sv)
        ok('splays, team, original kept', sv and sv['splays'] == 2 and sv['team'] == 'Ana Example, Bo Sample' and sv['file'] == 'practice.th' and sv['text'], sv)
        ok('unit and date from the file', sv and sv['unit'] == 'm' and sv['date'] == '2026-11-08', sv)
        ok('new stations drawn', await page.evaluate('stationMap.has("Cave Ridge|N1") && stationMap.has("Cave Ridge|NB1")'))
        ok('closure onto A9 computed', await page.evaluate('(ffBuiltInfo[Object.keys(ffState.surveys)[0]].closures || []).some(c => c.at === "A9")'))
        ok('splays built, hidden by default', await page.evaluate('ffSplayGroup.children.length === 1 && !ffSplayGroup.visible'))
        # The closure is far off (made-up numbers): the check dialog says so, then close it.
        t = await modal_text(page)
        if 'Check the tie-in' in t:
            ok('closure dialog names A9', 'A9' in t, t)
            await click_modal(page, 'OK')
        ok('panel open on the survey', await page.evaluate('ffPanelOpen && !!ffPanelSurvey'))
        txt = await page.inner_text('#ff-panel')
        ok('panel says where it came from', 'Imported from practice.th' in txt and '2 splays' in txt, txt[:400])
        await page.click('#ff-panel button:has-text("Show splays")')
        ok('splays shown after the switch', await page.evaluate('ffSplayGroup.visible && localStorage.getItem("flexfield_splays") === "1"'))
        await page.screenshot(path=f'{SHOTS}/import_panel.png')

        # 3) One undo takes the whole import back.
        await page.evaluate('ffUndo(ffLog.find(e => e.op === "survey.add"))')
        await page.wait_for_timeout(300)
        ok('undo removes the imported survey', await page.evaluate('Object.keys(ffState.surveys).length') == 0)

        # 4) A CSV that does not say its unit: asked, feet chosen.
        await start_import(page, 'A5', csv_path)
        t = await modal_text(page)
        ok('unit asked for a CSV without units', 'does not say its length unit' in t, t)
        await page.select_option('.ff-modal select >> nth=1', 'ft')
        await click_modal(page, 'Next')
        t = await modal_text(page)
        if 'Station names' in t:
            await click_modal(page, 'Next')
        await click_modal(page, 'Import')
        await page.wait_for_timeout(400)
        t = await modal_text(page)
        if 'Check the tie-in' in t: await click_modal(page, 'OK')
        sv2 = await page.evaluate('(() => { const s = Object.values(ffState.surveys).find(x => x.source && x.source.format === "csv"); return s && { unit: s.lenUnit, n: s.shots.length, first: s.shots[0].from }; })()')
        ok('csv imported in feet from A5', sv2 and sv2['unit'] == 'ft' and sv2['n'] == 2 and sv2['first'] == 'A5', sv2)
        src = await page.evaluate('(() => { const s = Object.values(ffState.surveys).find(x => x.source && x.source.format === "csv"); return (ffBuiltInfo[s.id].decl || {}).src; })()')
        ok('a 1995 survey uses IGRF, not the 2025 WMM', src == 'IGRF 1995', src)

        # 5) A file shared from another app (the app keeps it in kv "incoming_survey"): offered first, cleared once used.
        await page.evaluate('''window.__kv = { incoming_survey: JSON.stringify({ name: "pocket.txt", t: Date.now(),
            text: "TRIP\\nDATE 2026-05-02\\nDECLINATION 3.5\\nDATA\\n1.0\\t1.1\\t90\\t0\\t2.0\\t>\\n1.1\\t\\t0\\t0\\t1.0\\n" }) };
            window.AndroidHost = { libKvGet: k => window.__kv[k] || "", libKvSet: (k, v) => { window.__kv[k] = v; return true; } };''')
        await page.evaluate('ffClosePanel(); selectStation(stationMap.get("Cave Ridge|A3"))')
        await page.wait_for_timeout(200)
        if not await page.evaluate('ffCardEdit'):
            await page.click('#ff-edit-btn')
        await page.click('#info-rows .ff-card button:has-text("Survey from here")')
        await click_modal(page, 'Import a file')
        t = await modal_text(page)
        ok('shared file offered first', 'pocket.txt' in t and 'shared from another app' in t, t)
        await page.click('.ff-modal button:has-text("pocket.txt")')
        await page.wait_for_timeout(300)
        await click_modal(page, 'Next')
        t = await modal_text(page)
        if 'Station names' in t:
            await click_modal(page, 'Next')
        await click_modal(page, 'Import')
        await page.wait_for_timeout(400)
        t = await modal_text(page)
        if 'Check the tie-in' in t: await click_modal(page, 'OK')
        sv3 = await page.evaluate('(() => { const s = Object.values(ffState.surveys).find(x => x.source && x.source.format === "pockettopo"); return s && { tie: s.tie, n: s.shots.length, sp: s.splays.length, decl: s.decl }; })()')
        ok('shared PocketTopo file imported at A3', sv3 and sv3['tie'] == 'A3' and sv3['n'] == 1 and sv3['sp'] == 1 and sv3['decl'] == 3.5, sv3)
        ok('shared file cleared after import', await page.evaluate('window.__kv.incoming_survey') == '')
        await page.evaluate('delete window.AndroidHost')

        bad = [e for e in errs if 'Failed to load resource' not in e]
        ok('no page errors', not bad, bad[:5])
        print('404s (optional files of the export):', missing)
        await b.close()

try:
    asyncio.run(main())
finally:
    srv.terminate()
print(f'{passes} passed, {len(fails)} failed')
sys.exit(1 if fails else 0)
