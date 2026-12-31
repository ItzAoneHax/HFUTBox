package com.hfutbox.app;

import android.content.Context;
import android.net.Uri;
import android.util.Base64;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.Charset;
import java.nio.charset.StandardCharsets;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * 超星学习通直连网络层（纯 JDK API，零三方依赖）：
 *  - 严格 HTTPS 域白名单（*.chaoxing.com / *.xuexitong.com / *.cldisk.com）
 *  - 受控重定向并沿途累积 Set-Cookie，自动为 cldisk.com 补 Referer 防 403
 *  - 支持 64KB 缓冲直接流式落盘至 SAF Uri（规避大课件 Base64 爆内存）
 */
public class CxNet {

  private static final String DEFAULT_UA =
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
          + "(KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

  interface DownloadListener {
    void onEvent(JSONObject ev);
  }

  static boolean isAllowedUrl(String urlStr) {
    try {
      URL u = new URL(urlStr);
      String proto = u.getProtocol().toLowerCase(Locale.ROOT);
      String host = u.getHost().toLowerCase(Locale.ROOT);
      if (!"https".equals(proto) || host.isEmpty()) return false;
      return host.equals("chaoxing.com") || host.endsWith(".chaoxing.com")
          || host.equals("xuexitong.com") || host.endsWith(".xuexitong.com")
          || host.equals("cldisk.com") || host.endsWith(".cldisk.com");
    } catch (Exception e) {
      return false;
    }
  }

  private static String upgradeHttps(String u) {
    if (u != null && u.startsWith("http://")) {
      return "https://" + u.substring(7);
    }
    return u;
  }

  private static boolean isCoreAuthCookie(String lk) {
    return "uid".equals(lk) || "_uid".equals(lk) || "vc3".equals(lk) || "uf".equals(lk)
        || "_d".equals(lk) || "fid".equals(lk) || "xxtenc".equals(lk)
        || "cx_p_token".equals(lk) || "p_auth_token".equals(lk) || "dsstash_log".equals(lk);
  }

  private static String mergeCookieHeader(String base, List<String> setCookies) {
    Map<String, String> jar = new LinkedHashMap<>();
    if (base != null && !base.isEmpty()) {
      for (String seg : base.split(";")) {
        String s = seg.trim();
        int idx = s.indexOf('=');
        if (idx > 0) jar.put(s.substring(0, idx).trim(), s.substring(idx + 1).trim());
      }
    }
    if (setCookies != null) {
      for (String line : setCookies) {
        if (line == null) continue;
        String[] parts = line.split(";");
        if (parts.length == 0) continue;
        String first = parts[0].trim();
        int idx = first.indexOf('=');
        if (idx <= 0) continue;
        String k = first.substring(0, idx).trim();
        String v = first.substring(idx + 1).trim();
        String lk = k.toLowerCase(Locale.ROOT);
        if ("path".equals(lk) || "domain".equals(lk) || "expires".equals(lk)
            || "max-age".equals(lk) || "samesite".equals(lk)
            || "secure".equals(lk) || "httponly".equals(lk)) continue;
        boolean expired = false;
        for (int i = 1; i < parts.length; i++) {
          String attr = parts[i].trim();
          int ai = attr.indexOf('=');
          if (ai <= 0) continue;
          String ak = attr.substring(0, ai).trim().toLowerCase(Locale.ROOT);
          String av = attr.substring(ai + 1).trim();
          if ("max-age".equals(ak)) {
            try { if (Long.parseLong(av) <= 0) expired = true; } catch (Exception ignored) {}
          } else if ("expires".equals(ak) && (av.contains("1970") || av.contains("1969"))) {
            expired = true;
          }
        }
        String unq = v.replace("\"", "").replace("'", "").trim();
        boolean emptyVal = unq.isEmpty() || "deleted".equalsIgnoreCase(unq)
            || "null".equalsIgnoreCase(unq) || "undefined".equalsIgnoreCase(unq);
        if (expired || emptyVal) {
          if (!isCoreAuthCookie(lk)) jar.remove(k);
          continue;
        }
        if ("fid".equals(lk) && ("-1".equals(v) || "0".equals(v))) {
          String old = jar.get(k);
          if (old != null && !old.isEmpty() && !"-1".equals(old) && !"0".equals(old)) continue;
        }
        jar.put(k, v);
      }
    }
    StringBuilder sb = new StringBuilder();
    for (Map.Entry<String, String> e : jar.entrySet()) {
      if (sb.length() > 0) sb.append("; ");
      sb.append(e.getKey()).append('=').append(e.getValue());
    }
    return sb.toString();
  }

  private static String decodeBytes(byte[] raw, String contentType) {
    String ct = contentType == null ? "" : contentType.toLowerCase(Locale.ROOT);
    if (ct.contains("gbk") || ct.contains("gb2312") || ct.contains("gb18030")) {
      try {
        return new String(raw, Charset.forName("GB18030"));
      } catch (Exception ignored) {}
    }
    return new String(raw, StandardCharsets.UTF_8);
  }

  static String request(String payloadJson) {
    try {
      JSONObject p = new JSONObject(payloadJson);
      String curUrl = p.optString("url", "");
      if (!isAllowedUrl(curUrl)) {
        return new JSONObject().put("status", 403).put("error", "host not allowed").toString();
      }
      String curMethod = p.optString("method", "GET").toUpperCase(Locale.ROOT);
      boolean binary = p.optBoolean("binary", false);
      boolean follow = p.optBoolean("followRedirects", true);
      int maxHops = follow ? Math.max(0, Math.min(12, p.optInt("maxHops", 8))) : 0;
      int timeout = Math.min(60000, Math.max(3000, p.optInt("timeout", 25000)));

      Map<String, String> reqHeaders = new LinkedHashMap<>();
      String curCookie = "";
      JSONObject hs = p.optJSONObject("headers");
      if (hs != null) {
        for (Iterator<String> it = hs.keys(); it.hasNext(); ) {
          String k = it.next();
          if (k.equalsIgnoreCase("content-length") || k.equalsIgnoreCase("host")) continue;
          if (k.equalsIgnoreCase("cookie")) {
            curCookie = hs.optString(k, "");
          } else {
            reqHeaders.put(k, hs.optString(k, ""));
          }
        }
      }

      byte[] curData = null;
      JSONObject form = p.optJSONObject("form");
      if (form != null && !"GET".equals(curMethod)) {
        StringBuilder sb = new StringBuilder();
        for (Iterator<String> it = form.keys(); it.hasNext(); ) {
          String k = it.next();
          if (sb.length() > 0) sb.append('&');
          sb.append(URLEncoder.encode(k, "UTF-8"))
              .append('=')
              .append(URLEncoder.encode(form.optString(k, ""), "UTF-8"));
        }
        curData = sb.toString().getBytes(StandardCharsets.UTF_8);
        if (!hasHeaderIgnoreCase(reqHeaders, "content-type")) {
          reqHeaders.put("Content-Type", "application/x-www-form-urlencoded; charset=UTF-8");
        }
      } else if (!p.isNull("body") && !"GET".equals(curMethod)) {
        Object bodyObj = p.opt("body");
        if (bodyObj instanceof String) {
          curData = ((String) bodyObj).getBytes(StandardCharsets.UTF_8);
        } else {
          curData = String.valueOf(bodyObj).getBytes(StandardCharsets.UTF_8);
          if (!hasHeaderIgnoreCase(reqHeaders, "content-type")) {
            reqHeaders.put("Content-Type", "application/json; charset=utf-8");
          }
        }
      }

      JSONArray allCookies = new JSONArray();
      int status = 0;
      String contentType = "";
      String contentDisposition = "";
      String location = "";
      byte[] raw = new byte[0];

      for (int hop = 0; hop <= maxHops; hop++) {
        if (!isAllowedUrl(curUrl)) {
          return new JSONObject().put("status", 403).put("error", "host not allowed").toString();
        }
        URL u = new URL(curUrl);
        HttpURLConnection c = (HttpURLConnection) u.openConnection();
        c.setRequestMethod(curMethod);
        c.setConnectTimeout(Math.min(15000, timeout));
        c.setReadTimeout(timeout);
        c.setInstanceFollowRedirects(false);

        boolean hasUa = false;
        String host = u.getHost().toLowerCase(Locale.ROOT);
        boolean isCldisk = host.equals("cldisk.com") || host.endsWith(".cldisk.com");
        for (Map.Entry<String, String> e : reqHeaders.entrySet()) {
          if (e.getKey().equalsIgnoreCase("user-agent")) hasUa = true;
          if (isCldisk && e.getKey().equalsIgnoreCase("referer")) continue;
          c.setRequestProperty(e.getKey(), e.getValue());
        }
        if (isCldisk) c.setRequestProperty("Referer", "https://pan-yz.chaoxing.com/");
        if (!hasUa) c.setRequestProperty("User-Agent", DEFAULT_UA);
        if (!curCookie.isEmpty()) c.setRequestProperty("Cookie", curCookie);

        if (curData != null && !"GET".equals(curMethod)) {
          c.setDoOutput(true);
          try (OutputStream o = c.getOutputStream()) {
            o.write(curData);
          }
        }

        status = c.getResponseCode();
        contentType = c.getHeaderField("Content-Type");
        contentDisposition = c.getHeaderField("Content-Disposition");
        location = c.getHeaderField("Location");

        List<String> scList = null;
        for (Map.Entry<String, List<String>> e : c.getHeaderFields().entrySet()) {
          if (e.getKey() != null && e.getKey().equalsIgnoreCase("set-cookie") && e.getValue() != null) {
            scList = e.getValue();
            for (String v : scList) allCookies.put(v);
          }
        }
        if (scList != null) {
          curCookie = mergeCookieHeader(curCookie, scList);
        }

        InputStream in = status >= 400 ? c.getErrorStream() : c.getInputStream();
        ByteArrayOutputStream buf = new ByteArrayOutputStream();
        byte[] b = new byte[8192];
        int n;
        while (in != null && (n = in.read(b)) > 0) buf.write(b, 0, n);
        if (in != null) try { in.close(); } catch (IOException ignored) {}
        raw = buf.toByteArray();
        c.disconnect();

        if (follow && hop < maxHops && location != null && !location.isEmpty()
            && (status == 301 || status == 302 || status == 303 || status == 307 || status == 308)) {
          curUrl = upgradeHttps(new URL(u, location).toString());
          if (status == 301 || status == 302 || status == 303) {
            curMethod = "GET";
            curData = null;
            removeHeaderIgnoreCase(reqHeaders, "content-type");
          }
          continue;
        }
        break;
      }

      JSONObject respHeaders = new JSONObject();
      respHeaders.put("content-type", contentType == null ? "" : contentType);
      respHeaders.put("content-disposition", contentDisposition == null ? "" : contentDisposition);
      respHeaders.put("location", location == null ? "" : location);
      respHeaders.put("set-cookie", allCookies);

      JSONObject res = new JSONObject()
          .put("status", status)
          .put("url", curUrl)
          .put("headers", respHeaders);
      if (binary) {
        res.put("b64", Base64.encodeToString(raw, Base64.NO_WRAP));
      } else {
        res.put("body", decodeBytes(raw, contentType));
      }
      return res.toString();
    } catch (Exception e) {
      try {
        return new JSONObject().put("status", 0).put("error", String.valueOf(e))
            .put("headers", new JSONObject().put("set-cookie", new JSONArray())).toString();
      } catch (Exception ignored) {
        return "{\"status\":0,\"error\":\"cx request error\"}";
      }
    }
  }

  static void downloadToUri(Context ctx, String urlStr, String cookie, String referer,
                            Uri targetUri, String fileName, DownloadListener listener) {
    HttpURLConnection conn = null;
    try {
      String curUrl = urlStr;
      String curCookie = cookie == null ? "" : cookie;
      String curRef = (referer == null || referer.isEmpty()) ? "https://mooc2-ans.chaoxing.com/" : referer;

      for (int hop = 0; hop < 8; hop++) {
        if (!isAllowedUrl(curUrl)) {
          listener.onEvent(new JSONObject().put("state", "error").put("message", "下载地址不在允许域名内"));
          return;
        }
        URL u = new URL(curUrl);
        String host = u.getHost().toLowerCase(Locale.ROOT);
        if (host.equals("cldisk.com") || host.endsWith(".cldisk.com")) {
          curRef = "https://pan-yz.chaoxing.com/";
        }
        conn = (HttpURLConnection) u.openConnection();
        conn.setRequestMethod("GET");
        conn.setConnectTimeout(15000);
        conn.setReadTimeout(45000);
        conn.setInstanceFollowRedirects(false);
        conn.setRequestProperty("User-Agent", DEFAULT_UA);
        conn.setRequestProperty("Referer", curRef);
        if (!curCookie.isEmpty()) conn.setRequestProperty("Cookie", curCookie);

        int code = conn.getResponseCode();
        List<String> sc = null;
        for (Map.Entry<String, List<String>> e : conn.getHeaderFields().entrySet()) {
          if (e.getKey() != null && e.getKey().equalsIgnoreCase("set-cookie")) sc = e.getValue();
        }
        if (sc != null) curCookie = mergeCookieHeader(curCookie, sc);
        String loc = conn.getHeaderField("Location");
        if (loc != null && !loc.isEmpty() && (code == 301 || code == 302 || code == 303 || code == 307 || code == 308)) {
          conn.disconnect();
          conn = null;
          curUrl = upgradeHttps(new URL(u, loc).toString());
          continue;
        }
        if (code < 200 || code >= 300) {
          conn.disconnect();
          listener.onEvent(new JSONObject().put("state", "error").put("message", "下载失败（HTTP " + code + "）"));
          return;
        }
        long total = conn.getContentLengthLong();
        long loaded = 0;
        long lastPct = -1;
        long lastBytes = 0;
        try (InputStream in = conn.getInputStream();
             OutputStream out = ctx.getContentResolver().openOutputStream(targetUri, "w")) {
          if (out == null) throw new IOException("无法写入目标文件");
          byte[] buf = new byte[65536];
          int n;
          while ((n = in.read(buf)) > 0) {
            out.write(buf, 0, n);
            loaded += n;
            if (total > 0) {
              long pct = loaded * 100L / total;
              if (pct != lastPct) {
                lastPct = pct;
                listener.onEvent(new JSONObject().put("state", "progress")
                    .put("loaded", loaded).put("total", total).put("percent", pct));
              }
            } else if (loaded - lastBytes >= 262144) {
              lastBytes = loaded;
              listener.onEvent(new JSONObject().put("state", "progress")
                  .put("loaded", loaded).put("total", -1).put("percent", -1));
            }
          }
        }
        if (loaded == 0 || (total >= 0 && loaded != total)) throw new IOException("文件下载不完整");
        listener.onEvent(new JSONObject().put("state", "done").put("name", fileName).put("loaded", loaded));
        return;
      }
      listener.onEvent(new JSONObject().put("state", "error").put("message", "下载重定向次数过多"));
    } catch (Exception e) {
      try {
        listener.onEvent(new JSONObject().put("state", "error").put("message", String.valueOf(e.getMessage())));
      } catch (Exception ignored) {}
    } finally {
      if (conn != null) conn.disconnect();
    }
  }

  private static boolean hasHeaderIgnoreCase(Map<String, String> map, String key) {
    for (String k : map.keySet()) if (k.equalsIgnoreCase(key)) return true;
    return false;
  }

  private static void removeHeaderIgnoreCase(Map<String, String> map, String key) {
    for (Iterator<String> it = map.keySet().iterator(); it.hasNext(); ) {
      if (it.next().equalsIgnoreCase(key)) it.remove();
    }
  }
}
