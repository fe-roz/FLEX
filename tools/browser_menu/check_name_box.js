// Browser check: the name box X / C / R open (project-ui-kit.js dialog, input.select) has its example text
// selected, so typing replaces it. Not part of tools/test_*.js: it needs Playwright and Chromium.
//
//   node tools/browser_menu/check_name_box.js
const { chromium } = require('playwright'); const fs = require('fs'); const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
let pass = 0, fail = 0; const ok = (n, c, d) => { if (c) { pass++; console.log('ok', n); } else { fail++; console.log('FAIL', n, d === undefined ? '' : d); } };
(async () => {
  const b = await chromium.launch(); const pg = await b.newPage(); pg.on('pageerror', e => console.log('page error:', e.message));
  await pg.setContent('<!doctype html><html><body></body></html>');
  await pg.evaluate(() => { window.FlexLib = new Proxy({}, { get: () => () => ({}) }); window.iconLabel = (e, t) => { e.textContent = Array.isArray(t) ? t[1] : t; }; });
  await pg.addScriptTag({ content: fs.readFileSync(path.join(ROOT, 'client/src/modules/project-ui-kit.js'), 'utf8') });
  const run = async (opts, keys) => {
    await pg.evaluate(o => { window._ans = undefined; window._pjParts.dialog(o).then(r => { window._ans = r; }); }, opts);
    await pg.waitForTimeout(120);
    const sel = await pg.evaluate(() => { const f = document.querySelector('.pj-input'); return f ? [document.activeElement === f, f.selectionStart, f.selectionEnd, f.value.length] : null; });
    for (const k of keys) await pg.keyboard.type(k);
    await pg.keyboard.press('Enter'); await pg.waitForTimeout(60);
    return { sel, ans: await pg.evaluate(() => window._ans) };
  };
  const btns = [{ label: 'Cancel', value: null }, { label: 'Add', value: 'ok', primary: true }];
  let r = await run({ title: 'Name', input: { value: 'P 12', select: true }, buttons: btns }, ['Owl Hollow']);
  ok('focused, example text all selected', r.sel && r.sel[0] && r.sel[1] === 0 && r.sel[2] === r.sel[3], r.sel);
  ok('typing replaces it', r.ans && r.ans.button === 'ok' && r.ans.value === 'Owl Hollow', r.ans);
  r = await run({ title: 'Name', input: { value: 'P 12', select: true }, buttons: btns }, []);
  ok('Enter straight away keeps the example name', r.ans && r.ans.value === 'P 12', r.ans);
  r = await run({ title: 'Other', input: { value: 'Keep' }, buttons: btns }, ['x']);
  ok('other dialogs (no select): unchanged, typing adds', r.ans && r.ans.value === 'Keepx', r.ans);
  await b.close();
  console.log(`${fail ? 'FAILED' : 'ok'} ${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})().catch(e => { console.log('FAILED', e.message); process.exit(1); });
