"""What FLEX Field does while nobody needs it to: 3D frames drawn, animation-frame callbacks, frames the browser
puts on the screen, and CPU time, for the ways the phone is held (a still map, the GPS on, the compass
moving a little, a list scrolled over the map, fly mode untouched, a drag). Synthetic export only (run_all.py makes it).

    python tools/flexfield_tests/battery_measure.py [viewer.html ...]     (default: the export's own viewer)

Numbers from a PC with software drawing: good for comparing two viewers, not for minutes of battery.
"""
import os, sys; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _work import WORK
import asyncio, json, shutil, subprocess, time
from playwright.async_api import async_playwright

EXPORT = os.path.join(WORK, 'export'); PORT = 8790; SECS = 5
INIT = """(() => {
  const n = window.__n = { raf: 0, draw: 0, tick: 0, watch: new Set() };
  const raf = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = f => raf(t => { n.raf++; f(t); });
  const si = window.setInterval.bind(window);
  window.setInterval = (f, ms, ...a) => si(() => { n.tick++; f(...a); }, ms);
  const g = navigator.geolocation, w = g.watchPosition.bind(g), c = g.clearWatch.bind(g);
  g.watchPosition = (...a) => { const id = w(...a); n.watch.add(id); return id; };
  g.clearWatch = id => { n.watch.delete(id); c(id); };
})()"""
# A hand holding a phone: about 60 readings a second, wandering a few degrees.
SHAKE = """amp => { let k = 0; const t0 = performance.now(); window.__shake = setTimeout(function f() {
  const t = (performance.now() - t0) / 1000, h = 40 + amp * Math.sin(t * 1.7) + 0.4 * Math.sin(++k * 2.1);
  window.dispatchEvent(new DeviceOrientationEvent('deviceorientationabsolute', { absolute: true, alpha: (360 - h) % 360, beta: 20, gamma: 0 }));
  window.__shake = setTimeout(f, 16); }, 16); }"""

async def measure(ctx, page, cdp, secs=SECS, during=None):
    async def snap():
        m = {x['name']: x['value'] for x in (await cdp.send('Performance.getMetrics'))['metrics']}
        n = await page.evaluate('({ raf: __n.raf, draw: __n.draw, tick: __n.tick })')
        return m, n
    ev = []
    cdp.on('Tracing.dataCollected', lambda d: ev.extend(d['value']))
    done = asyncio.get_running_loop().create_future()
    cdp.once('Tracing.tracingComplete', lambda *_: done.set_result(1))
    await cdp.send('Tracing.start', {'transferMode': 'ReportEvents', 'traceConfig': {'includedCategories': ['viz', 'cc', 'benchmark']}})
    m0, n0 = await snap(); t0 = time.time()
    if during: await during(t0 + secs)
    else: await asyncio.sleep(secs)
    m1, n1 = await snap(); dt = time.time() - t0
    await cdp.send('Tracing.end'); await done
    shown = sum(1 for e in ev if e.get('name') == 'Display::DrawAndSwap' and e.get('ph') in ('X', 'B'))
    r = {k: round((n1[k] - n0[k]) / dt, 1) for k in n0}
    r['shown'] = round(shown / dt, 1)
    r['cpu %'] = round(100 * (m1['TaskDuration'] - m0['TaskDuration']) / dt, 1)
    return r

async def run(p, html):
    if html:
        shutil.copy(html, os.path.join(EXPORT, 'viewer_measured.html'))
    b = await p.chromium.launch(args=['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'])
    ctx = await b.new_context(viewport={'width': 412, 'height': 860}, device_scale_factor=1, has_touch=True, permissions=['geolocation', 'accelerometer', 'gyroscope', 'magnetometer'],
                              geolocation={'latitude': 0, 'longitude': 0, 'accuracy': 5})
    page = await ctx.new_page(); await page.add_init_script(INIT)
    await page.goto(f'http://localhost:{PORT}/{"viewer_measured" if html else "viewer"}.html')
    await page.wait_for_function('typeof stationMap !== "undefined" && stationMap.size > 5', timeout=60000)
    await page.evaluate('(() => { const r = renderer.render.bind(renderer); renderer.render = (s, c) => { if (s === scene) __n.draw++; r(s, c); }; })()')
    here = await page.evaluate('({ latitude: META.center_lat, longitude: META.center_lon, accuracy: 5 })')
    await ctx.set_geolocation(here)
    await page.wait_for_timeout(5000)
    await page.evaluate('document.querySelectorAll(".ff-modal").forEach(m => m.remove()); typeof dismissHelp === "function" && dismissHelp()')
    await page.wait_for_timeout(1500)
    cdp = await ctx.new_cdp_session(page); await cdp.send('Performance.enable')
    out = {}
    gps = lambda: page.evaluate('document.getElementById("btn-gps").click()')
    out['still map'] = await measure(ctx, page, cdp)
    async def sheet(end):
        await page.evaluate("""() => { const d = document.createElement('div'); d.id = '__list'; d.style.cssText = 'position:fixed;left:0;right:0;bottom:0;height:300px;z-index:9999;background:#222'; document.body.appendChild(d); }""")
        k = 0
        while time.time() < end:
            k += 1; await page.mouse.move(200, 650 + k % 150); await asyncio.sleep(0.016)
        await page.evaluate('document.getElementById("__list").remove()')
    out['finger on a list over the map'] = await measure(ctx, page, cdp, during=sheet)
    await page.wait_for_timeout(1500)
    async def drag(end):
        await page.mouse.move(100, 400); await page.mouse.down(); k = 0
        while time.time() < end:
            k += 1; await page.mouse.move(100 + (k * 2) % 200, 400); await asyncio.sleep(0.016)
        await page.mouse.up()
    out['turning the map'] = await measure(ctx, page, cdp, during=drag)
    await page.wait_for_timeout(2500)
    await gps(); await page.wait_for_timeout(5000)
    out['GPS on, standing still'] = await measure(ctx, page, cdp)
    await gps(); await page.wait_for_timeout(4000)
    await page.evaluate(SHAKE, 8); await page.wait_for_timeout(2000)
    out['follow, phone in the hand'] = await measure(ctx, page, cdp)
    await page.evaluate('followMode = false; gpsMarker && (() => { const m = gpsMarker.position, d = 200; camera.position.set(m.x + d, m.y, m.z + d); controls.target.set(m.x + 2 * d, m.y, m.z + d); controls.update(); wakeRender(); })()')
    await page.wait_for_timeout(3000)
    out['the same, your marker off the screen'] = await measure(ctx, page, cdp)
    await page.evaluate('clearTimeout(window.__shake)')
    await gps(); await gps(); await page.wait_for_timeout(2500)
    out['GPS switched off again'] = await measure(ctx, page, cdp)
    out['GPS receivers still running'] = await page.evaluate('__n.watch.size')
    await page.evaluate('document.getElementById("btn-fly").click()'); await page.wait_for_timeout(5500)
    out['fly mode, not touched'] = await measure(ctx, page, cdp)
    await b.close()
    return out

async def main():
    srv = subprocess.Popen([sys.executable, '-m', 'http.server', str(PORT), '-d', EXPORT], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    time.sleep(0.8)
    try:
        async with async_playwright() as p:
            for h in sys.argv[1:] or [None]:
                print('──', h or 'viewer.html', '(per second)', flush=True)
                for k, v in (await run(p, h)).items(): print(f'  {k:40s}', v, flush=True)
    finally: srv.kill()
if __name__ == '__main__': asyncio.run(main())
