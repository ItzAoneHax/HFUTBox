/* 首页、搜索和置顶共用同一份服务目录。保留旧 act 以兼容原有偏好。 */
window.Campus = (() => {
  const colors = ['#2F6FED','#12947F','#E0701E','#4F63B5','#D6456B','#1888BA'];
  const groups = [
    ['生活缴费', [
      ['elec','宿舍用电','zap',2,'电费 电表 抄表 空调 照明','overview','双表 · 走势'],
      ['washer','洗衣机','washer',5,'洗衣充值 干衣机 笑联','washer','扫码 · 充值'],
      ['bath','浴室热水','droplet',1,'洗澡 浴室充值 凯路 水控','bath','凯路水控'],
      ['bills','缴费记录','bill',3,'缴费 充值记录 流水','bills','学校流水']
    ]],
    ['校园卡', [
      ['paycode','付款码','qrcode',0,'支付码 消费 饭卡 饭码 食堂 支付 亮码','paycode','动态码'],
      ['authcode','认证码','identity',1,'身份码','authcode','门禁认证'],
      ['cardbag','卡包','card',3,'校园卡','cardbag','卡片管理'],
      ['billcard','消费账单','records',2,'校园卡账单 明细','cbills','收支明细'],
      ['lost','挂失解挂','lock',4,'挂失 解挂','cardlost','安全保护'],
      ['cardpwd','卡片密码','key',5,'重置密码','cardpwd','安全键盘'],
      ['bindcard','绑定卡片','recharge',0,'校园卡绑定','bindcard','官方页'],
      ['merc','商户服务','shop',1,'商户中心','merc','商户流水']
    ]],
    ['教学平台', [
      ['ykt','雨课堂','rain',0,'雨课堂 签到 课件 习题 回放 补交 测速 错题 题库 重温 我的课程 课程列表 课程回放 课堂回放 录播 归档','ykt','课堂 · 回放'],
      ['cx','学习通','cx',5,'超星 学习通 课件 资料 下载 作业 提醒 截止 ddl 考试 测验 通知 公告 章节','cx','课件 · 作业']
    ]],
    ['教务与校园', [
      ['agenda','日程','records',3,'今日安排 日历 计划'],
      ['grades','成绩单','trend',1,'查分 查成绩 考分 分数 绩点 学分 GPA','grades','绩点 · 排序'],
      ['exams','考试安排','doc',2,'考场','exams','考场倒计时'],
      ['lib','图书馆','book',0,'借阅 还书','lib','借阅检索'],
      ['xg','学工桌面','apps',3,'学工系统 节假日 离返校 公告 请假 宿舍 综测 奖学金 荣誉 困难生 勤工 贷款','xg','通知服务'],
      ['portal','信息门户','portal',5,'统一认证 webvpn','portal','统一认证'],
      ['weather','天气','cloud',0,'天气预报','weather','实时天气'],
      ['schedule','校方日程','calendar',4,'官方日程','schedule','校历活动'],
      ['xdtf','研究生电费','zap',2,'屯溪路研电费','xdtf','官方缴费']
    ]],
    ['校园工具', [
      ['tasks','待办清单','tick',1,'作业 任务 待办事项 清单 ddl'],
      ['focus','番茄专注','focus',1,'自习 专注 计时 番茄钟 学习进度','focus','专注 · 进度'],
      ['countdown','倒数日','flag',4,'倒计时 纪念日 四六级 考研 放假','countdown','重要节点'],
      ['gpa','绩点模拟','calc',3,'GPA 学分 均分 算分 成绩预测','gpa','4.3 试算'],
      ['oracle','灵感签','spark',2,'答案之书 吃什么 转盘 抽签 随机','oracle','解惑 · 吃啥'],
      ['nfc','NFC 诊断','nfc',5,'nfc 校园卡 门禁 刷卡 cpu m1 uid 协议','nfc','贴卡 · 协议']
    ]],
    ['', [
      ['scan','扫一扫','scan',0,'扫码 二维码'],
      ['search','搜索','search',0],
      ['messages','消息','message',4,'通知'],
      ['profile','个人信息','user',1],
      ['feedback','意见反馈','message',3],
      ['cardyue','校园卡余额','card',0,'总资产 账户余额'],
      ['timetable','课程表','calendar',0,'课表 上课 调课 换教室 停课 补课 课程安排'],
      ['appearance','外观','tune',3,'深色 浅色 模式 主题 颜色 配色 电影 光影 胶片 渐变 氛围 自定义 图标 字体 字号 间距 动画 动效 封面 东京 加州 花样年华 巴黎 沙丘 首尔 北欧 罗马 孤舟 银盐'],
      ['settings','设置','settings',5,'电价 预算 提醒 余额 快捷栏'],
      ['onboarding','新手引导','flag',0,'新用户 引导 向导 账号配置 初始化 绑号 登录'],
      ['me','我的','user',0,'账号 登录 绑定 宿舍 手机号'],
      ['records','用电记录','records',1,'电费流水 抄表 导出 CSV'],
      ['trend','用电趋势','trend',2,'统计'],
      ['recharge','电费充值','recharge',0,'交电费 缴电费 充电费 空调充值 照明充值 充空调 充照明 电费缴纳'],
      ['offlinecode','离线码','qrcode',3],
      ['codesort','付款码排序','apps',1],
      ['devices','设备管理','card',0,'登录设备'],
      ['logs','登录日志','doc',5],
      ['xgjj','节假日离返校','calendar',1,'离校 返校 假期登记 延期返校'],
      ['xgtz','学工公告','doc',0,'通知公告 信息公告 学工通知'],
      ['xgxx','学工消息','message',5,'消息通知 未读消息 学工'],
      ['xgqj','学生请假','clock',1,'请假 学风请假 销假 病假 事假'],
      ['xgzs','宿舍住宿','home',5,'住宿 调宿 退宿 床位 宿舍申办'],
      ['xgzc','综合测评','trend',3,'综测 测评公示 指标得分'],
      ['xgjxj','奖学金','star',2,'评奖 奖学金申请 职能部门奖项'],
      ['xgry','荣誉称号','flag',4,'个人荣誉 集体荣誉 评优'],
      ['xgkns','困难生认定','users',1,'资助 贫困认定 困难生公示'],
      ['xgqgzx','勤工助学','shop',0,'勤工 岗位 薪资 空余时间'],
      ['xgdk','助学贷款','card',3,'生源地 校园地 贷款意向 还款']
    ]]
  ].map(([title,rows]) => ({ title, items:rows.map(([act,name,icon,i,keywords='',route=act,sub='']) =>
    ({act,name,icon,color:colors[i],keywords,route,sub})) }));
  const catalog = groups.flatMap(g => g.items);
  const find = act => catalog.find(it => it.act === act);
  const normalize = q => q.normalize('NFKC').toLowerCase().replace(/\s/g,'');
  const match = q => catalog.filter(it => it.act !== 'search' &&
    normalize(it.name + it.keywords).includes(normalize(q)));
  return { groups, catalog, find, match };
})();
