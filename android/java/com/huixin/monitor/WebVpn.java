package com.huixin.monitor;

import android.content.Context;
import android.util.Base64;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * webvpn（网瑞达 WRD）会话客户端：
 *  - cookie jar 落盘（webvpn_cookies.json，与 PC 端 server.py 的 .webvpn_cookies.json 同构）
 *  - 手动逐跳跟随 3xx（webvpn SSO 链必须逐跳携带新增 cookie，自动跟随会掉登录）
 *  - CAS 经改写路径登录（明文密码 + 强制验证码，TGC 落 webvpn 后端）
 * 协议来源：2026-09-30 真实抓包（tools/webvpn_login.py 探针同款）。
 */
public class WebVpn {

  static final String UPSTREAM = "https://webvpn.hfut.edu.cn";
  static final String CAS =
      "/http/77726476706e69737468656265737421f3f652d22f367d44300d8db9d6562d/cas";
  static final String UA = "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 "
      + "(KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36";
  static final Object LOCK = new Object();
  static final LinkedHashMap<String, String> COOKIES = new LinkedHashMap<>();
  static volatile String execution = null;
  static Context ctx = null;

  /** 已初始化时 volatile 快路径直接返回，绝不进 LOCK —— request/captcha/login
   * 会持 LOCK 做整个网络往返（connect 20s/read 45s），JS 桥线程若在此排队等锁，
   * WebView 的 JS 线程会同步冻结同等时长（实测进入课表页卡 10s 的根因） */
  static void init(Context c) {
    if (ctx != null) return;
    synchronized (LOCK) {
      if (ctx != null) return;
      ctx = c;
      load();
    }
  }

  static Map<String, String> cookiesSnapshot() {
    synchronized (LOCK) {
      return new LinkedHashMap<>(COOKIES);
    }
  }

  static void load() {
    try {
      JSONObject o = Io.readObj(ctx, "webvpn_cookies.json");
      if (o == null) return;
      COOKIES.clear();
      org.json.JSONArray arr = o.optJSONArray("cookies");
      if (arr != null) {
        for (int i = 0; i < arr.length(); i++) {
          JSONObject c = arr.optJSONObject(i);
          if (c != null) COOKIES.put(c.optString("name"), c.optString("value"));
        }
      }
      execution = o.has("execution") && !o.isNull("execution") ? o.optString("execution") : null;
    } catch (Exception ignored) {
    }
  }

  static void save() {
    if (ctx == null) return;
    try {
      org.json.JSONArray arr = new org.json.JSONArray();
      for (Map.Entry<String, String> e : COOKIES.entrySet()) {
        arr.put(new JSONObject().put("name", e.getKey()).put("value", e.getValue())
            .put("domain", "webvpn.hfut.edu.cn").put("path", "/"));
      }
      JSONObject o = new JSONObject().put("cookies", arr);
      if (execution != null) o.put("execution", execution);
      Io.write(Io.file(ctx, "webvpn_cookies.json"), o.toString());
    } catch (Exception ignored) {
    }
  }

  static class Res {
    int status;
    String url;
    String location;
    byte[] body = new byte[0];
  }

  /** 单跳请求；捕获 Set-Cookie 入 jar 并落盘 */
  static Res raw(String path, String method, byte[] data, String contentType) throws Exception {
    HttpURLConnection c = (HttpURLConnection) new URL(UPSTREAM + path).openConnection();
    c.setRequestMethod(method);
    c.setConnectTimeout(20000);
    c.setReadTimeout(45000);
    c.setInstanceFollowRedirects(false);
    c.setRequestProperty("User-Agent", UA);
    StringBuilder ck = new StringBuilder();
    for (Map.Entry<String, String> e : COOKIES.entrySet()) {
      if (ck.length() > 0) ck.append("; ");
      ck.append(e.getKey()).append('=').append(e.getValue());
    }
    if (ck.length() > 0) c.setRequestProperty("Cookie", ck.toString());
    if (data != null) {
      c.setDoOutput(true);
      c.setRequestProperty("Content-Type",
          contentType != null ? contentType : "application/x-www-form-urlencoded");
      OutputStream o = c.getOutputStream();
      o.write(data);
      o.close();
    }
    Res r = new Res();
    r.status = c.getResponseCode();
    r.location = c.getHeaderField("Location");
    r.url = path.startsWith("http") ? path : UPSTREAM + path;
    List<String> setCookies = null;
    for (Map.Entry<String, List<String>> h : c.getHeaderFields().entrySet()) {
      if (h.getKey() != null && "set-cookie".equalsIgnoreCase(h.getKey())) {
        setCookies = h.getValue();
        break;
      }
    }
    if (setCookies != null) {
      for (String line : setCookies) {
        int eq = line.indexOf('=');
        int semi = line.indexOf(';');
        if (eq > 0 && (semi < 0 || eq < semi)) {
          COOKIES.put(line.substring(0, eq).trim(),
              line.substring(eq + 1, semi < 0 ? line.length() : semi).trim());
        }
      }
    }
    InputStream in = r.status >= 400 ? c.getErrorStream() : c.getInputStream();
    ByteArrayOutputStream buf = new ByteArrayOutputStream();
    byte[] b = new byte[8192];
    int n;
    while (in != null && (n = in.read(b)) > 0) buf.write(b, 0, n);
    if (in != null) try { in.close(); } catch (Exception ignored) { }
    r.body = buf.toByteArray();
    save();
    return r;
  }

  static String abs(String loc) {
    if (loc == null || loc.isEmpty()) return null;
    if (loc.startsWith("http")) {
      if (loc.startsWith(UPSTREAM)) return loc.substring(UPSTREAM.length());
      return loc;   // 域外 Location 不应出现在白名单资源内，原样返回由后续报错
    }
    return loc.startsWith("/") ? loc : "/" + loc;
  }

  static boolean isRedirect(int s) {
    return s == 301 || s == 302 || s == 303 || s == 307;
  }

  static Res follow(String path, int maxHops) throws Exception {
    String cur = abs(path);
    Res r = null;
    for (int i = 0; i < maxHops; i++) {
      r = raw(cur, "GET", null, null);
      if (isRedirect(r.status) && r.location != null) {
        cur = abs(r.location);
        continue;
      }
      break;
    }
    return r;
  }

  /** 通用请求（与 PC 端 /webvpn_proxy 的 req 动作同构）：返回 {status,url,body|b64} */
  static JSONObject request(String path, String method, byte[] data, String contentType,
                            boolean binary, int maxHops) throws Exception {
    synchronized (LOCK) {
      Res r;
      if ("GET".equals(method)) {
        r = follow(path, maxHops);
      } else {
        r = raw(path, method, data, contentType);
        if (isRedirect(r.status) && r.location != null && maxHops > 0) {
          r = follow(r.location, maxHops);
        }
      }
      JSONObject out = new JSONObject();
      out.put("status", r.status);
      out.put("url", r.url == null ? path : r.url);
      if (binary) out.put("b64", Base64.encodeToString(r.body, Base64.NO_WRAP));
      else out.put("body", Http.decode(r.body));
      return out;
    }
  }

  /** 取 CAS 验证码（改写路径全链）：返回 {execution, captcha(b64)} */
  static JSONObject captcha() throws Exception {
    synchronized (LOCK) {
      Res r = raw("/login?cas_login=true", "GET", null, null);
      r = follow(isRedirect(r.status) && r.location != null ? r.location : "/login?cas_login=true", 4);
      String html = Http.decode(r.body);
      Matcher m = Pattern.compile("name=\"execution\"\\s+value=\"([^\"]*)\"").matcher(html);
      execution = m.find() ? m.group(1) : "e1s1";
      try {
        raw(CAS + "/checkInitParams", "GET", null, null);
      } catch (Exception ignored) {
      }
      Res cap = raw(CAS + "/vercode?time=" + System.currentTimeMillis(), "GET", null, null);
      JSONObject out = new JSONObject();
      out.put("execution", execution);
      out.put("captcha", Base64.encodeToString(cap.body, Base64.NO_WRAP));
      /* 端侧自动识别（离线 onnx）：有结果附带 ocr，网页端 ensureLogin 免弹窗直提；
       * 识别失败（空串）不附带，前端走手动弹窗。与 PC 端 server.py 的 ocr 字段同构 */
      try {
        String guess = CaptchaOcr.ocr(cap.body);
        android.util.Log.i("CaptchaOcr", "识别结果: " + guess);
        if (!guess.isEmpty()) out.put("ocr", guess.toLowerCase());
      } catch (Exception ignored) {
      }
      return out;
    }
  }

  /** CAS 登录（改写路径明文密码）+ ticket 链建立会话：返回 {ok} 或 {ok:false,error} */
  static JSONObject login(String user, String pwd, String exec, String capcha) throws Exception {
    synchronized (LOCK) {
      String e = exec != null && !exec.isEmpty() ? exec
          : (execution != null ? execution : "e1s1");
      String form = "username=" + urlEnc(user) + "&password=" + urlEnc(pwd)
          + "&execution=" + urlEnc(e) + "&_eventId=submit&capcha=" + urlEnc(capcha);
      Res r = raw(CAS + "/login", "POST", form.getBytes(StandardCharsets.UTF_8),
          "application/x-www-form-urlencoded");
      JSONObject out = new JSONObject();
      if (!isRedirect(r.status) || r.location == null || !r.location.contains("ticket=")) {
        String html = Http.decode(r.body);
        Matcher m = Pattern.compile("(冻结|锁定|用户名或密码错误|验证码错误|密码错误|认证失败)").matcher(html);
        out.put("ok", false);
        out.put("error", m.find() ? m.group() : "登录失败（用户名/密码/验证码）");
        return out;
      }
      follow(r.location, 8);
      Res chk = follow("/user/info", 4);
      boolean ok = chk.status == 200 && !chk.url.contains("/login");
      out.put("ok", ok);
      if (!ok) out.put("error", "登录后未建立会话，请重试");
      return out;
    }
  }

  static String urlEnc(String s) {
    try {
      return java.net.URLEncoder.encode(s == null ? "" : s, "UTF-8");
    } catch (Exception e) {
      return "";
    }
  }

  /** 供 WebView 内嵌官方门户：把原生 jar 同步进 WebView CookieManager */
  static void syncToWebView() {
    synchronized (LOCK) {
      android.webkit.CookieManager cm = android.webkit.CookieManager.getInstance();
      cm.setAcceptCookie(true);
      Iterator<Map.Entry<String, String>> it = COOKIES.entrySet().iterator();
      while (it.hasNext()) {
        Map.Entry<String, String> e = it.next();
        cm.setCookie(UPSTREAM + "/", e.getKey() + "=" + e.getValue() + "; Path=/");
      }
      cm.flush();
    }
  }
}
