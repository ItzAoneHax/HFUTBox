package com.huixin.monitor;

import android.graphics.Bitmap;
import android.graphics.BitmapFactory;

import org.json.JSONObject;

import java.io.InputStream;
import java.nio.FloatBuffer;
import java.util.Collections;

import ai.onnxruntime.OnnxTensor;
import ai.onnxruntime.OrtEnvironment;
import ai.onnxruntime.OrtSession;

/** 端侧验证码 OCR（完全离线）：复刻 ddddocr classification 全链——
 * 等比缩放到高 64（双线性）→ ITU-R 601-2 灰度 → /255 → ONNX(old 模型)
 * → 逐步 argmax → CTC（去连续重复 + 去 blank=idx0）→ charset 映射。
 * 前后处理与 PC 端逐点对齐（同一批工大 CAS 验证码对拍一致，2026-10-03）。
 *
 * 模型/字符集随 APK assets 分发（ocr_old.onnx / ocr_charset.json，由
 * build_apk.py 打包）。任何一步失败返回空串，调用方不附带 ocr 字段，
 * 前端自动降级为手动输入弹窗，功能不劣化。 */
public final class CaptchaOcr {

  private static final Object INIT = new Object();
  private static volatile OrtSession session;
  private static volatile String inputName;
  private static String[] charset;

  private CaptchaOcr() {
  }

  /** 识别图片字节（JPEG/PNG）；失败返回 ""（绝不抛异常冒泡到登录链） */
  public static String ocr(byte[] imgBytes) {
    try {
      if (!ensure()) return "";
      Bitmap bmp = BitmapFactory.decodeByteArray(imgBytes, 0, imgBytes.length);
      if (bmp == null || bmp.getHeight() <= 0) return "";
      int h = 64;
      int w = Math.max(1, (int) (bmp.getWidth() * (h / (double) bmp.getHeight())));
      Bitmap scaled = Bitmap.createScaledBitmap(bmp, w, h, true);
      int[] px = new int[w * h];
      scaled.getPixels(px, 0, w, 0, 0, w, h);
      FloatBuffer buf = FloatBuffer.allocate(w * h);
      for (int p : px) {
        int r = (p >> 16) & 255, g = (p >> 8) & 255, b = p & 255;
        buf.put((r * 299 + g * 587 + b * 114) / 1000f / 255f);
      }
      buf.flip();
      long[] shape = {1, 1, h, w};
      OrtEnvironment env = OrtEnvironment.getEnvironment();
      try (OnnxTensor t = OnnxTensor.createTensor(env, buf, shape);
           OrtSession.Result r = session.run(Collections.singletonMap(inputName, t))) {
        OnnxTensor out = (OnnxTensor) r.get(0);
        long[] os = out.getInfo().getShape();
        FloatBuffer fb = out.getFloatBuffer();
        int classes = (int) os[os.length - 1];
        int seq = (int) (os[0] * os[1]);   // batch 维恒为 1：两种布局线性偏移一致
        StringBuilder sb = new StringBuilder();
        int prev = 0;
        for (int s = 0; s < seq; s++) {
          int best = 0;
          float bestV = -Float.MAX_VALUE;
          for (int c = 0; c < classes; c++) {
            float v = fb.get(s * classes + c);
            if (v > bestV) { bestV = v; best = c; }
          }
          if (best != prev && best != 0 && best < charset.length) {
            sb.append(charset[best]);
          }
          prev = best;
        }
        return sb.toString();
      }
    } catch (Throwable ignored) {
      return "";
    }
  }

  /** 懒加载模型与字符集（约 20-50ms；仅首次登录链走一次） */
  private static boolean ensure() {
    if (session != null) return true;
    synchronized (INIT) {
      if (session != null) return true;
      try {
        android.content.Context ctx = WebVpn.ctx;
        if (ctx == null) return false;
        byte[] model = readAll(ctx.getAssets().open("ocr_old.onnx"));
        JSONObject cs = new JSONObject(new String(readAll(ctx.getAssets().open("ocr_charset.json")), "UTF-8"));
        org.json.JSONArray arr = cs.getJSONArray("charset");
        charset = new String[arr.length()];
        for (int i = 0; i < arr.length(); i++) charset[i] = arr.getString(i);
        OrtEnvironment env = OrtEnvironment.getEnvironment();
        session = env.createSession(model, new OrtSession.SessionOptions());
        inputName = session.getInputNames().iterator().next();
        return true;
      } catch (Throwable t) {
        session = null;
        return false;
      }
    }
  }

  private static byte[] readAll(InputStream in) throws Exception {
    java.io.ByteArrayOutputStream bo = new java.io.ByteArrayOutputStream();
    byte[] buf = new byte[8192];
    int n;
    while ((n = in.read(buf)) > 0) bo.write(buf, 0, n);
    in.close();
    return bo.toByteArray();
  }
}
