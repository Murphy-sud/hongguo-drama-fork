const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { applyDownloadedWindowsUpdate } = require('./windows-overwrite-updater');

function makeSpawnRecorder() {
  const spawns = [];
  const spawnProcess = (cmd, args, opts) => {
    const ee = new EventEmitter();
    ee.unref = () => {};
    spawns.push({ cmd, args, opts });
    queueMicrotask(() => ee.emit('spawn'));
    return ee;
  };
  return { spawns, spawnProcess };
}

test('overwrite update rejects unsupported modes, missing files and mismatched package kinds', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hg-overwrite-reject-'));
  try {
    const setup = path.join(tmpDir, 'setup.exe');
    fs.writeFileSync(setup, Buffer.from('MZsetup'));
    assert.equal((await applyDownloadedWindowsUpdate({ platform: 'darwin', assetKind: 'setup', filePath: setup })).success, false);
    assert.match((await applyDownloadedWindowsUpdate({ platform: 'win32', assetKind: 'setup', filePath: setup, isPackaged: false })).error, /不支持/);
    assert.equal((await applyDownloadedWindowsUpdate({ platform: 'win32', assetKind: 'setup', filePath: path.join(tmpDir, 'missing.exe') })).success, false);
    assert.equal((await applyDownloadedWindowsUpdate({ platform: 'win32', assetKind: 'latest', filePath: setup })).success, false);
    const portableTarget = path.join(tmpDir, 'app', 'portable.exe');
    fs.mkdirSync(path.dirname(portableTarget), { recursive: true });
    fs.writeFileSync(portableTarget, Buffer.from('MZold'));
    const wrongKind = await applyDownloadedWindowsUpdate({
      platform: 'win32', assetKind: 'setup', filePath: setup,
      env: { PORTABLE_EXECUTABLE_FILE: portableTarget }, execPath: portableTarget, tempDir: tmpDir,
    });
    assert.equal(wrongKind.success, false);
    assert.match(wrongKind.error, /便携版/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('installed setup update launches silent overwrite helper and quits the app', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hg-overwrite-setup-'));
  try {
    const installDir = path.join(tmpDir, 'install');
    fs.mkdirSync(installDir, { recursive: true });
    const appExe = path.join(installDir, 'Murphy短剧.exe');
    fs.writeFileSync(appExe, Buffer.from('MZold'));
    const setup = path.join(tmpDir, 'hongguo-drama-fork-0.0.13-win-x64-setup.exe');
    fs.writeFileSync(setup, Buffer.from('MZsetup'));
    const { spawns, spawnProcess } = makeSpawnRecorder();
    let quitCalled = false;
    const result = await applyDownloadedWindowsUpdate({
      platform: 'win32',
      assetKind: 'setup',
      filePath: setup,
      env: {},
      execPath: appExe,
      pid: 4321,
      tempDir: tmpDir,
      spawnProcess,
      quitApp: () => { quitCalled = true; },
      isPackaged: true,
    });
    assert.equal(result.success, true);
    await new Promise(r => setImmediate(r));
    assert.equal(quitCalled, true);
    assert.equal(spawns.length, 1);
    assert.match(spawns[0].cmd, /powershell\.exe$/i);
    assert.equal(spawns[0].opts.env.HG_SETUP_EXE, setup);
    assert.equal(spawns[0].opts.env.HG_TARGET_EXE, appExe);
    assert.equal(spawns[0].opts.env.HG_INSTALL_DIR, installDir);
    assert.ok(fs.existsSync(spawns[0].args.at(-1)));
    const script = fs.readFileSync(spawns[0].args.at(-1), 'utf8');
    assert.match(script, /\/S \/currentuser \/D=/);
    assert.match(script, /WaitForExit/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('single-file portable update stages the new EXE beside the target and launches the replace helper', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hg-overwrite-portable-'));
  try {
    const appDir = path.join(tmpDir, 'app');
    fs.mkdirSync(appDir, { recursive: true });
    const targetExe = path.join(appDir, 'portable.exe');
    fs.writeFileSync(targetExe, Buffer.from('MZold'));
    const downloaded = path.join(tmpDir, 'hongguo-drama-fork-0.0.13-win-x64.exe');
    fs.writeFileSync(downloaded, Buffer.from('MZnewportable'));
    const { spawns, spawnProcess } = makeSpawnRecorder();
    let quitCalled = false;
    const result = await applyDownloadedWindowsUpdate({
      platform: 'win32',
      assetKind: 'portable',
      filePath: downloaded,
      env: { PORTABLE_EXECUTABLE_FILE: targetExe },
      execPath: targetExe,
      pid: 5555,
      tempDir: tmpDir,
      spawnProcess,
      quitApp: () => { quitCalled = true; },
      isPackaged: true,
    });
    assert.equal(result.success, true);
    await new Promise(r => setImmediate(r));
    assert.equal(quitCalled, true);
    assert.equal(spawns.length, 1);
    const env = spawns[0].opts.env;
    assert.equal(env.HG_TARGET_EXE, path.win32.resolve(targetExe));
    assert.equal(env.HG_OLD_PID, '5555');
    assert.match(env.HG_STAGED_EXE, /\.hongguo-update-5555-\d+\.new\.exe$/);
    assert.equal(fs.readFileSync(env.HG_STAGED_EXE, 'utf8'), 'MZnewportable');
    assert.match(env.HG_RELAUNCH, /^1$/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
