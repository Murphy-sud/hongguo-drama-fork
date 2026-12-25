/**
 * Overwrite update support for the dedicated update center page.
 * - Installed (NSIS): run the downloaded setup silently into the current install directory after the app exits.
 * - Single-file portable: replace the current EXE in place with rollback and relaunch.
 * - Directory portable: extract the downloaded ZIP over the current directory with rollback and relaunch.
 * Release assets only need the three Windows packages; integrity is checked through GitHub's asset digest.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const {
  resolvePortableUpdateTarget,
  validatePortableDirZip,
  hasPeHeader,
  buildWindowsReplaceScript,
  buildWindowsReplaceCmdScript,
  buildWindowsDirReplaceScript,
  buildWindowsDirReplaceCmdScript,
  resolveWindowsPowerShell,
  resolveWindowsCmd,
} = require('./win-portable-updater');

function fail(error) {
  return { success: false, error };
}

function joinLikePath(baseDir, childName) {
  const base = String(baseDir || '');
  if (base.includes('\\') && !base.startsWith('/')) return path.win32.join(base, childName);
  return path.join(base, childName);
}

function removeFile(filePath) {
  if (!filePath) return;
  try { fs.rmSync(filePath, { force: true }); } catch {}
}

function buildSetupOverwriteScript() {
  return [
    "$ErrorActionPreference = 'SilentlyContinue'",
    '$oldPid = [int]$env:HG_OLD_PID',
    '$setup = $env:HG_SETUP_EXE',
    '$targetExe = $env:HG_TARGET_EXE',
    '$installDir = $env:HG_INSTALL_DIR',
    '$scriptSelf = $MyInvocation.MyCommand.Path',
    'for ($i = 0; $i -lt 450; $i++) {',
    '  if (-not (Get-Process -Id $oldPid -ErrorAction SilentlyContinue)) { break }',
    '  Start-Sleep -Milliseconds 200',
    '}',
    'if (Get-Process -Id $oldPid -ErrorAction SilentlyContinue) { exit 1 }',
    'Start-Sleep -Milliseconds 800',
    'try {',
    '  $psi = New-Object System.Diagnostics.ProcessStartInfo',
    '  $psi.FileName = $setup',
    '  $psi.Arguments = "/S /currentuser /D=" + $installDir',
    '  $psi.UseShellExecute = $false',
    '  $proc = [System.Diagnostics.Process]::Start($psi)',
    '  if ($proc) { $proc.WaitForExit() }',
    '} catch {}',
    'Start-Sleep -Milliseconds 800',
    'if (Test-Path -LiteralPath $targetExe -PathType Leaf) {',
    '  try { Start-Process -FilePath $targetExe -WorkingDirectory $installDir } catch {',
    '    try { Start-Process -FilePath "explorer.exe" -ArgumentList @($targetExe) } catch {}',
    '  }',
    '}',
    'if ($scriptSelf -and (Test-Path -LiteralPath $scriptSelf)) { Remove-Item -LiteralPath $scriptSelf -Force -ErrorAction SilentlyContinue }',
    '',
  ].join('\r\n');
}

async function launchHelper({
  scriptText,
  cmdText = '',
  scriptPrefix,
  stamp,
  helperEnv,
  tempDir,
  env,
  spawnProcess,
  quitApp,
}) {
  const scriptPath = path.join(tempDir, `${scriptPrefix}-${stamp}.ps1`);
  try {
    fs.writeFileSync(scriptPath, `\uFEFF${scriptText}`, 'utf8');
  } catch {
    return fail('无法写入覆盖更新脚本，请重试或前往发布页手动更新。');
  }
  const spawnOpts = {
    cwd: tempDir,
    detached: true,
    windowsHide: true,
    stdio: 'ignore',
    env: helperEnv,
  };
  const trySpawn = (command, args) => new Promise(resolve => {
    let child;
    try {
      child = spawnProcess(command, args, spawnOpts);
    } catch (error) {
      resolve({ ok: false, error });
      return;
    }
    if (!child || typeof child.once !== 'function') {
      resolve({ ok: true, child });
      return;
    }
    let settled = false;
    const finish = result => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ ...result, child });
    };
    const timer = setTimeout(() => finish({ ok: true }), 1500);
    timer.unref?.();
    child.once('spawn', () => finish({ ok: true }));
    child.once('error', error => finish({ ok: false, error }));
    child.once('exit', code => {
      if (code !== 0) finish({ ok: false, error: new Error(`helper exited with ${code}`) });
    });
  });

  const psResult = await trySpawn(resolveWindowsPowerShell(env), [
    '-NoProfile',
    '-NonInteractive',
    '-ExecutionPolicy', 'Bypass',
    '-WindowStyle', 'Hidden',
    '-File', scriptPath,
  ]);
  let activeChild = psResult.child;
  let launched = psResult.ok;
  if (!launched) {
    removeFile(scriptPath);
    if (!cmdText) {
      return fail('无法启动覆盖更新脚本，当前版本仍可使用，请重试或前往发布页手动更新。');
    }
    const cmdScriptPath = path.join(tempDir, `${scriptPrefix}-${stamp}.cmd`);
    try {
      fs.writeFileSync(cmdScriptPath, cmdText, 'ascii');
    } catch {
      return fail('无法启动覆盖更新脚本，当前版本仍可使用，请重试或前往发布页手动更新。');
    }
    const cmdResult = await trySpawn(resolveWindowsCmd(env), ['/d', '/c', cmdScriptPath]);
    activeChild = cmdResult.child;
    launched = cmdResult.ok;
    if (!launched) {
      removeFile(cmdScriptPath);
      return fail('无法启动覆盖更新脚本，当前版本仍可使用，请重试或前往发布页手动更新。');
    }
  }
  activeChild?.unref?.();
  setImmediate(() => quitApp());
  return { success: true };
}

async function applyDownloadedWindowsUpdate({
  filePath = '',
  assetKind = '',
  platform = process.platform,
  env = process.env,
  execPath = process.execPath,
  pid = process.pid,
  ppid = process.ppid,
  tempDir = os.tmpdir(),
  spawnProcess = spawn,
  quitApp = () => {},
  isPackaged = true,
  isPreview = false,
  installBlocker = () => '',
} = {}) {
  if (platform !== 'win32') return fail('覆盖更新仅支持 Windows 版本。');
  if (isPreview || !isPackaged) return fail('开发或预览版本不支持应用内覆盖更新，请前往发布页手动下载。');
  const blocked = installBlocker?.();
  if (blocked) return fail(blocked);
  const source = String(filePath || '').trim();
  if (!source || !fs.existsSync(source) || !fs.statSync(source).isFile()) {
    return fail('更新文件不存在，请重新下载。');
  }
  if (!['setup', 'portable', 'zip'].includes(assetKind)) {
    return fail('未识别的更新包类型，请重新选择更新文件。');
  }
  const target = resolvePortableUpdateTarget({ platform, env, execPath });
  const stamp = Date.now();

  if (assetKind === 'setup') {
    if (target) return fail('当前为便携版，请下载对应的便携版或目录 ZIP 更新包。');
    if (!hasPeHeader(source)) return fail('更新安装包校验失败，请重新下载。');
    const installDir = path.win32.dirname(String(execPath || ''));
    if (!installDir || path.win32.dirname(installDir) === installDir) {
      return fail('无法确定当前安装目录，请打开安装包手动更新。');
    }
    return launchHelper({
      scriptText: buildSetupOverwriteScript(),
      scriptPrefix: 'hongguo-setup-overwrite',
      stamp,
      helperEnv: {
        ...env,
        HG_OLD_PID: String(pid),
        HG_SETUP_EXE: source,
        HG_TARGET_EXE: String(execPath),
        HG_INSTALL_DIR: installDir,
      },
      tempDir,
      env,
      spawnProcess,
      quitApp,
    });
  }

  const expectedKind = target?.mode === 'dir' ? 'zip' : 'portable';
  if (!target) return fail('当前为安装版，请选择安装版（setup）更新包进行覆盖更新。');
  if (assetKind !== expectedKind) {
    return fail(target.mode === 'dir'
      ? '当前为目录便携版，请选择目录便携版 ZIP 更新包。'
      : '当前为单文件便携版，请选择单文件便携版 EXE 更新包。');
  }
  const packageOk = target.mode === 'dir' ? validatePortableDirZip(source).ok : hasPeHeader(source);
  if (!packageOk) return fail('更新文件校验失败，请重新下载。');
  const isDirMode = target.mode === 'dir';
  const extension = isDirMode ? 'zip' : 'exe';
  const stagedName = `.hongguo-update-${pid}-${stamp}.new.${extension}`;
  const stagedForHelper = joinLikePath(target.targetDir, stagedName);
  try {
    fs.copyFileSync(source, stagedForHelper);
  } catch {
    return fail('便携版所在目录没有写入权限，请移动到可写目录后重试，或前往发布页手动更新。');
  }
  const helperEnv = isDirMode
    ? {
        ...env,
        HG_OLD_PID: String(pid),
        HG_TARGET_DIR: target.targetDir,
        HG_TARGET_EXE: target.targetExe,
        HG_STAGED_ZIP: stagedForHelper,
        HG_EXTRACT_DIR: joinLikePath(target.targetDir, `.hongguo-update-stage-${pid}-${stamp}`),
        HG_BACKUP_DIR: joinLikePath(target.targetDir, `.hongguo-update-backup-${pid}-${stamp}`),
        HG_RELAUNCH: '1',
      }
    : {
        ...env,
        HG_OLD_PID: String(pid),
        HG_PARENT_PID: Number.isInteger(ppid) && ppid > 0 && ppid !== pid ? String(ppid) : '',
        HG_TARGET_EXE: target.targetExe,
        HG_TARGET_DIR: target.targetDir,
        HG_STAGED_EXE: stagedForHelper,
        HG_BACKUP_EXE: `${target.targetExe}.old-${pid}.exe`,
        HG_RELAUNCH: '1',
      };
  const result = await launchHelper({
    scriptText: isDirMode ? buildWindowsDirReplaceScript() : buildWindowsReplaceScript(),
    cmdText: isDirMode ? buildWindowsDirReplaceCmdScript() : buildWindowsReplaceCmdScript(),
    scriptPrefix: isDirMode ? 'hongguo-portable-dir-overwrite' : 'hongguo-portable-overwrite',
    stamp,
    helperEnv,
    tempDir,
    env,
    spawnProcess,
    quitApp,
  });
  if (!result.success) removeFile(stagedForHelper);
  return result;
}

module.exports = {
  buildSetupOverwriteScript,
  applyDownloadedWindowsUpdate,
};
