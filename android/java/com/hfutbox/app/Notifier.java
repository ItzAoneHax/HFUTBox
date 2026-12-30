package com.hfutbox.app;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;

import org.json.JSONObject;

import java.util.Locale;

/**
 * 原生系统通知与本地定时提醒（零 AndroidX 依赖）：
 *  1. 后台电费巡检低于阈值时推送高优先级通知，点按直达对应电表充值页
 *  2. 洗衣机启动后定时推送取衣完成通知，支持重启后由 BootReceiver 自动恢复
 */
public class Notifier {

  static final String CH_POWER = "power_low";
  static final String CH_WASHER = "washer_done";
  static final String CH_DEADLINE = "cx_deadline";
  static final String ACTION_WASHER_DONE = "com.hfutbox.app.WASHER_DONE";
  static final String ACTION_DEADLINE_REMIND = "com.hfutbox.app.DEADLINE_REMIND";
  static final String EXTRA_LABEL = "label";
  static final String EXTRA_MODE = "mode";
  static final String EXTRA_DEV = "dev";
  static final String EXTRA_REM_ID = "rem_id";
  static final String EXTRA_TITLE = "rem_title";
  static final String EXTRA_BODY = "rem_body";
  static final String EXTRA_TAB = "rem_tab";

  private static final int ID_POWER = 2001;
  private static final int ID_WASHER = 2002;
  private static final int ID_DEADLINE_BASE = 2100;
  private static final int REQ_POWER_OPEN = 31;
  private static final int REQ_WASHER_OPEN = 32;
  private static final int REQ_WASHER_ALARM = 33;
  private static final int REQ_DEADLINE_BASE = 400;
  private static final int MAX_DEADLINE_ALARMS = 24;
  private static final long POWER_COOLDOWN_MS = 12L * 60 * 60 * 1000;
  private static final String STATE_FILE = "notify_state.json";
  private static final String WASHER_FILE = "washer_alarm.json";
  private static final String DEADLINE_FILE = "cx_reminders.json";

  static boolean canNotify(Context ctx) {
    NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
    if (nm == null || !nm.areNotificationsEnabled()) return false;
    if (Build.VERSION.SDK_INT >= 33) {
      return ctx.checkSelfPermission("android.permission.POST_NOTIFICATIONS")
          == PackageManager.PERMISSION_GRANTED;
    }
    return true;
  }

  private static void ensureChannels(Context ctx) {
    if (Build.VERSION.SDK_INT < 26) return;
    NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
    if (nm == null) return;
    NotificationChannel p = new NotificationChannel(CH_POWER, "低电费预警", NotificationManager.IMPORTANCE_HIGH);
    p.setDescription("宿舍空调或照明电费低于设定阈值时提醒充值");
    NotificationChannel w = new NotificationChannel(CH_WASHER, "洗衣完成提醒", NotificationManager.IMPORTANCE_HIGH);
    w.setDescription("洗衣倒计时结束时提醒前往取衣");
    NotificationChannel d = new NotificationChannel(CH_DEADLINE, "作业与考试提醒", NotificationManager.IMPORTANCE_HIGH);
    d.setDescription("学习通作业、考试及待办临近截止前发出系统提醒");
    nm.createNotificationChannel(p);
    nm.createNotificationChannel(w);
    nm.createNotificationChannel(d);
  }

  @SuppressWarnings("deprecation")
  private static Notification.Builder newBuilder(Context ctx, String channel) {
    if (Build.VERSION.SDK_INT >= 26) {
      return new Notification.Builder(ctx, channel);
    }
    return new Notification.Builder(ctx)
        .setPriority(Notification.PRIORITY_HIGH)
        .setDefaults(Notification.DEFAULT_ALL);
  }

  private static String fmtMeter(double val, String unit, double yuan) {
    if ("kwh".equals(unit)) {
      return String.format(Locale.CHINA, "%.2f 度（约 ¥%.2f）", val, yuan);
    }
    return String.format(Locale.CHINA, "¥%.2f", yuan);
  }

  /** 后台电费同步完成后检查是否触发低余额通知（12 小时冷却，充值恢复后重置） */
  static void notifyLowPower(Context ctx, JSONObject bal, JSONObject auth) {
    if (bal == null || auth == null) return;
    double threshold = auth.optDouble("lowThreshold", 20.0);
    if (!(threshold > 0)) return;
    double acPrice = auth.optDouble("acPrice", 0.60);
    double lightPrice = auth.optDouble("lightPrice", 0.52);
    if (!(acPrice > 0)) acPrice = 0.60;
    if (!(lightPrice > 0)) lightPrice = 0.52;

    double ac = bal.optDouble("ac", Double.NaN);
    double light = bal.optDouble("light", Double.NaN);
    String acUnit = bal.optString("acUnit", "yuan");
    String lightUnit = bal.optString("lightUnit", "yuan");
    double acYuan = Double.isNaN(ac) ? Double.NaN : ("kwh".equals(acUnit) ? ac * acPrice : ac);
    double lightYuan = Double.isNaN(light) ? Double.NaN : ("kwh".equals(lightUnit) ? light * lightPrice : light);

    boolean acLow = !Double.isNaN(acYuan) && acYuan < threshold;
    boolean lightLow = !Double.isNaN(lightYuan) && lightYuan < threshold;

    JSONObject st = Io.readObj(ctx, STATE_FILE);
    if (st == null) st = new JSONObject();

    if (!acLow && !lightLow) {
      if (!st.optString("lastLowKey").isEmpty()) {
        try {
          st.put("lastLowKey", "");
          Io.write(Io.file(ctx, STATE_FILE), st.toString());
        } catch (Exception ignored) {}
      }
      return;
    }

    if (!canNotify(ctx)) return;

    String lowKey = (acLow ? "ac" : "") + "|" + (lightLow ? "light" : "");
    long now = System.currentTimeMillis();
    if (lowKey.equals(st.optString("lastLowKey"))
        && now - st.optLong("lastPowerTs", 0L) < POWER_COOLDOWN_MS) {
      return;
    }

    String title;
    StringBuilder body = new StringBuilder();
    if (acLow && lightLow) {
      title = "宿舍空调与照明电费偏低";
      body.append("空调剩 ").append(fmtMeter(ac, acUnit, acYuan))
          .append("，照明剩 ").append(fmtMeter(light, lightUnit, lightYuan));
    } else if (acLow) {
      title = "宿舍空调用电偏低";
      body.append("空调当前剩余 ").append(fmtMeter(ac, acUnit, acYuan));
    } else {
      title = "宿舍照明用电偏低";
      body.append("照明当前剩余 ").append(fmtMeter(light, lightUnit, lightYuan));
    }
    body.append(String.format(Locale.CHINA, "，已低于 ¥%.0f 提醒阈值，点按立即充值", threshold));

    String targetTab = acLow && (!lightLow || acYuan <= lightYuan) ? "recharge:ac" : "recharge:light";
    Intent open = new Intent(ctx, MainActivity.class);
    open.putExtra(TimetableWidget.EXTRA_TAB, targetTab);
    open.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
    PendingIntent pi = PendingIntent.getActivity(ctx, REQ_POWER_OPEN, open,
        PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

    ensureChannels(ctx);
    NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
    if (nm == null) return;
    Notification n = newBuilder(ctx, CH_POWER)
        .setSmallIcon(R.drawable.ic_stat_notify)
        .setContentTitle(title)
        .setContentText(body.toString())
        .setStyle(new Notification.BigTextStyle().bigText(body.toString()))
        .setContentIntent(pi)
        .setAutoCancel(true)
        .build();
    nm.notify(ID_POWER, n);

    try {
      st.put("lastLowKey", lowKey);
      st.put("lastPowerTs", now);
      Io.write(Io.file(ctx, STATE_FILE), st.toString());
    } catch (Exception ignored) {}
  }

  /** 洗衣完成通知 */
  static void notifyWasherDone(Context ctx, String label, String modeName, String deviceNo) {
    if (!canNotify(ctx)) return;
    ensureChannels(ctx);
    NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
    if (nm == null) return;

    String who = (label != null && !label.trim().isEmpty()) ? label.trim()
        : (deviceNo != null && !deviceNo.trim().isEmpty() ? "设备 " + deviceNo.trim() : "洗衣机");
    String mode = (modeName != null && !modeName.trim().isEmpty()) ? " · " + modeName.trim() : "";
    String text = who + mode + " 预计已洗完，记得及时前往取衣";

    Intent open = new Intent(ctx, MainActivity.class);
    open.putExtra(TimetableWidget.EXTRA_TAB, "washer");
    open.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
    PendingIntent pi = PendingIntent.getActivity(ctx, REQ_WASHER_OPEN, open,
        PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

    Notification n = newBuilder(ctx, CH_WASHER)
        .setSmallIcon(R.drawable.ic_stat_notify)
        .setContentTitle("预计已洗完，记得去取衣")
        .setContentText(text)
        .setStyle(new Notification.BigTextStyle().bigText(text))
        .setContentIntent(pi)
        .setAutoCancel(true)
        .build();
    nm.notify(ID_WASHER, n);
  }

  private static PendingIntent washerAlarmIntent(Context ctx, String label, String modeName, String deviceNo) {
    Intent i = new Intent(ctx, ReminderReceiver.class);
    i.setAction(ACTION_WASHER_DONE);
    i.putExtra(EXTRA_LABEL, label == null ? "" : label);
    i.putExtra(EXTRA_MODE, modeName == null ? "" : modeName);
    i.putExtra(EXTRA_DEV, deviceNo == null ? "" : deviceNo);
    return PendingIntent.getBroadcast(ctx, REQ_WASHER_ALARM, i,
        PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
  }

  /** 预约洗衣完成闹钟（使用 setAndAllowWhileIdle，无需 Android 12+ 精确闹钟特权） */
  static void scheduleWasherAlarm(Context ctx, long triggerAtMs, String label, String modeName, String deviceNo) {
    if (triggerAtMs <= System.currentTimeMillis() + 5000L) return;
    try {
      JSONObject obj = new JSONObject();
      obj.put("endAt", triggerAtMs);
      obj.put("label", label == null ? "" : label);
      obj.put("modeName", modeName == null ? "" : modeName);
      obj.put("deviceNo", deviceNo == null ? "" : deviceNo);
      Io.write(Io.file(ctx, WASHER_FILE), obj.toString());
    } catch (Exception ignored) {}

    AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
    if (am == null) return;
    PendingIntent pi = washerAlarmIntent(ctx, label, modeName, deviceNo);
    if (Build.VERSION.SDK_INT >= 23) {
      am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAtMs, pi);
    } else {
      am.set(AlarmManager.RTC_WAKEUP, triggerAtMs, pi);
    }
  }

  static void cancelWasherAlarm(Context ctx) {
    AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
    if (am != null) {
      am.cancel(washerAlarmIntent(ctx, "", "", ""));
    }
    clearWasherAlarmRecord(ctx);
  }

  static void clearWasherAlarmRecord(Context ctx) {
    try {
      java.io.File f = Io.file(ctx, WASHER_FILE);
      if (f.exists()) f.delete();
    } catch (Exception ignored) {}
  }

  static void rescheduleWasherAlarmIfPending(Context ctx) {
    JSONObject obj = Io.readObj(ctx, WASHER_FILE);
    if (obj == null) return;
    long endAt = obj.optLong("endAt", 0L);
    if (endAt <= System.currentTimeMillis()) {
      clearWasherAlarmRecord(ctx);
      return;
    }
    scheduleWasherAlarm(ctx, endAt, obj.optString("label"), obj.optString("modeName"), obj.optString("deviceNo"));
  }

  private static PendingIntent deadlineAlarmIntent(Context ctx, int slot, String remId, String title, String body, String tab) {
    Intent i = new Intent(ctx, ReminderReceiver.class);
    i.setAction(ACTION_DEADLINE_REMIND);
    i.putExtra(EXTRA_REM_ID, remId == null ? "" : remId);
    i.putExtra(EXTRA_TITLE, title == null ? "" : title);
    i.putExtra(EXTRA_BODY, body == null ? "" : body);
    i.putExtra(EXTRA_TAB, (tab == null || tab.isEmpty()) ? "cx" : tab);
    return PendingIntent.getBroadcast(ctx, REQ_DEADLINE_BASE + slot, i,
        PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
  }

  /** 批量同步截止提醒闹钟（自动清理旧槽位，最多挂载 24 条未来提醒） */
  static void syncDeadlineReminders(Context ctx, String jsonArrayStr) {
    AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
    if (am != null) {
      for (int slot = 0; slot < MAX_DEADLINE_ALARMS; slot++) {
        am.cancel(deadlineAlarmIntent(ctx, slot, "", "", "", "cx"));
      }
    }
    org.json.JSONArray kept = new org.json.JSONArray();
    long now = System.currentTimeMillis();
    try {
      org.json.JSONArray arr = (jsonArrayStr == null || jsonArrayStr.isEmpty())
          ? new org.json.JSONArray() : new org.json.JSONArray(jsonArrayStr);
      int slot = 0;
      for (int i = 0; i < arr.length() && slot < MAX_DEADLINE_ALARMS; i++) {
        JSONObject item = arr.optJSONObject(i);
        if (item == null) continue;
        long triggerAt = item.optLong("triggerAt", 0L);
        if (triggerAt <= now + 5000L) continue;
        String id = item.optString("id", "d" + slot);
        String title = item.optString("title", "作业截止提醒");
        String body = item.optString("body", "");
        String tab = item.optString("tab", "cx");
        if (am != null) {
          PendingIntent pi = deadlineAlarmIntent(ctx, slot, id, title, body, tab);
          if (Build.VERSION.SDK_INT >= 23) {
            am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAt, pi);
          } else {
            am.set(AlarmManager.RTC_WAKEUP, triggerAt, pi);
          }
        }
        kept.put(item);
        slot++;
      }
      Io.write(Io.file(ctx, DEADLINE_FILE), kept.toString());
    } catch (Exception ignored) {}
  }

  static void notifyDeadline(Context ctx, String remId, String title, String body, String tab) {
    if (!canNotify(ctx)) return;
    ensureChannels(ctx);
    NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
    if (nm == null) return;
    Intent open = new Intent(ctx, MainActivity.class);
    open.putExtra(TimetableWidget.EXTRA_TAB, (tab == null || tab.isEmpty()) ? "cx" : tab);
    open.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
    int nid = ID_DEADLINE_BASE + (Math.abs((remId == null ? "" : remId).hashCode()) % 90);
    PendingIntent pi = PendingIntent.getActivity(ctx, nid, open,
        PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    String t = (title != null && !title.trim().isEmpty()) ? title.trim() : "作业即将截止";
    String b = body == null ? "" : body.trim();
    Notification n = newBuilder(ctx, CH_DEADLINE)
        .setSmallIcon(R.drawable.ic_stat_notify)
        .setContentTitle(t)
        .setContentText(b)
        .setStyle(new Notification.BigTextStyle().bigText(b))
        .setContentIntent(pi)
        .setAutoCancel(true)
        .build();
    nm.notify(nid, n);
  }

  static void rescheduleDeadlineRemindersIfPending(Context ctx) {
    org.json.JSONArray arr = Io.readArr(ctx, DEADLINE_FILE);
    if (arr != null && arr.length() > 0) {
      syncDeadlineReminders(ctx, arr.toString());
    }
  }
}
