> 旨在解决慧新易校逆天充值电费从充空调改充照明需要重新选校区选楼栋选宿舍的电费系统
> 
> 顺带就做了一些其他的功能，有需求的可以提个PR
> 
> 同时这个项目最开始只是想做着宿舍用的，初期并没有创建在线仓库，3.0重构以前的git记录也丢失了T_T
> 
> 本项目使用过或正在使用以下模型辅助开发
> 
> Gemini Neon/Helium、GPT 6.3 Astra、DeepSeek V4.1 Flash 0731/1017/1214、GLM 5.3/5.3Flash、Kimi K3/K3.1 Pro
>
> 慧新易校相关接口逆向使用DeepSeek V4.1Flash
> 
> 在此吐槽一下这个b软件更新接口和各种东西导致在vivo和IQOO手机上运行即自动崩溃，于是我们一整个宿舍在12月断了两天的空调

# <img src="favicon.png" width="32" alt=""> 工大盒子

HFUTBox 是合肥工业大学学生自制的非官方校园工具，支持合肥、宣城两校区。首页可查看下一节课的教室、待交作业和宿舍电费余额。

**[下载最新版](https://github.com/ItzAoneHax/HFUTBox/releases/latest)** · [更新记录](https://github.com/ItzAoneHax/HFUTBox/releases) · [本地运行](#本地运行) · [反馈](https://github.com/ItzAoneHax/HFUTBox/issues)

## 安装与更新

| 下载 v4.4.6 | 运行要求 |
| --- | --- |
| [Android APK](https://github.com/ItzAoneHax/HFUTBox/releases/download/v4.4.6/HFUTBox-v4.4.6.apk) | Android 7.0 及以上，`arm64-v8a` 或 `x86_64` |
| [Windows x64](https://github.com/ItzAoneHax/HFUTBox/releases/download/v4.4.6/HFUTBox-v4.4.6-win-x64-Setup.exe) | 需要 Edge WebView2 运行时，已内置 .NET 和 Python |

应用默认在启动时检查更新。Android 下载后需确认安装，Windows 在后台下载，退出时安装。可在 **我的 → 设置 → 版本与更新** 手动检查或关闭自动更新。

## 第一次使用

先选校区，再按需要登录。暂时用不到的服务可以跳过，之后在 **我的 → 账号配置向导** 补齐。

| 想做什么 | 需要配置什么 |
| --- | --- |
| 查课表、成绩和考试 | 用信息门户的学号和密码登录**统一认证**，也可进入学工桌面 |
| 用校园卡 | 用一卡通学号和**慧新易校**密码登录，可暂不绑定宿舍 |
| 交宿舍电费 | 登录慧新易校后，在 **我的 → 宿舍** 绑定房间，确认照明表和空调表 |
| 洗衣、热水充值 | 登录慧新易校，分别填写**智慧笑联**和**凯路水控**绑定的手机号 |
| 扫码洗衣 | 登录智慧笑联，扫码后核对设备、程序和金额 |
| 看回放、查作业 | 登录**雨课堂**或**超星学习通**，雨课堂需选对节点 |

> 充值后若提示「待核对」，先到 **全部服务 → 缴费记录** 核对订单，避免重复付款。

## 界面预览

<p align="center">
  <img src="docs/preview/home.png" width="31%" alt="首页的下一节课、各项余额和当日安排">
  <img src="docs/preview/week.png" width="31%" alt="周课表中的课程、日程和考试">
  <img src="docs/preview/power.png" width="31%" alt="照明与空调余额、预计可用天数和用电趋势">
</p>

[深色首页](docs/preview/dashboard-dark.png) · [桌面双栏布局](docs/preview/dashboard-wide.png) · [更多截图](docs/preview/)

## 常用功能

### 课表与学习

- **课程表与日程**　按周或按天查看课程、考试和个人安排。首页提示换教室和时间冲突。可在空闲时段添加重复日程，或只调整本机课表中的某一次课。
- **成绩单**　首次查分建立本机记录，之后可看新出分和成绩更正。最新学期可开启「首页查新」，每 30 分钟最多检查一次。点均分、绩点或学分可看计算明细。
- **待办清单**　可从课程详情添加作业，把截止时间设为「下次课前」。保存后即使调课，截止时间也不会自动改变。
- **雨课堂**　在「我的课程」查找在学和归档课程，查看老师开放的课件与录播。支持自动签到、随堂跟页、答题、课件标记、PDF 导出和错题重练。
- **学习通**　汇总作业、考试和课程通知，可加入待办并设置提醒。进入课程的「资料」或「章节课件」可批量下载，失败项可单独重试。仅预览课件不参与批量下载。
- **学工与图书馆**　查看公告、消息和借阅信息，办理请假、节假日离返校，查询住宿、综测、奖助学金和勤工助学信息。

### 校园卡与宿舍

- **首页余额**　右上角显示最近一次成功更新的时间。出现「部分更新」时，可单独重试失败的项目。点眼睛图标可隐藏金额。
- **宿舍用电**　分别查询和充值照明、空调，查看用电趋势、月度预算和低余额提醒。支持手动抄表和 CSV 导出。累计至少三天有效用量后，才会估算剩余天数。
- **洗衣与热水**　按手机号查余额、用校园卡充值。洗衣机支持扫码、选图或粘贴链接，可收藏常用设备、查看空闲状态和设置洗完提醒。
- **校园卡**　切换卡片，出示付款码或认证码，查消费账单，办理挂失、解挂和密码修改。

### 首页与设备

- 在 **全部服务 → 编辑首页** 调整常用服务、卡片和快捷栏。在 **我的 → 外观与主题** 调整配色、封面、字号、间距和动效。
- 搜索「明天」查日程，搜「饭卡」或「充电费」直达服务。另有番茄专注、倒数日、绩点模拟和灵感签。
- **Android** 可添加「今日课表」桌面小组件，长按应用图标快速亮码、扫码或交电费。支持 NFC 的设备可做校园卡贴卡诊断。后台约每 12 小时同步一次电费，需要提醒时请允许通知和后台运行。
- **Windows** 支持双栏布局和侧栏快捷入口。按 `Ctrl+K` 搜索，`Ctrl+1` 至 `Ctrl+6` 切换标签，`Esc` 返回。

## 账号与数据

- 为保持登录，应用会在本机保存部分账号密码、会话和业务缓存。部分校园接口使用明文 HTTP，请在可信设备和网络上使用。
- 「解除绑定」会保留用电记录。要删除本地账号、日程、待办和缓存，请用 **我的 → 设置 → 清空本机数据**。该操作无法撤销。
- Windows 卸载后仍保留 `%LOCALAPPDATA%\HFUTBox`。使用共用电脑时，请在卸载前清空本机数据。Android 卸载会清除应用本地数据。
- 雨课堂的 AI 参考功能需要自行配置 OpenAI 兼容接口。使用时会把题干、选项及可用的题图发送到所配置的服务。

## 本地运行

安装 Python 3.8 或更高版本，在仓库根目录执行 `python server.py`，然后访问 <http://127.0.0.1:8734>。浏览器版通过该服务转发请求，桌面小组件、系统提醒等功能需使用客户端。

> **仅限个人开发环境。** 服务默认监听 `0.0.0.0:8734`，同一实例共享 WebVPN 会话，Cookie 默认写入仓库根目录的 `.webvpn_cookies.json`。请限制其他设备访问，不要将服务暴露到公网。

## 开发与维护

Android、Windows 和浏览器共用 [HTML 入口](index.html)、[样式](css/) 和 [JavaScript](js/)。从 [服务目录](js/campus.js) 查入口，在 [页面与路由](js/app.js) 查交互，[本地存储](js/store.js) 负责配置和用电记录。

<details>
<summary><strong>构建 Android 和 Windows 客户端</strong></summary>

以下命令在 Windows 的仓库根目录运行。构建脚本会使用 [android/libs](android/libs/) 中的离线验证码识别资源。

**Android**　准备 Python、JDK 和 Android SDK，安装 `platforms;android-35` 与 `build-tools;34.0.0`，设置 `ANDROID_HOME` 或 `ANDROID_SDK_ROOT`。构建无需 Gradle。

```powershell
python android/build_apk.py
python android/build_apk.py --preview
```

默认生成 `android/HFUTBox-debug.apk`（`com.hfutbox.app`）。预览包 `android/HFUTBox-preview.apk` 使用独立包名 `com.hfutbox.app.preview`，可与正式版共存。自行构建的签名可能与发布版不同，建议用预览包测试。

**Windows x64**　准备 .NET 8 SDK、PowerShell 7、Python 和 Pillow。安装包输出到 `windows/dist/`，安装测试使用独立目录。

```powershell
python -m pip install Pillow
pwsh -File windows/build.ps1
pwsh -File windows/test.ps1
```

只检查安装与覆盖更新时，运行 `pwsh -File windows/test.ps1 -InstallerOnly`。

</details>

<details>
<summary><strong>回归测试与版本发布</strong></summary>

前端测试使用 Node.js、Playwright 和本机 Edge。以下命令覆盖日常流程、响应式布局、更新和门户登录。其余测试按模块放在 [tools/](tools/)。

```powershell
npm install --no-save --package-lock=false playwright
node tools/daily-regression.cjs
node tools/layout-regression.cjs
node tools/updater-regression.cjs
python tools/webvpn-regression.py
```

部分脚本支持用 `HX_BROWSER` 指定 Chromium 通道，用 `HX_SHOTS` 指定截图目录。

1. 递增 [js/app.js](js/app.js) 中的 `APP_VERSION` 和 `APP_VERSION_CODE`（v4.4.6 对应 88），同步更新本文下载链接。Android 构建会回写 [AndroidManifest.xml](android/AndroidManifest.xml)。
2. 提交版本变更，基于同一提交构建双端安装包并打标签 `vX.Y.Z`。覆盖更新需沿用原 Android 签名。
3. 在 GitHub Releases 上传 `HFUTBox-vX.Y.Z.apk` 和 `HFUTBox-vX.Y.Z-win-x64-Setup.exe`。若发布时缺少 Windows 安装包，[工作流](.github/workflows/windows.yml) 会自动构建并补传。

</details>

<details>
<summary><strong>服务接口与资源索引</strong></summary>

- [慧新易校与智慧笑联](js/huixin.js) 负责校园卡、缴费和洗衣机。缴费项目编号为合肥电费 `408`、宣城电费 `414`、屯溪路研究生电费 `415`、洗衣 `416`、合肥热水 `448`、宣城热水 `445`。
- [信息门户](js/webvpn.js) · [学工](js/xg.js) · [雨课堂](js/ykt.js) · [学习通](js/cx.js) · [应用更新](js/updater.js)
- [Android 原生桥接](android/java/com/hfutbox/app/) · [Windows 客户端](windows/) · [浏览器转发服务](server.py)
- [应用图标源文件](android/launcher.svg) · [图标生成脚本](tools/launcher.cjs) · [字体子集脚本](tools/subset_ui_font.py)

</details>

## 问题反馈

提交 [Issue](https://github.com/ItzAoneHax/HFUTBox/issues) 时，请注明平台、应用版本和复现步骤。附上截图或日志前，请遮盖学号、手机号、付款码和登录凭据。

## 致谢

- 雨课堂模块参考并迁移自 [工小湖](https://github.com/StalinDev54/gongxiaohu)（MIT）。
- 界面图标来自 [IconPark](https://github.com/bytedance/IconPark)（Apache-2.0）。
- 中文字体使用 [Noto Sans SC](https://github.com/google/fonts/tree/main/ofl/notosanssc) 子集（[SIL OFL 1.1](css/OFL.txt)）。
