// Pins and private things (viewer_build/libs/my-things.js), in both phone apps: what is private stays on the phone.
// Run by tools/iphone_tests/private.test.js (iPhone) and tools/test_android_private.js (Android).
// Every private thing made here has SECRET in it, every shared one OPEN, and every kind of export is searched for both.
'use strict';
const assert = require('node:assert/strict');
const { test, before, after } = require('node:test');

/** openPhoneMap() → { page, close }: the made-up map "Cave Ridge", opened in one of the apps. */
module.exports = openPhoneMap => {
  let phone, page;
  const errors = [];

  const mapLoaded = () => page.waitForFunction(() => {
    try { return Boolean(terrainGroup && terrainTexSat && stationMap.size && ffReady); } catch { return false; }   // still loading
  });
  /** Collects what would be saved or shared, instead of opening a share sheet. */
  const catchExports = () => page.evaluate(() => {
    window.saved = [];
    fieldSaveFile = (name, type, text) => { saved.push(text); };
    ffHost.syncWrite = async (...parts) => { saved.push(JSON.stringify(parts)); return true; };
  });
  async function openMap() {
    await mapLoaded();
    await page.evaluate(() => { ffSetAuthor('Tester'); document.getElementById('help-overlay').classList.add('hidden'); });
    await catchExports();
    await page.waitForTimeout(1000);          // the view comes to rest
  }
  const press = name => page.locator('.ff-modal').last().getByRole('button', { name, exact: true }).click();
  const noDialog = () => page.waitForFunction(() => !document.querySelector('.ff-modal'));
  const cardOf = title => page.waitForFunction(t => infoPanel.classList.contains('open') && document.getElementById('info-title').textContent === t, title, { timeout: 5000 });
  const select = name => page.evaluate(n => selectStation(stationMap.get('Cave Ridge|' + n)), name);
  /** Presses an export button, answers its question and returns what was saved ('' when nothing). */
  async function exported(start, tick, button = 'Export') {
    await page.evaluate(() => { saved.length = 0; });
    await page.evaluate(start);
    await page.waitForSelector('.ff-modal');
    const box = page.locator('.ff-modal .mt-box input');
    assert.equal(await box.isChecked(), false, 'Include private starts unticked');
    if (tick) await box.check();
    await press(button);
    await noDialog();
    await page.waitForTimeout(200);
    return page.evaluate(() => saved.join('\n'));
  }
  const EXPORTS = {
    GPX: ["document.getElementById('fp-exp-gpx').click()"],
    KML: ["document.getElementById('fp-exp-kml').click()"],
    'project data': ['void ffExportData()'],
    'survey .dat': ['void ffExportSurveys(ffState.order)', 'Compass .dat (no splays)'],
    'survey CSV': ['void ffExportSurveys(ffState.order)', 'CSV (shots and splays)'],
  };

  before(async () => {
    phone = await openPhoneMap();
    page = phone.page;
    page.on('pageerror', error => errors.push(error.message));
    await openMap();
  });
  after(() => phone && phone.close());

  test('a tap on an area label opens it, also with a station behind it', async () => {
    await page.evaluate(() => {
      const at = stationMap.get('Cave Ridge|B2').pos;
      return areaLabelSave(null, { text: 'OPEN ledge', spot: { p: at.clone(), st: stationMap.get('Cave Ridge|B2'), d: 0 } });
    });
    for (const distance of [30, 400]) {
      const at = await page.evaluate(d => {
        infoPanel.classList.remove('open');
        const sprite = areaLabelGroup.children.find(s => s.userData.text === 'OPEN ledge');
        controls.target.copy(sprite.position);
        camera.position.copy(sprite.position).add(new THREE.Vector3(0, -d * 0.7, d * 0.7));
        controls.update(); camera.updateMatrixWorld();
        const v = sprite.position.clone().project(camera), r = renderer.domElement.getBoundingClientRect();
        return [r.left + (v.x + 1) / 2 * r.width, r.top + (1 - v.y) / 2 * r.height];
      }, distance);
      await page.touchscreen.tap(...at);
      await cardOf('OPEN ledge');
      if (distance === 400) {          // a second tap reaches the station
        await page.touchscreen.tap(...at);
        await cardOf('B2');
      }
    }
  });

  test('a label is found by its name, and can be renamed and removed', async () => {
    // Something else changes in between, as when a map is opened again: the label is still found and opened.
    await page.evaluate(() => { ffReplay(); findIndexBuild(); openFind('search'); });
    await page.fill('#fp-q', 'ledge');
    await page.click('#fp-results .fp-item');
    await page.click('#al-card >> text=Edit');
    await page.fill('.ff-modal input', 'OPEN shelf');
    await press('Save');
    await noDialog();
    assert.equal(await page.textContent('#info-title'), 'OPEN shelf');
    await page.click('#al-card >> text=Remove');
    await press('Remove');
    await noDialog();
    assert.deepEqual(await page.evaluate(() => [areaLabels.map(l => l.text), findSearch('shelf').length]), [['Big Room'], 0]);
  });

  test('stations, leads and labels can be pinned, with a note', async () => {
    await select('A10');
    await page.click('.mt-top >> text=Pin');
    await page.click('text=＋ Note on this pin');
    await page.fill('.ff-modal textarea', 'SECRET pin note');
    await press('Save');
    await noDialog();
    assert.match(await page.textContent('#info-rows'), /SECRET pin note/);
    await select('B3');
    await page.click('.ff-lead .mt-pin');
    await page.evaluate(() => areaLabelInfo(areaLabelGroup.children[0]));
    await page.click('.mt-top >> text=Pin');
    const tags = () => page.evaluate(() => [...document.querySelectorAll('.mt-tag')].filter(t => t.style.display !== 'none').map(t => t.textContent.replace('📌 ', '')).sort());
    for (const distance of [60, 1500]) {
      await page.evaluate(d => { controls.target.set(0, 0, 510); camera.position.set(0, -d * 0.7, 510 + d * 0.7); controls.update(); requestRender(); wakeRender(); }, distance);
      await page.waitForTimeout(500);
      assert.ok((await tags()).length > 0);
    }
    for (let tries = 0; tries < 20 && (await tags()).length < 3; tries++) await page.waitForTimeout(100);
    assert.deepEqual(await tags(), ['A10', 'B3 · Tight crawl continues…', 'Big Room']);
    const overlaps = await page.evaluate(() => {
      const boxes = [...document.querySelectorAll('.mt-tag:not(.dot) b')].map(b => b.getBoundingClientRect());
      return boxes.some((a, i) => boxes.some((b, j) => j > i && a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom));
    });
    assert.equal(overlaps, false);
    const [x, y] = await page.evaluate(() => { const r = [...document.querySelectorAll('.mt-tag:not(.dot) b')].find(b => /A10/.test(b.textContent)).getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; });
    await page.touchscreen.tap(x, y);
    await cardOf('A10');
  });

  test('a route can end at a pin or a label', async () => {
    await page.evaluate(() => areaLabelInfo(areaLabelGroup.children[0]));
    await page.click('.mt-top >> text=Route');
    await page.evaluate(() => routePicked(stationMap.get('Cave Ridge|A0')));
    const label = await page.evaluate(() => [routes.length > 0, routeFrom.name, routeViaText()]);
    assert.equal(label[0], true);
    assert.equal(label[1], 'A0');
    assert.match(label[2], /^Big Room is .+ from [AB]\d+$/);
    await page.evaluate(() => { routeClear(); document.getElementById('btn-route').click(); });
    await page.evaluate(() => routePicked(stationMap.get('Cave Ridge|A0')));
    await page.focus('#rs-q');
    assert.equal(await page.locator('#rs-list >> text=Big Room').count(), 1, 'a pinned label is listed once');
    await page.fill('#rs-q', 'A10');
    await page.click('#rs-list >> text=pin');
    assert.deepEqual(await page.evaluate(() => [routes.length > 0, routeTo.name]), [true, 'A10']);
    await page.evaluate(() => routeClear());
  });

  test('the Private box is there, unticked, for everything new', async () => {
    const unticked = async (open, close = 'Cancel') => {
      await page.evaluate(open);
      await page.waitForSelector('.ff-modal .mt-box');
      assert.equal(await page.textContent('.ff-modal .mt-box'), 'Private · only on this phone');
      assert.equal(await page.isChecked('.ff-modal .mt-box input'), false);
      await page.locator('.ff-modal').last().getByRole('button', { name: close, exact: true }).click();
      await noDialog();
    };
    await unticked("void ffEditNote(ffStTarget(stationMap.get('Cave Ridge|A1')))");
    await unticked("void ffEditLead(stationMap.get('Cave Ridge|A1'), null)");
    await unticked('void areaLabelAdd()');
    await unticked("void ffNewSurvey(stationMap.get('Cave Ridge|A1'))");
    await unticked("void ViewerInv.addHere(stationMap.get('Cave Ridge|A1'))");
    await unticked("void ffPagesPicked('{}', JSON.stringify({ pages: [{ h: 'a'.repeat(64), ext: 'jpg', name: 'x.jpg' }] }))", 'Discard');
    await unticked('void FieldWhere.startHere()');
  });

  test('one private and one shared thing of every kind', async () => {
    await select('A2');
    await page.click('#ff-add-note');
    await page.fill('.ff-modal textarea', 'SECRET note');
    await page.check('.ff-modal .mt-box input');
    await press('Save');
    await noDialog();
    assert.match(await page.textContent('#info-rows'), /SECRET note.*only on this phone/);
    await page.evaluate(() => {
      const st = n => stationMap.get('Cave Ridge|' + n), at = n => ffStTarget(st(n)), cave = ffStCave(st('A1'));
      const both = (op, make, where) => { ffRecord(op, make('SECRET'), { priv: true }, where); ffRecord(op, make('OPEN'), null, where); };
      ffRecord('note.set', { note: ffUid(), target: at('A3'), text: 'OPEN note', prev: '', base: [] });
      ffRecord('note.set', { note: ffUid(), target: 'lead:' + ffLeadsAt(st('B3'))[0].id, text: 'SECRET note on a lead', prev: '', base: [] }, { priv: true });
      both('lead.set', w => ({ lead: ffUid(), target: at('A4'), fields: { status: 'open', desc: w + ' lead' }, base: [] }));
      both('rig.set', w => ({ rig: ffUid(), target: at('A5'), fields: { where: w + ' drop', end: 'A6' }, base: [] }));
      both('arealabel.set', w => ({ label: FL.uid(12), prev: null, cave, text: w + ' label', at: areaLabelAt(st('A6').pos) }));
      both('doc.add', w => ({ doc: ffUid(), title: w + ' document', kind: '', date: '2026-01-01', pages: [{ h: (w === 'OPEN' ? 'a' : 'b').repeat(64), ext: 'jpg', name: w + '.jpg' }], tags: [FL.T.project(ffPid)] }), 'docs');
      both('inv.set', w => { const { op, ...d } = FL.invSetBody(null, { target: at('A7'), name: w + ' cache', desc: '', mode: 'list', list: w + ' rope' }); return { ...d, inv: FL.uid(12) }; });
      both('rmark.set', w => { const { op, ...d } = FL.rmarkBody(null, { kind: FL.RMARK_KINDS[0], note: w + ' mark', lon: META.center_lon || 0, lat: META.center_lat || 0 }); return d; });
      const shot = (from, to) => ({ id: ffUid(), from, to, len: '10', az: '90', inc: '0' });
      both('survey.add', w => ({ survey: { id: w + 'survey', name: w + ' survey', cave: 'Cave Ridge', tie: w === 'OPEN' ? 'A8' : 'A9', lenUnit: 'ft', lrudAt: 'from', decl: 0, date: '2026-01-01', shots: [shot(w === 'OPEN' ? 'A8' : 'A9', w + '1')] } }));
      // In the shared survey: a private station, and what follows from it without anybody ticking a box.
      ffRecord('shot.add', { sid: 'OPENsurvey', shot: shot('OPEN1', 'SECRET2') }, { priv: true });
      ffRecord('shot.add', { sid: 'OPENsurvey', shot: shot('SECRET2', 'SECRET3') });
      ffRecord('note.set', { note: ffUid(), target: FL.T.station(cave, 'SECRET2'), text: 'SECRET because of where it is', prev: '', base: [] });
      ffRecord('shot.add', { sid: 'OPENsurvey', shot: shot('OPEN1', 'OPEN2') });
      for (const w of ['SECRET', 'OPEN']) {
        const p = w === 'SECRET' ? { priv: true } : {}, lat = META.center_lat || 45, lon = META.center_lon || -100;
        field.points.push({ ...p, id: w, name: w + ' point', note: '', lat, lon, alt: null, acc: null, src: 'map', t: Date.now() });
        field.tracks.push({ ...p, id: w + 't', name: w + ' track', started: new Date().toISOString(), pts: [[lat, lon, 500, Date.now()], [lat + 0.001, lon, 500, Date.now()]] });
      }
      saveField(true); fieldRebuild(); fieldRenderList();
    });
    assert.equal(await page.evaluate(() => JSON.stringify(ffEntries).includes('SECRET')), false, 'nothing private in the log');
    assert.equal(await page.evaluate(() => MyThings.list().length), 14);
  });

  test('no export has anything private in it, until asked', async () => {
    for (const [name, [start, button]] of Object.entries(EXPORTS)) {
      const without = await exported(start, false, button), including = await exported(start, true, button);
      assert.match(without, /OPEN/, name);
      assert.doesNotMatch(without, /SECRET/, name);
      assert.match(including, /SECRET/, `${name}, when asked`);
      assert.doesNotMatch(including, /SECRET pin note/, `${name}: pins never go out`);
    }
    const sync = await exported('void ffOpenProject()', false, 'Make sync file: everything');
    assert.match(sync, /OPEN/);
    assert.doesNotMatch(sync, /SECRET/);
    assert.doesNotMatch(sync, /b{64}/, 'no picture of a private document');
  });

  test('undoing the removal of a shared survey keeps its private stations out of the log', async () => {
    const shots = await page.evaluate(() => {
      ffRecord('survey.delete', { sid: 'OPENsurvey', prev: ffClone(ffState.surveys.OPENsurvey) });
      ffUndo(ffLog.filter(e => e.op === 'survey.delete').pop());
      return ffState.surveys.OPENsurvey.shots.map(s => s.to).sort();
    });
    assert.deepEqual(shots, ['OPEN1', 'OPEN2', 'SECRET2', 'SECRET3']);
    assert.equal(await page.evaluate(() => JSON.stringify(ffEntries).includes('SECRET')), false);
  });

  test('everything is still there when the map is opened again', async () => {
    const before = await page.evaluate(() => MyThings.list().map(x => x.text).sort());
    await page.evaluate(() => new Promise(done => setTimeout(done, 500)));
    await page.reload();
    await openMap();
    assert.deepEqual(await page.evaluate(() => MyThings.list().map(x => x.text).sort()), before);
    assert.equal(await page.evaluate(() => MyThings.pins().length), 3);
  });

  test('a shared thing takes along what it needs, and goes into the log', async () => {
    await page.evaluate(() => MyThings.openList());
    await page.locator('#ff-panel .fp-item', { hasText: 'SECRET3' }).getByRole('button', { name: 'Share' }).click();
    assert.match(await page.textContent('.ff-modal'), /SECRET2/);
    await press('Share');
    await page.waitForFunction(() => !MyThings.list().some(x => x.text === 'SECRET3') && MyThings.entries().proj.every(e => !JSON.stringify(e).includes('SECRET3')));
    const [text, left, shots] = await page.evaluate(() => [JSON.stringify(ffEntries.proj), MyThings.list().map(x => x.text), ffShared().P.surveys.OPENsurvey.shots.length]);
    assert.match(text, /SECRET3/);
    assert.doesNotMatch(text, /SECRET lead|"priv"|"pv/);
    assert.ok(!left.includes('SECRET2') && left.includes('SECRET lead'));
    assert.equal(shots, 4);
  });

  test('a sync file with Include private shares the rest, but no pins and no private notes on shared things', async () => {
    const sync = await exported('void ffOpenProject()', true, 'Make sync file: changes');
    assert.match(sync, /SECRET lead/);
    assert.match(sync, /SECRET document/);
    assert.doesNotMatch(sync, /SECRET pin note|SECRET note on a lead|SECRET point/);
  });

  test('more than fits under one key of the phone is kept, and still there', async () => {
    await page.evaluate(() => ffRecordMany(Array.from({ length: 40 }, (_, i) =>
      ['note.set', { note: ffUid(), target: ffStTarget(stationMap.get('Cave Ridge|A1')), text: `Long ${i} ` + 'x'.repeat(10000), prev: '', base: [] }, { priv: true }])));
    await page.waitForTimeout(1500);
    await page.reload();
    await openMap();
    assert.equal(await page.evaluate(() => MyThings.list().filter(x => x.text.length > 10000).length), 40);
  });

  /** Stores a picture → its name; and whether a picture is still stored. */
  const storePicture = text => page.evaluate(async t => {
    const m = ffHost.putBlob ? await ffHost.putBlob(new Blob([t]), 'jpg') : await ffHost.putBlobB64(btoa(t), 'jpg');
    return m.h;
  }, text);
  const isStored = h => page.evaluate(async x => (ffHost.kvRead && window.AndroidHost && AndroidHost.libDropBlob
    ? (await fetch('/lib/blob/' + x + '.jpg')).ok : ffIdb(['blobs'], 'readonly', async (tx, set) => set(Boolean(await ffReq(tx.objectStore('blobs').get(x)))))), h);
  const pick = h => page.evaluate(x => { void ffPagesPicked('{}', JSON.stringify({ pages: [{ h: x, ext: 'jpg', name: 'photo.jpg' }] })); }, h);
  const showing = h => page.evaluate(x => Object.values(ffD.docs).some(d => !d.deleted && d.pages.some(p => p.h === x)), h);

  test('a photo is only lost by pressing Discard', async () => {
    const h = await storePicture('OPEN photo');
    await pick(h);
    await page.waitForSelector('.ff-modal');
    await page.touchscreen.tap(200, 15);          // beside the question
    assert.equal(await page.locator('.ff-modal').count(), 1);
    await page.reload();                          // the app is closed over it
    await openMap();
    await page.waitForSelector('.ff-modal');
    await press('Add');
    await noDialog();
    await page.waitForFunction(x => Object.values(ffD.docs).some(d => d.pages.some(p => p.h === x)), h);
    await pick(h);                                // the same photo again, not wanted: the document made before keeps it
    await press('Discard');
    await noDialog();
    await page.waitForTimeout(300);
    assert.deepEqual([await showing(h), await isStored(h)], [true, true]);
    const other = await storePicture('OPEN other photo');
    await pick(other);
    await press('Discard');
    await noDialog();
    await page.waitForTimeout(300);
    assert.deepEqual([await showing(other), await isStored(other)], [false, false]);
    await page.reload();
    await openMap();
    assert.equal(await page.locator('.ff-modal').count(), 0, 'an answered question is not asked again');
  });

  test('what cannot be read is not written over', async () => {
    const all = () => page.evaluate(() => [MyThings.list().map(x => x.text).sort(), MyThings.pins().map(p => p.name || p.text).sort()]);
    const [things, pins] = await all();
    const meanwhile = await page.evaluate(async () => {
      const read = ffHost.kvRead;
      ffHost.kvRead = async k => { if (/^(private|pins)/.test(k) && !/beside/.test(k)) throw new Error('made up'); return read(k); };
      await MyThings.load(); ffReplay();
      const st = n => stationMap.get('Cave Ridge|' + n);
      ffRecord('note.set', { note: ffUid(), target: ffStTarget(st('A1')), text: 'SECRET meanwhile', prev: '', base: [] }, { priv: true });
      await MyThings.toggle({ kind: 'station', cave: st('A7').cave, cid: ffStCave(st('A7')), name: 'A7', key: 'Cave Ridge|A7' });
      return MyThings.list().map(x => x.text);
    });
    assert.ok(meanwhile.includes('SECRET meanwhile') && !meanwhile.includes('SECRET lead'));
    await page.waitForTimeout(800);
    for (let opened = 0; opened < 2; opened++) {
      await page.reload();
      await openMap();
      assert.deepEqual(await all(), [things.concat('SECRET meanwhile').sort(), pins.concat('A7').sort()]);
    }
  });

  test('clearing deletes private pictures, but not one a shared document shows', async () => {
    const mine = await storePicture('SECRET picture'), both = await storePicture('OPEN picture');
    await page.evaluate(([a, b]) => {
      const add = (h, priv) => ffRecord('doc.add', { doc: ffUid(), title: 'Pictures', kind: '', date: '2026-01-01', pages: [{ h, ext: 'jpg', name: 'p.jpg' }], tags: [FL.T.project(ffPid)] }, { priv }, 'docs');
      add(a, true); add(b, true); add(b, false);
    }, [mine, both]);
    await page.waitForTimeout(300);
    await page.evaluate(() => MyThings.clearPrivate());
    assert.deepEqual([await isStored(mine), await isStored(both)], [false, true]);
    await page.evaluate(() => ffRecord('note.set', { note: ffUid(), target: ffStTarget(stationMap.get('Cave Ridge|A1')), text: 'SECRET again', prev: '', base: [] }, { priv: true }));
    await page.waitForTimeout(300);
  });

  test('Clear unpins and deletes what is private, and nothing else', async () => {
    await page.evaluate(() => MyThings.openList());
    await page.click('#ff-panel >> text=Clear…');
    await press('Both');
    await press('Delete');
    await noDialog();
    await page.waitForFunction(() => !MyThings.list().length && !MyThings.pins().length);
    await page.waitForTimeout(500);
    await page.reload();
    await openMap();
    const left = await page.evaluate(() => [MyThings.list().length, MyThings.pins().length, field.points.map(p => p.name), Object.values(ffP.leads).some(l => l.fields.desc === 'OPEN lead')]);
    assert.deepEqual(left, [0, 0, ['OPEN point'], true]);
  });

  test('a map opened in a browser has none of this', async () => {
    await page.evaluate(() => { window.FF_PHONE_APP = false; window.FF_MAP_ID = null; selectStation(stationMap.get('Cave Ridge|A1')); });
    assert.deepEqual(await page.locator('.mt-top, .mt-link').evaluateAll(all => all.map(n => n.parentElement.outerHTML)), []);
    await page.evaluate(() => { void ffEditNote(ffStTarget(stationMap.get('Cave Ridge|A1'))); });
    await page.waitForSelector('.ff-modal');
    assert.equal(await page.locator('.ff-modal .mt-box').count(), 0);
    await press('Cancel');
  });

  test('nothing went wrong on the page', () => assert.deepEqual(errors, []));
};
