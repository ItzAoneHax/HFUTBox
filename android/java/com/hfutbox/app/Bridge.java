package com.hfutbox.app;

import android.app.Activity;
import android.content.Context;
import android.os.Handler;
import android.os.Looper;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * JS 桥：网页在 APK 内通过 window.HXNative 调用原生能力。
 * 替代两件事：
 *  1. fetch('/hx_proxy') —— 原生 HTTP 没有 CORS 限制
 *  2. server.py 的快照接口 —— 快照直接落在应用私有目录
 * 注意：同步返回的桥方法会阻塞 WebView 的 JS 线程——网络必须走 requestAsync
 * （后台线程执行 HTTP，完成后在主线程 evaluateJavascript 回调），否则页面
 * 一发起同步链就整体冻结数秒。
 */
public class Bridge {

  private final Context ctx;
  private final WebView web;
  private final Handler main = new Handler(Looper.getMainLooper());
  private final ExecutorService pool = Executors.newCachedThreadPool();

  Bridge(Context ctx, WebView web) { this.ctx = ctx; this.web = web; }

  /** 异步请求：HTTP 在后台线程执行，完成后在页面执行 jsCallback + <json> + ")" */
  @JavascriptInterface
  public void requestAsync(final String payload, final String jsCallback) {
    pool.execute(() -> {
      String out = doRequest(payload);
      main.post(() -> web.evaluateJavascript(jsCallback + out + ")", null));
    });
  }

  /** 与 /hx_proxy 同构：{path, method, body, headers} -> {status, body}（仅内部/兜底用） */
  @JavascriptInterface
  public String request(String payload) {
    return doRequest(payload);
  }

  /* ---- webvpn 信息门户：异步请求（captcha/login/req 三动作，协议见 js/webvpn.js）----
   * req: {path, method, form|body, binary, maxHops} -> {status, url, body|b64} */
  @JavascriptInterface
  public void wvRequestAsync(final String payload, final String jsCallback) {
    /* 方法体只入队：init（可能抢 WebVpn.LOCK）必须在后台任务里做，
     * 否则会话重建等长网络操作持锁期间，JS 线程同步等桥方法返回即冻结 */
    pool.execute(() -> {
      WebVpn.init(ctx);
      String out;
      try {
        JSONObject p = new JSONObject(payload);
        String action = p.optString("action", "req");
        JSONObject o;
        if ("captcha".equals(action)) {
          o = WebVpn.captcha();
        } else if ("login".equals(action)) {
          o = WebVpn.login(p.optString("username"), p.optString("password"),
              p.isNull("execution") ? null : p.optString("execution"),
              p.optString("capcha"));
        } else {
          String path = p.optString("path");
          String method = p.optString("method", "GET").toUpperCase(Locale.ROOT);
          String body = null;
          String ct = null;
          JSONObject hs = p.optJSONObject("headers");
          if (hs != null && hs.has("Content-Type")) ct = hs.optString("Content-Type");
          if (p.opt("body") instanceof String) {
            body = p.optString("body");
            if (ct == null) ct = "application/json";
          } else if (p.optJSONObject("body") != null) {
            body = p.optJSONObject("body").toString();
            if (ct == null) ct = "application/json";
          }
          JSONObject form = p.optJSONObject("form");
          if (form != null) {
            StringBuilder sb = new StringBuilder();
            for (Iterator<String> it = form.keys(); it.hasNext(); ) {
              String k = it.next();
              if (sb.length() > 0) sb.append('&');
              sb.append(java.net.URLEncoder.encode(k, "UTF-8"))
                  .append('=')
                  .append(java.net.URLEncoder.encode(form.optString(k), "UTF-8"));
            }
            body = sb.toString();
            ct = "application/x-www-form-urlencoded";
          }
          byte[] data = body == null ? null : body.getBytes(StandardCharsets.UTF_8);
          JSONObject mp = p.optJSONObject("multipart");
          if (mp != null) {
            String boundary = "----HFUTBoxBoundary" + System.currentTimeMillis();
            java.io.ByteArrayOutputStream baos = new java.io.ByteArrayOutputStream();
            JSONObject fields = mp.optJSONObject("fields");
            if (fields != null) {
              for (Iterator<String> it = fields.keys(); it.hasNext(); ) {
                String k = it.next();
                String part = "--" + boundary + "\r\n"
                    + "Content-Disposition: form-data; name=\"" + k + "\"\r\n\r\n"
                    + fields.optString(k, "") + "\r\n";
                baos.write(part.getBytes(StandardCharsets.UTF_8));
              }
            }
            String fileField = mp.optString("fileField", "files[]");
            String fileName = mp.optString("fileName", "upload.bin")
                .replace("\"", "_").replace("\r", "").replace("\n", "");
            String mimeType = mp.optString("mimeType", "application/octet-stream")
                .replace("\r", "").replace("\n", "");
            byte[] fileBytes = android.util.Base64.decode(mp.optString("fileB64", ""), android.util.Base64.DEFAULT);
            String fileHead = "--" + boundary + "\r\n"
                + "Content-Disposition: form-data; name=\"" + fileField + "\"; filename=\"" + fileName + "\"\r\n"
                + "Content-Type: " + mimeType + "\r\n\r\n";
            baos.write(fileHead.getBytes(StandardCharsets.UTF_8));
            baos.write(fileBytes);
            baos.write(("\r\n--" + boundary + "--\r\n").getBytes(StandardCharsets.UTF_8));
            data = baos.toByteArray();
            ct = "multipart/form-data; boundary=" + boundary;
          }
          o = WebVpn.request(path, method, data, ct,
              p.optBoolean("binary"), p.optInt("maxHops", 10));
        }
        out = o.toString();
      } catch (Exception e) {
        try {
          out = new JSONObject().put("status", 0).put("error", String.valueOf(e)).toString();
        } catch (JSONException je) {
          out = "{\"status\":0,\"error\":\"wv bridge error\"}";
        }
      }
      final String fout = out;
      main.post(() -> web.evaluateJavascript(jsCallback + fout + ")", null));
    });
  }

  /** webvpn 会话内打开官方门户页（同步 cookie 进 WebView 后弹原生覆盖层） */
  @JavascriptInterface
  public void openWebVpnPage(final String url) {
    /* cookie 同步持 WebVpn.LOCK（可能撞上正在进行的网络请求），同样放后台 */
    pool.execute(() -> {
      WebVpn.init(ctx);
      WebVpn.syncToWebView();
      main.post(() -> {
        if (ctx instanceof MainActivity) ((MainActivity) ctx).openWebVpnOverlay(url);
      });
    });
  }

  private String doRequest(String payload) {
    try {
      JSONObject p = new JSONObject(payload);
      String path = p.optString("path");
      String method = p.optString("method", "GET").toUpperCase(Locale.ROOT);
      JSONObject body = p.optJSONObject("body");
      JSONObject hs = p.optJSONObject("headers");
      Map<String, String> headers = new LinkedHashMap<>();
      if (hs != null) {
        for (Iterator<String> it = hs.keys(); it.hasNext(); ) {
          String k = it.next();
          headers.put(k, hs.optString(k));
        }
      }
      Http.Result r;
      if ("GET".equals(method)) {
        r = Http.get(path, headers);
      } else if (body == null && p.opt("body") instanceof String) {
        // 字符串 body（JSON 等）原样发送，Content-Type 以页面给的为准
        r = Http.postRaw(path, (String) p.opt("body"), headers);
      } else {
        Map<String, String> form = new LinkedHashMap<>();
        if (body != null) {
          for (Iterator<String> it = body.keys(); it.hasNext(); ) {
            String k = it.next();
            form.put(k, body.optString(k));
          }
        }
        r = Http.postForm(path, form, headers);
      }
      JSONObject out = new JSONObject()
          .put("status", r.status)
          .put("body", r.body);
      if (r.accessToken != null) out.put("accessToken", r.accessToken);
      if (r.refreshToken != null) out.put("refreshToken", r.refreshToken);
      return out.toString();
    } catch (Exception e) {
      try {
        return new JSONObject().put("status", 0).put("error", String.valueOf(e)).toString();
      } catch (JSONException je) {
        return "{\"status\":0,\"error\":\"bridge error\"}";
      }
    }
  }

  @JavascriptInterface
  public String getSnaps() {
    JSONArray a = Io.readArr(ctx, "snaps.json");
    return a == null ? "[]" : a.toString();
  }

  @JavascriptInterface
  public void pushSnap(String json) {
    try {
      SyncTask.appendSnap(ctx, new JSONObject(json));
    } catch (Exception ignored) {
    }
  }

  @JavascriptInterface
  public void clearSnaps() {
    try {
      Io.write(Io.file(ctx, "snaps.json"), "[]");
    } catch (Exception ignored) {
    }
  }

  @JavascriptInterface
  public void exportCsv(String csv, String fileName) {
    main.post(() -> ((MainActivity)ctx).chooseCsvFile(csv, fileName));
  }

  @JavascriptInterface
  public void exportFile(String b64, String fileName, String mime) {
    main.post(() -> ((MainActivity)ctx).chooseBinaryFile(b64, fileName, mime));
  }

  /* ---- 雨课堂直连网络桥：HTTP(S) 与原生 RFC 6455 WebSocket ---- */
  @JavascriptInterface
  public void yktRequestAsync(final String payload, final String jsCallback) {
    pool.execute(() -> {
      String out = YktNet.request(payload);
      main.post(() -> web.evaluateJavascript(jsCallback + out + ")", null));
    });
  }

  @JavascriptInterface
  public void yktWsOpen(final String id, final String server, final String cookie) {
    YktNet.wsOpen(id, server, cookie, (type, data) -> {
      try {
        final String js = "window.__yktWsCB&&window.__yktWsCB("
            + JSONObject.quote(id) + "," + JSONObject.quote(type) + ","
            + JSONObject.quote(data == null ? "" : data) + ")";
        main.post(() -> web.evaluateJavascript(js, null));
      } catch (Exception ignored) {}
    });
  }

  @JavascriptInterface
  public void yktWsSend(final String id, final String text) {
    pool.execute(() -> YktNet.wsSend(id, text));
  }

  @JavascriptInterface
  public void yktWsClose(final String id) {
    pool.execute(() -> YktNet.wsClose(id));
  }

  /* ---- 超星学习通直连网络桥与流式下载 ---- */
  @JavascriptInterface
  public void cxRequestAsync(final String payload, final String jsCallback) {
    pool.execute(() -> {
      String out = CxNet.request(payload);
      main.post(() -> web.evaluateJavascript(jsCallback + out + ")", null));
    });
  }

  @JavascriptInterface
  public void cxDownloadFile(final String payload, final String jsCallback) {
    if (!(ctx instanceof MainActivity)) {
      main.post(() -> web.evaluateJavascript(jsCallback + "{\"state\":\"error\",\"message\":\"native unavailable\"})", null));
      return;
    }
    main.post(() -> ((MainActivity) ctx).chooseCxDownloadFile(payload, jsCallback));
  }

  @JavascriptInterface
  public void syncDeadlineReminders(final String jsonArrayStr) {
    pool.execute(() -> Notifier.syncDeadlineReminders(ctx, jsonArrayStr));
  }

  @JavascriptInterface
  public void clearPortal() {
    pool.execute(() -> {
      synchronized (WebVpn.LOCK) {
        WebVpn.COOKIES.clear();
        WebVpn.execution = null;
        WebVpn.save();
      }
      main.post(() -> android.webkit.CookieManager.getInstance().removeAllCookies(null));
    });
  }

  @JavascriptInterface
  public void clearAuth() {
    synchronized (SyncTask.class) {
      try {
        Io.write(Io.file(ctx, "auth.json"), "{}");
      } catch (Exception e) {
        throw new IllegalStateException("无法清除同步账号", e);
      }
    }
  }

  /** 每次同步成功后由网页推送 {studentId, password, campus, hf{...}, xc{...}, lowThreshold, acPrice, lightPrice} */
  @JavascriptInterface
  public void saveAuth(String json) {
    synchronized (SyncTask.class) {
      try {
        JSONObject a = new JSONObject(json);
        if (a.optString("studentId").isEmpty() || a.optString("password").isEmpty()) return;
        Io.write(Io.file(ctx, "auth.json"), a.toString());
      } catch (Exception ignored) {
      }
    }
  }

  /** 仅同步阈值/电价等提醒参数，不改动已有登录凭据 */
  @JavascriptInterface
  public void updateSyncConfig(String json) {
    synchronized (SyncTask.class) {
      try {
        JSONObject cur = Io.readObj(ctx, "auth.json");
        if (cur == null || cur.optString("studentId").isEmpty()) return;
        JSONObject patch = new JSONObject(json);
        for (Iterator<String> it = patch.keys(); it.hasNext(); ) {
          String k = it.next();
          if ("lowThreshold".equals(k) || "acPrice".equals(k) || "lightPrice".equals(k)) {
            cur.put(k, patch.opt(k));
          }
        }
        Io.write(Io.file(ctx, "auth.json"), cur.toString());
      } catch (Exception ignored) {
      }
    }
  }

  /* ---- 付款码/认证码页自动拉高亮度 ---- */
  @JavascriptInterface
  public void setScreenBrightness(final boolean high) {
    if (!(ctx instanceof MainActivity)) return;
    main.post(() -> ((MainActivity) ctx).setBrightnessBoost(high));
  }

  /* ---- 系统通知权限与洗衣倒计时闹钟 ---- */
  static final int REQ_NOTIFY = 9003;
  private String notifyCallback;

  @JavascriptInterface
  public boolean hasNotificationPermission() {
    return Notifier.canNotify(ctx);
  }

  @JavascriptInterface
  public synchronized void ensureNotification(final String jsCallback) {
    if (android.os.Build.VERSION.SDK_INT < 33 || Notifier.canNotify(ctx)) {
      final boolean ok = Notifier.canNotify(ctx);
      main.post(() -> web.evaluateJavascript(jsCallback + "(" + ok + ")", null));
      return;
    }
    notifyCallback = jsCallback;
    if (ctx instanceof Activity) {
      ((Activity) ctx).requestPermissions(new String[]{"android.permission.POST_NOTIFICATIONS"}, REQ_NOTIFY);
    } else {
      main.post(() -> web.evaluateJavascript(jsCallback + "(false)", null));
    }
  }

  synchronized void onNotifyResult(boolean granted) {
    if (notifyCallback == null) return;
    final String cb = notifyCallback;
    notifyCallback = null;
    final boolean ok = granted && Notifier.canNotify(ctx);
    main.post(() -> web.evaluateJavascript(cb + "(" + ok + ")", null));
  }

  @JavascriptInterface
  public void scheduleWasherAlarm(final long endAtMs, final String label, final String modeName, final String deviceNo) {
    pool.execute(() -> Notifier.scheduleWasherAlarm(ctx, endAtMs, label, modeName, deviceNo));
  }

  @JavascriptInterface
  public void cancelWasherAlarm() {
    pool.execute(() -> Notifier.cancelWasherAlarm(ctx));
  }

  /* ---- NFC 贴卡协议诊断（只读） ---- */
  @JavascriptInterface
  public String nfcStatus() {
    return NfcProbe.status(ctx).toString();
  }

  @JavascriptInterface
  public void nfcStart(final String jsCallback) {
    if (!(ctx instanceof MainActivity)) return;
    main.post(() -> ((MainActivity) ctx).startNfcProbe(jsCallback));
  }

  @JavascriptInterface
  public void nfcStop() {
    if (!(ctx instanceof MainActivity)) return;
    main.post(() -> ((MainActivity) ctx).stopNfcProbe());
  }

  @JavascriptInterface
  public void openNfcSettings() {
    if (!(ctx instanceof Activity)) return;
    main.post(() -> NfcProbe.openSettings((Activity) ctx));
  }

  /* ---- HCE 食堂 POS 嗅探探针（仅嗅探期间启用 HostApduService） ---- */
  private volatile boolean hceActive = false;
  private volatile String hceCallback = null;

  private void deliverHceApdu(JSONObject entry) {
    final String cb = hceCallback;
    if (cb == null) return;
    try {
      final String js = cb + entry.toString() + ")";
      main.post(() -> web.evaluateJavascript(js, null));
    } catch (Exception ignored) {}
  }

  @JavascriptInterface
  public String hceStatus() {
    return HceProbe.status(ctx).toString();
  }

  @JavascriptInterface
  public boolean hceStart(final String jsCallback) {
    if (!HceProbe.start(ctx)) return false;
    hceCallback = jsCallback;
    hceActive = true;
    HceProbe.setListener(this::deliverHceApdu);
    return true;
  }

  @JavascriptInterface
  public void hceStop() {
    hceActive = false;
    hceCallback = null;
    HceProbe.setListener(null);
    HceProbe.stop(ctx);
  }

  @JavascriptInterface
  public String hceGetLog() {
    return HceProbe.readLog(ctx).toString();
  }

  @JavascriptInterface
  public void hceClearLog() {
    HceProbe.clearLog(ctx);
  }

  /** 应用退后台时暂挂 HCE 组件，回前台恢复；离开 NFC 页由页面调 hceStop 彻底释放 */
  void onHostPause() {
    if (hceActive) HceProbe.setComponent(ctx, false);
  }

  void onHostResume() {
    if (hceActive && hceCallback != null) HceProbe.setComponent(ctx, true);
    try {
      final String st = HceProbe.status(ctx).toString();
      main.post(() -> web.evaluateJavascript("window.__hceStatusCB&&window.__hceStatusCB(" + st + ")", null));
    } catch (Exception ignored) {}
  }

  void onHostDestroy() {
    if (hceActive) hceStop();
  }

  /* ---- 桌面小组件：网页把「自今天起 21 天」的课表快照（含考试/自定义日程
   * 叠加与课程配色）推送落盘，随后立即刷新全部小组件实例 ---- */
  @JavascriptInterface
  public void pushTimetable(String json) {
    try {
      Io.write(Io.file(ctx, TimetableWidget.FILE), new JSONObject(json).toString());
      TimetableWidget.updateAll(ctx);
    } catch (Exception ignored) {
    }
  }

  @JavascriptInterface
  public String version() {
    return "1.0";
  }

  /* ---- GitHub Releases 应用内自动更新 ---- */
  @JavascriptInterface
  public void checkUpdate(final String currentVersion, final String jsCallback) {
    pool.execute(() -> {
      String out = AppUpdater.checkUpdate(ctx, currentVersion);
      main.post(() -> web.evaluateJavascript(jsCallback + out + ")", null));
    });
  }

  @JavascriptInterface
  public void downloadUpdate(final String payloadJson, final String jsCallback) {
    pool.execute(() -> AppUpdater.downloadAndInstall(ctx, payloadJson, ev -> {
      final String out = ev.toString();
      main.post(() -> web.evaluateJavascript(jsCallback + out + ")", null));
    }));
  }

  @JavascriptInterface
  public void cancelUpdate() {
    AppUpdater.cancelDownload();
  }

  @JavascriptInterface
  public void installPendingUpdate() {
    main.post(() -> AppUpdater.installPending(ctx));
  }

  @JavascriptInterface
  public void openUrl(final String url) {
    main.post(() -> AppUpdater.openExternalUrl(ctx, url));
  }

  /* ---- Edge-to-edge：系统栏 inset 查询与状态栏图标风格 ----
   * 网页启动/切主题时调用，把真实状态栏/导航栏高度注入 --safe-top/--safe-inset-b，
   * 并按主题切换状态栏图标明暗（浅色主题要深色图标，深色主题要浅色图标） */

  @JavascriptInterface
  public int statusBarCss() {
    return (ctx instanceof Activity)
        ? MainActivity.toCssPx((Activity) ctx, MainActivity.insetPx((Activity) ctx, true)) : 0;
  }

  @JavascriptInterface
  public int navBarCss() {
    return (ctx instanceof Activity)
        ? MainActivity.toCssPx((Activity) ctx, MainActivity.insetPx((Activity) ctx, false)) : 0;
  }

  // WebView 的 prefers-color-scheme 取决于宿主主题，固定 Light 的 Activity 需读取系统配置。
  @JavascriptInterface
  public boolean systemNight() {
    return (ctx.getResources().getConfiguration().uiMode &
        android.content.res.Configuration.UI_MODE_NIGHT_MASK) == android.content.res.Configuration.UI_MODE_NIGHT_YES;
  }

  @JavascriptInterface
  public void setStatusBarIcons(final boolean dark) {
    if (!(ctx instanceof Activity)) return;
    final Activity a = (Activity) ctx;
    main.post(() -> {
      android.view.Window w = a.getWindow();
      if (android.os.Build.VERSION.SDK_INT >= 30) {
        // 部分系统的三键图标只跟随系统夜间模式。手势导航区仍透明，状态栏始终跟随应用。
        android.view.WindowInsets insets = w.getDecorView().getRootWindowInsets();
        android.graphics.Insets taps = insets == null ? android.graphics.Insets.NONE :
            insets.getInsets(android.view.WindowInsets.Type.tappableElement());
        boolean buttons = taps.bottom > 0 || taps.left > 0 || taps.right > 0;
        boolean systemNight = systemNight();
        w.setNavigationBarColor(buttons ? (systemNight ? 0xff1b2431 : 0xfff2f6fc) : android.graphics.Color.TRANSPARENT);
        int status = android.view.WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS;
        int nav = android.view.WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
        int flags = (dark ? status : 0) | ((buttons ? !systemNight : dark) ? nav : 0);
        android.view.WindowInsetsController controller = w.getInsetsController();
        if (controller != null) controller.setSystemBarsAppearance(flags, status | nav);
      } else {
        android.view.View d = w.getDecorView();
        int f = d.getSystemUiVisibility();
        int mask = android.view.View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
        if (android.os.Build.VERSION.SDK_INT >= 26) mask |= android.view.View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
        else w.setNavigationBarColor(android.graphics.Color.BLACK);
        f = dark ? (f | mask) : (f & ~mask);
        d.setSystemUiVisibility(f);
      }
    });
  }

  /* ---- 扫一扫：确保相机运行时权限（Android 6.0+ 需动态申请） ----
   * 已授权时立即回调 true；未授权时拉起系统弹窗，授权结果经 onCameraResult 回调。
   * jsCallback 形如 "window.__camPerm"，回调为 jsCallback + (true/false) */
  private String camCallback;

  @JavascriptInterface
  public synchronized void ensureCamera(final String jsCallback) {
    if (ctx.checkSelfPermission("android.permission.CAMERA")
        == android.content.pm.PackageManager.PERMISSION_GRANTED) {
      main.post(() -> web.evaluateJavascript(jsCallback + "(true)", null));
      return;
    }
    camCallback = jsCallback;
    if (ctx instanceof Activity) {
      ((Activity) ctx).requestPermissions(new String[]{"android.permission.CAMERA"}, 9001);
    } else {
      main.post(() -> web.evaluateJavascript(jsCallback + "(false)", null));
    }
  }

  /** MainActivity.onRequestPermissionsResult 转发授权结果 */
  synchronized void onCameraResult(boolean granted) {
    if (camCallback == null) return;
    final String cb = camCallback;
    camCallback = null;
    main.post(() -> web.evaluateJavascript(cb + "(" + granted + ")", null));
  }
}
