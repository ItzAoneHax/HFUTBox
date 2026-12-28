package com.hfutbox.app;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Locale;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * GitHub Releases 应用内自动更新（纯框架 API，无第三方依赖）。
 * 负责检查最新版本、安全下载 APK（仅限 HTTPS GitHub 域名）、校验大小与 SHA-256、拉起系统安装器。
 */
public class AppUpdater {

  static final String REPO = "ItzAoneHax/HFUTBox";
  static final String RELEASE_API = "https://api.github.com/repos/" + REPO + "/releases/latest";
  static final String RELEASES_PAGE = "https://github.com/" + REPO + "/releases";

  private static final int MAX_REDIRECTS = 6;
  private static final AtomicBoolean CANCELLED = new AtomicBoolean(false);
  private static final AtomicBoolean DOWNLOADING = new AtomicBoolean(false);
  private static volatile File pendingApk = null;
  private static volatile boolean awaitingPermission = false;

  interface ProgressListener {
    void onEvent(JSONObject ev);
  }

  static boolean isAllowedHttpsUrl(String raw) {
    try {
      URL u = new URL(raw);
      if (!"https".equalsIgnoreCase(u.getProtocol())) return false;
      String h = u.getHost().toLowerCase(Locale.ROOT);
      return h.equals("github.com")
          || h.equals("api.github.com")
          || h.endsWith(".githubusercontent.com");
    } catch (Exception e) {
      return false;
    }
  }

  private static HttpURLConnection openFollowingRedirects(String urlStr, String accept,
                                                          String userAgent, int readTimeout)
      throws IOException {
    String current = urlStr;
    for (int hop = 0; hop <= MAX_REDIRECTS; hop++) {
      if (!isAllowedHttpsUrl(current)) {
        throw new IOException("不受信任的更新地址");
      }
      HttpURLConnection c = (HttpURLConnection) new URL(current).openConnection();
      c.setInstanceFollowRedirects(false);
      c.setConnectTimeout(15000);
      c.setReadTimeout(readTimeout);
      c.setRequestProperty("User-Agent", userAgent);
      if (accept != null) c.setRequestProperty("Accept", accept);
      int code = c.getResponseCode();
      if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308) {
        String loc = c.getHeaderField("Location");
        c.disconnect();
        if (loc == null || loc.isEmpty()) throw new IOException("重定向地址为空");
        current = new URL(new URL(current), loc).toString();
        continue;
      }
      return c;
    }
    throw new IOException("重定向次数过多");
  }

  static String normalizeVersion(String v) {
    if (v == null) return "";
    String s = v.trim();
    if (s.startsWith("v") || s.startsWith("V")) s = s.substring(1);
    return s;
  }

  /** 比较语义化版本号：a > b 返回 1，a < b 返回 -1，相等返回 0 */
  static int compareVersions(String a, String b) {
    String na = normalizeVersion(a);
    String nb = normalizeVersion(b);
    String[] pa = na.split("[+-]", 2);
    String[] pb = nb.split("[+-]", 2);
    String[] ma = pa[0].split("\\.");
    String[] mb = pb[0].split("\\.");
    int len = Math.max(ma.length, mb.length);
    for (int i = 0; i < len; i++) {
      int va = parseIntSafe(i < ma.length ? ma[i] : "0");
      int vb = parseIntSafe(i < mb.length ? mb[i] : "0");
      if (va != vb) return va > vb ? 1 : -1;
    }
    boolean preA = na.contains("-");
    boolean preB = nb.contains("-");
    if (preA != preB) return preA ? -1 : 1;
    return 0;
  }

  private static int parseIntSafe(String s) {
    try {
      String digits = s.replaceAll("[^0-9]", "");
      return digits.isEmpty() ? 0 : Integer.parseInt(digits);
    } catch (Exception e) {
      return 0;
    }
  }

  static String checkUpdate(Context ctx, String currentVersion) {
    JSONObject res = new JSONObject();
    try {
      res.put("ok", false);
      res.put("currentVersion", currentVersion);
      res.put("repo", REPO);
      HttpURLConnection c = openFollowingRedirects(
          RELEASE_API, "application/vnd.github+json",
          "HFUTBox/" + normalizeVersion(currentVersion), 15000);
      int code = c.getResponseCode();
      InputStream in = code >= 400 ? c.getErrorStream() : c.getInputStream();
      String body = readAllUtf8(in);
      c.disconnect();
      if (code == 404) {
        res.put("ok", true);
        res.put("hasUpdate", false);
        res.put("empty", true);
        res.put("htmlUrl", RELEASES_PAGE);
        return res.toString();
      }
      if (code == 403 && body.toLowerCase(Locale.ROOT).contains("rate limit")) {
        res.put("error", "GitHub 请求频率受限，请稍后再试");
        return res.toString();
      }
      if (code < 200 || code >= 300) {
        res.put("error", "检查更新失败（HTTP " + code + "）");
        return res.toString();
      }
      JSONObject rel = new JSONObject(body);
      String tag = rel.optString("tag_name", "");
      String latestVer = normalizeVersion(tag);
      JSONObject asset = pickApkAsset(rel.optJSONArray("assets"),
          ctx.getPackageName().endsWith(".preview"));
      boolean hasUpdate = asset != null && !latestVer.isEmpty() && compareVersions(latestVer, currentVersion) > 0;
      res.put("ok", true);
      res.put("hasUpdate", hasUpdate);
      res.put("tag", tag);
      res.put("version", latestVer);
      res.put("name", rel.optString("name", tag));
      res.put("body", rel.optString("body", ""));
      res.put("htmlUrl", rel.optString("html_url", RELEASES_PAGE));
      res.put("publishedAt", rel.optString("published_at", ""));
      if (asset != null) {
        res.put("assetName", asset.optString("name", ""));
        res.put("assetSize", asset.optLong("size", 0));
        res.put("assetUrl", asset.optString("browser_download_url", ""));
        String digest = asset.optString("digest", "");
        if (digest.toLowerCase(Locale.ROOT).startsWith("sha256:")) {
          res.put("sha256", digest.substring(7).trim().toLowerCase(Locale.ROOT));
        }
      }
      return res.toString();
    } catch (Exception e) {
      try {
        res.put("ok", false);
        res.put("error", e.getMessage() == null ? "网络连接失败" : e.getMessage());
      } catch (JSONException ignored) { }
      return res.toString();
    }
  }

  private static JSONObject pickApkAsset(JSONArray assets, boolean isPreview) {
    if (assets == null) return null;
    for (int i = 0; i < assets.length(); i++) {
      JSONObject a = assets.optJSONObject(i);
      if (a == null) continue;
      String name = a.optString("name", "").toLowerCase(Locale.ROOT);
      if (!name.endsWith(".apk") || !isAllowedHttpsUrl(a.optString("browser_download_url", ""))) continue;
      boolean assetPreview = name.contains("preview");
      if (isPreview == assetPreview) return a;
    }
    return null;
  }

  static void cancelDownload() {
    CANCELLED.set(true);
  }

  static void downloadAndInstall(Context ctx, String payloadJson, ProgressListener listener) {
    if (!DOWNLOADING.compareAndSet(false, true)) {
      emit(listener, "error", "已有下载任务正在进行");
      return;
    }
    CANCELLED.set(false);
    HttpURLConnection conn = null;
    File part = null;
    try {
      JSONObject p = new JSONObject(payloadJson);
      String url = p.optString("url", "");
      String rawName = p.optString("fileName", "HFUTBox-update.apk");
      long expectedSize = p.optLong("size", 0);
      String expectedSha256 = p.optString("sha256", "").trim().toLowerCase(Locale.ROOT);

      if (!isAllowedHttpsUrl(url)) {
        emit(listener, "error", "仅允许从 GitHub 官方地址下载更新");
        return;
      }
      String safeName = sanitizeApkName(rawName);
      File dir = UpdateFileProvider.updatesDir(ctx);
      if (!dir.exists() && !dir.mkdirs()) {
        emit(listener, "error", "无法创建更新缓存目录");
        return;
      }
      // 清理旧缓存，避免堆积 40MB+ 安装包
      File[] old = dir.listFiles();
      if (old != null) {
        for (File f : old) {
          //noinspection ResultOfMethodCallIgnored
          f.delete();
        }
      }
      part = new File(dir, safeName + ".part");
      File target = new File(dir, safeName);

      emitProgress(listener, 0, 0, expectedSize);
      conn = openFollowingRedirects(url, "application/octet-stream", "HFUTBox-Updater", 30000);
      int code = conn.getResponseCode();
      if (code < 200 || code >= 300) {
        emit(listener, "error", "下载失败（HTTP " + code + "）");
        return;
      }
      long total = conn.getContentLengthLong();
      if (total <= 0) total = expectedSize;

      MessageDigest sha = expectedSha256.isEmpty() ? null : MessageDigest.getInstance("SHA-256");
      long downloaded = 0;
      long lastEmit = 0;
      byte[] buf = new byte[16384];
      try (InputStream in = conn.getInputStream();
           FileOutputStream out = new FileOutputStream(part)) {
        int n;
        while ((n = in.read(buf)) != -1) {
          if (CANCELLED.get()) {
            emit(listener, "cancelled", "已取消下载");
            return;
          }
          out.write(buf, 0, n);
          if (sha != null) sha.update(buf, 0, n);
          downloaded += n;
          long now = System.currentTimeMillis();
          if (now - lastEmit >= 120 || (total > 0 && downloaded >= total)) {
            int pct = total > 0 ? (int) Math.min(99, downloaded * 100L / total) : -1;
            emitProgress(listener, pct, downloaded, total);
            lastEmit = now;
          }
        }
        out.flush();
      }

      if (downloaded <= 0) {
        emit(listener, "error", "安装包为空");
        return;
      }
      if (expectedSize > 0 && downloaded != expectedSize) {
        emit(listener, "error", "安装包大小不匹配，请重试");
        return;
      }
      if (sha != null) {
        String actual = toHex(sha.digest());
        if (!actual.equals(expectedSha256)) {
          emit(listener, "error", "安装包 SHA-256 校验失败，已中止安装");
          return;
        }
      }
      if (!part.renameTo(target)) {
        emit(listener, "error", "保存安装包失败");
        return;
      }
      part = null;
      pendingApk = target;
      emitProgress(listener, 100, downloaded, downloaded);

      boolean started = triggerInstall(ctx, target);
      if (started) {
        JSONObject ev = new JSONObject();
        ev.put("state", "ready");
        ev.put("fileName", target.getName());
        listener.onEvent(ev);
      } else {
        JSONObject ev = new JSONObject();
        ev.put("state", "need_permission");
        ev.put("fileName", target.getName());
        listener.onEvent(ev);
      }
    } catch (Exception e) {
      if (CANCELLED.get()) {
        emit(listener, "cancelled", "已取消下载");
      } else {
        emit(listener, "error", e.getMessage() == null ? "下载失败" : e.getMessage());
      }
    } finally {
      if (conn != null) conn.disconnect();
      if (part != null && part.exists()) {
        //noinspection ResultOfMethodCallIgnored
        part.delete();
      }
      DOWNLOADING.set(false);
    }
  }

  static boolean triggerInstall(Context ctx, File apk) {
    if (apk == null || !apk.isFile()) return false;
    if (Build.VERSION.SDK_INT >= 26 && !ctx.getPackageManager().canRequestPackageInstalls()) {
      awaitingPermission = true;
      Intent perm = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
          Uri.parse("package:" + ctx.getPackageName()));
      perm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
      ctx.startActivity(perm);
      return false;
    }
    awaitingPermission = false;
    Uri uri = UpdateFileProvider.getUriForApk(ctx, apk);
    Intent intent = new Intent(Intent.ACTION_VIEW);
    intent.setDataAndType(uri, "application/vnd.android.package-archive");
    intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
    ctx.startActivity(intent);
    return true;
  }

  static boolean installPending(Context ctx) {
    if (pendingApk == null || !pendingApk.isFile()) return false;
    return triggerInstall(ctx, pendingApk);
  }

  static void onHostResume(Activity activity) {
    if (!awaitingPermission || pendingApk == null || !pendingApk.isFile()) return;
    awaitingPermission = false;
    if (Build.VERSION.SDK_INT < 26 || activity.getPackageManager().canRequestPackageInstalls()) {
      try {
        triggerInstall(activity, pendingApk);
      } catch (Exception ignored) { }
    }
  }

  static void openExternalUrl(Context ctx, String url) {
    try {
      if (url == null || !url.startsWith("https://")) return;
      Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
      i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
      ctx.startActivity(i);
    } catch (Exception ignored) { }
  }

  private static String sanitizeApkName(String name) {
    String clean = name == null ? "" : name.replaceAll("[^a-zA-Z0-9._-]", "_");
    if (clean.isEmpty() || !clean.toLowerCase(Locale.ROOT).endsWith(".apk")) {
      return "HFUTBox-update.apk";
    }
    return clean;
  }

  private static String readAllUtf8(InputStream in) throws IOException {
    if (in == null) return "";
    ByteArrayOutputStream buf = new ByteArrayOutputStream();
    byte[] b = new byte[8192];
    int n;
    while ((n = in.read(b)) != -1) buf.write(b, 0, n);
    in.close();
    return new String(buf.toByteArray(), StandardCharsets.UTF_8);
  }

  private static String toHex(byte[] bytes) {
    StringBuilder sb = new StringBuilder(bytes.length * 2);
    for (byte b : bytes) {
      int v = b & 0xFF;
      if (v < 16) sb.append('0');
      sb.append(Integer.toHexString(v));
    }
    return sb.toString();
  }

  private static void emit(ProgressListener listener, String state, String message) {
    try {
      JSONObject ev = new JSONObject();
      ev.put("state", state);
      ev.put("message", message);
      listener.onEvent(ev);
    } catch (JSONException ignored) { }
  }

  private static void emitProgress(ProgressListener listener, int percent, long loaded, long total) {
    try {
      JSONObject ev = new JSONObject();
      ev.put("state", "progress");
      ev.put("percent", percent);
      ev.put("loaded", loaded);
      ev.put("total", total);
      listener.onEvent(ev);
    } catch (JSONException ignored) { }
  }
}
