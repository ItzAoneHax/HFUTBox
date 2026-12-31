// Exercise both forms through the real YKT request builder, with no external traffic.
const assert = require('node:assert/strict');

module.exports = async function checkYktAuth(p, onboarding) {
  const prefix = onboarding ? '#obYkt' : '#ykt';
  const tabs = onboarding ? '#obYktSeg' : '#yktAuthSeg';
  const nodes = onboarding ? '#obYktNodes' : '#yktAuthNodes';
  const done = onboarding ? '#obYktNext' : '#yktAccBtn';
  const phone = '13800138000', code = '012345', password = ' test+密码 ';
  const account = onboarding ? phone : 'student@example.org';
  await p.evaluate(() => {
    let attempts = 0;
    window.TencentCaptcha = function (appId, callback) {
      this.show = () => {
        attempts++;
        if (attempts % 2) return callback({ ret: 2 });
        callback({ ret: 0, ticket: 'ticket-' + attempts / 2, randstr: 'rand-' + attempts / 2 });
      };
    };
    window.authPosts = [];
    window.HXNative = {
      yktRequestAsync(payload, prefix) {
        const { url, body, headers, method } = JSON.parse(payload);
        const path = new URL(url).pathname;
        if (method === 'POST' && path.startsWith('/api/v3/user/')) {
          window.authPosts.push({ url, body, cookie: headers.Cookie });
        }
        const cookies = {
          '/api/v3/user/code/send': ['sms=sent; Path=/'],
          '/api/v3/user/code/verify': ['sms=verified; Path=/'],
          '/api/v3/user/login/app': ['sessionid=mock; Path=/']
        };
        const data = path === '/v/course_meta/user_info' ? { user_id: '10086', name: '张同学' } : {};
        window.__yktCB(prefix.split("'")[1], {
          status: 200, headers: { 'set-cookie': cookies[path] || [] }, body: JSON.stringify({ code: 0, data })
        });
      }
    };
  });

  async function cancelThenRetry(button, status) {
    const before = await p.evaluate(() => window.authPosts.length);
    await p.click(button);
    assert.equal(await p.isEnabled(button), true);
    assert.equal(await p.evaluate(() => window.authPosts.length), before);
    assert.doesNotMatch(await p.textContent(onboarding ? status : '#toast'), /取消/);
    await p.click(button);
  }

  const base = 'https://pro.yuketang.cn/api/v3/user/';
  await p.click(tabs + ' [data-value=sms]');
  await p.click(nodes + ' [data-srv=pro]');
  await p.fill(prefix + 'Phone', phone);
  await cancelThenRetry(prefix + 'SendSms', '#obYktSmsMsg');
  const [send] = await p.evaluate(() => window.authPosts);
  assert.equal(send.url, base + 'code/send');
  assert.deepEqual(send.body, { phoneNumber: phone, email: '', ticket: 'ticket-1', rand: 'rand-1' });
  await p.fill(prefix + 'Code', code);
  await p.click(onboarding ? '#obYktSmsGo' : '#yktSmsSubmit');
  await p.waitForSelector(done);
  const [, verify, sms] = await p.evaluate(() => window.authPosts);
  assert.equal(verify.url, base + 'code/verify');
  assert.equal(verify.cookie, 'sms=sent');
  assert.deepEqual(verify.body, { phoneNumber: phone, email: '', code });
  assert.equal(sms.url, base + 'login/app');
  assert.equal(sms.cookie, 'sms=verified');
  const device = sms.body.pushDeviceId;
  assert.ok(device);
  assert.deepEqual(sms.body, {
    type: 3, phoneNumber: phone, email: '', password: '', code, pushDeviceId: device, ticket: 'ticket-1', rand: 'rand-1'
  });
  assert.equal(await p.evaluate(() => YKT.getSession().server), 'pro');

  await p.click(onboarding ? '#obYktEdit' : '#yktAccBtn');
  if (!onboarding) await p.click('#yktAddAcc');
  await p.click(tabs + ' [data-value=pwd]');
  await p.fill(prefix + 'User', account);
  await p.fill(prefix + 'Pwd', password);
  await cancelThenRetry(onboarding ? '#obYktPwdGo' : '#yktPwdSubmit', '#obYktPwdMsg');
  await p.waitForSelector(onboarding ? done : '#yktPwdSubmit', { state: onboarding ? 'visible' : 'hidden' });
  const pwd = await p.evaluate(() => window.authPosts.at(-1));
  assert.equal(pwd.url, base + 'login/app');
  assert.deepEqual(pwd.body, {
    type: onboarding ? 1 : 2, phoneNumber: onboarding ? phone : '', email: onboarding ? '' : account,
    password, code: '', pushDeviceId: device, ticket: 'ticket-2', rand: 'rand-2'
  });
  assert.equal(await p.evaluate(() => YKT.getSession().phone_number), account);
  await p.evaluate(() => { delete window.HXNative; delete window.TencentCaptcha; delete window.authPosts; });
};
