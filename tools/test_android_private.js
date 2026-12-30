// Pins and private things in the Android app: the viewer in Chromium, with tools/flexfield_tests/app_sim.py in place of
// the app's Kotlin side. What is tested: tools/phone_private_things.js, for both apps.
'use strict';
require('playwright');              // (a browser test: tools/run_tests.js goes by this line)
const { openAndroidMap } = require('./android_simulator');

require('./phone_private_things')(openAndroidMap);
