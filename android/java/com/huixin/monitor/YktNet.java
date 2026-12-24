package com.huixin.monitor;

import android.util.Base64;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.Socket;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.util.Iterator;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import javax.net.ssl.SSLSocket;
import javax.net.ssl.SSLSocketFactory;

/**
 * 雨课堂直连网络层（纯 JDK API，零三方依赖）：
 *  - HTTP(S) 请求（完整回传 Set-Cookie / set-auth，支持二进制下载与 multipart 图片上传）
 *  - RFC 6455 WSS 客户端（支持自定义 Origin / Referer / Cookie 握手头与心跳收发）
 */
public class YktNet {

  interface WsListener {
    void onEvent(String type, String data);
  }

  private static final Map<String, String> SERVERS = new ConcurrentHashMap<>();
  static {
    SERVERS.put("yuketang", "www.yuketang.cn");
    SERVERS.put("changjiang", "changjiang.yuketang.cn");
    SERVERS.put("pro", "pro.yuketang.cn");
    SERVERS.put("huanghe", "huanghe.yuketang.cn");
  }

  private static final Map<String, WsConn> SOCKETS = new ConcurrentHashMap<>();
  private static final SecureRandom RNG = new SecureRandom();

  static boolean isAllowedUrl(String urlStr, boolean aiProxy) {
    try {
      URL u = new URL(urlStr);
      String proto = u.getProtocol().toLowerCase(Locale.ROOT);
      String host = u.getHost().toLowerCase(Locale.ROOT);
      if (aiProxy) {
        return ("https".equals(proto) || "http".equals(proto))
            && u.getPath() != null && u.getPath().endsWith("/chat/completions");
      }
      if (!"https".equals(proto)) return false;
      return host.equals("yuketang.cn") || host.endsWith(".yuketang.cn")
          || host.equals("upload.qiniup.com") || host.endsWith(".qiniup.com");
    } catch (Exception e) {
      return false;
    }
  }

  static String request(String payloadJson) {
    try {
      JSONObject p = new JSONObject(payloadJson);
      String urlStr = p.optString("url", "");
      boolean aiProxy = p.optBoolean("aiProxy", false);
      if (!isAllowedUrl(urlStr, aiProxy)) {
        return new JSONObject().put("status", 403).put("error", "host not allowed").toString();
      }
      String method = p.optString("method", "GET").toUpperCase(Locale.ROOT);
      boolean binary = p.optBoolean("binary", false);
      int timeout = Math.min(60000, Math.max(3000, p.optInt("timeout", 20000)));

      HttpURLConnection c = (HttpURLConnection) new URL(urlStr).openConnection();
      c.setRequestMethod(method);
      c.setConnectTimeout(Math.min(15000, timeout));
      c.setReadTimeout(timeout);
      c.setInstanceFollowRedirects(true);

      JSONObject hs = p.optJSONObject("headers");
      boolean hasCt = false;
      boolean hasUa = false;
      if (hs != null) {
        for (Iterator<String> it = hs.keys(); it.hasNext(); ) {
          String k = it.next();
          if (k.equalsIgnoreCase("content-length")) continue;
          if (k.equalsIgnoreCase("content-type")) hasCt = true;
          if (k.equalsIgnoreCase("user-agent")) hasUa = true;
          c.setRequestProperty(k, hs.optString(k));
        }
      }
      if (!hasUa) {
        c.setRequestProperty("User-Agent",
            "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/126.0 Mobile Safari/537.36");
      }

      byte[] outBytes = null;
      JSONObject mp = p.optJSONObject("multipart");
      if (mp != null) {
        String boundary = "----HXBoundary" + Long.toHexString(System.currentTimeMillis());
        c.setRequestProperty("Content-Type", "multipart/form-data; boundary=" + boundary);
        ByteArrayOutputStream bos = new ByteArrayOutputStream();
        JSONObject fields = mp.optJSONObject("fields");
        if (fields != null) {
          for (Iterator<String> it = fields.keys(); it.hasNext(); ) {
            String k = it.next();
            String v = fields.optString(k);
            bos.write(("--" + boundary + "\r\n").getBytes(StandardCharsets.UTF_8));
            bos.write(("Content-Disposition: form-data; name=\"" + k + "\"\r\n\r\n")
                .getBytes(StandardCharsets.UTF_8));
            bos.write(v.getBytes(StandardCharsets.UTF_8));
            bos.write("\r\n".getBytes(StandardCharsets.UTF_8));
          }
        }
        String fileField = mp.optString("fileField", "file");
        String fileName = mp.optString("fileName", "upload.jpg");
        String mime = mp.optString("mime", "image/jpeg");
        byte[] fileData = Base64.decode(mp.optString("fileB64", ""), Base64.DEFAULT);
        bos.write(("--" + boundary + "\r\n").getBytes(StandardCharsets.UTF_8));
        bos.write(("Content-Disposition: form-data; name=\"" + fileField
            + "\"; filename=\"" + fileName + "\"\r\n").getBytes(StandardCharsets.UTF_8));
        bos.write(("Content-Type: " + mime + "\r\n\r\n").getBytes(StandardCharsets.UTF_8));
        bos.write(fileData);
        bos.write(("\r\n--" + boundary + "--\r\n").getBytes(StandardCharsets.UTF_8));
        outBytes = bos.toByteArray();
      } else if (!p.isNull("body") && !"GET".equals(method)) {
        Object bodyObj = p.opt("body");
        if (bodyObj instanceof String) {
          outBytes = ((String) bodyObj).getBytes(StandardCharsets.UTF_8);
        } else {
          outBytes = String.valueOf(bodyObj).getBytes(StandardCharsets.UTF_8);
          if (!hasCt) c.setRequestProperty("Content-Type", "application/json; charset=utf-8");
        }
      }

      if (outBytes != null) {
        c.setDoOutput(true);
        try (OutputStream o = c.getOutputStream()) {
          o.write(outBytes);
        }
      }

      int status = c.getResponseCode();
      InputStream in = status >= 400 ? c.getErrorStream() : c.getInputStream();
      ByteArrayOutputStream buf = new ByteArrayOutputStream();
      byte[] b = new byte[8192];
      int n;
      while (in != null && (n = in.read(b)) > 0) buf.write(b, 0, n);
      if (in != null) try { in.close(); } catch (IOException ignored) {}

      JSONObject respHeaders = new JSONObject();
      JSONArray cookies = new JSONArray();
      for (Map.Entry<String, List<String>> e : c.getHeaderFields().entrySet()) {
        if (e.getKey() == null || e.getValue() == null) continue;
        String lk = e.getKey().toLowerCase(Locale.ROOT);
        if ("set-cookie".equals(lk)) {
          for (String v : e.getValue()) cookies.put(v);
        } else if ("set-auth".equals(lk) || "content-type".equals(lk)) {
          if (!e.getValue().isEmpty()) respHeaders.put(lk, e.getValue().get(0));
        }
      }
      respHeaders.put("set-cookie", cookies);

      JSONObject res = new JSONObject()
          .put("status", status)
          .put("headers", respHeaders);
      byte[] raw = buf.toByteArray();
      if (binary) {
        res.put("b64", Base64.encodeToString(raw, Base64.NO_WRAP));
      } else {
        res.put("body", new String(raw, StandardCharsets.UTF_8));
      }
      return res.toString();
    } catch (Exception e) {
      try {
        return new JSONObject().put("status", 0).put("error", String.valueOf(e)).toString();
      } catch (Exception ignored) {
        return "{\"status\":0,\"error\":\"ykt request error\"}";
      }
    }
  }

  static void wsOpen(String id, String serverKey, String cookie, WsListener listener) {
    wsClose(id);
    String host = SERVERS.get(serverKey == null ? "yuketang" : serverKey.toLowerCase(Locale.ROOT));
    if (host == null) host = "www.yuketang.cn";
    WsConn conn = new WsConn(id, host, cookie == null ? "" : cookie, listener);
    SOCKETS.put(id, conn);
    conn.start();
  }

  static void wsSend(String id, String text) {
    WsConn c = SOCKETS.get(id);
    if (c != null) c.sendText(text);
  }

  static void wsClose(String id) {
    WsConn c = SOCKETS.remove(id);
    if (c != null) c.close();
  }

  private static class WsConn {
    final String id;
    final String host;
    final String cookie;
    final WsListener listener;
    volatile boolean closed = false;
    Socket sock;
    OutputStream out;

    WsConn(String id, String host, String cookie, WsListener listener) {
      this.id = id;
      this.host = host;
      this.cookie = cookie;
      this.listener = listener;
    }

    void start() {
      new Thread(() -> {
        try {
          SSLSocket s = (SSLSocket) SSLSocketFactory.getDefault().createSocket(host, 443);
          s.setSoTimeout(45000);
          s.startHandshake();
          sock = s;
          out = s.getOutputStream();
          BufferedInputStream in = new BufferedInputStream(s.getInputStream());

          byte[] keyBytes = new byte[16];
          RNG.nextBytes(keyBytes);
          String key = Base64.encodeToString(keyBytes, Base64.NO_WRAP);
          StringBuilder req = new StringBuilder();
          req.append("GET /wsapp/ HTTP/1.1\r\n")
             .append("Host: ").append(host).append("\r\n")
             .append("Upgrade: websocket\r\n")
             .append("Connection: Upgrade\r\n")
             .append("Sec-WebSocket-Key: ").append(key).append("\r\n")
             .append("Sec-WebSocket-Version: 13\r\n")
             .append("Origin: https://").append(host).append("\r\n")
             .append("Referer: https://").append(host).append("/lesson/fullscreen/v3/\r\n")
             .append("User-Agent: Mozilla/5.0 (Linux; Android 14) Chrome/126.0 Mobile Safari/537.36\r\n");
          if (!cookie.isEmpty()) req.append("Cookie: ").append(cookie).append("\r\n");
          req.append("\r\n");
          out.write(req.toString().getBytes(StandardCharsets.UTF_8));
          out.flush();

          // Read HTTP 101 response headers
          ByteArrayOutputStream hdr = new ByteArrayOutputStream();
          int prev = 0, b;
          int match = 0;
          while ((b = in.read()) != -1) {
            hdr.write(b);
            if ((match == 0 && b == '\r') || (match == 1 && b == '\n')
                || (match == 2 && b == '\r') || (match == 3 && b == '\n')) {
              match++;
              if (match == 4) break;
            } else {
              match = (b == '\r') ? 1 : 0;
            }
            if (hdr.size() > 16384) throw new IOException("header too large");
            prev = b;
          }
          String headStr = new String(hdr.toByteArray(), StandardCharsets.ISO_8859_1);
          if (!headStr.contains(" 101 ")) {
            throw new IOException("ws upgrade failed: " + headStr.split("\r\n")[0]);
          }
          s.setSoTimeout(0);
          listener.onEvent("open", "");

          // RFC 6455 frame reader
          ByteArrayOutputStream fragBuf = new ByteArrayOutputStream();
          while (!closed) {
            int b1 = in.read();
            if (b1 == -1) break;
            int b2 = in.read();
            if (b2 == -1) break;
            boolean fin = (b1 & 0x80) != 0;
            int opcode = b1 & 0x0f;
            boolean masked = (b2 & 0x80) != 0;
            long len = b2 & 0x7f;
            if (len == 126) {
              int h1 = in.read(), h2 = in.read();
              if (h1 == -1 || h2 == -1) break;
              len = ((h1 & 0xff) << 8) | (h2 & 0xff);
            } else if (len == 127) {
              len = 0;
              for (int i = 0; i < 8; i++) {
                int x = in.read();
                if (x == -1) { len = -1; break; }
                len = (len << 8) | (x & 0xff);
              }
              if (len < 0) break;
            }
            byte[] maskKey = null;
            if (masked) {
              maskKey = readExact(in, 4);
              if (maskKey == null) break;
            }
            if (len > 8 * 1024 * 1024) break;
            byte[] payload = readExact(in, (int) len);
            if (payload == null) break;
            if (masked && maskKey != null) {
              for (int i = 0; i < payload.length; i++) payload[i] ^= maskKey[i & 3];
            }
            if (opcode == 0x8) { // close
              break;
            } else if (opcode == 0x9) { // ping -> pong
              sendFrame(0xA, payload);
            } else if (opcode == 0x1 || opcode == 0x0) {
              fragBuf.write(payload);
              if (fin) {
                String msg = new String(fragBuf.toByteArray(), StandardCharsets.UTF_8);
                fragBuf.reset();
                listener.onEvent("message", msg);
              }
            }
          }
        } catch (Exception e) {
          if (!closed) listener.onEvent("error", String.valueOf(e.getMessage()));
        } finally {
          close();
          SOCKETS.remove(id, this);
          listener.onEvent("close", "");
        }
      }, "ykt-ws-" + id).start();
    }

    private byte[] readExact(InputStream in, int len) throws IOException {
      byte[] buf = new byte[len];
      int off = 0;
      while (off < len) {
        int n = in.read(buf, off, len - off);
        if (n < 0) return null;
        off += n;
      }
      return buf;
    }

    synchronized void sendText(String text) {
      if (closed || out == null) return;
      try {
        sendFrame(0x1, text.getBytes(StandardCharsets.UTF_8));
      } catch (Exception ignored) {
      }
    }

    private synchronized void sendFrame(int opcode, byte[] payload) throws IOException {
      if (out == null) return;
      ByteArrayOutputStream f = new ByteArrayOutputStream();
      f.write(0x80 | (opcode & 0x0f));
      int len = payload.length;
      if (len < 126) {
        f.write(0x80 | len);
      } else if (len < 65536) {
        f.write(0x80 | 126);
        f.write((len >> 8) & 0xff);
        f.write(len & 0xff);
      } else {
        f.write(0x80 | 127);
        for (int i = 7; i >= 0; i--) f.write((int) (((long) len >> (8 * i)) & 0xff));
      }
      byte[] mask = new byte[4];
      RNG.nextBytes(mask);
      f.write(mask);
      for (int i = 0; i < len; i++) f.write(payload[i] ^ mask[i & 3]);
      out.write(f.toByteArray());
      out.flush();
    }

    void close() {
      if (closed) return;
      closed = true;
      try { if (sock != null) sock.close(); } catch (Exception ignored) {}
    }
  }
}
