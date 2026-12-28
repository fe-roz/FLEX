// Runs FLEX's tests, several at a time. GitHub runs this too (.github/workflows/tests.yml).
//
//   node tools/run_tests.js                      every test
//   node tools/run_tests.js --changed            only tests that your changes can affect (compared with origin/main)
//   node tools/run_tests.js --changed=HEAD^1     ... compared with another commit
//   node tools/run_tests.js --suite=js,python    only these suites: js, python, browser, desktop, iphone
//   node tools/run_tests.js --suite='desktop 2/3'   the second of three parts of a suite (GitHub shares desktop between computers)
//   node tools/run_tests.js weather lidar        only tests with one of these words in their name
//   node tools/run_tests.js --changed --list     show what would run, and run nothing
//
// What to install, and how the tests are picked: tools/ci/README.md
'use strict';
const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { ROOT, AFFECTS_ALL, git, repoFiles, readLinks, filesNeededBy, isTest } = require('./ci/test_picker');

const TEST_TIMEOUT = 5 * 60 * 1000;
const MAX_SECOND_TRIES = 3;          // more failures than this in a suite: something is really broken
const PHONE_TESTS = 'tools/flexfield_tests/', IPHONE_TESTS = 'tools/iphone_tests/', DESKTOP_CHECKS = 'tools/browser_menu/';
const PYTHON = process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
const cpus = os.availableParallelism();
// Browser tests draw 3D maps on the processor and wait for them, so fewer run at a time. On GitHub two desktop checks at
// once take as long as one after the other, and one that waits twice as long can run out of time.
const AT_ONCE = { js: Math.min(cpus, 6), python: Math.min(cpus, 6), browser: Math.max(1, Math.min(3, cpus >> 1)), desktop: process.env.CI ? 1 : Math.max(1, Math.min(2, cpus >> 1)), iphone: Math.max(1, Math.min(3, cpus >> 1)) };

/** The desktop checks take too long for one of GitHub's computers: up to three share them, those with a globe (the slow ones) dealt out first. */
const partsOf = (suite, list) => (suite === 'desktop' ? Math.min(3, Math.ceil(list.length / 5)) : 1);
function takePart(list, [part, of]) {
  const slow = test => /cave_app\.js/.test(fs.readFileSync(path.join(ROOT, test), 'utf8'));
  return [...list.filter(slow), ...list.filter(test => !slow(test))].filter((_, i) => i % of === part - 1);
}

function suiteOf(test) {
  if (test.startsWith(IPHONE_TESTS)) return 'iphone';
  if (test.startsWith(PHONE_TESTS)) return 'browser';
  if (test.startsWith(DESKTOP_CHECKS)) return 'desktop';
  if (test.endsWith('.py')) return 'python';
  return /require\('playwright'\)/.test(fs.readFileSync(path.join(ROOT, test), 'utf8')) ? 'browser' : 'js';
}

function readOptions(args) {
  const options = { suites: Object.keys(AT_ONCE), part: null, base: null, list: false, words: [] };
  for (const arg of args) {
    const [flag, value] = arg.split('=');
    if (flag === '--changed') options.base = value || git('merge-base', 'origin/main', 'HEAD')[0];
    else if (flag === '--suite') {
      const one = /^(\w+) (\d+)\/(\d+)$/.exec(value);
      options.suites = one ? [one[1]] : value.split(',');
      if (one) options.part = [+one[2], +one[3]];
      if (one && !(options.part[0] >= 1 && options.part[0] <= options.part[1])) throw new Error(`There is no part ${one[2]} of ${one[3]}.`);
    }
    else if (flag === '--list') options.list = true;
    else if (flag.startsWith('--')) throw new Error(`Unknown option ${flag}. The options are at the top of tools/run_tests.js.`);
    else options.words.push(arg);
  }
  const unknown = options.suites.filter(suite => !(suite in AT_ONCE));
  if (unknown.length) throw new Error(`Unknown suite ${unknown}. Suites: ${Object.keys(AT_ONCE).join(', ')}.`);
  return options;
}

/** The tests to run, and the changed code files that no test looks at. */
function pickTests(base) {
  const files = repoFiles(), tests = files.filter(isTest);
  if (!base) return { tests, untested: [] };
  // Compared with the files as they are now, so changes you have not committed count too.
  const changed = [...new Set([...git('diff', '--name-only', '--no-renames', base), ...git('ls-files', '--others', '--exclude-standard')])];
  if (changed.some(file => AFFECTS_ALL.test(file))) return { tests, untested: [] };

  const links = readLinks([...new Set([...files, ...changed])]);
  const covered = new Set();
  const picked = tests.filter(test => {
    const needed = filesNeededBy(test, links);
    const hits = changed.filter(file => needed.has(file) || (test.startsWith(IPHONE_TESTS) && /^(iphone|tools\/iphone_tests)\//.test(file)));
    hits.forEach(file => covered.add(file));
    return hits.length > 0;
  });
  return { tests: picked, untested: changed.filter(file => /\.(js|mjs|py|kt)$/.test(file) && !covered.has(file)) };
}

/** The phone tests share a made-up map: it is made once, and each test gets its own copy to change. */
function preparePhoneMap(folder) {
  const made = path.join(folder, 'map');
  fs.mkdirSync(made);
  const script = `import sys; sys.path.insert(0, ${JSON.stringify(path.join(ROOT, PHONE_TESTS))}); import run_all; run_all.prepare()`;
  const { status, stderr } = spawnSync(PYTHON, ['-c', script], { cwd: ROOT, env: { ...process.env, FF_WORK: made }, encoding: 'utf8' });
  if (status !== 0) throw new Error('Could not make the map for the phone tests.\n' + stderr);
  return made;
}

let nextPort = 8900;                 // a port of its own for each desktop check: some share a default

function runTest(test, folder, phoneMap, attempt = 1) {
  const env = { ...process.env, NODE_PATH: path.join(ROOT, IPHONE_TESTS, 'node_modules'), PYTHONIOENCODING: 'utf-8' };
  if (test.startsWith(PHONE_TESTS)) {
    env.FF_WORK = path.join(folder, `${path.basename(test)}-${attempt}`);
    fs.cpSync(phoneMap, env.FF_WORK, { recursive: true });
  }
  if (test.startsWith(DESKTOP_CHECKS)) env.PORT = String(nextPort++);
  const isIphone = test.startsWith(IPHONE_TESTS);
  const command = test.endsWith('.py') ? [PYTHON, test] : [process.execPath, ...(isIphone ? ['--test'] : []), test];
  const started = Date.now();
  return new Promise(resolve => {
    const child = spawn(command[0], command.slice(1), { cwd: ROOT, env, timeout: TEST_TIMEOUT });
    let output = '';
    child.stdout.on('data', data => { output += data; });
    child.stderr.on('data', data => { output += data; });
    child.on('error', error => { output += error.message; });
    child.on('close', code => resolve({ test, passed: code === 0, output, seconds: (Date.now() - started) / 1000 }));
  });
}

/** A busy computer can make a good test fail. One more try with nothing beside it: a real problem fails again. */
async function tryAgain(results, folder, phoneMap) {
  const failed = results.filter(result => !result.passed);
  if (failed.length > MAX_SECOND_TRIES) return;
  for (const first of failed) {
    const second = await runTest(first.test, folder, phoneMap, 2);
    console.log(`${second.passed ? 'ok  ' : 'FAIL'} ${first.test}  ${second.seconds.toFixed(1)} s, second try`);
    if (second.passed) Object.assign(first, { passed: true, firstOutput: first.output, output: second.output });
  }
}

async function runSuite(suite, tests, folder) {
  if (suite === 'iphone') {
    const { status } = spawnSync(process.execPath, ['make_maps.js'], { cwd: path.join(ROOT, IPHONE_TESTS), env: { ...process.env, PYTHON }, stdio: ['ignore', 'ignore', 'inherit'] });
    if (status !== 0) throw new Error('Could not make the maps for the iPhone tests.');
  }
  const phoneMap = tests.some(test => test.startsWith(PHONE_TESTS)) ? preparePhoneMap(folder) : null;
  const waiting = [...tests], results = [];
  const work = async () => {
    while (waiting.length) {
      const result = await runTest(waiting.shift(), folder, phoneMap);
      results.push(result);
      console.log(`${result.passed ? 'ok  ' : 'FAIL'} ${result.test}  ${result.seconds.toFixed(1)} s`);
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE[suite] }, work));
  await tryAgain(results, folder, phoneMap);
  return results;
}

/** Shows the reason on the page of the run and in the pull request, without opening the log. */
function showOnGitHub(level, test, title, output) {
  const lines = output.trimEnd().split('\n'), failures = lines.filter(line => /\bFAIL\b|✖|Error: |Error \[/.test(line));
  const text = (failures.length ? failures : lines).slice(-15).join('\n');
  const escaped = text.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
  console.log(`::${level} file=${test},title=${path.basename(test)} ${title}::${escaped}`);
}

function report(results, untested, seconds) {
  const failed = results.filter(result => !result.passed);
  for (const { test, output } of failed) console.log(`\n──── ${test} ────\n${output.split('\n').filter(line => !/^\s*ok\b/.test(line)).slice(-60).join('\n')}`);
  const unsteady = results.filter(result => result.firstOutput);
  if (process.env.GITHUB_ACTIONS) {
    for (const { test, output } of failed) showOnGitHub('error', test, 'failed', output);
    for (const { test, firstOutput } of unsteady) showOnGitHub('warning', test, 'passed only on the second try', firstOutput);
  }
  const skipped = results.filter(result => /^(SKIPPED\b|\(.*: skipped\)|ℹ skipped [1-9])/m.test(result.output));
  const lines = [`${results.length - failed.length} of ${results.length} test files passed in ${seconds.toFixed(0)} s.`];
  if (failed.length) lines.push('', 'Failed:', ...failed.map(({ test }) => '- ' + test));
  if (unsteady.length) lines.push('', 'Passed only on the second try:', ...unsteady.map(({ test }) => '- ' + test));
  if (skipped.length) lines.push('', 'Skipped something that is not installed here:', ...skipped.map(({ test }) => '- ' + test));
  if (untested.length) lines.push('', 'Changed, but no test looks at:', ...untested.map(file => '- ' + file));
  console.log('\n' + lines.join('\n'));
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.join('\n') + '\n');
}

async function main() {
  const options = readOptions(process.argv.slice(2));
  const { tests, untested } = pickTests(options.base);
  const suites = {};
  for (const test of tests) {
    if (options.words.length && !options.words.some(word => test.includes(word))) continue;
    if (options.suites.includes(suiteOf(test))) (suites[suiteOf(test)] ||= []).push(test);
  }
  if (options.part) for (const suite of Object.keys(suites)) suites[suite] = takePart(suites[suite], options.part);
  // For the workflow: which jobs have something to do.
  if (process.env.GITHUB_OUTPUT && options.list) fs.appendFileSync(process.env.GITHUB_OUTPUT, `suites=${JSON.stringify(Object.entries(suites).flatMap(([suite, list]) => { const of = partsOf(suite, list); return of < 2 ? [suite] : Array.from({ length: of }, (_, i) => `${suite} ${i + 1}/${of}`); }))}\n`);
  if (options.list) {
    for (const [suite, list] of Object.entries(suites)) console.log(`${suite} (${list.length})\n${list.map(test => '  ' + test).join('\n')}`);
    if (!Object.keys(suites).length) console.log('No test is affected.');
    return;
  }
  const started = Date.now(), results = [];
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'flex-tests-'));
  try {
    for (const [suite, list] of Object.entries(suites)) results.push(...await runSuite(suite, list, folder));
  } finally {
    fs.rmSync(folder, { recursive: true, force: true });
  }
  report(results, untested, (Date.now() - started) / 1000);
  if (results.some(result => !result.passed)) process.exitCode = 1;
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
