"""The viewer rests when nothing happens, and never leaves an old picture on the screen: no frames or timers on a
still map, one GPS receiver however often 📍 is tapped and none once it is off, the compass from the real north
only, no drawing under a full-screen scan; and it wakes for a drag, a slider, a change from code, the map turning
with you and a stick held in fly mode. Synthetic export only (run_all.py makes it)."""
import os, sys; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _work import WORK
import asyncio, io, subprocess, time
from PIL import Image, ImageChops
from playwright.async_api import async_playwright
from battery_measure import INIT

PORT = 8771
fails, passes = [], 0
pic = lambda png: Image.open(io.BytesIO(png)).convert('RGB')
def ok(label, cond, info=''):
    global passes
    if cond: passes += 1
    else: fails.append(label); print('FAIL', label, info)

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'])
        ctx = await b.new_context(viewport={'width': 412, 'height': 860}, device_scale_factor=1, has_touch=True, geolocation={'latitude': 0, 'longitude': 0, 'accuracy': 5},
                                  permissions=['geolocation', 'accelerometer', 'gyroscope', 'magnetometer'])
        page = await ctx.new_page(); errs = []
        page.on('pageerror', lambda e: errs.append(str(e)))
        await page.add_init_script(INIT)
        await page.goto(f'http://localhost:{PORT}/viewer.html')
        await page.wait_for_function('typeof stationMap !== "undefined" && stationMap.size > 5', timeout=60000)
        ev, wait = page.evaluate, page.wait_for_timeout
        await ev('(() => { const r = renderer.render.bind(renderer); renderer.render = (s, c) => { if (s === scene) __n.draw++; r(s, c); }; })()')
        await ctx.set_geolocation(await ev('({ latitude: META.center_lat, longitude: META.center_lon, accuracy: 5 })'))
        await wait(4000)
        await ev('document.querySelectorAll(".ff-modal").forEach(m => m.remove()); typeof dismissHelp === "function" && dismissHelp()')
        n = lambda: ev('({ raf: __n.raf, draw: __n.draw, tick: __n.tick })')
        async def rest():
            await page.wait_for_function('!_loopRaf && !_loopTimer && !_modeTimer', timeout=60000)
        async def fresh(label):
            # What is on the screen is what a new frame would show (no stale picture).
            # The GPS dot pulses by design: two pictures would catch it at two brightnesses. It is held still for them.
            await ev('clearInterval(_dotTimer); _dotTimer = -1; document.getElementById("gps-dot").style.opacity = 1')
            await rest(); await wait(2200); a = pic(await page.screenshot())       # (past the short messages)
            await wait(1000); later = pic(await page.screenshot())
            sticks = await ev('[joy.L.id, joy.R.id, _joyShown, joyCtx.getImageData(0, 0, joyCanvas.width || 1, joyCanvas.height || 1).data.some(v => v)]')
            await ev('requestRender()'); await wait(400); await rest()
            b = pic(await page.screenshot())
            def off(x, y):
                d = ImageChops.difference(x, y).convert('L').point(lambda v: 255 if v > 24 else 0)
                return d.histogram()[255], d.getbbox()
            ok('the picture is up to date: ' + label, off(a, b)[0] < 20, {'off by': off(a, b), 'a second later, nothing drawn in between': off(later, b), 'sticks held, shown, on the canvas': sticks})
            await ev('_dotTimer = null; pulseDots()')

        await rest(); a = await n(); await wait(1500)
        ok('a still map: no frames, no callbacks, no timers', a == await n(), [a, await n()])
        await ev('requestRender()'); await wait(400)
        ok('a change from code is drawn', (await n())['draw'] > a['draw'])

        await page.mouse.move(100, 400); await page.mouse.down()
        a = await n(); x = await ev('camera.position.x')
        for k in range(20): await page.mouse.move(100 + 5 * k, 400); await asyncio.sleep(0.016)
        c = await n(); await page.mouse.up()
        ok('a drag turns the map and is drawn as it goes', c['draw'] - a['draw'] >= 5 and abs(await ev('camera.position.x') - x) > 1, [a, c])
        await fresh('after a drag')
        a = await n()
        await ev('(() => { const s = document.getElementById("terrain-under-slider"); s.value = 10; s.dispatchEvent(new Event("input", { bubbles: true })); })()'); await wait(300)
        ok('a slider is drawn', (await n())['draw'] > a['draw']); await fresh('after a slider')

        await ev('selectStation(stationMap.get("Cave Ridge|A8"))'); await fresh('after a fly-to')

        # GPS and compass
        gps = lambda: ev('document.getElementById("btn-gps").click()')
        await gps(); await page.wait_for_function('!!gpsMarker', timeout=10000)
        ok('pin: one receiver', await ev('__n.watch.size') == 1)
        await fresh('your marker')
        await gps(); await gps(); await wait(300)
        ok('pin, follow, head-up: still one receiver', await ev('__n.watch.size') == 1 and await ev('headingUp'))
        turn = lambda type_, abs_, h: ev("""([type, absolute, h]) => { for (let k = 0; k < 250; k++) window.dispatchEvent(new DeviceOrientationEvent(type, { absolute, alpha: (360 - h) % 360, beta: 20, gamma: 0 })); }""", [type_, abs_, h])
        head = lambda: ev('compassRaw')
        await turn('deviceorientation', False, 200); await turn('deviceorientationabsolute', True, 90); h = await head()
        ok('the compass takes the real north', abs(h - 90) < 1, h)
        await turn('deviceorientation', False, 200)
        ok('… and the other sensor no longer pulls at it', await head() == h, await head())
        await wait(4500)
        bearing = await ev('(Math.atan2(controls.target.x - camera.position.x, controls.target.y - camera.position.y) * 180 / Math.PI + 360) % 360')
        want = await ev('compassHeading')
        ok('head-up: the map turned with you', abs((bearing - want + 180) % 360 - 180) < 6, [bearing, want])
        ok('the marker turned too', await ev('Math.abs(angleDelta(gpsShownHead, compassHeading)) < 1'))
        await fresh('head-up, after a turn')
        await gps(); await wait(300)
        ok('GPS off: no receiver left, no marker', await ev('__n.watch.size') == 0 and await ev('!gpsMarker'))
        await ev('_gpsOnSuccess({ coords: { latitude: META.center_lat, longitude: META.center_lon, accuracy: 5 }, timestamp: Date.now() })')
        ok('a late fix does not bring it back', await ev('!gpsMarker'))
        # A track being recorded goes on with 📍 off, on one receiver
        await gps(); await gps(); await ev('recStart()'); await gps(); await gps()
        ok('recording: 📍 off, one receiver kept', await ev('gpsState') == 0 and await ev('__n.watch.size') == 1)
        await ev('_gpsOnSuccess({ coords: { latitude: META.center_lat + 0.001, longitude: META.center_lon, accuracy: 5 }, timestamp: Date.now() })')
        k = await ev('recTrack.pts.length'); ok('… and the track gets its fixes', k >= 1 and await ev('!gpsMarker'), k)
        await gps(); ok('📍 on again: still one', await ev('__n.watch.size') == 1 and await ev('document.getElementById("gps-badge").classList.contains("show")'))
        await gps(); await gps(); await gps(); await ev('recStop()')
        ok('track ended: no receiver left', await ev('__n.watch.size') == 0)
        await ev('startGps()'); await page.wait_for_function('!!gpsMarker', timeout=10000); await ev('stopGps()')
        ok('started and stopped from code: the marker came, no receiver left', await ev('!gpsMarker && !gpsActive') and await ev('__n.watch.size') == 0)
        a = await n(); await rest(); await wait(800); a = await n(); await wait(800)
        ok('GPS off: everything rests', a == await n())

        # A scan over the whole screen
        await ev('(() => { const g = document.getElementById("ff-gallery") || Object.assign(document.body.appendChild(document.createElement("div")), { id: "ff-gallery" }); g.classList.add("open"); })()')
        await wait(300); a = await n(); await ev('wakeRender()'); await wait(700)
        ok('nothing is drawn under a scan', (await n())['draw'] == a['draw'])
        await ev('document.getElementById("ff-gallery").remove()'); await wait(900)
        ok('closed: the map is drawn again', (await n())['draw'] > a['draw'])

        # Changed from code while the map rests (nobody touched the screen): it still reaches the screen
        for label, js in [('a station selected', 'selectStation(stationMap.get("Cave Ridge|A5"))'), ('nothing selected', 'clearStationHighlight()'), ('station marks', 'stationMode = (stationMode + 1) % 3; applyStationMode()')]:
            await rest(); a = await n(); await ev(js); await wait(400)
            ok('drawn from rest: ' + label, (await n())['draw'] > a['draw'])

        # A quick swipe, then a tap: the browser used to eat that tap (noFlick in viewer.html)
        cdp = await ctx.new_cdp_session(page)
        touch = lambda type_, *pts: cdp.send('Input.dispatchTouchEvent', {'type': type_, 'touchPoints': [{'x': x, 'y': y} for x, y in pts]})
        await ev('''(() => { const b = document.createElement("button"); b.id = "__tap"; b.style.cssText = "position:fixed;left:20px;top:700px;width:370px;height:90px;z-index:9999"; b.onclick = () => { __n.taps = (__n.taps || 0) + 1; }; document.body.appendChild(b); })()''')
        async def flick(label, before, after):
            await ev(before); await wait(300); await ev('__n.taps = 0')
            t0 = time.time(); await touch('touchStart', (100, 400))
            for x in range(140, 301, 40): await touch('touchMove', (x, 400))
            await touch('touchEnd'); took = round((time.time() - t0) * 1000)
            await ev(after); await wait(300); await page.tap('#__tap'); await wait(300)
            ok('a tap right after a quick swipe counts: ' + label, await ev('__n.taps') == 1, f'swipe {took} ms')
        await flick('the map, Orbit', 'GroundDrag.setMode("orbit")', '0')
        await flick('the map, Surface drag', 'GroundDrag.setMode("ground")', '0')
        await flick('the map, Drag the ground', 'GroundDrag.setMode("drag")', 'GroundDrag.setMode("orbit")')
        await flick('a scan', '''ffD.docs.__t = { id: "__t", title: "Made up", tagList: [], pages: [{ h: "0", name: "1" }, { h: "1", name: "2" }] }; ffDocOpen("__t", 0)''', 'ffGalleryClose()')
        ok('the scan was there to swipe', await ev('!!document.querySelector("#ff-gallery .ffg-stage")'))
        await wait(500); await ev('delete ffD.docs.__t; document.getElementById("__tap").remove()')

        # The screen may go off after 5 minutes (the app counts them), not while a track is recorded or the map follows you
        await ev('window.__ka = []; window.AndroidHost = { setKeepAwake: v => __ka.push(v) }')
        state = lambda: ev('[gpsState, __ka.splice(0)]')
        while await ev('gpsState') != 0: await gps()
        await wait(700); await state()
        await gps(); await wait(700); ok('screen: the pin alone does not hold it on', await state() == [1, []])
        await gps(); await wait(700); ok('screen: held on in Follow', await state() == [2, [True]])
        await gps(); await wait(700); ok('screen: still held in Head-up, said once', await state() == [3, []])
        await gps(); await wait(700); ok('screen: let go when Follow ends', await state() == [0, [False]])
        await ev('recStart()'); ok('screen: held on while recording', (await state())[1] == [True])
        while await ev('gpsState') != 2: await gps()
        while await ev('gpsState') != 0: await gps()
        await wait(700); ok('screen: Follow on and off while recording changes nothing', await state() == [0, []])
        await ev('recStop()'); ok('screen: let go when the recording stops', (await state())[1] == [False])
        await ev('delete window.AndroidHost')

        # Fly: rests untouched, flies on with a stick held still
        await ev('document.getElementById("btn-fly").click()'); await rest()
        await page.mouse.move(100, 500); await page.mouse.down(); await page.mouse.move(100, 440)
        await wait(2500); x = await ev('camera.position.toArray()'); a = await n(); await wait(500)
        ok('a stick held still keeps flying', x != await ev('camera.position.toArray()') and (await n())['draw'] - a['draw'] >= 3)
        # The phone hangs for a moment just as you let go: the stick still goes away
        await ev('window.addEventListener("click", () => { const t0 = performance.now(); while (performance.now() - t0 < 1500); }, { once: true })')
        await page.mouse.up(); await fresh('after flying')
        # The phone is busy for longer than the loop runs on after a touch, just as the stick is let go
        for k in range(3):
            await ev('window.addEventListener("click", () => { const t = performance.now(); while (performance.now() - t < 1500); }, { once: true })')
            await page.mouse.move(100, 500); await page.mouse.down(); await page.mouse.move(100, 440); await wait(500)
            await page.mouse.up(); await fresh('a stick let go while the phone was busy, ' + str(k + 1))
        ok('no errors', not errs, errs[:3])
        await b.close()

srv = subprocess.Popen([sys.executable, '-m', 'http.server', str(PORT), '-d', os.path.join(WORK, 'export')], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(0.8)
try: asyncio.run(main())
finally: srv.kill()
print(f'{passes} passed, {len(fails)} failed'); sys.exit(1 if fails else 0)
