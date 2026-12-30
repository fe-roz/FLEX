// The Android app without a phone: tools/flexfield_tests/app_sim.py in place of its Kotlin side, with a made-up map in it.
'use strict';
const { chromium } = require('playwright');
const { spawn, execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const PYTHON = process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
const SIMULATOR = `
import json, sys
sys.path.insert(0, 'tools/flexfield_tests')
import app_sim
port = app_sim.serve(0).server_address[1]
app = json.loads(app_sim.host('importZip', [None, 'Tester']))['done']['id']
print(json.dumps({'port': port, 'map': app, 'mock': app_sim.MOCK}), flush=True)
sys.stdin.read()
`;

/** Starts the simulator with the made-up map in it → { port, map, mock, stop }. */
async function startSimulator() {
  const root = path.join(__dirname, '..'), work = fs.mkdtempSync(path.join(os.tmpdir(), 'flex-android-'));
  const zip = path.join(work, 'map.zip'), made = path.join(work, 'export');
  execFileSync(PYTHON, ['tools/make_synthetic_export.py', made, '--name', 'Cave Ridge', '--inventories'], { cwd: root, stdio: ['ignore', 'ignore', 'inherit'] });
  fs.renameSync(path.join(work, 'FLEX-Cave-Ridge.zip'), zip);
  const python = spawn(PYTHON, ['-c', SIMULATOR], { cwd: root, env: { ...process.env, FF_WORK: work, FF_ZIP: zip }, stdio: ['pipe', 'pipe', 'inherit'] });
  const started = await new Promise((resolve, reject) => {
    let text = '';
    python.stdout.on('data', data => { text += data; if (text.includes('\n')) resolve(JSON.parse(text)); });
    python.on('exit', code => reject(new Error('The simulator stopped with ' + code)));
  });
  return { ...started, stop: () => { python.kill(); fs.rmSync(work, { recursive: true, force: true }); } };
}

/** Opens the made-up map in the simulated app → { page, close }. */
async function openAndroidMap() {
  const app = await startSimulator();
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const phone = await browser.newContext({ viewport: { width: 412, height: 860 }, hasTouch: true, isMobile: true });
  phone.setDefaultTimeout(20000);
  await phone.addInitScript(app.mock);
  const page = await phone.newPage();
  await page.goto(`http://127.0.0.1:${app.port}/map/${app.map}/viewer.html`);
  return { page, close: async () => { await browser.close(); app.stop(); } };
}

module.exports = { openAndroidMap };
