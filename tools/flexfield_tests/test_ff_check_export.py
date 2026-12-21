"""FLEX Field: ✓ Check a survey and ⇩ Export it as Compass .dat / CSV. A made-up
Therion file is imported at A8 of the synthetic export ("Cave Ridge"), then the
check lists the bad loop onto A9, a tap on it opens the shot, Mark checked
stamps the survey and an edit shows it changed since. The exports go through
the app's share call (stubbed here) and read back with SurveyFormats.
Synthetic export only (run_all.py makes it)."""
import os, sys; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _work import WORK
import asyncio, subprocess, time, json
from playwright.async_api import async_playwright

EXPORT = os.path.join(WORK, 'export')
SHOTS = os.path.join(WORK, 'shots'); os.makedirs(SHOTS, exist_ok=True)
PORT = 8768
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
    units length meters
    data normal from to length compass clino left right up down
    0 1 4.0 90 0 1 1 1 1
    1 2 3.0 0 0 1 1 1 1
    2 A9 5.0 180 -10 - - - -
    1 2 3.1 0 0 - - - -
    1 - 1.5 0 0
    2 . 1.0 270 10
  endcentreline
endsurvey
"""

async def modal_text(page):
    return await page.evaluate('[...document.querySelectorAll(".ff-modal")].map(m => m.innerText).join("\\n")')
async def click_modal(page, text):
    await page.click(f'.ff-modal button:has-text("{text}") >> nth=-1')
    await page.wait_for_timeout(250)

async def main():
    th_path = os.path.join(WORK, 'check.th'); open(th_path, 'w').write(TH)
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'])
        ctx = await b.new_context(viewport={'width': 412, 'height': 860}, device_scale_factor=1, has_touch=True)
        page = await ctx.new_page()
        errs = []
        page.on('pageerror', lambda e: errs.append(str(e)))
        page.on('console', lambda m: errs.append(m.text) if m.type == 'error' else None)
        await page.goto(f'http://localhost:{PORT}/viewer.html')
        await page.wait_for_function('typeof stationMap !== "undefined" && stationMap.size > 5', timeout=60000)
        await page.wait_for_timeout(800)
        await click_modal(page, 'New project')
        await page.fill('.ff-modal input', 'Cave Ridge area')
        await click_modal(page, 'Create')
        await page.wait_for_function('ffReady', timeout=10000)
        await page.evaluate('ffSetAuthor("Tester One")')
        # The share call of the Android app, caught.
        await page.evaluate('window.__shared = []; window.AndroidHost = Object.assign(window.AndroidHost || {}, { shareFile: (n, m, t) => { window.__shared.push({ n, m, t }); return true; } })')

        # Import the made-up survey at A8.
        await page.evaluate('selectStation(stationMap.get("Cave Ridge|A8"))')
        await page.wait_for_timeout(200)
        if not await page.evaluate('ffCardEdit'):
            await page.click('#ff-edit-btn')
            await page.wait_for_timeout(200)
        await page.click('#info-rows .ff-card button:has-text("Survey from here")')
        async with page.expect_file_chooser() as fc:
            await click_modal(page, 'Import a file')
        await (await fc.value).set_files(th_path)
        await page.wait_for_timeout(400)
        for _ in range(3):
            t = await modal_text(page)
            if 'Import' in t and 'shots' in t and 'Next' not in t: break
            await click_modal(page, 'Next')
        await click_modal(page, 'Import')
        await page.wait_for_timeout(500)
        if 'Check the tie-in' in await modal_text(page): await click_modal(page, 'OK')
        sid = await page.evaluate('Object.keys(ffState.surveys)[0]')
        ok('survey imported', bool(sid))

        # ✓ Check.
        await page.click('#ff-panel button:has-text("✓ Check")')
        await page.wait_for_timeout(300)
        t = await modal_text(page)
        ok('check lists the loop onto A9 to fix', 'To fix' in t and 'closes onto A9' in t, t[:600])
        ok('check lists the re-shot 1 – 2', 'shot before' in t, t[:600])
        ok('check says no team is missing (team given)', 'no team' not in t, t)
        await page.screenshot(path=f'{SHOTS}/check_dialog.png')
        # Tap the closing shot: the dialog goes, the shot is open in the form.
        await page.click('.ff-modal .fp-item:has-text("A9")')
        await page.wait_for_timeout(300)
        ok('tap opens the shot', await page.evaluate('!document.querySelector(".ff-modal") && !!ffEditShot && ffState.surveys[ffPanelSurvey].shots.find(s => s.id === ffEditShot).to === "A9"'))
        # Mark checked anyway.
        await page.click('#ff-panel button:has-text("✓ Check")')
        await page.wait_for_timeout(300)
        await click_modal(page, 'Mark checked anyway')
        await page.wait_for_timeout(300)
        ck = await page.evaluate(f'ffState.surveys["{sid}"].checked')
        ok('checked stamped with who and fingerprint', ck and ck.get('by') == 'Tester One' and ck.get('fp') and ck.get('fix', 0) >= 1, ck)
        txt = await page.inner_text('#ff-panel')
        ok('panel says checked', 'checked' in txt and 'changed since' not in txt, txt[:300])
        # Change a reading: "changed since checked".
        await page.evaluate(f'(() => {{ const sv = ffState.surveys["{sid}"], s = sv.shots[0]; ffRecord("shot.set", {{ sid: sv.id, shot: Object.assign({{}}, s, {{ len: "4.2" }}), prev: s }}); }})()')
        await page.wait_for_timeout(300)
        ok('changed since checked', 'changed since checked' in await page.inner_text('#ff-panel'))

        # ⇩ Export .dat.
        await page.click('#ff-panel button:has-text("Export .dat / CSV")')
        await click_modal(page, 'Compass .dat')
        await page.wait_for_timeout(300)
        dat = await page.evaluate('(() => { const f = window.__shared.pop(); if (!f) return null; const r = SurveyFormats.parse(f.n, f.t); return { n: f.n, mime: f.m, fmt: r.format, shots: r.surveys[0] && r.surveys[0].shots.length, first: r.surveys[0] && r.surveys[0].shots[0], team: r.surveys[0] && r.surveys[0].team }; })()')
        ok('dat shared and reads back', dat and dat['fmt'] == 'compass' and dat['shots'] == 4 and dat['n'].endswith('.dat'), dat)
        ok('dat in feet: 4.2 m', dat and abs(float(dat['first']['len']) - 4.2 / 0.3048) < 0.02, dat and dat['first'])
        ok('dat keeps the names and team', dat and dat['first']['from'] == 'A8' and dat['team'] == 'Ana Example', dat and dat['first'])
        # ⇩ CSV of all surveys, from the list.
        await page.click('#ff-panel button:has-text("All surveys")')
        await page.wait_for_timeout(200)
        await page.click('#ff-panel button:has-text("Surveys as .dat / CSV")')
        await click_modal(page, 'CSV')
        await page.wait_for_timeout(300)
        csv = await page.evaluate('(() => { const f = window.__shared.pop(); if (!f) return null; const r = SurveyFormats.parse(f.n, f.t); const s = r.surveys[0]; return s && { n: f.n, unit: s.lenUnit, shots: s.shots.length, splays: s.splays.length }; })()')
        ok('csv keeps shots, splays and metres', csv and csv['shots'] == 4 and csv['splays'] == 2 and csv['unit'] == 'm' and csv['n'].endswith('.csv'), csv)
        txt = await page.inner_text('#ff-panel')
        ok('list row says changed since checked', 'changed since checked' in txt, txt[:300])

        bad = [e for e in errs if 'Failed to load resource' not in e]
        ok('no page errors', not bad, bad[:5])
        await b.close()

try:
    asyncio.run(main())
finally:
    srv.terminate()
print(f'{passes} passed, {len(fails)} failed')
sys.exit(1 if fails else 0)
