抖音优化 —— 随包油猴脚本与依赖库来源说明
==========================================

本目录随红果短剧发行包内置以下第三方用户脚本与依赖库文件（原始文件名统一追加 .txt，
运行时由主进程读取并注入内嵌抖音网页的页面主世界）：

1. douyin-optimize.user.txt
   - 名称：抖音优化
   - 作者：WhiteSevs
   - 版本：2026.12.23
   - 命名空间 / 来源：https://github.com/WhiteSevs/TamperMonkeyScript
   - 固定 commit：0845c64ecfbc275443026b065b362d1b095f60cf
   - 许可证：GPL-3.0-only（脚本头部 @license 声明）

2. 00-coverumd.lib.txt
   - 用途：兼容 UMD 全局检测的空占位库
   - 来源：WhiteSevs/TamperMonkeyScript（CoverUMD commit 86be74b83fca4fa47521cded28377b35e1d7d2ac）

3. 01-utils.lib.txt
   - 名称 / 版本：Utils 2.15.4
   - 来源：WhiteSevs/TamperMonkeyScript 依赖资源

4. 02-domutils.lib.txt
   - 名称 / 版本：DOMUtils 2.0.12
   - 来源：WhiteSevs/TamperMonkeyScript 依赖资源

5. 03-pops.lib.txt
   - 名称 / 版本：pops 4.2.11
   - 来源：WhiteSevs/TamperMonkeyScript 依赖资源

6. 04-qmsg.lib.txt
   - 名称 / 版本：Qmsg 1.7.4
   - 来源：WhiteSevs/TamperMonkeyScript 依赖资源

许可与分发
----------
- 上述文件未作功能修改，仅按原样随应用打包，供用户在应用内嵌的抖音网页中启用或停用。
- 用户脚本按 GPL-3.0-only 分发；各依赖库遵循其上游仓库各自声明的许可。
- 对应源码与更新请访问 https://github.com/WhiteSevs/TamperMonkeyScript 。
- 内嵌页面工具栏的「检查脚本」会经镜像源（GitHub Raw / jsDelivr / GitMirror）
  并遵循应用设置中的系统或手动本地代理，从上游 master 分支的
  scripts-vite/抖音优化/dist/抖音优化.user.js 检查版本；发现新版本后自动下载，
  保存到用户数据目录 userscripts/douyin-optimize/douyin-optimize.user.txt，
  并重新加载页面。随包内置的原始文件不会被改写。
- 若脚本作者要求调整分发方式，可在应用设置或本目录移除对应文件；内嵌页面支持一键停用脚本。
