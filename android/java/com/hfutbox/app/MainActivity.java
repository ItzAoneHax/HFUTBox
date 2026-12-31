package com.hfutbox.app;

import android.Manifest;
import android.app.Activity;
import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Bundle;
import android.net.Uri;
import android.provider.DocumentsContract;
import org.json.JSONObject;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

public class MainActivity extends Activity {

  /** 每 12 小时静默查一次电表：每天至少落两条快照，日用量按当日最后一条结算 */
  static final long SYNC_INTERVAL_MS = 12L * 60 * 60 * 1000;

  private Bridge bridge;
  private ScanChromeClient chrome;
  private WebView web;
  private android.widget.FrameLayout vpnOverlay = null;
  private WebView vpnWeb = null;
  private android.widget.ProgressBar vpnProgress = null;
  private android.widget.TextView vpnErrText = null;
  private float savedBrightness = android.view.WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE;
  private boolean boostBrightness = false;
  private boolean nfcActive = false;
  private String nfcCallback = null;

  @Override
  protected void onCreate(Bundle b) {
    super.onCreate(b);
    /* Edge-to-edge：窗口延伸到状态栏/导航栏后面（内容沉浸到系统栏之下），
     * 真实 inset 由 Bridge.statusBarCss/navBarCss 注入 CSS 变量 --safe-top/--safe-inset-b */
    android.view.Window w = getWindow();
    w.setStatusBarColor(android.graphics.Color.TRANSPARENT);
    w.setNavigationBarColor(android.graphics.Color.TRANSPARENT);
    // API 30+ 由 WindowInsets 处理沉浸布局，保留系统三键导航栏的独立绘制区域。
    if (android.os.Build.VERSION.SDK_INT >= 30) {
      w.setDecorFitsSystemWindows(false);
      w.getAttributes().layoutInDisplayCutoutMode =
          android.view.WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS;
    } else {
      w.addFlags(android.view.WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS);
      w.getDecorView().setSystemUiVisibility(
          android.view.View.SYSTEM_UI_FLAG_LAYOUT_STABLE
          | android.view.View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
          | android.view.View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
    }
    WebVpn.init(this);
    HceProbe.stop(this);   // 清理异常退出可能残留的 HCE AID 路由，嗅探只在本页会话内生效
    web = new WebView(this);
    WebSettings s = web.getSettings();
    s.setJavaScriptEnabled(true);
    s.setDomStorageEnabled(true);   // localStorage 持久化（登录态/历史记录都存在这里）
    s.setMediaPlaybackRequiresUserGesture(false);   // 扫一扫取景流自动播放
    bridge = new Bridge(this, web);
    web.addJavascriptInterface(bridge, "HXNative");
    web.setWebViewClient(new WebViewClient());
    chrome = new ScanChromeClient(this);   // 摄像头授权 + 相册选图
    web.setWebChromeClient(chrome);
    /* 小组件/通知/桌面快捷方式深链：带 tab extra 时以 hash 启动，网页启动段接管 */
    String tab = extractTab(getIntent());
    web.loadUrl("file:///android_asset/index.html"
        + (tab != null && !tab.isEmpty() ? "#" + tab : ""));
    setContentView(web);
    // 沉浸式窗口不会自动避开输入法。统一调整网页和门户覆盖层的可用高度。
    if (android.os.Build.VERSION.SDK_INT >= 30) {
      w.setSoftInputMode(android.view.WindowManager.LayoutParams.SOFT_INPUT_ADJUST_NOTHING);
      android.view.View content = findViewById(android.R.id.content);
      content.setOnApplyWindowInsetsListener((view, insets) -> {
        int bottom = insets.getInsets(android.view.WindowInsets.Type.ime()).bottom;
        if (view.getPaddingBottom() != bottom) view.setPadding(0, 0, 0, bottom);
        return insets;
      });
      content.requestApplyInsets();
    }
    scheduleSync(this);
  }

  @Override
  protected void onNewIntent(Intent intent) {
    super.onNewIntent(intent);
    setIntent(intent);
    String tab = extractTab(intent);
    if (tab != null && !tab.isEmpty() && web != null) {
      closeVpnOverlay();
      final String js = "window.HXOpenTab&&window.HXOpenTab(" + org.json.JSONObject.quote(tab) + ")";
      web.evaluateJavascript(js, null);
    }
  }

  private static String extractTab(Intent intent) {
    if (intent == null) return null;
    String tab = intent.getStringExtra(TimetableWidget.EXTRA_TAB);
    if (tab != null && !tab.isEmpty()) return tab;
    android.net.Uri data = intent.getData();
    if (data != null && "hfutbox".equals(data.getScheme())) {
      String seg = data.getLastPathSegment();
      if (seg != null && !seg.isEmpty()) return seg;
    }
    return null;
  }

  /** 付款码/认证码页自动拉高亮度，离开页面或切后台恢复系统原亮度 */
  void setBrightnessBoost(boolean enable) {
    android.view.Window w = getWindow();
    if (w == null) return;
    android.view.WindowManager.LayoutParams lp = w.getAttributes();
    if (enable) {
      if (!boostBrightness) savedBrightness = lp.screenBrightness;
      boostBrightness = true;
      lp.screenBrightness = 0.95f;
      w.setAttributes(lp);
    } else if (boostBrightness) {
      boostBrightness = false;
      lp.screenBrightness = savedBrightness;
      w.setAttributes(lp);
    }
  }

  /** 启动/停止 NFC 读卡诊断模式（仅在 NFC 诊断页激活，切后台自动释放） */
  boolean startNfcProbe(String jsCallback) {
    nfcActive = true;
    nfcCallback = jsCallback;
    return NfcProbe.start(this, res -> {
      final String out = res.toString();
      final String cb = nfcCallback;
      if (cb != null && web != null) {
        runOnUiThread(() -> web.evaluateJavascript(cb + out + ")", null));
      }
    });
  }

  void stopNfcProbe() {
    nfcActive = false;
    nfcCallback = null;
    NfcProbe.stop(this);
  }

  @Override
  protected void onPause() {
    super.onPause();
    if (nfcActive) NfcProbe.stop(this);
    if (bridge != null) bridge.onHostPause();
    if (boostBrightness) {
      android.view.WindowManager.LayoutParams lp = getWindow().getAttributes();
      lp.screenBrightness = savedBrightness;
      getWindow().setAttributes(lp);
    }
  }

  @Override
  protected void onResume() {
    super.onResume();
    if (nfcActive && nfcCallback != null) {
      startNfcProbe(nfcCallback);
      if (web != null) {
        final String st = NfcProbe.status(this).toString();
        web.evaluateJavascript("window.__nfcStatusCB&&window.__nfcStatusCB(" + st + ")", null);
      }
    }
    if (bridge != null) bridge.onHostResume();
    if (boostBrightness) {
      android.view.WindowManager.LayoutParams lp = getWindow().getAttributes();
      lp.screenBrightness = 0.95f;
      getWindow().setAttributes(lp);
    }
    AppUpdater.onHostResume(this);
  }

  @Override
  protected void onDestroy() {
    if (bridge != null) bridge.onHostDestroy();
    super.onDestroy();
  }

  @Override
  public void onBackPressed() {
    /* WebView 内的真实跳转（如就地打开的外链）先由 WebView 自己回退；
     * 页面层级交给 H5 决定：HXBack 关弹层/退回上一级子页时返回 true，
     * 已在根页面返回 false —— 此时才走默认 finish 退出应用 */
    if (vpnOverlay != null) {
      if (vpnWeb != null && vpnWeb.canGoBack()) vpnWeb.goBack();
      else closeVpnOverlay();
      return;
    }
    if (web.canGoBack()) { web.goBack(); return; }
    web.evaluateJavascript("window.HXBack ? !!HXBack() : false", v -> {
      if (!"true".equals(v)) finish();
    });
  }

  private boolean closeVpnOverlay() {
    if (vpnOverlay == null) return false;
    android.view.ViewGroup root = (android.view.ViewGroup) findViewById(android.R.id.content);
    root.removeView(vpnOverlay);
    vpnOverlay = null;
    vpnWeb = null;
    vpnProgress = null;
    vpnErrText = null;
    return true;
  }

  void vpnLoading(boolean show) {
    if (vpnProgress != null) {
      vpnProgress.setVisibility(show ? android.view.View.VISIBLE : android.view.View.GONE);
    }
  }

  void vpnShowError(boolean show) {
    if (vpnErrText != null) {
      vpnErrText.setVisibility(show ? android.view.View.VISIBLE : android.view.View.GONE);
    }
  }

  /** 由 Bridge.openWebVpnPage 调用（cookie 已同步进 CookieManager）。
   * 覆盖层带加载条与失败重试，返回键先在页内回退再关层 */
  public void openWebVpnOverlay(String url) {
    closeVpnOverlay();
    android.view.ViewGroup root = (android.view.ViewGroup) findViewById(android.R.id.content);
    android.widget.FrameLayout frame = new android.widget.FrameLayout(this);
    frame.setBackgroundColor(0xFFF2F2F7);

    WebView wv = new WebView(this);
    WebSettings s = wv.getSettings();
    s.setJavaScriptEnabled(true);
    s.setDomStorageEnabled(true);
    wv.setWebViewClient(new VpnWebViewClient(this));
    frame.addView(wv, new android.widget.FrameLayout.LayoutParams(
        android.view.ViewGroup.LayoutParams.MATCH_PARENT,
        android.view.ViewGroup.LayoutParams.MATCH_PARENT));

    android.widget.ProgressBar progress = new android.widget.ProgressBar(this, null,
        android.R.attr.progressBarStyleHorizontal);
    progress.setMax(100);
    progress.getProgressDrawable().setColorFilter(0xFF007AFF, android.graphics.PorterDuff.Mode.SRC_IN);
    android.widget.FrameLayout.LayoutParams plp = new android.widget.FrameLayout.LayoutParams(
        android.view.ViewGroup.LayoutParams.MATCH_PARENT,
        android.view.ViewGroup.LayoutParams.WRAP_CONTENT,
        android.view.Gravity.TOP);
    progress.setVisibility(android.view.View.GONE);
    frame.addView(progress, plp);

    android.widget.Button close = new android.widget.Button(this);
    close.setText("‹ 关闭");
    close.setAllCaps(false);
    close.setTextColor(0xFF007AFF);
    close.setTextSize(15);
    close.setPadding(24, 14, 24, 12);
    close.setBackground(null);
    close.setShadowLayer(6, 0, 0, 0xFFFFFFFF);
    android.widget.FrameLayout.LayoutParams lp = new android.widget.FrameLayout.LayoutParams(
        android.widget.FrameLayout.LayoutParams.WRAP_CONTENT,
        android.widget.FrameLayout.LayoutParams.WRAP_CONTENT,
        android.view.Gravity.TOP | android.view.Gravity.START);
    lp.topMargin = insetPx(this, true);   // edge-to-edge 后避开状态栏
    close.setOnClickListener(v -> closeVpnOverlay());
    frame.addView(close, lp);

    android.widget.TextView err = new android.widget.TextView(this);
    err.setText("页面打开失败\n（网络或服务异常）\n\n点此重试");
    err.setTextSize(14);
    err.setGravity(android.view.Gravity.CENTER);
    err.setLineSpacing(6, 1);
    err.setTextColor(0xFF8E8E93);
    err.setBackgroundColor(0xFFF2F2F7);
    err.setVisibility(android.view.View.GONE);
    err.setOnClickListener(v -> {
      err.setVisibility(android.view.View.GONE);
      vpnLoading(true);
      wv.reload();
    });
    frame.addView(err, new android.widget.FrameLayout.LayoutParams(
        android.view.ViewGroup.LayoutParams.MATCH_PARENT,
        android.view.ViewGroup.LayoutParams.MATCH_PARENT));

    root.addView(frame, new android.view.ViewGroup.LayoutParams(
        android.view.ViewGroup.LayoutParams.MATCH_PARENT,
        android.view.ViewGroup.LayoutParams.MATCH_PARENT));
    vpnOverlay = frame;
    vpnWeb = wv;
    vpnProgress = progress;
    vpnErrText = err;
    vpnLoading(true);
    wv.loadUrl(url);
  }

  @Override
  public void onRequestPermissionsResult(int code, String[] perms, int[] results) {
    boolean granted = results != null && results.length > 0
        && results[0] == PackageManager.PERMISSION_GRANTED;
    if (code == ScanChromeClient.REQ_CAMERA && bridge != null) {
      bridge.onCameraResult(granted);
    } else if (code == Bridge.REQ_NOTIFY && bridge != null) {
      bridge.onNotifyResult(granted);
    }
  }

  @Override
  protected void onActivityResult(int code, int result, Intent data) {
    super.onActivityResult(code, result, data);
    if (code == REQUEST_CSV) {
      String csv = pendingCsv;
      pendingCsv = null;
      if (result != RESULT_OK || data == null || data.getData() == null) return;
      if (csv == null) { csvStatus(false); return; }
      new Thread(() -> {
        try (java.io.OutputStream out = getContentResolver().openOutputStream(data.getData(), "wt")) {
          if (out == null) throw new java.io.IOException();
          out.write(csv.getBytes(java.nio.charset.StandardCharsets.UTF_8));
        } catch (Exception e) { csvStatus(false); return; }
        csvStatus(true);
      }).start();
      return;
    }
    if (code == REQUEST_BIN_FILE) {
      String b64 = pendingBinB64;
      pendingBinB64 = null;
      if (result != RESULT_OK || data == null || data.getData() == null) return;
      if (b64 == null) { binStatus(false); return; }
      new Thread(() -> {
        try (java.io.OutputStream out = getContentResolver().openOutputStream(data.getData(), "w")) {
          if (out == null) throw new java.io.IOException();
          out.write(android.util.Base64.decode(b64, android.util.Base64.DEFAULT));
        } catch (Exception e) { binStatus(false); return; }
        binStatus(true);
      }).start();
      return;
    }
    if (code == REQUEST_CX_DOWNLOAD || code == REQUEST_CX_DIRECTORY) {
      String payload = pendingCxDownload;
      String cb = pendingCxDownloadCb;
      pendingCxDownload = null;
      pendingCxDownloadCb = null;
      if (cb == null) return;
      if (result != RESULT_OK || data == null || data.getData() == null || payload == null) {
        emitCxDownload(cb, "{\"state\":\"cancelled\"}");
        return;
      }
      if (code == REQUEST_CX_DIRECTORY) {
        cxTree = data.getData();
        cxBatchId = java.util.UUID.randomUUID().toString();
        emitCxDownload(cb, "{\"state\":\"done\",\"batchId\":\"" + cxBatchId + "\"}");
      } else {
        saveCxFile(payload, cb, data.getData(), null);
      }
      return;
    }
    if (code == ScanChromeClient.REQ_FILE && chrome != null) {
      chrome.onFileResult(result, data);
    }
  }

  private static final int REQUEST_CSV = 7124;
  private static final int REQUEST_BIN_FILE = 7125;
  private static final int REQUEST_CX_DOWNLOAD = 7126;
  private static final int REQUEST_CX_DIRECTORY = 7127;
  private Uri cxTree;
  private String cxBatchId;
  private String pendingCsv;
  private String pendingBinB64;
  private String pendingCxDownload;
  private String pendingCxDownloadCb;

  private void emitCxDownload(final String cb, final String json) {
    if (web == null || cb == null) return;
    runOnUiThread(() -> web.evaluateJavascript(cb + json + ")", null));
  }

  private void saveCxFile(String payload, String cb, Uri file, Uri tree) {
    new Thread(() -> {
      try {
        JSONObject p = new JSONObject(payload);
        String name = p.optString("fileName", "download.bin");
        Uri target = file;
        if (tree != null) {
          Uri parent = DocumentsContract.buildDocumentUriUsingTree(tree, DocumentsContract.getTreeDocumentId(tree));
          target = DocumentsContract.createDocument(getContentResolver(), parent,
              p.optString("mime", "application/octet-stream"), name);
          if (target == null) throw new java.io.IOException();
        }
        final Uri saved = target;
        CxNet.downloadToUri(this, p.optString("url"), p.optString("cookie"), p.optString("referer"),
            saved, name, ev -> {
              if (tree != null && "error".equals(ev.optString("state"))) {
                try { DocumentsContract.deleteDocument(getContentResolver(), saved); } catch (Exception ignored) {}
              }
              emitCxDownload(cb, ev.toString());
            });
      } catch (Exception e) {
        emitCxDownload(cb, "{\"state\":\"error\",\"message\":\"无法创建课件文件\"}");
      }
    }).start();
  }

  void chooseCxDownloadFile(String payloadJson, String jsCallback) {
    if (pendingCxDownload != null) {
      emitCxDownload(jsCallback, "{\"state\":\"error\",\"message\":\"已有课件正在保存\"}");
      return;
    }
    try {
      JSONObject p = new JSONObject(payloadJson);
      String op = p.optString("op");
      if (p.has("batchId")) {
        if (cxTree == null || !p.optString("batchId").equals(cxBatchId)) {
          emitCxDownload(jsCallback, "{\"state\":\"error\",\"message\":\"请重新选择保存目录\"}");
        } else if ("end".equals(op)) {
          cxTree = null;
          cxBatchId = null;
          emitCxDownload(jsCallback, "{\"state\":\"done\"}");
        } else {
          saveCxFile(payloadJson, jsCallback, null, cxTree);
        }
        return;
      }
      String name = p.optString("fileName", "download.bin");
      String mime = p.optString("mime", "application/octet-stream");
      pendingCxDownload = payloadJson;
      pendingCxDownloadCb = jsCallback;
      if ("begin".equals(op)) {
        startActivityForResult(new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE)
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION),
            REQUEST_CX_DIRECTORY);
        return;
      }
      startActivityForResult(new Intent(Intent.ACTION_CREATE_DOCUMENT)
          .addCategory(Intent.CATEGORY_OPENABLE)
          .setType(mime != null && !mime.isEmpty() ? mime : "application/octet-stream")
          .putExtra(Intent.EXTRA_TITLE, name), REQUEST_CX_DOWNLOAD);
    } catch (Exception e) {
      pendingCxDownload = null;
      pendingCxDownloadCb = null;
      emitCxDownload(jsCallback, "{\"state\":\"error\",\"message\":\"无法打开系统保存对话框\"}");
    }
  }

  void chooseCsvFile(String csv, String name) {
    if (pendingCsv != null) return;
    pendingCsv = csv;
    try {
      startActivityForResult(new Intent(Intent.ACTION_CREATE_DOCUMENT)
          .addCategory(Intent.CATEGORY_OPENABLE).setType("text/csv")
          .putExtra(Intent.EXTRA_TITLE, name), REQUEST_CSV);
    } catch (Exception e) {
      pendingCsv = null;
      csvStatus(false);
    }
  }

  void chooseBinaryFile(String b64, String name, String mime) {
    if (pendingBinB64 != null) return;
    pendingBinB64 = b64;
    try {
      startActivityForResult(new Intent(Intent.ACTION_CREATE_DOCUMENT)
          .addCategory(Intent.CATEGORY_OPENABLE).setType(mime != null && !mime.isEmpty() ? mime : "application/pdf")
          .putExtra(Intent.EXTRA_TITLE, name), REQUEST_BIN_FILE);
    } catch (Exception e) {
      pendingBinB64 = null;
      binStatus(false);
    }
  }

  private void csvStatus(boolean ok) {
    runOnUiThread(() -> android.widget.Toast.makeText(this,
        ok ? "已导出 CSV" : "导出失败，请重试", android.widget.Toast.LENGTH_SHORT).show());
  }

  private void binStatus(boolean ok) {
    runOnUiThread(() -> android.widget.Toast.makeText(this,
        ok ? "已保存文件" : "保存失败，请重试", android.widget.Toast.LENGTH_SHORT).show());
  }

  static void scheduleSync(Context ctx) {
    AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
    am.setInexactRepeating(AlarmManager.RTC_WAKEUP,
        System.currentTimeMillis() + 90 * 1000L,   // 启动 90 秒后先查一次
        SYNC_INTERVAL_MS, syncIntent(ctx));
  }

  static PendingIntent syncIntent(Context ctx) {
    Intent i = new Intent(ctx, AlarmReceiver.class);
    i.setAction("com.hfutbox.app.SYNC");
    return PendingIntent.getBroadcast(ctx, 1, i,
        PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
  }

  /** 系统栏真实高度（px）。须在布局完成后调用（Bridge 的 JS 接口运行时已满足） */
  static int insetPx(Activity a, boolean top) {
    if (android.os.Build.VERSION.SDK_INT >= 30) {
      android.view.WindowInsets root = a.getWindow().getDecorView().getRootWindowInsets();
      if (root == null) return 0;
      android.graphics.Insets ins = root.getInsets(android.view.WindowInsets.Type.systemBars());
      return top ? ins.top : ins.bottom;
    }
    try {
      int id = a.getResources().getIdentifier(
          top ? "status_bar_height" : "navigation_bar_height", "dimen", "android");
      return id > 0 ? a.getResources().getDimensionPixelSize(id) : 0;
    } catch (Exception e) { return 0; }
  }

  /** 原生 px -> CSS px（WebView 的 CSS 像素按 density 换算） */
  static int toCssPx(Activity a, int px) {
    return Math.round(px / a.getResources().getDisplayMetrics().density);
  }
}

/** webvpn 覆盖层的 WebView 事件（named class，避免匿名内部类触发 d8 脱糖问题） */
class VpnWebViewClient extends WebViewClient {
  private final MainActivity act;

  VpnWebViewClient(MainActivity a) { act = a; }

  @Override
  public void onPageStarted(WebView v, String url, android.graphics.Bitmap favicon) {
    act.vpnLoading(true);
    act.vpnShowError(false);
  }

  @Override
  public void onPageFinished(WebView v, String url) {
    act.vpnLoading(false);
  }

  @SuppressWarnings("deprecation")
  @Override
  public void onReceivedError(WebView v, int errorCode, String description, String failingUrl) {
    act.vpnLoading(false);
    act.vpnShowError(true);
  }
}
