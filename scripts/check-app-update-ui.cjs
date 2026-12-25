// Isolated renderer checks for update center (no network, installed app, user data or actual timers).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { transformSync } = require('esbuild');
const qualityOptions = require('../src/native/quality-options.json');
const normalizeQuality = value => qualityOptions.includes(value) ? value : 'auto';
const qualityModel = {
  ONLINE_QUALITY_OPTIONS: qualityOptions,
  DOWNLOAD_QUALITY_OPTIONS: qualityOptions.filter(value => value !== 'compat'),
  normalizeOnlineQuality: normalizeQuality,
  normalizeSavedDownloadQuality: normalizeQuality,
  sourceQuality: value => normalizeQuality(value) === 'compat' ? 'auto' : normalizeQuality(value),
  onlineQualityLabel: value => value,
  downloadQualityLabel: value => value,
};

const RELEASE = {
  tag: 'v0.0.10',
  version: '0.0.10',
  isNewer: true,
  publishedAt: '2026-12-26T00:00:00Z',
  notes: '修复若干问题',
  pageUrl: 'https://github.com/Murphy-sud/hongguo-drama-fork/releases/tag/v0.0.10',
  assets: [
    { name: 'hongguo-drama-fork-0.0.10-win-x64-setup.exe', size: 1024, kind: 'setup' },
    { name: 'Murphy短剧-0.0.10-便携版.exe', size: 2048, kind: 'portable' },
  ],
  defaultAssetName: 'hongguo-drama-fork-0.0.10-win-x64-setup.exe',
};
const MIRRORS = [
  { id: 'github', name: 'GitHub 直连', description: 'GitHub 官方源' },
  { id: 'gh-proxy', name: 'gh-proxy.com', description: '公共 GitHub 加速镜像' },
  { id: 'ghproxy', name: 'ghproxy.net', description: '公共 GitHub 加速镜像' },
];
const IDLE_DOWNLOAD = {
  status: 'idle', version: null, assetName: '', fileName: '', filePath: '', directory: '',
  percent: 0, loaded: 0, total: 0, speed: 0, eta: 0, mirrorId: '', mirrorName: '',
  error: '', warning: '', sha256Verified: false, startedAt: 0, completedAt: 0,
};

function mount(api = {}, component = 'UpdateCenter', props = {}) {
  const slots = [], effects = [], cleanups = [], effectFns = [], events = new Map(), timers = new Map();
  let cursor = 0, tree, timerId = 0;
  const react = {
    createElement: (type, props, ...children) => ({ type, props: props || {}, children: children.flat(Infinity) }),
    useState: initial => {
      const i = cursor++;
      if (!(i in slots)) slots[i] = typeof initial === 'function' ? initial() : initial;
      return [slots[i], v => { slots[i] = typeof v === 'function' ? v(slots[i]) : v; }];
    },
    useRef: initial => {
      const i = cursor++;
      return slots[i] ||= { current: initial };
    },
    useEffect: (fn, deps) => {
      const i = cursor++;
      if (!slots[i] || deps.some((d, j) => !Object.is(d, slots[i][j]))) {
        slots[i] = deps;
        effects.push(() => { cleanups[i]?.(); effectFns[i] = fn; cleanups[i] = fn(); });
      }
    },
  };
  const defaults = {
    updateCenterState: async () => ({
      success: true,
      currentVersion: '0.0.9',
      release: RELEASE,
      error: '',
      mirrors: MIRRORS,
      downloadDirectory: 'C:\\Downloads',
      defaultDownloadDirectory: 'C:\\Downloads',
      downloadState: IDLE_DOWNLOAD,
    }),
    updateCenterSpeedTest: async () => ({
      success: true,
      assetName: RELEASE.defaultAssetName,
      results: [
        { id: 'github', ok: true, elapsedMs: 80, speedKbps: 1200, bytes: 1024, error: '' },
        { id: 'gh-proxy', ok: true, elapsedMs: 40, speedKbps: 5200, bytes: 1024, error: '' },
        { id: 'ghproxy', ok: false, elapsedMs: 120, speedKbps: 0, bytes: 0, error: 'HTTP 502' },
      ],
    }),
    getUpdateDownloadState: async () => ({ success: true, state: IDLE_DOWNLOAD }),
    checkAppUpdate: async () => ({ enabled: true, release: { version: '0.0.10', url: RELEASE.pageUrl } }),
    getAppUpdateState: async () => ({ supported: true, status: 'idle', version: null, percent: 0 }),
    getSettings: async () => ({ app_updates_enabled: true, save_douyin_login: true }),
  };
  const window = {
    electronAPI: new Proxy({ ...defaults, ...api }, {
      get: (o, k) => {
        if (o[k]) return o[k];
        if (String(k).startsWith('on')) return cb => { events.set(k, cb); return () => events.delete(k); };
        return async () => ({ success: true });
      },
    }),
    addEventListener: (name, cb) => events.set(name, cb),
    removeEventListener: name => events.delete(name),
    dispatchEvent: event => events.get(event.type)?.(event),
  };
  const module = { exports: {} };
  vm.runInNewContext(transformSync(fs.readFileSync(`${__dirname}/../src/components/${component}.jsx`, 'utf8'), { loader: 'jsx', format: 'cjs' }).code, {
    module,
    exports: module.exports,
    require: name => name === '../i18n' ? { t: require('../src/i18n/translator.mjs').formatMessage, useLanguage() {} }
      : name === 'react' ? react
        : name === './qualityModel.mjs' ? qualityModel
          : name === './useDialogKeyboard' ? () => {}
            : name === './danmakuSource.mjs' ? { useDanmakuSource: () => 'official', writeDanmakuSource() {} } : {},
    window,
    console,
    CustomEvent: class { constructor(type) { this.type = type; } },
    setInterval: fn => { timers.set(++timerId, fn); return timerId; },
    clearInterval: id => timers.delete(id),
    setTimeout: () => 1,
    clearTimeout() {},
  });
  const render = () => { cursor = 0; tree = module.exports.default(props); effects.splice(0).forEach(fn => fn()); };
  const nodes = () => {
    const out = [];
    const walk = n => {
      if (!n || typeof n !== 'object') return;
      out.push(n);
      n.children?.forEach(walk);
    };
    walk(tree);
    return out;
  };
  const textOf = n => typeof n === 'string' || typeof n === 'number' ? String(n) : n?.children?.map(textOf).join('') || '';
  const find = fn => nodes().find(fn);
  render();
  return {
    render,
    find,
    nodes,
    text: () => textOf(tree),
    button: label => find(n => n.type === 'button' && (textOf(n).includes(label) || n.props['aria-label'] === label)),
    flush: async () => { for (let i = 0; i < 30; i++) { await Promise.resolve(); render(); } },
    emit: (name, data) => events.get(name)?.(data),
    unmount: () => cleanups.forEach(fn => fn?.()),
    events,
  };
}

(async () => {
  let passed = 0, failed = 0;
  const test = async (name, fn) => {
    try { await fn(); passed++; } catch (e) { failed++; console.error(`FAIL ${name}: ${e.message}`); }
  };

  await test('update center is hidden on other pages and loads release then speed tests mirrors when entered', async () => {
    let stateCalls = 0, speedCalls = [];
    const api = {
      updateCenterState: async () => {
        stateCalls++;
        return {
          success: true, currentVersion: '0.0.9', release: RELEASE, error: '', mirrors: MIRRORS,
          downloadDirectory: 'C:\\Downloads', defaultDownloadDirectory: 'C:\\Downloads', downloadState: IDLE_DOWNLOAD,
        };
      },
      updateCenterSpeedTest: async options => {
        speedCalls.push(options);
        return {
          success: true,
          results: [
            { id: 'github', ok: true, elapsedMs: 80, speedKbps: 1200, bytes: 1024, error: '' },
            { id: 'gh-proxy', ok: true, elapsedMs: 40, speedKbps: 5200, bytes: 1024, error: '' },
            { id: 'ghproxy', ok: false, elapsedMs: 120, speedKbps: 0, bytes: 0, error: 'HTTP 502' },
          ],
        };
      },
    };
    const hidden = mount(api, 'UpdateCenter', { active: false, currentVersion: '0.0.9' });
    await hidden.flush();
    assert.equal(hidden.text(), '');
    assert.equal(stateCalls, 0);
    hidden.unmount();

    const ui = mount(api, 'UpdateCenter', { active: true, currentVersion: '0.0.9' });
    await ui.flush();
    assert.equal(stateCalls, 1);
    assert.equal(speedCalls.length, 1);
    assert.equal(speedCalls[0].useProxy, true);
    assert.equal(speedCalls[0].assetName, RELEASE.defaultAssetName);
    assert.ok(ui.text().includes('发现新版本 v0.0.10'));
    assert.ok(ui.text().includes('40 ms'));
    assert.ok(ui.text().includes('HTTP 502'));
    const fastest = ui.find(n => n.type === 'input' && n.props['aria-label'] === '选择镜像源 gh-proxy.com');
    const github = ui.find(n => n.type === 'input' && n.props['aria-label'] === '选择镜像源 GitHub 直连');
    assert.equal(fastest?.props.checked, true, 'fastest healthy mirror should be checked by default');
    assert.equal(github?.props.checked, false);
    ui.unmount();
  });

  await test('checkboxes, proxy toggle, download progress, cancel and open location/file work', async () => {
    const starts = [], cancels = [], openedLocation = [], openedFiles = [], applied = [];
    let speedCalls = [];
    const api = {
      updateCenterSpeedTest: async options => {
        speedCalls.push(options);
        return {
          success: true,
          results: [
            { id: 'github', ok: true, elapsedMs: 80, speedKbps: 1200, bytes: 1024, error: '' },
            { id: 'gh-proxy', ok: true, elapsedMs: 40, speedKbps: 5200, bytes: 1024, error: '' },
            { id: 'ghproxy', ok: false, elapsedMs: 120, speedKbps: 0, bytes: 0, error: 'HTTP 502' },
          ],
        };
      },
      updateCenterStartDownload: async options => {
        starts.push(options);
        return { success: true, state: { ...IDLE_DOWNLOAD, status: 'downloading', version: '0.0.10', percent: 0, total: 1000, mirrorId: 'gh-proxy', mirrorName: 'gh-proxy.com' } };
      },
      cancelUpdateDownload: async () => { cancels.push(1); return { success: true, state: { ...IDLE_DOWNLOAD, status: 'cancelled', error: '下载已取消' } }; },
      openUpdateDownloadLocation: async () => { openedLocation.push(1); return { success: true }; },
      openUpdateDownloadFile: async () => { openedFiles.push(1); return { success: true }; },
      applyUpdateDownload: async () => { applied.push(1); return { success: true }; },
    };
    const ui = mount(api, 'UpdateCenter', { active: true, currentVersion: '0.0.9' });
    await ui.flush();
    const github = ui.find(n => n.type === 'input' && n.props['aria-label'] === '选择镜像源 GitHub 直连');
    github.props.onChange();
    await ui.flush();
    assert.equal(ui.find(n => n.type === 'input' && n.props['aria-label'] === '选择镜像源 GitHub 直连').props.checked, true);

    const proxy = ui.find(n => n.type === 'input' && n.props['aria-label'] === '使用本地代理');
    proxy.props.onChange({ target: { checked: false } });
    await ui.flush();
    assert.equal(speedCalls.length, 2);
    assert.equal(speedCalls.at(-1).useProxy, false);
    const proxyAfter = ui.find(n => n.type === 'input' && n.props['aria-label'] === '使用本地代理');
    proxyAfter.props.onChange({ target: { checked: true } });
    await ui.flush();

    await ui.button('下载更新 v0.0.10').props.onClick();
    await ui.flush();
    assert.equal(starts.length, 1);
    assert.deepEqual(starts[0].mirrorIds, ['gh-proxy', 'github']);
    assert.equal(starts[0].assetName, RELEASE.defaultAssetName);
    assert.equal(starts[0].useProxy, true);

    ui.emit('onUpdateDownloadProgress', {
      ...IDLE_DOWNLOAD, status: 'downloading', version: '0.0.10', percent: 37.2,
      loaded: 372, total: 1000, speed: 2048, eta: 3, mirrorName: 'gh-proxy.com',
    });
    await ui.flush();
    assert.ok(ui.text().includes('37%'));
    assert.ok(ui.find(n => n.type === 'progress' && n.props.value === 37));
    assert.ok(ui.text().includes('gh-proxy.com'));

    await ui.button('取消下载').props.onClick();
    await ui.flush();
    assert.equal(cancels.length, 1);

    ui.emit('onUpdateDownloadProgress', {
      ...IDLE_DOWNLOAD, status: 'completed', version: '0.0.10', percent: 100,
      fileName: RELEASE.defaultAssetName, filePath: 'C:\\Downloads\\update.exe', sha256Verified: true,
    });
    await ui.flush();
    assert.ok(ui.text().includes('下载完成'));
    assert.ok(ui.text().includes('SHA-256 校验通过'));
    await ui.button('立即覆盖更新').props.onClick();
    await ui.flush();
    assert.equal(applied.length, 1);
    assert.ok(ui.text().includes('正在退出并覆盖更新'));
    await ui.button('打开下载文件所在位置').props.onClick();
    await ui.button('打开安装包').props.onClick();
    assert.equal(openedLocation.length >= 1, true);
    assert.equal(openedFiles.length, 1);
    ui.unmount();
  });

  await test('custom download location, reset, release error retry and release page link work', async () => {
    let dir = 'C:\\Downloads';
    let stateResult = { success: true, currentVersion: '0.0.9', release: RELEASE, error: '', mirrors: MIRRORS, downloadDirectory: dir, defaultDownloadDirectory: 'C:\\Downloads', downloadState: IDLE_DOWNLOAD };
    const external = [];
    const api = {
      updateCenterState: async () => ({ ...stateResult, downloadDirectory: dir }),
      chooseUpdateDownloadDir: async () => { dir = 'D:\\Updates'; return { success: true, canceled: false, downloadDirectory: dir, defaultDownloadDirectory: 'C:\\Downloads' }; },
      resetUpdateDownloadDir: async () => { dir = 'C:\\Downloads'; return { success: true, downloadDirectory: dir, defaultDownloadDirectory: 'C:\\Downloads' }; },
      openUpdateDownloadLocation: async () => ({ success: true }),
      openExternalUrl: async url => { external.push(url); return { success: true }; },
    };
    const ui = mount(api, 'UpdateCenter', { active: true, currentVersion: '0.0.9' });
    await ui.flush();
    assert.equal(ui.find(n => n.props['aria-label'] === '下载位置' && n.type === 'input').props.value, 'C:\\Downloads');
    await ui.button('选择目录').props.onClick();
    await ui.flush();
    assert.equal(ui.find(n => n.props['aria-label'] === '下载位置' && n.type === 'input').props.value, 'D:\\Updates');
    assert.ok(ui.text().includes('已更新下载位置'));
    assert.ok(ui.button('恢复默认'));
    await ui.button('恢复默认').props.onClick();
    await ui.flush();
    assert.equal(ui.find(n => n.props['aria-label'] === '下载位置' && n.type === 'input').props.value, 'C:\\Downloads');
    await ui.button('打开 GitHub 发布页').props.onClick();
    assert.equal(external.at(-1), RELEASE.pageUrl);
    ui.unmount();

    let calls = 0;
    const retry = mount({
      updateCenterState: async () => {
        calls++;
        if (calls === 1) return { success: true, currentVersion: '0.0.9', release: null, error: '检查更新失败：网络连接失败', mirrors: MIRRORS, downloadDirectory: 'C:\\Downloads', defaultDownloadDirectory: 'C:\\Downloads', downloadState: IDLE_DOWNLOAD };
        return { success: true, currentVersion: '0.0.9', release: RELEASE, error: '', mirrors: MIRRORS, downloadDirectory: 'C:\\Downloads', defaultDownloadDirectory: 'C:\\Downloads', downloadState: IDLE_DOWNLOAD };
      },
    }, 'UpdateCenter', { active: true, currentVersion: '0.0.9' });
    await retry.flush();
    assert.ok(retry.text().includes('检查更新失败：网络连接失败'));
    assert.ok(retry.button('重新检查'));
    await retry.button('重新检查').props.onClick();
    await retry.flush();
    assert.ok(retry.text().includes('发现新版本 v0.0.10'));
    assert.equal(calls, 2);
    retry.unmount();
  });

  await test('settings opens the dedicated update center instead of triggering a floating card', async () => {
    let opened = 0;
    const ui = mount({ getSettings: async () => ({ app_updates_enabled: false, save_douyin_login: true }) }, 'Settings');
    await ui.flush();
    ui.events.set('hongguo-open-update-center', () => { opened++; });
    const button = ui.button('检查更新');
    assert.ok(button);
    assert.equal(!!button.props.disabled, false, 'manual update center stays available when auto checks are off');
    button.props.onClick();
    assert.equal(opened, 1);
    ui.unmount();
  });

  await test('App no longer mounts the floating update card', async () => {
    const source = fs.readFileSync(`${__dirname}/../src/App.jsx`, 'utf8');
    assert.equal(source.includes('AppUpdateNotice'), false, 'global floating update card must not be mounted');
    assert.equal(source.includes('<UpdateCenter'), true);
    assert.equal(source.includes("navigate('update')"), true);
  });

  console.log(`App update UI: ${passed} passed, ${failed} failed`);
  process.exitCode = failed ? 1 : 0;
})();
