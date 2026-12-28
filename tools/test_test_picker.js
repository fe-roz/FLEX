// tools/ci/test_picker.js: which tests a changed file calls for.   node tools/test_test_picker.js
'use strict';
const assert = require('node:assert/strict');
const { repoFiles, readLinks, filesNeededBy, isTest } = require('./ci/test_picker');

const files = repoFiles(), links = readLinks(files);
const testsFor = changed => files.filter(test => isTest(test) && !test.endsWith('test_test_picker.js') && filesNeededBy(test, links).has(changed));

assert.ok(testsFor('client/src/modules/weather-panel.js').includes('tools/test_weather.js'), 'the test of one panel');
assert.ok(testsFor('client/src/modules/project-features.js').includes('tools/test_app_page.js'), 'loaded by index.html: the tests of the whole page');
assert.ok(!testsFor('client/src/modules/project-features.js').includes('tools/test_weather.js'), 'nothing to do with it');
assert.ok(testsFor('viewer_build/libs/trees.js').includes('tools/test_viewer_trees.js'), 'named by the test');
assert.ok(testsFor('viewer_build/libs/trees.js').includes('tools/iphone_tests/offline.test.js'), 'part of the viewer the iPhone app opens');
assert.ok(testsFor('lidar_derive.py').includes('tools/test_export_trees.py'), 'imported by a file that is imported');
assert.ok(testsFor('lidar_local.py').includes('tools/test_worker_lidar.js'), 'a Python script that the server runs');
assert.ok(!testsFor('worker.js').includes('tools/test_flexlib.js'), 'nothing to do with it');
assert.ok(testsFor('viewer_build/viewer.html').includes('tools/browser_menu/check_scans.js'), 'a check in tools/browser_menu');
assert.ok(testsFor('client/src/modules/context-menu.js').includes('tools/browser_menu/check_ring_menu.js'), 'a check in tools/browser_menu');
assert.deepEqual(testsFor('README.md'), []);
console.log('ok');
