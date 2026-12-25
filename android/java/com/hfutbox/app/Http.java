package com.hfutbox.app;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.util.Map;

/** 学校接口 HTTP 客户端（纯框架 API，无第三方依赖） */
public class Http {

  static final String UPSTREAM = "http://121.251.19.62/";
  /** 智慧笑联（洗衣机运营方）：JS 侧以 "xl:"（mapi）/"xla:"（api 控制服务）前缀路由 */
  static final String XL_UPSTREAM = "https://mapi.xiaolianhb.com";
  static final String XL_API_UPSTREAM = "https://api.xiaolianhb.com";

  static class Result {
    final int status;
    final String body;
    final String accessToken;
    final String refreshToken;

    Result(int status, String body) {
      this(status, body, null, null);
    }

    Result(int status, String body, String accessToken, String refreshToken) {
      this.status = status;
      this.body = body;
      this.accessToken = accessToken;
      this.refreshToken = refreshToken;
    }
  }

  static Result postForm(String path, Map<String, String> form, Map<String, String> headers)
      throws IOException {
    StringBuilder sb = new StringBuilder();
    for (Map.Entry<String, String> e : form.entrySet()) {
      if (sb.length() > 0) sb.append('&');
      sb.append(URLEncoder.encode(e.getKey(), "UTF-8"))
          .append('=')
          .append(URLEncoder.encode(e.getValue(), "UTF-8"));
    }
    return execute(path, "POST", sb.toString().getBytes(StandardCharsets.UTF_8), headers);
  }

  /** 原样发送字符串 body（如 JSON）；Content-Type 以 headers 里显式给的为准 */
  static Result postRaw(String path, String body, Map<String, String> headers)
      throws IOException {
    return execute(path, "POST", body.getBytes(StandardCharsets.UTF_8), headers);
  }

  static Result get(String path, Map<String, String> headers) throws IOException {
    return execute(path, "GET", null, headers);
  }

  private static Result execute(String path, String method, byte[] body,
                                Map<String, String> headers) throws IOException {
    String url;
    if (path.startsWith("xl:")) {
      url = XL_UPSTREAM + path.substring(3);
    } else if (path.startsWith("xla:")) {
      url = XL_API_UPSTREAM + path.substring(4);
    } else {
      url = UPSTREAM + path;
    }
    HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
    c.setRequestMethod(method);
    c.setConnectTimeout(15000);
    c.setReadTimeout(20000);
    c.setInstanceFollowRedirects(false);
    for (Map.Entry<String, String> h : headers.entrySet()) {
      c.setRequestProperty(h.getKey(), h.getValue());
    }
    c.setRequestProperty("User-Agent", "Dalvik/2.1.0 (Linux; U; Android 13)");
    if (body != null) {
      c.setDoOutput(true);
      if (headers.get("Content-Type") == null) {
        c.setRequestProperty("Content-Type", "application/x-www-form-urlencoded");
      }
      try (OutputStream o = c.getOutputStream()) {
        o.write(body);
      }
    }
    int status = c.getResponseCode();
    String accessToken = c.getHeaderField("accessToken");
    String refreshToken = c.getHeaderField("refreshToken");
    InputStream in = status >= 400 ? c.getErrorStream() : c.getInputStream();
    ByteArrayOutputStream buf = new ByteArrayOutputStream();
    byte[] b = new byte[8192];
    int n;
    while (in != null && (n = in.read(b)) > 0) buf.write(b, 0, n);
    if (in != null) try { in.close(); } catch (IOException ignored) { }
    return new Result(status, decode(buf.toByteArray()), accessToken, refreshToken);
  }

  /** 学校响应 utf-8 / gbk 混用：先严格 utf-8，失败回退 gbk */
  static String decode(byte[] raw) {
    try {
      return StandardCharsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(raw)).toString();
    } catch (Exception e) {
      try {
        return new String(raw, "GBK");
      } catch (Exception e2) {
        return new String(raw, StandardCharsets.UTF_8);
      }
    }
  }
}
