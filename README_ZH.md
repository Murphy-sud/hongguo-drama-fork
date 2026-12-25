<p align="center">
  <img src="build/icon.png" alt="Hongguo Drama Fork 桌面版图标" width="104" height="104">
</p>

<h1 align="center">Hongguo Drama Fork · 桌面版</h1>
<p align="center"><code>hongguo-drama-fork</code> · 应用显示名：Murphy短剧 / Murphy Drama</p>

<p align="center">
  <strong>Windows 桌面客户端：短剧发现、播放、下载、合并、抖音网页与界面视觉自定义。</strong>
</p>

<p align="center">
  <a href="https://github.com/Murphy-sud/hongguo-drama-fork/releases/latest"><img alt="进入 GitHub 附件页" src="docs/assets/btn-download-github-zh.svg" height="54"></a>
</p>

<p align="center">
  <a href="https://github.com/Murphy-sud/hongguo-drama-fork/releases/latest"><img alt="最新公开版本" src="https://img.shields.io/github/v/release/Murphy-sud/hongguo-drama-fork?style=flat-square&color=c8383d"></a>
  <img alt="平台：Windows x64" src="https://img.shields.io/badge/platform-Windows_x64-4b5563?style=flat-square">
  <img alt="基于 Hongguo Drama" src="https://img.shields.io/badge/fork-hongguo--drama-55746b?style=flat-square">
  <a href="LICENSE"><img alt="GPL-3.0 许可证" src="https://img.shields.io/badge/license-GPL--3.0-555555?style=flat-square"></a>
</p>

<p align="center">
  <a href="README.md">English</a> · <strong>简体中文</strong>
</p>

> **原项目出处与作者**
>
> **Hongguo Drama Fork（hongguo-drama-fork / Murphy短剧 / Murphy Drama）** 是由 **Murphy**（[@Murphy-sud](https://github.com/Murphy-sud)）维护的修改版本，基于 **[@jackotom](https://github.com/jackotom)** 的原项目 **[jackotom/hongguo-drama](https://github.com/jackotom/hongguo-drama)**（基线 v10.4.3）。
> 原项目继续基于 **[327044572/hongguo-downloader](https://github.com/327044572/hongguo-downloader)** 与 **[zhenyong97/hongguo-downloader](https://github.com/zhenyong97/hongguo-downloader)**；时间轴弹幕实现参考了 **[dawei233/hongguo-drama](https://github.com/dawei233/hongguo-drama)**（GPL-3.0）。
> 原项目作者、社区贡献者与第三方许可完整保留在 [NOTICE](NOTICE)、[CONTRIBUTORS.md](CONTRIBUTORS.md) 与 [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md)。本分支继续遵循 **GPL-3.0** 许可。

---

## 下载与安装（仅 Windows x64）

本分支当前仅发布 **Windows x64** 版本。上游 macOS / Linux 相关源码仍保留在仓库中以便参考与兼容，但不属于本分支发行产物。

- **GitHub 发布页：** [最新 Release](https://github.com/Murphy-sud/hongguo-drama-fork/releases/latest)
- 安装包类型：
  - Windows NSIS 安装版：`hongguo-drama-fork-0.0.10-win-x64-setup.exe`
  - 单文件便携版：`Murphy短剧-0.0.10-便携版.exe`
  - 目录直跑便携 ZIP

Windows 可执行文件未签名；如遇 Microsoft Defender SmartScreen 提示，选择 **「更多信息」→「仍要运行」** 即可。

---

## 功能概览

### 继承自原项目

- 红果及扩展来源的发现、榜单、搜索、剧库、观看记录与账号同步
- 在线播放、多集下载、多集合一、兼容转码与 NAS 导出
- 播放诊断、动态取源策略、本机 SQLite 存储与可选云端同步
- 自定义来源、代理设置、更新检查、公告与多语言界面

### 本分支新增

- **抖音网页**
  - 独立持久化会话（`persist:douyin-web`）的内嵌 `WebContentsView`
  - 严格限制抖音官方域名白名单
  - 内置 GM API 兼容层（存储、`GM_xmlhttpRequest`、`GM_download`、脚本菜单等）
  - 内置 WhiteSevs 的第三方用户脚本「抖音优化」及依赖库
- **脚本检查更新**
  - 手动检查，多镜像源回退（GitHub Raw / jsDelivr / GitMirror）
  - 遵循应用内系统或手动本地代理设置
  - 发现新版本自动保存到用户数据目录并刷新页面
- **抖音下载目录**
  - 默认保存到应用下载根目录同级的 `douyinvideo` 文件夹
  - 支持自定义保存位置、打开文件夹/所在位置、勾选批量删除
  - 记录持久化，并显示在「下载目录」子栏目
  - GM 下载跨域请求自动处理 `Referer`，避免 `ERR_BLOCKED_BY_CLIENT`
- **视觉风格**
  - 侧边栏「视觉风格」进入独立设置页
  - 主题模式：跟随系统 / 浅色 / 深色
  - 自定义 UI 背景图片、覆盖透明度与可拖动/缩放的裁剪编辑器
- **界面优化**
  - 更新卡片仅在用户主动进入更新入口时显示
  - 移除抖音加载地址提示框
  - 侧边栏底部显示作者 Murphy 与版本信息

---

## 开发

Windows 环境需要 Node.js >= 22.12 与 npm。

```powershell
npm install
npm run build:react
npm run start
```

构建 Windows 发行包：

```powershell
npm run build:installer
npm run build:portable
```

FFmpeg 二进制文件不纳入 Git。打包或媒体播放前，将 `ffmpeg.exe`、`ffprobe.exe`、`librempeg.exe` 放入 `build/ffmpeg/`，或运行 `node scripts/setup-ffmpeg.js`。

常用检查命令：

```powershell
node --test src/native/douyin-web.test.cjs src/native/douyin-preload.test.cjs
node --test src/components/__tests__/visual-style.test.mjs src/components/__tests__/language.test.mjs
node src/components/check-ui-state.cjs
node scripts/check-app-update-ui.cjs
node scripts/check-code-hygiene.cjs
node scripts/check-renderer-security.cjs
```

---

## 出处、致谢与许可

- 当前分支：[Murphy-sud/hongguo-drama-fork](https://github.com/Murphy-sud/hongguo-drama-fork)，维护者 Murphy
- 原项目：[jackotom/hongguo-drama](https://github.com/jackotom/hongguo-drama)，作者 [@jackotom](https://github.com/jackotom)
- 最早上游：[327044572/hongguo-downloader](https://github.com/327044572/hongguo-downloader)
- Mac 移植直接基础：[zhenyong97/hongguo-downloader](https://github.com/zhenyong97/hongguo-downloader)
- 弹幕实现参考：[dawei233/hongguo-drama](https://github.com/dawei233/hongguo-drama)
- 内置用户脚本：WhiteSevs/TamperMonkeyScript「抖音优化」及依赖库，详见 `THIRD-PARTY-NOTICES.md`

本项目为非官方客户端，仅供学习研究与个人技术交流，与红果短剧及其运营主体不存在隶属、合作、代言或官方授权关系。详见 [NOTICE](NOTICE) 与 [LICENSE](LICENSE)。
