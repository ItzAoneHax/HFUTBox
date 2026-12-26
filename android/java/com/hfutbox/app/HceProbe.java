package com.hfutbox.app;

import android.content.ComponentName;
import android.content.Context;
import android.content.pm.PackageManager;
import android.nfc.NfcAdapter;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.Iterator;

/**
 * HCE 食堂 POS 嗅探探针的公共状态与落盘：
 *  - hce_profile.json：最近一次贴卡诊断得到的真卡 FCI / 公开文件 / 记录（供 HceApduService 原样应答）
 *  - hce_log.json：POS 刷卡机发来的原始 APDU 与 HCE 应答（最多保留 200 条）
 *  - 仅嗅探时启用 HceApduService 组件，离开 NFC 页或应用退后台即停用，避免长期占用 AID 路由
 */
public class HceProbe {

  static final String AID_SYNJONES = "53594E4A4F4E4553";
  static final String AID_PSE = "315041592E5359532E4444463031";
  static final String AID_PPSE = "325041592E5359532E4444463031";
  static final String PROFILE_FILE = "hce_profile.json";
  static final String LOG_FILE = "hce_log.json";
  static final int LOG_MAX = 200;

  interface Listener {
    void onApdu(JSONObject entry);
  }

  private static volatile Listener listener;

  static void setListener(Listener l) {
    listener = l;
  }

  static boolean supported(Context ctx) {
    try {
      PackageManager pm = ctx.getPackageManager();
      return pm.hasSystemFeature(PackageManager.FEATURE_NFC_HOST_CARD_EMULATION)
          || pm.hasSystemFeature(PackageManager.FEATURE_NFC);
    } catch (Exception e) {
      return false;
    }
  }

  private static ComponentName component(Context ctx) {
    return new ComponentName(ctx, HceApduService.class);
  }

  static boolean isActive(Context ctx) {
    try {
      int st = ctx.getPackageManager().getComponentEnabledSetting(component(ctx));
      return st == PackageManager.COMPONENT_ENABLED_STATE_ENABLED;
    } catch (Exception e) {
      return false;
    }
  }

  /** 启用 HCE 组件（必须系统 NFC 已开启） */
  static boolean start(Context ctx) {
    try {
      if (!supported(ctx)) return false;
      NfcAdapter adapter = NfcAdapter.getDefaultAdapter(ctx);
      if (adapter == null || !adapter.isEnabled()) return false;
      setComponent(ctx, true);
      return true;
    } catch (Exception e) {
      return false;
    }
  }

  static void stop(Context ctx) {
    setComponent(ctx, false);
  }

  static void setComponent(Context ctx, boolean enabled) {
    try {
      ctx.getPackageManager().setComponentEnabledSetting(component(ctx),
          enabled ? PackageManager.COMPONENT_ENABLED_STATE_ENABLED
                  : PackageManager.COMPONENT_ENABLED_STATE_DISABLED,
          PackageManager.DONT_KILL_APP);
    } catch (Exception ignored) {}
  }

  static JSONObject status(Context ctx) {
    JSONObject o = new JSONObject();
    try {
      NfcAdapter adapter = NfcAdapter.getDefaultAdapter(ctx);
      o.put("supported", supported(ctx));
      o.put("nfcEnabled", adapter != null && adapter.isEnabled());
      o.put("active", isActive(ctx));
      JSONObject profile = Io.readObj(ctx, PROFILE_FILE);
      JSONObject selects = profile == null ? null : profile.optJSONObject("selects");
      boolean hasProfile = selects != null && selects.length() > 0;
      o.put("hasProfile", hasProfile);
      if (profile != null) o.put("profile", profileSummary(profile));
      JSONArray log = readLog(ctx);
      o.put("logCount", log.length());
      if (log.length() > 0) {
        JSONObject last = log.optJSONObject(log.length() - 1);
        if (last != null) o.put("lastAt", last.optLong("ts"));
      }
    } catch (Exception ignored) {}
    return o;
  }

  private static JSONObject profileSummary(JSONObject profile) throws Exception {
    JSONObject s = new JSONObject();
    JSONObject selects = profile.optJSONObject("selects");
    JSONArray aids = new JSONArray();
    if (selects != null) {
      for (Iterator<String> it = selects.keys(); it.hasNext(); ) {
        String k = it.next();
        JSONObject a = new JSONObject();
        a.put("aid", k);
        a.put("label", aidLabel(k));
        aids.put(a);
      }
    }
    s.put("aids", aids);
    JSONObject files = profile.optJSONObject("files");
    JSONArray sfis = new JSONArray();
    if (files != null) {
      for (Iterator<String> it = files.keys(); it.hasNext(); ) sfis.put(it.next());
    }
    s.put("sfis", sfis);
    JSONObject records = profile.optJSONObject("records");
    s.put("recordCount", records == null ? 0 : records.length());
    s.put("updatedAt", profile.optLong("updatedAt"));
    s.put("uid", profile.optString("uid"));
    return s;
  }

  static String aidLabel(String aidHex) {
    if (AID_SYNJONES.equalsIgnoreCase(aidHex)) return "SYNJONES";
    if (AID_PSE.equalsIgnoreCase(aidHex)) return "1PAY.SYS.DDF01";
    if (AID_PPSE.equalsIgnoreCase(aidHex)) return "2PAY.SYS.DDF01";
    if ("1001".equalsIgnoreCase(aidHex)) return "ADF 1001";
    if ("1002".equalsIgnoreCase(aidHex)) return "ADF 1002";
    if ("3F00".equalsIgnoreCase(aidHex)) return "MF";
    return aidHex;
  }

  static synchronized JSONArray readLog(Context ctx) {
    JSONArray a = Io.readArr(ctx, LOG_FILE);
    return a == null ? new JSONArray() : a;
  }

  static synchronized void appendLog(Context ctx, JSONObject entry) {
    JSONArray a = Io.readArr(ctx, LOG_FILE);
    if (a == null) a = new JSONArray();
    a.put(entry);
    while (a.length() > LOG_MAX) a.remove(0);
    try {
      Io.write(Io.file(ctx, LOG_FILE), a.toString());
    } catch (Exception ignored) {}
  }

  static synchronized void clearLog(Context ctx) {
    try {
      Io.write(Io.file(ctx, LOG_FILE), "[]");
    } catch (Exception ignored) {}
  }

  static void dispatch(JSONObject entry) {
    Listener l = listener;
    if (l == null) return;
    try {
      l.onApdu(entry);
    } catch (Exception ignored) {}
  }
}
