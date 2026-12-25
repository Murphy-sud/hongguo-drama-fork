<p align="center">
  <img src="build/icon.png" alt="Hongguo Drama Fork Desktop Icon" width="104" height="104">
</p>

<h1 align="center">Hongguo Drama Fork · Desktop</h1>
<p align="center"><code>hongguo-drama-fork</code> · App display name: Murphy Drama / Murphy短剧</p>

<p align="center">
  <strong>Windows desktop client for short-drama discovery, playback, downloading, merging, Douyin web and visual customization.</strong>
</p>

<p align="center">
  <a href="https://github.com/Murphy-sud/hongguo-drama-fork/releases/latest"><img alt="GitHub Release Assets" src="docs/assets/btn-download-github-en.svg" height="54"></a>
</p>

<p align="center">
  <a href="https://github.com/Murphy-sud/hongguo-drama-fork/releases/latest"><img alt="Latest Release" src="https://img.shields.io/github/v/release/Murphy-sud/hongguo-drama-fork?style=flat-square&color=c8383d"></a>
  <img alt="Platforms: Windows x64" src="https://img.shields.io/badge/platform-Windows_x64-4b5563?style=flat-square">
  <img alt="Fork of Hongguo Drama" src="https://img.shields.io/badge/fork-hongguo--drama-55746b?style=flat-square">
  <a href="LICENSE"><img alt="GPL-3.0 License" src="https://img.shields.io/badge/license-GPL--3.0-555555?style=flat-square"></a>
</p>

<p align="center">
  <strong>English</strong> · <a href="README_ZH.md">简体中文</a>
</p>

> **Original project & author / 原项目出处与作者**
>
> **Hongguo Drama Fork（hongguo-drama-fork / Murphy短剧 / Murphy Drama）** is a modified fork maintained by **Murphy** ([@Murphy-sud](https://github.com/Murphy-sud)).
> It is based on the original project **[jackotom/hongguo-drama](https://github.com/jackotom/hongguo-drama)** by **[@jackotom](https://github.com/jackotom)** (baseline v10.4.3), which in turn builds on
> **[327044572/hongguo-downloader](https://github.com/327044572/hongguo-downloader)** and **[zhenyong97/hongguo-downloader](https://github.com/zhenyong97/hongguo-downloader)**.
> Danmaku implementation references **[dawei233/hongguo-drama](https://github.com/dawei233/hongguo-drama)** (GPL-3.0).
> All upstream authors, community contributors and third-party licenses are preserved in [NOTICE](NOTICE), [CONTRIBUTORS.md](CONTRIBUTORS.md) and [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md). This fork remains licensed under **GPL-3.0**.
>
> 哈哈哈哈哈哈哈哈哈哈，道爷我悟了，抖音是因，红果是果，南天门，白玉京我看到了，哈哈哈哈哈哈哈，我全都看到了，今晚谁也别想阻止我参悟这生死大道，哈哈哈哈哈哈

---

## Download & Install (Windows x64 only)

This fork currently publishes **Windows x64** builds only. Upstream macOS/Linux source remains in the repository for reference and compatibility, but is not part of this fork's release artifacts.

- **GitHub Releases:** [Latest Release](https://github.com/Murphy-sud/hongguo-drama-fork/releases/latest)
- Package types:
  - Windows NSIS installer: `hongguo-drama-fork-0.0.13-win-x64-setup.exe`
  - Single-file portable EXE: `hongguo-drama-fork-0.0.13-win-x64.exe`
  - Unpacked portable ZIP: `hongguo-drama-fork-0.0.13-win-x64.zip`

In-app updates download the matching package from these three files and apply an overwrite update before restarting.

The Windows executables are unsigned. If Microsoft Defender SmartScreen warns, choose **More info → Run anyway**.

---

## Features

### Inherited core

- Discovery, rankings, search, library, watch history and account synchronization for Hongguo and supported extra sources
- Online streaming, multi-episode downloads, merge playback, compatibility transcoding and NAS export
- Playback diagnostics, signed dynamic source policies, local SQLite storage and optional cloud sync
- Custom sources, proxy settings, update checks, announcements and multi-language UI

### Added in this fork

- **Douyin Web page**
  - Isolated embedded `WebContentsView` session (`persist:douyin-web`) with a strict Douyin host allowlist
  - Built-in userscript host with GM API compatibility (`GM_getValue/SetValue`, `GM_xmlhttpRequest`, `GM_download`, GM menu commands, etc.)
  - Bundled third-party userscript **抖音优化** by WhiteSevs with its dependency libraries
  - In-app fullscreen / clean mode and dark glass styling for the userscript settings panel
- **Script updates**
  - Manual "Check script" with GitHub Raw / jsDelivr / GitMirror mirrors
  - Follows the app's system or local custom proxy
  - Automatically saves newer script versions to the user data directory and reloads
- **Douyin Downloads**
  - Saves to a sibling `douyinvideo` folder of the configured download root by default
  - Supports custom save folder, open folder/location, checkbox selection and batch deletion
  - Download task center shows waiting / active / paused tasks with progress, speed and ETA, with pause, resume, cancel and retry
  - Persists download records and shows them in the "Downloads" sub-tab, with search, sorting, type filter, rename, copy path, re-download and directory scan
  - Handles cross-origin `Referer` safely for GM downloads
- **Visual Style**
  - Sidebar "Visual Style" opens a customization page
  - Theme mode: Follow System / Light / Dark
  - Custom UI background image with overlay transparency and an interactive crop editor (drag + 8 resize handles)
- **Login storage & AI diagnostics**
  - Douyin login cookies are encrypted with the system secure storage and can travel with portable data
  - Playback Diagnostics adds "Douyin Cookie Login"; AI diagnostics can re-apply the session via `douyin_cookielogin`
- **Update center & domestic mirrors**
  - Dedicated "Check for Updates" page with speed tests for Huawei Cloud, Tsinghua TUNA, USTC, Alibaba Cloud and public GitHub mirrors
  - Release pages publish only three Windows packages (NSIS installer, single-file portable EXE, portable directory ZIP); downloads verify GitHub asset SHA-256 digests and automatically fall back to the next mirror
  - After downloading, "Update Now (Overwrite)" silently covers the current NSIS installation, or replaces the portable EXE / directory in place and restarts; custom download folder, live progress and manual installer launch remain available
- **Application icon & sidebar**
  - The Murphy panda icon replaces the app icon and sidebar brand icon
  - Sidebar footer shows "关于作者Murphy" and the current version
- **UI refinements**
  - Removed the global update card; sidebar and settings entries now open the dedicated Update page
  - Removed the old Douyin loading/address box

---

## Screenshots (Windows 0.0.12)

Only screenshots of feature pages added or updated by this fork are included below (click an image to view the full-size file):

<table>
  <tr>
    <td width="50%" align="center" valign="top">
      <a href="docs/screenshots/windows-v0.0.12-douyin.webp"><img src="docs/screenshots/windows-v0.0.12-douyin.webp" alt="Douyin Web page" width="100%"></a><br>
      <strong>Douyin Web page</strong>: isolated embedded session with script toolbar
    </td>
    <td width="50%" align="center" valign="top">
      <a href="docs/screenshots/windows-v0.0.12-douyin-script.webp"><img src="docs/screenshots/windows-v0.0.12-douyin-script.webp" alt="Douyin userscript settings panel" width="100%"></a><br>
      <strong>抖音优化 Settings panel</strong>: dark glass styling
    </td>
  </tr>
  <tr>
    <td width="50%" align="center" valign="top">
      <a href="docs/screenshots/windows-v0.0.12-douyin-downloads.webp"><img src="docs/screenshots/windows-v0.0.12-douyin-downloads.webp" alt="Douyin Downloads folder" width="100%"></a><br>
      <strong>Douyin Downloads</strong>: search, sort, type filter, rename and re-download
    </td>
    <td width="50%" align="center" valign="top">
      <a href="docs/screenshots/windows-v0.0.12-diagnostics.webp"><img src="docs/screenshots/windows-v0.0.12-diagnostics.webp" alt="Playback Diagnostics" width="100%"></a><br>
      <strong>Playback Diagnostics</strong>: AI self-check, Douyin Cookie Login and local tools
    </td>
  </tr>
  <tr>
    <td width="50%" align="center" valign="top">
      <a href="docs/screenshots/windows-v0.0.12-update.webp"><img src="docs/screenshots/windows-v0.0.12-update.webp" alt="Check for Updates" width="100%"></a><br>
      <strong>Check for Updates</strong>: dedicated page with domestic mirror speed tests and downloads
    </td>
    <td width="50%" align="center" valign="top">
      <a href="docs/screenshots/windows-v0.0.12-settings.webp"><img src="docs/screenshots/windows-v0.0.12-settings.webp" alt="Settings" width="100%"></a><br>
      <strong>Settings</strong>: login storage and sidebar module controls
    </td>
  </tr>
  <tr>
    <td width="50%" align="center" valign="top">
      <a href="docs/screenshots/windows-v0.0.12-visual-style.webp"><img src="docs/screenshots/windows-v0.0.12-visual-style.webp" alt="Visual Style" width="100%"></a><br>
      <strong>Visual Style</strong>: theme mode, background image and overlay opacity
    </td>
    <td width="50%" align="center" valign="top"></td>
  </tr>
</table>

---

## Development

Requirements: Node.js >= 22.12 and npm on Windows.

```powershell
npm install
npm run build:react
npm run start
```

Build Windows installers:

```powershell
npm run build:installer
npm run build:portable
```

FFmpeg binaries are not stored in Git. Put `ffmpeg.exe`, `ffprobe.exe` and `librempeg.exe` into `build/ffmpeg/` (or run `node scripts/setup-ffmpeg.js`) before packaging or media playback.

Useful checks:

```powershell
node --test src/native/douyin-web.test.cjs src/native/douyin-preload.test.cjs
node --test src/components/__tests__/visual-style.test.mjs src/components/__tests__/language.test.mjs
node src/components/check-ui-state.cjs
node scripts/check-app-update-ui.cjs
node scripts/check-code-hygiene.cjs
node scripts/check-renderer-security.cjs
```

---

## Attribution & License

- Current fork: [Murphy-sud/hongguo-drama-fork](https://github.com/Murphy-sud/hongguo-drama-fork), maintained by Murphy
- Original project: [jackotom/hongguo-drama](https://github.com/jackotom/hongguo-drama), author [@jackotom](https://github.com/jackotom)
- Earliest upstream: [327044572/hongguo-downloader](https://github.com/327044572/hongguo-downloader)
- Direct Mac-port ancestor: [zhenyong97/hongguo-downloader](https://github.com/zhenyong97/hongguo-downloader)
- Danmaku reference: [dawei233/hongguo-drama](https://github.com/dawei233/hongguo-drama)
- Embedded userscript: WhiteSevs/TamperMonkeyScript「抖音优化」and its dependencies, see `THIRD-PARTY-NOTICES.md`

This project is an unofficial client for learning, research and personal technical exchange. It is not affiliated with, sponsored by, or authorized by Hongguo Drama or any third-party platform. See [NOTICE](NOTICE) and [LICENSE](LICENSE).
