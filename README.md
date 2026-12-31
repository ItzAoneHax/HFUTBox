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

# HFUTBox（工大盒子）

面向合肥工业大学（合肥校区 / 宣城校区）学生的综合校园服务工具，基于原生 HTML、CSS 与 JavaScript 构建，支持浏览器、Android 和 Windows x64。

当前版本：`v4.4.3`（`versionCode: 85`，Android 和 Windows x64）
开源仓库：[ItzAoneHax/HFUTBox](https://github.com/ItzAoneHax/HFUTBox)

## 界面预览

| 首页 | 深色首页 | 电脑端首页 | 外观设置 |
| :---: | :---: | :---: | :---: |
| ![首页](docs/preview/home.png) | ![深色首页](docs/preview/dashboard-dark.png) | ![电脑端首页](docs/preview/dashboard-wide.png) | ![外观](docs/preview/appearance.png) |

| 课表 / 月历 | 成绩单 | 宿舍用电记录 | 卡包 |
| :---: | :---: | :---: | :---: |
| ![月历](docs/preview/month.png) | ![成绩单](docs/preview/grades.png) | ![用电记录](docs/preview/readings.png) | ![卡包](docs/preview/wallet.png) |

| 全部服务 | 宿舍用电 | 我的 | 电脑端课程表 |
| :---: | :---: | :---: | :---: |
| ![全部服务](docs/preview/services.png) | ![宿舍用电](docs/preview/power.png) | ![我的](docs/preview/me.png) | ![电脑端课程表](docs/preview/desktop-timetable.png) |

更多截图见 [docs/preview/](docs/preview/)（含应用图标、日程、消息、趋势、快捷服务编辑、电脑端日程等）。

## 主要功能

### 首页与日程管理
- **界面设计** 首页突出下一项课程及教室，电脑端侧栏提供常用服务；统一服务彩绘图标、账户与设置页面，并适配深色模式、大字号和不同窗口尺寸。
- **新用户引导** 可直接选择查课表、用校园卡、交电费、进雨课堂、学习通课件或洗衣与热水。校园卡可先登录，宿舍可稍后设置。也可按七步向导配置账号，跳过的步骤可在「我的 → 账号配置向导」补齐。
- **首页** 并列展示当前课程和下一项安排，提示换教室和考试冲突。校园卡、电费、洗衣和热水余额分别更新，失败时可单独重试。通过「全部服务 → 编辑首页」管理常用服务、卡片和快捷栏。
- **课程表** 支持整周总览、单日时间线和宽屏双栏。可查看下一节课、考试和冲突安排，从空闲时段新建日程，或在本地调整单次课程的时间和教室。
- **日程** 支持周历与月历切换、左右滑动翻页、时长预设、冲突提示和复制到次日。
- **全局搜索** 可用「明天」「周三」查看日程，用「饭卡」「查分」「充电费」查找服务，也可搜索待办和未来 31 天内的课程、考试与日程。电脑端可按 `Ctrl / ⌘ + K` 打开。
- **待办清单** 可从课程详情添加作业，选择今晚、明晚、下次课前或自定截止时间。下次课按保存时的本地课表计算，之后调课不会更改已保存的截止时间。支持按课程搜索、逾期标记和撤销删除。
- **重复日程** 可按每周或隔周选择多个星期，预览冲突并排除指定日期。可单独编辑、删除本次安排，也可应用到本次及以后或整组。
- **成绩变化** 首次成功查分时在本机建立学期记录，后续查询标记新出分、成绩更正和转为待出分的课程。可在最新学期打开「首页查新」，首页在已有门户会话有效时最多每 30 分钟自动检查一次，只显示更新数量。点成绩单顶部的均分、绩点或学分可查看计算明细。

### 生活缴费与校园卡
- **宿舍用电**：支持合肥校区与宣城校区照明/空调双表查询、历史余额快照折算日用量、双表趋势与剩余天数估算、按月汇总与手动抄表补录；支持 CSV 导出、电价设置、月度预算与低余额提醒。剩余天数依据至少三个过往日期的有效用量估算。
- **洗衣机（智慧笑联）**：支持扫码使用（相机扫码、选图识别、粘贴链接及海尔条码转换），完整打通「识别设备 → 确认在线状态 → 登录笑联账户 → 选程序 → 下单支付 → 启动设备」流程，支持常用洗衣机收藏/置顶、洗衣完成倒计时提醒与校园卡充值。
- **浴室热水（凯路水控）**：支持合肥/宣城校区按手机号查询余额与校园卡充值。
- **校园卡服务**：付款码、认证码、卡包选卡、消费账单明细、挂失/解挂、卡片密码修改（安全键盘）、绑定卡片、商户流水与学校侧缴费记录筛选。

### 教务、雨课堂与学习通
- **信息门户（WebVPN）**：统一认证登录、端侧离线验证码识别（Windows 和 Android 内置 ONNX Runtime 与 ddddocr 模型）、成绩单筛选排序、考试安排倒计时、图书馆与校方日程。
- **学工系统（原生内置）**：内置学工桌面及全部 11 个站内子页——节假日离返校（支持新建/修改多段去向、回家住址回填、地区检索、审核流程、撤回与延期返校）、通知公告（栏目筛选、搜索、正文安全渲染、附件下载与已读/已办理）、学工消息与平台检索、学生请假（含学风请假申请/审核流/撤回/删除）、宿舍住宿、综合测评（指标与班均对比条及公示）、奖学金、荣誉称号、困难生认定、勤工助学（含薪资明细与空余时间配置）与助学贷款。
- **雨课堂**：支持长江版、通用版、荷塘 Pro 与黄河版四节点切换与延迟测速；微信扫码、短信与密码登录及多账号切换；实时课堂 WebSocket 联动、免扫码与动态二维码签到、自动签到、课件随堂跟页与导出 PDF、全题型答题与补交、主观题多图上传、随堂点名提醒、历史回放、出勤统计、本地 OpenAI 兼容 AI 随堂参考、题库校准与错题重练。

在「雨课堂 → 我的课程」切换在学与已归档课程，按课程名、教师或班级搜索。进入课程后可以按日期或标题查找已加载的课堂与课件，继续查看更早的记录。没有签到记录也能打开老师对学生开放的课件和录播。课件支持从上次阅读页继续，也可以在「标记」中回看本份课件的收藏和疑问页。

- **超星学习通**：支持学习通扫码（手机端支持存图相册扫码）与手机号密码登录、多账号切换与离线缓存；统一浏览在学/归档课程的「资料区」（多级子目录、分页与流式下载）与「章节嵌入式课件」，支持教师禁下载课件导出为单份 PDF；跨课程聚合未交作业、在线考试倒计时与课程通知，可一键或自动同步至工大盒子待办清单并触发截止前本地系统提醒（Android `AlarmManager` 定时通知含开机重排、Windows 托盘提醒）。
- **学习通课程通知** 可按发布人、正文和附件名搜索，收藏的通知可离线阅读。「文件」汇总已加载通知中的文件附件，可直接下载或点文件名查看原通知。在「未读」中可将当前结果批量标为已读并撤销。收藏与已读记录按账号保存在本机。通知加入待办时可修改标题和截止时间，也能从待办回看原文。

进入课程后，在「资料」或「章节课件」点「批量下载」。资料包含当前目录的所有分页和子目录，章节包含未展开的小节。可按文件名、文件夹或小节筛选，勾选后在 Android 或 Windows 上选择一次保存目录。所选文件平铺保存，失败项可单独重试。仅预览课件保留单份操作。

### 校园工具与外观定制
- **实用工具**：番茄专注（与首页实时状态联动、每周统计）、倒数日、绩点模拟器（支持从成绩单导入及 4.3 / 4.0 换算）、灵感签（答案之书与食堂转盘）。
- **外观系统**：内置 10 套 35mm 电影光影四色主题（40 个标定色号、点击复制与一键随机换色）、6 套经典校园主题与自适应 WCAG 对比度的自定义双色；支持浅色/深色/跟随系统、专属暗夜画布、钟楼/湖畔/纯色封面、柔和/纯净氛围质感、IconPark 图标风格（彩绘/同色/线框）、字体（内置 Noto Sans SC 子集）、字号、间距与动效开关。

### Android 原生增强
- **桌面小组件**：2×2 至 4×5 可拉伸的「今日课表」小组件，随应用内课表/考试/日程自动刷新，支持跨天翻面与系统深色模式，点按直达课程表页。
- **后台电费同步与系统通知**：通过 `AlarmManager` 每 12 小时静默采集空调/照明双表快照并合并至趋势图，支持低电费预警与洗衣完成倒计时通知，支持开机自动恢复定时任务。
- **桌面快捷方式与亮码提亮**：长按应用图标直达付款码、扫一扫与电费充值；打开付款码/认证码页自动拉高屏幕亮度。
- **NFC 贴卡诊断与 HCE 嗅探**：只读识别 M1 / CPU 双模校园卡，命中新中新 SYNJONES 应用时全扫 SFI 0x01–0x1E 公开文件并导出真卡应答档案；可临时启用 HCE 探针模拟 SYNJONES / 1PAY，抓取食堂 POS 原始 APDU 用于判定认证方式（仅记录，不参与扣款）。
- **离线验证码识别**：打包轻量 ONNX 模型（arm64-v8a / x86_64），无需额外云端 OCR 服务。
- **原生网络与文件导出**：无 CORS 限制直连校园接口，原生 RFC 6455 WebSocket 支撑雨课堂实时课堂，通过系统文档选择器导出 CSV 与 PDF。

### 应用内自动更新
- 基于 GitHub Releases（`ItzAoneHax/HFUTBox`）检查最新版本：
  - 启动后静默检查一次（默认每 24 小时最多请求一次，可在「设置 → 版本与更新」中关闭）。
  - 在「我的 → 设置 → 版本与更新 → 检查更新」手动检查。
  - Windows 默认后台下载对应版本的 x64 安装包，核对来源、大小和 SHA-256 后在退出时安装。可选择立即重启安装，或关闭自动更新。
  - Android 客户端内直接下载 APK（限定 HTTPS GitHub 域名、校对文件大小与 SHA-256 摘要），通过私有 `UpdateFileProvider` 拉起系统安装器（Android 8.0+ 首次会引导开启“安装未知应用”权限，授权返回后自动继续安装）。
  - 浏览器端检查到新版本时展示更新日志并提供 Releases 下载入口；支持「忽略此版本」。

## 下载与使用

### Android 客户端
前往 [GitHub Releases](https://github.com/ItzAoneHax/HFUTBox/releases) 下载最新 APK 并安装。

- 正式包名：`com.hfutbox.app`
- 预览包名：`com.hfutbox.app.preview`（可与正式版并存，数据独立）
- 若需后台定时采集电费，请在系统设置中允许应用自启动/后台运行。
- 卸载应用将清除全部本地数据与登录态。

### Windows 客户端

使用 `HFUTBox-v版本号-win-x64-Setup.exe` 安装到当前用户。安装包包含 .NET 和 Python 运行环境，需系统提供 Microsoft Edge WebView2 Runtime。首次打开时，窗口在鼠标所在显示器居中，宽高各取一半。支持边缘缩放、双击标题栏最大化或还原、Ctrl+K 搜索、Ctrl+数字切换标签和 Esc 返回。

升级和卸载均保留 `%LOCALAPPDATA%\HFUTBox` 中的本机数据。公用电脑请先在应用中退出账号并清空本机数据。

### 本地浏览器运行
要求 Python 3.8+。

```powershell
python server.py
```

启动后访问 <http://127.0.0.1:8734>。`server.py` 同时提供静态页面与本地接口转发（`/hx_proxy`、`/webvpn_proxy`、`/xl_proxy`、`/ykt_proxy`、`/cx_proxy`、`/cx_download` 与雨课堂 WebSocket 中继 `/ykt_ws`）。请仅在可信本机/局域网环境运行，勿直接暴露到公网。

## 从源码构建 Android APK

项目采用轻量 Python 构建脚本（无需 Gradle）：

1. 安装 JDK 与 Android SDK（包含 `build-tools;34.0.0`、`platforms;android-35`）。
2. 配置环境变量 `ANDROID_HOME` 或 `ANDROID_SDK_ROOT`。
3. 执行构建：

```powershell
# 正式调试包 -> android/HFUTBox-debug.apk
python android/build_apk.py

# 预览包 -> android/HFUTBox-preview.apk
python android/build_apk.py --preview

# 安装到已连接设备
adb install -r android/HFUTBox-debug.apk
```

版本号唯一来源为 `js/app.js` 顶部的 `APP_VERSION` 与 `APP_VERSION_CODE`，打包脚本会自动回写至 `android/AndroidManifest.xml`。

## 从源码构建 Windows 安装包

在 Windows 上安装 .NET 8 SDK、Python、Pillow 与 PowerShell 7 后运行以下命令。构建脚本会校验下载的依赖，输出到 `windows/dist`。测试脚本使用独立安装目录和离线账号环境。

```powershell
pwsh -File windows/build.ps1
pwsh -File windows/test.ps1
```

Windows 构建复用 `android/libs` 中的模型和字符集。打包前、安装后和覆盖更新后，脚本都会使用内置 Python 离线验证图片识别和手动输入回退。无需在用户电脑上安装 Python 或 OCR 依赖。

若工作区带有 Windows 低完整性标记，构建脚本会在同盘的普通权限上级目录临时生成副本，核对哈希后移入 `windows/dist`，并检查最终安装包的完整性级别。仅测试安装和覆盖更新可运行 `pwsh -File windows/test.ps1 -InstallerOnly`。

### 发布新版本（触发自动更新）
1. 递增 `js/app.js` 中的 `APP_VERSION`（如 `4.1.0`）与 `APP_VERSION_CODE`。
2. 执行 `python android/build_apk.py` 生成新 APK。
3. 在 GitHub Releases 创建对应标签（如 `v4.1.0`）并上传 APK。若未附带同版本 Windows 安装包，发布后 `windows.yml` 会自动构建并上传。手动运行工作流仅生成构建产物。

## 回归测试

```powershell
node tools/desktop-regression.cjs
node tools/updater-regression.cjs
node tools/store-regression.cjs
node tools/onboarding-regression.cjs
node tools/campus-regression.cjs
node tools/timetable-regression.cjs
python tools/webvpn-regression.py
node tools/appearance-regression.cjs
node tools/workflows-regression.cjs
node tools/dashboard-regression.cjs
node tools/daily-regression.cjs
node tools/planning-regression.cjs
node tools/grades-regression.cjs
node tools/upgrade-regression.cjs
node tools/ykt-regression.cjs
node tools/ykt-courses-regression.cjs
node tools/xg-regression.cjs
node tools/cx-regression.cjs
```

部分测试依赖 Playwright 与 Edge（可通过环境变量 `HX_BROWSER` 指定其他 Chromium 通道，`HX_SHOTS` 指定截图输出目录）。测试全程屏蔽外部 HTTP 请求，仅使用本地夹具数据。

## 目录结构

```
index.html                  页面骨架与脚本入口
server.py                   本地静态服务与校内/笑联/雨课堂接口转发及 WS 中继
css/
  app.css                   基础布局、主题、组件与动效
  appearance.css            主题色、字号、间距、插画与更新弹层样式
  ykt.css                   雨课堂页面样式
  cx.css                    超星学习通页面样式
  xg.css                    学工系统内置子页样式
  onboarding.css            新用户多页引导向导样式
  campus-sc.woff2           Noto Sans SC 可变字体子集（SIL OFL 1.1）
js/
  store.js                  本地持久化、电表快照折算、抄表与 CSV 导出
  huixin.js                 慧新易校接口层与智慧笑联扫码模块
  webvpn.js                 信息门户 WebVPN 会话与教务数据解析
  xg.js / xg-ui.js          学工系统协议层与 11 个内置子页界面
  campus.js                 服务目录、搜索与快捷入口定义
  appearance.js             外观主题管理与即时预览
  chart.js                  Canvas 折线图组件
  icons.js                  内置 IconPark 矢量图标库
  tools.js                  番茄专注、倒数日、绩点模拟与灵感签
  ykt.js / ykt-ui.js        雨课堂协议层与交互界面
  cx.js / cx-ui.js          超星学习通协议层与交互界面
  updater.js                GitHub Releases 自动更新模块
  onboarding.js             新用户多页引导与各账号配置向导
  app.js                    路由、页面渲染与业务交互
android/
  AndroidManifest.xml       应用清单、权限、小组件与 UpdateFileProvider 声明
  build_apk.py              无 Gradle 打包脚本（资源编译、javac、d8、签名）
  java/com/hfutbox/app/     Android 原生代码（WebView 容器、桥接、后台同步、小组件、自动更新）
  libs/                     ONNX Runtime AAR 与离线验证码识别模型
  res/                      图标、小组件布局、配色与字符串资源
tools/                      回归测试、字体子集化与图标生成工具
docs/                       界面预览截图与课表日历叠加设计文档
```

## 隐私与安全说明

- 账号、设置、日程、待办与业务缓存均保存在用户设备本地（浏览器 `localStorage` 或 Android 应用私有目录）。
- Web 版信息门户会话 cookie 保存在运行 `server.py` 的主机（`.webvpn_cookies.json`），同一服务实例共享会话。
- 部分学校原站接口仍使用明文 HTTP 传输，请在可信网络下使用，勿分发含个人凭据的会话文件、抓包记录或签名密钥。
- 本项目为学生自制非官方工具，仅供校内日常学习与生活查询便利。

## 接口维护参考

学校慧新易校（新中新 Synjones）当前关键接口与缴费项目编号（2026-12-24 核对）：

| 端点 | 说明 |
| --- | --- |
| `GET berserker-secure/keyboard` | 登录安全键盘乱序映射与 `uuid` |
| `POST berserker-auth/oauth/token` | `logintype=snoNew` 令牌登录 |
| `GET berserker-app/ykt/tsm/getCampusCards` | 校园卡信息、余额与待圈存（`unsettle_amount`） |
| `POST charge/feeitem/getThirdData` | 电费与第三方缴费账户查询 |
| `POST blade-pay/pay` | 三步校园卡支付（请求体需 `APP_ID/TIMESTAMP/SIGN_TYPE/NONCE/SIGN` 签名，见 `js/huixin.js` `signPay`） |
| `GET charge/feeitem/showFeeitem` | 缴费项目列表 |

当前 `feeitemid`：合肥电控 `408`、宣城电控 `414`、屯溪路研一研三电控 `415`、洗衣机（智慧笑联）`416`、浴室（凯路水控）合肥 `448` / 宣城 `445`。

## 外观资源与致谢

- 雨课堂功能模块参考并迁移自开源项目 [工小湖 (StalinDev54/gongxiaohu)](https://github.com/StalinDev54/gongxiaohu)（MIT License）。
- 界面图标采用字节跳动开源图标库 [IconPark](https://github.com/bytedance/IconPark)（Apache-2.0 License），离线精简内联并适配彩绘 / 同色 / 线框三种外观模式。
- 界面字体采用 [Noto Sans SC](https://github.com/google/fonts/tree/main/ofl/notosanssc) 可变字体子集（[SIL OFL 1.1](css/OFL.txt)）。可使用 `python tools/subset_ui_font.py "NotoSansSC[wght].ttf"` 按源码用字重新生成。
- 应用图标源文件位于 `android/launcher.svg`，运行 `node tools/launcher.cjs` 可重新生成网页与 Android 桌面图标资源。
