package com.hfutbox.app;

import android.content.Context;

import org.json.JSONArray;
import org.json.JSONObject;

import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * 后台定时同步：登录 -> 查空调/照明两块表 -> 追加快照。
 * 协议与 js/huixin.js 完全一致（同一路径、同一表单、同一解析）。
 */
public class SyncTask {

  private static final Pattern RE_KWH =
      Pattern.compile("剩余电量[^0-9\\-]*(\\-?[0-9][0-9.]*)");
  private static final Pattern RE_YUAN =
      Pattern.compile("剩余金额[^0-9\\-]*(\\-?[0-9][0-9.]*)");

  /** 执行一次完整同步；成功返回 {ac, light}，失败抛异常 */
  static JSONObject run(Context ctx) throws Exception {
    JSONObject a = Io.readObj(ctx, "auth.json");
    if (a == null || a.optString("studentId").isEmpty()) {
      throw new IllegalStateException("未保存账号");
    }
    String token = login(a.optString("studentId"), a.optString("password"));
    JSONObject bal = queryAll(token, a);

    JSONObject snap = new JSONObject();
    snap.put("date", new SimpleDateFormat("yyyy-MM-dd", Locale.CHINA).format(new Date()));
    snap.put("ts", System.currentTimeMillis());
    snap.put("ac", bal.getDouble("ac"));
    snap.put("light", bal.getDouble("light"));
    synchronized (SyncTask.class) {
      JSONObject current = Io.readObj(ctx, "auth.json");
      if (sameRoom(a, current)) {
        appendSnap(ctx, snap);
        try { Notifier.notifyLowPower(ctx, bal, current); } catch (Exception ignored) {}
      }
    }
    return bal;
  }

  private static boolean sameRoom(JSONObject a, JSONObject b) {
    if (a == null || b == null) return false;
    if (!a.optString("studentId").equals(b.optString("studentId"))) return false;
    String c = a.optString("campus");
    if (!c.equals(b.optString("campus"))) return false;
    if ("xc".equals(c)) {
      JSONObject xa = a.optJSONObject("xc"), xb = b.optJSONObject("xc");
      return xa != null && xb != null
          && xa.optString("building").equals(xb.optString("building"))
          && xa.optString("room").equals(xb.optString("room"));
    }
    JSONObject ha = a.optJSONObject("hf"), hb = b.optJSONObject("hf");
    return ha != null && hb != null
        && ha.optString("acBuilding").equals(hb.optString("acBuilding"))
        && ha.optString("acRoom").equals(hb.optString("acRoom"))
        && ha.optString("lightBuilding").equals(hb.optString("lightBuilding"))
        && ha.optString("lightRoom").equals(hb.optString("lightRoom"));
  }

  static final String CHARGE_BASIC = "Basic Y2hhcmdlOmNoYXJnZV9zZWNyZXQ=";
  private static final String KB_LOWER = "qwertyuiopasdfghjklzxcvbnm";
  private static final String KB_UPPER = "QWERTYUIOPASDFGHJKLZXCVBNM";
  private static final String KB_SYMBOLS = "*\\-[]{}/!,<>?~&@#.:+|`%'$;^\"_";

  static String kbPick(String map, int idx) {
    if (map == null || idx < 0 || idx >= map.length())
      throw new IllegalStateException("密码包含安全键盘不支持的字符");
    return String.valueOf(map.charAt(idx));
  }

  /** 把明文密码换成 /berserker-secure/keyboard 的乱序键位字符 + $1$ + uuid */
  static String encodeKeyboardPwd(JSONObject kb, String pwd) {
    String num = kb.optString("numberKeyboard");
    String low = kb.optString("lowerLetterKeyboard");
    String up = kb.optString("upperLetterKeyboard");
    String sym = kb.optString("symbolKeyboard");
    StringBuilder sb = new StringBuilder();
    for (int i = 0; i < pwd.length(); i++) {
      char c = pwd.charAt(i);
      if (c >= '0' && c <= '9') sb.append(kbPick(num, c - '0'));
      else if (c >= 'a' && c <= 'z') sb.append(kbPick(low, KB_LOWER.indexOf(c)));
      else if (c >= 'A' && c <= 'Z') sb.append(kbPick(up, KB_UPPER.indexOf(c)));
      else {
        int idx = KB_SYMBOLS.indexOf(c);
        if (idx < 0) throw new IllegalStateException("密码包含安全键盘不支持的字符");
        sb.append(kbPick(sym, idx));
      }
    }
    return sb.append("$1$").append(kb.optString("uuid")).toString();
  }

  static String login(String sid, String pwd) throws Exception {
    boolean numeric = pwd.matches("[0-9]+");
    String kbBody = Http.get(
        "berserker-secure/keyboard?type=" + (numeric ? "Number" : "Standard") + "&order=0",
        new LinkedHashMap<>()).body;
    JSONObject kb = new JSONObject(kbBody).optJSONObject("data");
    if (kb == null || kb.optString("uuid").isEmpty())
      throw new IllegalStateException("未获取到登录安全键盘");
    Map<String, String> form = new LinkedHashMap<>();
    form.put("username", sid);
    form.put("password", encodeKeyboardPwd(kb, pwd));
    form.put("grant_type", "password");
    form.put("scope", "all");
    form.put("logintype", "snoNew");
    form.put("loginFrom", "app");
    form.put("device_token", "h5");
    Map<String, String> h = new LinkedHashMap<>();
    h.put("Authorization", "Basic " + android.util.Base64.encodeToString(
        "mobile_service_platform:mobile_service_platform_secret"
            .getBytes(java.nio.charset.StandardCharsets.UTF_8),
        android.util.Base64.NO_WRAP));
    String body = Http.postForm("berserker-auth/oauth/token", form, h).body;
    JSONObject j = new JSONObject(body);
    String t = j.optString("access_token");
    if (t.isEmpty()) throw new IllegalStateException(j.optString("message", "登录失败"));
    return t;
  }

  static JSONObject queryAll(String token, JSONObject a) throws Exception {
    JSONObject out = new JSONObject();
    Map<String, String> h = new LinkedHashMap<>();
    h.put("synjones-auth", "bearer " + token);
    h.put("Authorization", CHARGE_BASIC);

    if ("xc".equals(a.optString("campus"))) {
      JSONObject xc = a.optJSONObject("xc");
      if (xc == null) throw new IllegalStateException("缺少宣城房间绑定");
      String building = xc.optString("building", "");
      String room = xc.optString("room", "");
      JSONObject ends = xc.optJSONObject("ends");
      for (String mk : new String[]{"light", "ac"}) {
        String known = ends == null ? "" : ends.optString(mk, "");
        String[] cand = !known.isEmpty() ? new String[]{known}
            : (mk.equals("light") ? new String[]{"11", "21"} : new String[]{"12", "22"});
        Reading v = null;
        for (String end : cand) {
          Map<String, String> form = new LinkedHashMap<>();
          form.put("feeitemid", "414");
          form.put("type", "IEC");
          form.put("room", "300" + building + room + end);
          v = parseElec(Http.postForm("charge/feeitem/getThirdData", form, h).body);
          if (v != null) break;
        }
        if (v == null) throw new IllegalStateException("宣城" + ("light".equals(mk) ? "照明" : "空调") + "表查询失败");
        out.put(mk, v.val);
        out.put(mk + "Unit", v.unit);
      }
    } else {
      JSONObject hf = a.optJSONObject("hf");
      if (hf == null) throw new IllegalStateException("缺少合肥房间绑定");
      String[][] meters = {
          {"ac", hf.optString("acBuilding"), hf.optString("acRoom")},
          {"light", hf.optString("lightBuilding"), hf.optString("lightRoom")}
      };
      for (String[] m : meters) {
        if (m[1].isEmpty() || m[2].isEmpty()) throw new IllegalStateException("缺少合肥房间绑定");
        Map<String, String> form = new LinkedHashMap<>();
        form.put("feeitemid", "408");
        form.put("type", "IEC");
        form.put("campus", "1sh");
        form.put("level", "1");
        form.put("building", m[1]);
        form.put("room", m[2]);
        Reading v = parseElec(Http.postForm("charge/feeitem/getThirdData", form, h).body);
        if (v == null) throw new IllegalStateException("合肥" + ("ac".equals(m[0]) ? "空调" : "照明") + "表查询失败");
        out.put(m[0], v.val);
        out.put(m[0] + "Unit", v.unit);
      }
    }
    return out;
  }

  static final class Reading {
    final double val;
    final String unit;
    Reading(double v, String u) { val = v; unit = u; }
  }

  /** 与 js parseElec 相同：优先剩余电量(度)，其次剩余金额(元) */
  static Reading parseElec(String body) {
    if (body == null || !(body.contains("success") || body.contains("操作成功"))) return null;
    Matcher k = RE_KWH.matcher(body);
    if (k.find()) return new Reading(Double.parseDouble(k.group(1)), "kwh");
    Matcher y = RE_YUAN.matcher(body);
    if (y.find()) return new Reading(Double.parseDouble(y.group(1)), "yuan");
    return null;
  }

  static synchronized void appendSnap(Context ctx, JSONObject snap) throws Exception {
    JSONArray arr = Io.readArr(ctx, "snaps.json");
    if (arr == null) arr = new JSONArray();
    arr.put(snap);
    while (arr.length() > 800) arr.remove(0);
    Io.write(Io.file(ctx, "snaps.json"), arr.toString());
  }
}
