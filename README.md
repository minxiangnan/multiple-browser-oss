# Multi Browser

面向内部开发与测试的多容器桌面浏览器。每个容器使用独立的持久化 Chromium 会话，同一容器的标签共享登录状态。分组、书签、访问历史、视口和调试偏好随本地工作区保存。

## 启动与恢复

启动时优先打开上次选中的容器和标签页。侧栏会列出全部容器，其他容器首次切换时才初始化浏览器会话、网络和扩展。手动唤醒或全局刷新也会加载对应的容器。每个容器继续使用原来的独立存储分区，未打开的容器在退出时保持原样。网站自身的登录过期和缓存策略仍然有效。

## 启动密码

在右上角「⋮ → 启动密码」设置本机密码，默认关闭。启用后，关闭主窗口再打开时，需先解锁才能加载工作区和容器网页。修改或关闭启动密码需要输入当前密码。请妥善保管，应用不提供密码找回功能。

应用只在用户数据目录的 `startup-password.json` 中保存随机盐和密码校验值。启动密码只限制从应用界面进入工作区，不加密磁盘上的容器数据，也无法防止有权修改该目录的人绕过验证。

## 后台容器深度休眠

右上角「更多 → 全局设置」可调整后台闲置时间，默认 10 分钟，可选 1、5、10、15、30、60、120 分钟或「从不休眠」。修改时间后，后台容器重新计时。容器菜单中的「保持运行」可单独排除重要任务，设置随工作区保存。

侧栏名称左边的星月图标表示深度休眠，空心月亮表示轻度休眠。悬停在名称或图标上可查看休眠开始时间、已休眠时长，或未休眠的原因和下次检查倒计时。右键容器或点击其「⋮」可手动休眠或在后台唤醒。手动休眠也会检查任务和草稿，前台容器和开启「保持运行」的容器不会被强制休眠。

深度休眠会释放该容器已加载的网页，保留标签和原有存储分区。切回时自动加载上次选中的标签，其余标签在点开时恢复。导航历史和当前主页面同源的 sessionStorage 只暂存在内存中。Cookie、LocalStorage、IndexedDB 和网站缓存继续使用原分区。网站自身的会话过期规则仍然有效。

任一标签有在途请求、下载、媒体播放、调试或其他检测到的任务时，整个容器跳过深度休眠。建立 WebSocket 或获准采集媒体的页面会保守地保持运行，直到页面导航或关闭。识别到未提交的表单时仅暂停后台绘制。网页重新加载无法还原任意 JavaScript 内存状态，运行定时脚本、网页内部排队任务或编辑重要内容时，建议开启「保持运行」。

## 开发

在项目根目录运行以下命令。使用 Node.js 22.12 或更高的受支持 LTS 版本。

```sh
npm ci
npm run dev
```

`npm test` 运行单元测试。`npm run test:e2e` 会重新构建本机目录版应用，再用 Playwright 测试真实桌面窗口。运行桌面测试时需要可交互的图形会话。

## Windows 11 x64

```sh
npm run verify:win
```

安装包在 `release/Multi-Browser-Setup-<version>.exe`。安装包、目录版 EXE 和 `resources/app.asar` 的 SHA256 都在本次构建生成的 `release/CHECKSUMS.sha256`。保留同一构建的清单、安装包及测试结果，可用于核对交付版本。

### GitHub Releases 更新

首次升级旧目录版时，先保存网页内容，完全退出应用，将 Multi-Browser-Portable-<version>-x64.zip 全部解压覆盖原程序目录，再运行 Multi Browser.exe。安装版用户请运行 Setup 安装包。两种版本均沿用当前 Windows 用户的应用数据和容器分区。网站的登录有效期和缓存策略仍然生效。

工作区打开 15 秒后自动检查 [GitHub Releases](https://github.com/minxiangnan/multiple-browser-oss/releases/latest)，此后每 6 小时检查，也可以从「更多 → 检查更新」手动检查。点击「更新」下载，校验通过后点击「重启更新」。免安装版需要程序目录可写，替换失败时会尝试恢复旧文件。运行 npm run package:portable 可在 Windows x64 上生成免安装 ZIP 和 portable.yml。

发布时同步更新 package.json 与 package-lock.json 的版本并提交，向 GitHub 推送对应的正式版标签（例如 `v1.0.2`）。Windows release 工作流会测试、打包并创建包含安装包、同名 .blockmap 和 latest.yml 的正式 Release。macOS 自动更新另需同一开发者签名的应用、ZIP 和 latest-mac.yml。

在 PowerShell 运行以下命令，可用 6 个独立容器和本地测试网页复测深度休眠。测试使用真实的 1 分钟计时，断开调试连接后分别统计测试应用进程树的工作集和专用字节。工作集相加可能重复计算共享内存。

```powershell
$env:MB_MEASURE_IDLE = '1'
npx playwright test idle-containers -g "deep sleep" --reporter=list
Remove-Item Env:MB_MEASURE_IDLE
```

## macOS 14 及以上

在原生 Intel 或 Apple Silicon Mac 上运行以下命令。每次构建生成当前架构的 DMG 和 ZIP，文件名含版本和架构。

```sh
npm ci
npm run verify:mac
```

验收脚本运行单元测试并构建安装包，检查 SHA256、ZIP、DMG、可执行文件架构和最低系统版本，然后只读挂载 DMG，从其中的应用启动 Playwright 全量测试。测试退出后自动卸载镜像。

最低版本验收需要在 macOS 14 上实际运行。分别保留 Intel 和 Apple Silicon 的验收结果，并在更新的受支持 macOS 上复测启动、容器切换和恢复。当前仓库提供构建与测试流程，Mac 实机结果待补。发布给其他 Mac 使用前，还应在一台新 Mac 上验证公司实际分发渠道的首次启动体验。

## 扩展兼容性

测试扩展覆盖目录与 ZIP 导入、容器范围和工具栏弹窗。真实 Bitwarden 兼容性测试需要受控扩展文件，账号登录、解锁和自动填充还需要专用测试密码库。Playwright 将缺少前置条件的用例显示为 skipped。
