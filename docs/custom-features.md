# hongguo-drama-fork（Murphy Drama）原项目与新增功能记录

本文档用于区分「原项目」与「本分支新增/修改功能」，方便后续同步上游或继续迭代。

当前分支项目名：**hongguo-drama-fork**（应用显示名：**Murphy短剧 / Murphy Drama**）
维护者：Murphy（https://github.com/Murphy-sud）
仓库：https://github.com/Murphy-sud/hongguo-drama-fork
当前发行：仅 Windows x64

原项目：**jackotom/hongguo-drama**（作者 jackotom）及其更早上游/贡献者完整保留在 `NOTICE`、`CONTRIBUTORS.md`、`THIRD-PARTY-NOTICES.md` 和 README 中。

## 1. 基线信息

- 基线提交：`510326a`（`baseline: upstream v10.4.3 snapshot`）
- 基线版本：红果短剧 `10.4.3`
- 本工作区是在该基线上维护的 Murphy短剧 定制分支。
- 项目改名：原红果短剧 / Hongguo Drama 分支改名为 **Murphy短剧 / Murphy Drama**，包名 `hongguo-drama-fork`，仓库 `Murphy-sud/hongguo-drama-fork`。
- 发行范围：本分支仅发布 **Windows x64** 版本；原项目跨平台源码保留用于兼容参考，不再作为本分支的发行目标。
- 原项目出处与作者保留：`jackotom/hongguo-drama`（作者 jackotom）、`327044572/hongguo-downloader`、`zhenyong97/hongguo-downloader`、`dawei233/hongguo-drama`（弹幕参考）与全部 `CONTRIBUTORS.md` 贡献者仍完整列于 README、NOTICE、CONTRIBUTORS.md 与 THIRD-PARTY-NOTICES.md。
- 通过以下命令可查看本工作区相对原项目的完整差异：

```powershell
git diff 510326a
git status --short
```

> 说明：`build/ffmpeg/*.exe` 与 `dist-react/` 属于本地开发/构建产物，被 `.gitignore` 忽略，不计入源码改动。

## 2. 原项目（保留不变的部分）

以下原有功能与核心模块保持原项目逻辑，本次新增功能仅在其入口或外围做接入：

- 红果短剧发现页、热播推荐、沉浸刷剧、搜索、剧库、观看记录
- 红果账号登录、云端记录同步、官方收藏与账号互动
- 在线播放、下载队列、分集合并、兼容转码、NAS 导出
- 播放诊断、代理设置、应用更新、公告、侧栏模块显隐
- Android / TV / Docker / 服务器等原有目录与构建流程

同步上游时，建议将本工作区改动视为独立补丁集合，原项目主体逻辑不要回退。

## 3. 新增与修改功能

### 3.1 抖音网页嵌入与「抖音优化」油猴脚本

核心能力：

- 新增独立「抖音网页」侧栏入口，使用懒创建的 `WebContentsView` 承载内嵌页面。
- 独立持久化会话：`persist:douyin-web`。
- 导航白名单：仅允许 `douyin.com`、`*.douyin.com`、`iesdouyin.com`、`*.iesdouyin.com` 的 http/https 地址；拒绝凭据 URL。
- 沙箱 preload 注入 GM API 兼容层、依赖库和「抖音优化」用户脚本：
  - `unsafeWindow`
  - `GM_getValue` / `GM_setValue` / `GM_deleteValue` / `GM_setValues` / `GM_listValues` / `GM_getResourceText` / `GM_info`
  - `GM_addValueChangeListener` / `GM_removeValueChangeListener`
  - `GM_registerMenuCommand` / `GM_unregisterMenuCommand`
  - `GM_xmlhttpRequest` / `GM_download`
- 内置第三方脚本与依赖：
  - `src/native/userscripts/douyin-optimize/douyin-optimize.user.txt`
  - `00-coverumd.lib.txt`、`01-utils.lib.txt`、`02-domutils.lib.txt`、`03-pops.lib.txt`、`04-qmsg.lib.txt`
  - 来源与许可见该目录 `README.txt` 与根目录 `THIRD-PARTY-NOTICES.md`
- GM 数据存储：`userData/douyin-web.json`
- 脚本菜单使用原生 Electron `Menu` 弹出，避免被内嵌原生视图遮挡。
- 内嵌页面工具栏不显示加载地址提示框（已移除 `.douyin-address`）。
- 抖音会话加入应用代理管理列表，跟随设置中的系统/手动代理/直连配置。

脚本检查更新：

- 工具栏「检查脚本」按顺序尝试镜像源：
  - `raw.githubusercontent.com`
  - `fastly.jsdelivr.net`
  - `cdn.jsdelivr.net`
  - `raw.gitmirror.com`
- 遵循应用当前代理设置（含本地手动代理）。
- 发现新版本后自动保存到：
  - `userData/userscripts/douyin-optimize/douyin-optimize.user.txt`
- 更新后刷新内嵌页面；不修改随包内置脚本文件。

### 3.2 抖音下载目录、任务中心与文件管理

- 默认保存目录：当前应用下载根目录的同级 `douyinvideo` 文件夹。
  - 例如下载目录为 `C:\Users\Administrator\Downloads`，则保存到 `C:\Users\Administrator\douyinvideo`。
- 支持「更改保存位置」：调用系统文件夹选择器自定义保存目录，并持久化到 `userData/douyin-web.json` 的 `douyinDownloadDir`。
- 支持「恢复默认」，恢复为同级 `douyinvideo`。
- 抖音页面新增子栏目「下载目录」：
  - 显示保存路径、文件列表、大小、完成时间、完整路径
  - 支持打开保存文件夹、打开所在位置
  - 支持每条记录勾选、全选/取消全选、删除选中
  - 删除会同时删除磁盘文件并移除记录；文件不存在时可清理记录
  - 单条记录通过内部记录 ID 定位，避免渲染层传入任意路径
- 下载任务中心：
  - 实时展示正在等待/下载/暂停的 GM_download 任务，带进度条、百分比、已下载/总大小、下载速度和剩余时间
  - 支持暂停、继续、取消当前任务
  - 失败任务记录错误信息与 HTTP 状态，持久化到 `userData/douyin-web.json` 的 `douyinFailedDownloads`（最多 50 条），支持重试与移除记录
  - 下载完成后发送系统通知，点击通知可恢复并聚焦主窗口
- 下载记录增强：
  - 支持搜索（文件名/路径）、排序（最新、最早、名称、大小）和按文件类型筛选（视频、音频、图片、其他）
  - 支持重命名文件、复制路径、重新下载、打开所在位置
  - 支持扫描当前下载目录补登记已有文件，并同步文件大小
  - 支持一键清理磁盘文件已不存在的失效记录
  - 显示下载记录总数与磁盘占用统计
- 下载完成记录写入 `userData/douyin-web.json` 的 `douyinDownloads`，最多保留 200 条。
- 已修复 GM_download 事件处理：
  - `loadstart` 不再误判为下载失败
  - 跨域请求的完整 `Referer` 自动降级为来源根地址，避免 `net::ERR_BLOCKED_BY_CLIENT`

### 3.3 视觉风格页面与自定义背景

- 侧边栏「视觉风格」点击后进入独立页面（不再直接切换深浅色）。
- 页面支持：
  - 主题模式：跟随系统 / 浅色 / 深色
  - 背景图片：选择、更换、重新裁剪、移除、预览
  - 覆盖透明度：0%–100% 滑块实时调整
  - 自定义裁剪：拖动裁剪框移动，拖动 8 个边缘/四角手柄缩放
  - 裁剪快捷比例（整图 / 16:9 / 4:3 / 1:1）、实时裁剪像素尺寸显示与 Esc 取消
- 背景与透明度持久化在 `localStorage`：
  - key：`hongguo-experience-preview:appearance-background`
- 背景图片以压缩后的 `data:image/jpeg;base64,...` 保存。
- 启用背景后，界面通过 CSS 变量变为半透明表面。
- 修复自定义背景层遮挡侧边栏的问题：提升 `.app-layout` 与 `.sidebar` 的层叠层级。

### 3.9 程序图标与侧边栏品牌图标

- 使用定制的 Murphy 熊猫图标替换程序图标（`build/icon.png`、`build/icon.ico`、开发窗口图标、托盘图标）。
- 侧边栏顶部品牌图标同步替换为该图片（`src/assets/app-icon.png`），移除原红色播放图标。
- 优化「检查更新」页面说明文字换行，避免单字坠行。

### 3.4 应用更新卡片显示时机（已由 3.8 检查更新页面取代）

- 启动/后台检查更新只更新侧边栏状态（红点、状态文字），不弹出更新卡片。
- 已移除全局浮动更新卡片；侧边栏「检查更新」与设置页「检查更新」统一进入独立「检查更新」页面，详见 3.8。

### 3.5 侧边栏底部作者信息

- 侧边栏底部左侧从原项目名称改为：`关于作者Murphy`
- 右侧保留版本号显示，例如 `v0.0.12`
- 主导航菜单顺序调整为：红果账号 → 抖音网页 → 播放诊断 → 发现短剧 → 搜索短剧 → 热播推荐 → 沉浸刷剧 → 我的剧库 → 观看记录 → 下载管理 → 收起菜单；默认启动页仍保持「发现短剧」。

### 3.6 抖音内嵌全屏/清屏与脚本设置面板美化

- 抖音内嵌网页全屏修复：
  - `WebContentsView` 不支持网页原生全屏时，点击全屏按钮或按 `H` 会由应用接管全屏。
  - 全屏时窗口进入系统全屏，内嵌视图铺满整个内容区域；退出后恢复原窗口大小与视频区域边界。
  - 支持再次点击全屏按钮、按 `H` 或按 `Esc` 退出全屏；切换页面、隐藏内嵌视图或销毁视图时自动退出全屏。
  - 自动尝试进入抖音网页全屏布局，必要时使用内嵌全屏兜底样式，保证视频区域铺满窗口。
  - 进入全屏时自动开启「清屏」隐藏界面元素，退出全屏时恢复进入前的清屏状态；`J` 键可独立切换清屏。
- 「抖音优化-设置」面板外观优化：
  - 向脚本 Shadow DOM 注入应用专属深色玻璃风格，圆角面板、柔和阴影与暗色遮罩。
  - 侧栏分类、分组卡片、行悬停、按钮、输入框、开关与滚动条统一使用应用红玫瑰强调色。
  - 窄窗口下自动缩小面板与侧栏间距，适配竖屏/小窗布局。
  - 通过 `attachShadow` 补丁与 DOM 监听自动注入样式，不修改内置油猴脚本原文。

### 3.7 登录信息保存与 AI 诊断抖音 Cookie 登录

- 登录信息保存设置：
  - 「设置」新增「登录信息保存」卡片，可开关「加密保存抖音登录信息」（默认开启）。
  - 抖音内嵌网页登录 Cookie 变化时自动用系统安全存储加密备份到 `userData/douyin-login.bin`；启动或会话 Cookie 丢失时自动恢复缺失项，不覆盖现有登录态。
  - 关闭自动保存后仅保留当前浏览器会话；内嵌网页退出登录或执行「清除登录数据」时同步清除已保存的抖音登录备份。
  - `douyin-login.bin` 已加入 Windows 便携版资料迁移列表；红果账号登录态继续加密保存在 `account-session.bin` 并同样随便携资料迁移。
  - 支持「同步当前登录」「应用已保存登录」「清除已保存登录」。
- 播放诊断（AI 诊断）新增抖音 Cookie 登录：
  - 页面内新增「抖音 Cookie 登录」面板，可粘贴本人浏览器登录后的 Cookie（`Cookie:` 请求头或 `name=value; ...`），保存并登录内嵌抖音会话。
  - 支持从内嵌网页同步登录信息、重新应用已保存登录、清除已保存登录与退出抖音登录，并展示登录状态、Cookie 数量、保存时间与加密存储状态。
  - AI 诊断上下文新增脱敏 `douyinLogin` 状态（是否已保存、是否已登录、Cookie 数量、加密状态等，不包含 Cookie 值）。
  - AI 多轮自检新增 `douyin_cookielogin` 动作，可重新应用本机加密保存的抖音 Cookie 登录态；本机 Agent 桥接新增 `POST /v1/douyin/cookielogin` 接口（可选用 `{ "cookie": "..." }` 导入并加密保存后登录，返回脱敏状态，不回显 Cookie 值）。
  - 新增模块 `src/native/douyin-login.js` 与离线回归 `src/native/douyin-login.test.cjs`。

### 3.8 检查更新页面与镜像源测速下载

- 移除其他页面上的全局更新卡片：后台检查只更新侧边栏状态；点击侧边栏「检查更新」或设置页「检查更新」统一进入独立「检查更新」页面。
- 进入“检查更新”页面后自动检查 GitHub 最新发行版，并依次执行镜像源测速。
- 镜像源与下载：
  - 内置国内知名镜像源：华为云镜像站、清华大学 TUNA、中科大 USTC、阿里云镜像站，以及 GitHub 直连、ghproxy.net、gh-proxy.com、ghfast.top、github.moeyy.xyz、ghproxy.cn 等加速镜像；展示测速耗时与速度，默认勾选最快可用镜像，用户可自行勾选多个镜像源。高校/云镜像站未收录本仓库时会测速失败并自动跳过。
  - 下载时按勾选镜像的测速结果从快到慢依次尝试，失败自动切换下一个镜像。
  - 支持 Windows x64 安装版、便携版及目录便携版 ZIP 资源选择（默认按当前运行形态选择）；下载前获取 GitHub 发行版资源，下载后校验 SHA-256 校验清单。
  - 可选「使用本地代理」跟随应用当前代理配置，或关闭直连；切换代理后自动重新测速。
- 下载体验：
  - 实时显示下载进度条、百分比、已下载/总大小、速度、剩余时间与当前镜像。
  - 支持取消下载。
  - 支持自定义更新文件下载位置并持久化到 `update_download_dir`，可恢复默认目录。
  - 支持下载完成后直接打开文件所在位置（`shell.showItemInFolder`）及打开下载的安装包。
- 发布附件与覆盖更新（0.0.13）：
  - 发行页只保留三个附件：NSIS 安装版、单文件便携版 EXE、目录便携版 ZIP；不再上传 `latest.yml`、`.blockmap`、`WINDOWS-SHA256SUMS.txt`、源码包等额外文件（GitHub 自动生成的 Source code 除外）。
  - 更新包完整性使用 GitHub Release API 返回的资产 `digest`（`sha256:...`）校验，无需额外校验文件；下载与便携版自更新均优先使用校验清单，缺失时回退到资产摘要。
  - 「检查更新」页面下载完成后新增「立即覆盖更新」按钮：
    - 安装版：退出后以 `/S /currentuser /D=<当前安装目录>` 静默运行已下载的 setup 覆盖当前安装目录并重新启动。
    - 单文件便携版：将下载的 EXE 暂存到当前目录并运行带备份回滚的替换脚本，覆盖当前程序后重启。
    - 目录便携版：校验下载 ZIP 结构并解压，带备份回滚地覆盖当前目录（保留 `data/`）后重启。
  - 新增模块 `src/native/windows-overwrite-updater.js` 与离线回归 `src/native/windows-overwrite-updater.test.cjs`。
- 新增模块 `src/native/update-center.js`、离线回归 `src/native/update-center.test.cjs` 与页面组件 `src/components/UpdateCenter.jsx`、`src/components/UpdateCenter.css`。

### 3.10 界面截图索引（Windows 0.0.12）

以下截图只覆盖本分支新增功能页与更新位置，存放于 `docs/screenshots/` 并已展示在 `README.md` / `README_ZH.md`：

- 抖音网页（内嵌会话与脚本工具栏）：[`windows-v0.0.12-douyin.webp`](screenshots/windows-v0.0.12-douyin.webp)
- 抖音优化-设置面板（深色玻璃风格）：[`windows-v0.0.12-douyin-script.webp`](screenshots/windows-v0.0.12-douyin-script.webp)
- 抖音下载目录（记录搜索、排序、筛选与文件操作）：[`windows-v0.0.12-douyin-downloads.webp`](screenshots/windows-v0.0.12-douyin-downloads.webp)
- 播放诊断（AI 自检、抖音 Cookie 登录与本机排障工具）：[`windows-v0.0.12-diagnostics.webp`](screenshots/windows-v0.0.12-diagnostics.webp)
- 检查更新（独立页面与国内镜像源测速）：[`windows-v0.0.12-update.webp`](screenshots/windows-v0.0.12-update.webp)
- 软件设置（登录信息保存、侧边栏功能模块）：[`windows-v0.0.12-settings.webp`](screenshots/windows-v0.0.12-settings.webp)
- 视觉风格（主题模式、背景图片与覆盖透明度）：[`windows-v0.0.12-visual-style.webp`](screenshots/windows-v0.0.12-visual-style.webp)

## 4. 文件清单

### 4.1 新增文件

- `src/native/douyin-web.js`
- `src/native/douyin-preload.js`
- `src/native/douyin-web.test.cjs`
- `src/native/douyin-preload.test.cjs`
- `src/native/douyin-login.js`
- `src/native/douyin-login.test.cjs`
- `src/native/update-center.js`
- `src/native/update-center.test.cjs`
- `src/native/windows-overwrite-updater.js`
- `src/native/windows-overwrite-updater.test.cjs`
- `src/native/userscripts/douyin-optimize/`（脚本、依赖库、README）
- `src/components/DouyinWeb.jsx`
- `src/components/DouyinWeb.css`
- `src/components/DouyinLoginPanel.jsx`
- `src/components/UpdateCenter.jsx`
- `src/components/UpdateCenter.css`
- `src/themeBackground.js`
- `src/visualStyleModel.mjs`
- `src/components/VisualStyle.jsx`
- `src/components/VisualStyle.css`
- `src/components/__tests__/visual-style.test.mjs`
- `docs/custom-features.md`（本文档）

### 4.2 修改的原项目文件

- `main.js`
  - 引入并创建抖音网页控制器与抖音登录信息服务
  - 抖音 IPC 接口与抖音 Cookie 登录/同步/清除接口
  - 抖音登录设置 `save_douyin_login` 与便携数据迁移
  - 抖音会话加入代理管理
  - 窗口打开/关闭时创建与清理抖音控制器
  - 主框架导航时隐藏内嵌视图
- `preload.js`
  - 暴露抖音状态/位置/显隐/命令/状态监听 API
  - 暴露抖音 Cookie 登录状态/导入/同步/应用/清除/事件监听 API
- `src/native/strategy-diagnose.js`、`src/native/strategy-hub-ipc.js`、`src/native/local-agent-bridge.js`
  - AI 诊断上下文新增脱敏抖音登录状态、`douyin_cookielogin` 动作与本机桥接 `POST /v1/douyin/cookielogin`
- `src/components/Settings.jsx`、`src/components/DiagnosticsSettings.jsx`
  - 登录信息保存设置卡片与抖音 Cookie 登录面板
- `src/App.jsx`
  - 接入抖音网页页面
  - 接入视觉风格页面
  - 渲染自定义背景层
  - 侧边栏「视觉风格」改为页面跳转
  - 侧边栏底部作者信息改为「关于作者Murphy」
- 已移除 `src/components/AppUpdateNotice.jsx` 全局更新卡片（改为 `UpdateCenter.jsx` 检查更新页面）
- `src/index.css`
  - 自定义背景层、半透明界面变量、层叠上下文修复
- `src/sidebarModules.mjs`
  - 新增抖音网页模块项
- `src/i18n/en.json`、`src/i18n/vi.json`、`src/i18n/zh-TW.json`
  - 抖音网页、下载目录、视觉风格、作者信息相关文案
- `scripts/check-app-update-ui.cjs`
  - 检查更新页面与镜像源下载 UI 测试
- `src/components/__tests__/stealth-wake-region.test.mjs`
  - 补充 `themeBackground` 测试桩
- `THIRD-PARTY-NOTICES.md`
  - 第三方油猴脚本与依赖库许可说明

### 4.3 名称与发行范围整理

- 应用名改为 **Murphy短剧 / Murphy Drama**，包名 `hongguo-drama-fork`，发布仓库 `Murphy-sud/hongguo-drama-fork`。
- 更新应用内标题、侧边栏品牌、托盘/窗口标题、搜索标题、安装包名与安装向导名称。
- 应用更新检查、公告、源策略包、反馈入口改为指向当前仓库。
- 当前仅提供 Windows x64 发行配置；README 仅展示 Windows 下载；移除了自动同步旧下载页以及 macOS / Linux / Docker / 四平台资产汇总工作流。
- 原项目 `jackotom/hongguo-drama`、`327044572/hongguo-downloader`、`zhenyong97/hongguo-downloader`、`dawei233/hongguo-drama` 及全部贡献者署名继续保留在 README、NOTICE、CONTRIBUTORS.md、THIRD-PARTY-NOTICES.md。

### 4.4 本地环境产物（不纳入版本控制）

- `build/ffmpeg/ffmpeg.exe`
- `build/ffmpeg/ffprobe.exe`
- `build/ffmpeg/librempeg.exe`
- `dist-react/`

## 5. 后续同步上游时的合并提示

1. 保留上述新增文件，不要把新增模块误删。
2. 合并以下文件时重点检查冲突：
   - `main.js`：抖音控制器的创建/清理、新增 IPC、代理会话列表
   - `preload.js`：抖音桥接 API
   - `src/App.jsx`：背景层、`theme` 页面路由、侧边栏作者信息、抖音入口
   - `src/index.css`：自定义背景变量与层叠上下文
   - `src/components/UpdateCenter.jsx`、`src/native/update-center.js`：检查更新页面与镜像下载
   - `src/i18n/*.json`：保留新增翻译 key
   - `src/sidebarModules.mjs`：保留 `douyin` 模块
3. 如果上游重命名或调整下载根目录读取逻辑，需要同步更新 `main.js` 中传给 `createDouyinController` 的 `getDownloadRoot`。
4. 如果上游调整侧边栏/主题样式，需要验证自定义背景启用时侧边栏仍位于背景层之上。
5. 合并后至少运行以下检查：

```powershell
node --test src/native/douyin-web.test.cjs src/native/douyin-preload.test.cjs
node --test src/components/__tests__/visual-style.test.mjs src/components/__tests__/language.test.mjs
node scripts/check-app-update-ui.cjs
node src/components/check-ui-state.cjs
node scripts/check-code-hygiene.cjs
node scripts/check-renderer-security.cjs
```

开发版如缺少 FFmpeg，可使用仓库 `scripts/setup-ffmpeg.js` 或把 `ffmpeg.exe`、`ffprobe.exe`、`librempeg.exe` 放入 `build/ffmpeg/`（该目录不纳入 Git）。
