# 工大盒子 3.6

合肥工业大学校园服务工具，支持浏览器和 Android WebView。界面使用原生 HTML、CSS 和 JavaScript。

[应用图标](docs/preview/launcher.png) · [首页](docs/preview/home.png) · [外观](docs/preview/appearance.png) · [湖畔](docs/preview/lake.png) · [夜景](docs/preview/night.png)

[服务编辑](docs/preview/quick.png) · [月历](docs/preview/month.png) · [成绩单](docs/preview/grades.png) · [用电记录](docs/preview/readings.png) · [电脑端日程](docs/preview/desktop-agenda.png)

[首页卡片](docs/preview/card-editor.png) · [深色首页](docs/preview/dashboard-dark.png) · [电脑端首页](docs/preview/dashboard-wide.png) · [卡包](docs/preview/wallet.png) · [消息](docs/preview/inbox.png)

## 使用

- 首页显示接下来的两项安排，今天结束后预览明天。点「编辑」可查找、添加和拖动排序常用服务与快捷栏。放入快捷栏的服务会从首页列表移出。
- 在「编辑 → 卡片」可显示、隐藏或调整今日安排、待办、考试倒计时和用电卡片的顺序。考试和用电卡片有对应数据时才显示。
- 首页列出前三项待办，点标题看全部，点文字编辑或删除。待办存于本机，切换账号后仍保留，清空本机数据时一并删除。
- 搜索可按名称和地点查找未来 31 天内的课程、考试和日程。输入时只查本机，绑定后主动提交才会请求校内搜索。电脑端可用 Ctrl / ⌘ + K 搜索，方向键选中结果，Esc 返回。
- 点首页的安排进入日程，点月份切换周历和月历，左右滑动翻页。日程支持时长预设、重叠提示和复制到次日。课程和考试使用同步缓存，自建日程无需登录。
- 「我的」管理慧新易校、统一认证和服务手机号。右上角设置可调整外观、快捷栏、手动抄表、电价、预算与低余额提醒。
- 卡包、挂失和消费账单支持选卡。消息支持翻页、搜索已加载内容和复制全文。设备管理右上角可查看登录日志。意见反馈在本次会话内保留草稿。
- 「我的 → 设置 → 外观」可切换明暗模式、主题色、封面、图标、字体、字号、间距和动效。也可直接搜索「外观」。恢复默认外观会保留常用服务、快捷栏及账号。
- 「宿舍用电」支持合肥和宣城校区。可绑定账号查询照明、空调电表，或使用手动抄表。首条读数作基准，补录会同步修正下一次用量。用电记录可按月汇总、逐日展开和更正读数。切换账号或宿舍会重置用电历史，确认前可导出 CSV。
- 成绩单可筛选出分状态，按课程名称或代码搜索，按成绩或学分排序。考试安排可以查看缓存和跳转到对应日期。
- 「缴费记录」可按类型、月份和关键词筛选学校侧流水。支付结果待确认时，请先核对流水。「用电记录」中的充值流水仅含本机记录。电费预算根据本月记录与当前电价估算。余额快照之间发生充值、缺少采样时，估算可能偏低。
- 「雨课堂」支持长江版、通用版、荷塘 Pro 与黄河版四节点；微信扫码、手机短信与密码三方式登录及多账号切换；实时课堂 WebSocket 联动、免扫码与动态二维码签到（与扫一扫互通）、自动签到、课件随堂跟页与一键导出 PDF、全题型答题与超时补交、主观题草稿保存与多图上传、随堂点名提醒、历史课堂回放、签到出勤统计、本地 AI 随堂参考（OpenAI 兼容接口）、题库校准、自定义组卷重温与错题重练，以及四节点延迟测速诊断。

## 本地运行

在项目目录运行 `python server.py`，打开 <http://127.0.0.1:8734>。服务器在 8734 端口提供网页和接口转发。电脑端采用侧栏，手机端采用底栏。只在可信网络内运行，勿向公网开放。

## Android

安装 Android SDK Build Tools 34.0.0、Android 35 平台和 JDK。配置 `ANDROID_HOME` 或 `ANDROID_SDK_ROOT`。构建脚本读取 `js/app.js` 中的版本号。

```powershell
python android/build_apk.py --preview
adb install -r android/HuiXinMonitor-preview.apk
```

预览版包名为 `com.huixin.monitor.preview`，与原版共存，独立保存本机数据。省略 `--preview` 时生成 `android/HuiXinMonitor-debug.apk`，使用原包名。两种构建均使用 `android/build/debug.keystore`。旧安装包 `android/HuiXinMonitor.apk` 保持原样。签名不同的同名应用无法覆盖安装，卸载会清除本机数据。

## 验证

```powershell
node tools/store-regression.cjs
node tools/campus-regression.cjs
node tools/appearance-regression.cjs
node tools/workflows-regression.cjs
node tools/dashboard-regression.cjs
node tools/upgrade-regression.cjs
node tools/ykt-regression.cjs
```

后四项需要 Playwright 和 Edge，可用 `HX_BROWSER` 指定其他 Chromium 通道。设置 `HX_SHOTS` 可保存测试截图。测试屏蔽 HTTP 请求，通过本地样例和模拟响应检查页面与操作，不会发起真实支付。

## 外观资源

- 图标源文件为 `android/launcher.svg`。执行 `node tools/launcher.cjs` 生成网页图标、传统桌面图标、自适应前景、背景及单色图层。旧版图标实验脚本不参与打包。
- 现代字体为 [Noto Sans SC](https://github.com/google/fonts/tree/main/ofl/notosanssc) 的可变字体子集，附 [SIL OFL 1.1](css/OFL.txt)。使用 fontTools 和 Brotli 运行 `python tools/subset_ui_font.py "NotoSansSC[wght].ttf"` 可按源码用字重新生成。界面以外的字由设备字体补齐。

## 数据与网络

浏览器 localStorage 保存账号、设置、日程和业务记录。Web 版门户会话保存在运行服务的电脑上，同一代理实例共享会话。Android 将后台同步凭据、快照和小组件数据写到应用私有目录。使用学校、洗衣机或门户服务时会请求对应接口。部分学校接口使用 HTTP，账号和支付数据存在传输风险。请勿分发含凭据的文件、会话、抓包记录或签名文件。


## 洗衣机扫码使用（智慧笑联，完整原生流程）

扫洗衣机 / 干衣机 / 洗鞋机机身上的二维码，即可在盒子内完成「识别 → 选程序 → 支付 → 启动」全流程：

1. **识别**：支持全部机身码格式——笑联 `/ad|aid/` 三种格式、微信推广链接+设备链接的双段拼接码、海尔 `bcw.haier.net/barCode/` 条码（服务端 302 回笑联体系）。入口：洗衣机页「扫码使用」、扫一扫页（命中设备码出现「去使用」）、深链 `#washeruse` / `#washerdev=<设备号>`；支持相机扫码（APK / HTTPS）、上传图片识别、粘贴内容（PC 无摄像头）
2. **设备确认**：免登录调用官方接口查询真实状态（名称 / 位置 / 校区 / 在线 / 开放），离线、停用、无效码、网络错误逐一如实呈现
3. **登录笑联账户**：手机号+密码，或短信验证码注册/找回（与「洗衣机充值」是同一账户，登录后自动回填绑定手机号）
4. **选程序并启动**：拉取该设备的程序与价格（真实接口），选定后依次 `下单 → 余额支付 → 启动设备`，成功页显示订单号；余额不足引导到「洗衣机充值」（校园卡三步支付）
5. 官方微信小程序通道保留为兜底（复制设备号扫机身码即可）

> 协议逆向记录：`js/huixin.js` 的 `Xiaolian` 模块注释；探针 `tools/washer_probe.py` / `tools/washer_use_probe.py`；官方 H5 bundle 留档 `tools/_xl_main/`。

## 目录结构

```
server.py       本地服务器：静态文件 + 学校接口转发（含 GBK/UTF-8 兼容）+ 笑联设备查询转发(/xl_proxy)
index.html      页面骨架与导航
css/app.css     共享布局、主题、控件与动效
css/appearance.css 主题色、字号、插画和密度
css/ykt.css     雨课堂课堂、题库与节点页样式
js/appearance.js 外观选项、即时预览与主题应用
js/icons.js     共享矢量图标
js/huixin.js    慧新易校接口层：登录 / 电费查询 / 三步支付；Xiaolian 笑联设备扫码层
js/store.js     数据层：持久化、快照折算、抄表、流水、CSV
js/chart.js     Canvas 折线图组件
js/campus.js    首页、置顶与搜索共用的服务目录
js/tools.js     校园工具：番茄专注、倒数日、绩点模拟、灵感签与每日诗签
js/ykt.js       雨课堂协议层：四节点登录、签到、WebSocket 联动、答题补交、PDF 导出与 AI 参考
js/ykt-ui.js    雨课堂页面：总控、实时课堂/回放、签到记录、题库重温与节点测速
js/app.js       页面渲染、路由与交互
tools/logging_proxy.py  调试用记录型代理（非运行必需）
```

## 接口说明

2026-12-24 按学校线上页面（`frontInfo`、`/plat` 1.07.fix、`/charge-app` 4.0.107）重新核对：学校启用了新的登录方式并重建了全部缴费项目，旧 `logintype=sno` 与旧 feeitemid 已失效。只读查询明确提示会话失效时最多重新登录一次，支付和挂失等写入操作不会自动重放。付款码和认证码仅在网络异常且批次未过期时使用本机缓存。

慧新易校（哈尔滨新中新 Synjones）关键端点：

| 端点 | 用途 |
|------|------|
| `GET berserker-secure/keyboard?type=Number\|Standard&order=0` | 登录安全键盘：返回乱序键位映射与 `uuid`（无需登录） |
| `POST berserker-auth/oauth/token` | 登录：Basic `mobile_service_platform:...`，`logintype=snoNew`，密码为“按图点按得到的乱序字符`$1$`uuid” |
| `GET berserker-app/ykt/tsm/getCampusCards` | 校园卡余额（`synjones-auth: bearer <token>`） |
| `POST charge/feeitem/getThirdData` | 电费/第三方账户查询：`Authorization: Basic Y2hhcmdlOmNoYXJnZV9zZWNyZXQ=` + 小写 `bearer`，表单编码 |
| `POST blade-pay/pay` | 三步校园卡支付（choose → 凭据 → 乱序密码），同样带 charge 客户端 Basic |
| `GET charge/feeitem/showFeeitem` | 当前缴费项目列表（用于核对 feeitemid） |

当前 feeitemid：
- 电费：合肥校区电控 `408`（`campus=1sh` 楼栋/房间级联）、宣城电控 `414`（`room` 直接传房间码）、屯溪路研一研三电控 `415`（官方页）
- 洗衣机充值（智慧笑联）：`416`
- 浴室充值（凯路水控，按手机号）：合肥 `448`、宣城 `445`

宣城房间码：`300 + 楼栋号 + 寝室号 + 表尾`（照明 11/21，空调 12/22）。

## Android 后台同步与小组件

### 原生组件
- `MainActivity` WebView 加载打包进 APK 的网页（`js/huixin.js` 检测 `window.HXNative` 自动切换原生桥）
- `Bridge` JS 桥：`request()`（转发学校接口）、`getSnaps/pushSnap/clearSnaps`（快照）、`saveAuth`（凭据）、`pushTimetable`（小组件课表）
- `SyncTask` 后台同步：登录 -> 查空调/照明两表 -> 追加快照到应用私有目录 `files/snaps.json`
- `AlarmReceiver` / `BootReceiver` 每 12 小时触发 + 开机重挂闹钟
- 网页每次打开时把后台快照合并进趋势图（`Store.pullServerSnaps`）

**桌面小组件（2×3 今日课表）**：长按桌面空白处 -> 小部件 -> 工大盒子 -> 今日课表。

- 数据流：应用内课表/考试/自定义日程每次刷新后，网页侧离线计算「自今天起 21 天」的课表快照（含课程配色），经 `Bridge.pushTimetable` 落盘并即时刷新小组件；纯本地计算，不发网络请求
- 原生侧按当天日期现取现渲染：跨天自动翻到第二天的课（系统 30 分钟周期 + 跨天广播兜底，不依赖应用存活）；进行中课程高亮、已结束置灰；当日超 4 节折叠为「还有 N 节」
- 点按任意区域深链打开课程表页；明暗配色跟随系统夜间模式（`values` / `values-night`）

注意：
- 需在手机设置中允许该应用**后台运行/自启动**（部分国产系统省电策略会拦截闹钟）
- 首次使用需在 APP 内登录并绑定楼栋房间（绑定后凭据仅存于手机本地）；小组件需有课表缓存或自建日程后才有内容
- 卸载 APP 会清除全部本地数据

## 致谢

- 雨课堂功能模块参考并迁移自开源项目 [工小湖 (StalinDev54/gongxiaohu)](https://github.com/StalinDev54/gongxiaohu)（MIT License）。
