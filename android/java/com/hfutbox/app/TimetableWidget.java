package com.hfutbox.app;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.view.View;
import android.widget.RemoteViews;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.Calendar;
import java.util.Locale;

/** 桌面小组件（2×2 ~ 4×5 可拉伸，课次列表可滚动）：今日课表。
 *
 * 数据链路：网页侧把「自今天起 21 天」的课表（含考试/自定义日程/调课叠加、
 * 休息日/上课日/学校通知日视图）经 Bridge.pushTimetable 落盘到 widget_timetable.json，结构：
 *   {v:2, updated:ts, days:[{date:'2026-10-01', wk:'周四', week:'第4周',
 *                            holiday:{label:'国庆节'}|null,
 *                            courses:[{n:课程名, s:开始hhmm, e:结束hhmm,
 *                                      r:教室, c:色值, t:类型}]}]}
 * 原生每次刷新都按「今天」现取现渲染，跨天翻转由系统 30 分钟周期刷新兜底，
 * 不依赖应用进程是否存活。课次行由 TimetableViewsService 在 launcher 进程
 * 渲染（当天数据经 Intent extras 传入），列表随小组件高度自适应显示行数、
 * 超出滚动，无「还有 N 节」截断。点按任意区域深链打开课程表页。 */
public class TimetableWidget extends AppWidgetProvider {

  static final String FILE = "widget_timetable.json";
  static final String EXTRA_TAB = "tab";

  @Override
  public void onUpdate(Context ctx, AppWidgetManager m, int[] ids) {
    for (int id : ids) m.updateAppWidget(id, build(ctx));
  }

  @Override
  public void onEnabled(Context ctx) {
    updateAll(ctx);
  }

  /** 跨天/系统时间变更后立即翻面（部分系统的隐式广播受省电限制不投递，
   * 由 updatePeriodMillis 的 30 分钟周期兜底，不影响正确性） */
  @Override
  public void onReceive(Context ctx, Intent i) {
    super.onReceive(ctx, i);
    String a = i.getAction();
    if (Intent.ACTION_DATE_CHANGED.equals(a) || Intent.ACTION_TIME_CHANGED.equals(a)
        || Intent.ACTION_TIMEZONE_CHANGED.equals(a)) {
      updateAll(ctx);
    }
  }

  /** 网页推送新数据后由 Bridge 调用：刷新全部实例 */
  static void updateAll(Context ctx) {
    AppWidgetManager m = AppWidgetManager.getInstance(ctx);
    int[] ids = m.getAppWidgetIds(new ComponentName(ctx, TimetableWidget.class));
    for (int id : ids) m.updateAppWidget(id, build(ctx));
  }

  static RemoteViews build(Context ctx) {
    RemoteViews v = new RemoteViews(ctx.getPackageName(), R.layout.widget_timetable_v2);
    Intent open = new Intent(ctx, MainActivity.class);
    open.putExtra(EXTRA_TAB, "timetable");
    open.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
    PendingIntent pi = PendingIntent.getActivity(ctx, 2, open,
        PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    v.setOnClickPendingIntent(R.id.widget_root, pi);   // 头部等非列表区域
    /* 课次列表：数据源跑在 launcher 进程，当天 JSON 经 extras 传入 */
    JSONObject payload = null;
    try {
      payload = Io.readObj(ctx, FILE);
    } catch (Exception e) { /* 数据异常走空态 */ }
    JSONObject day = pickToday(payload);
    Intent svc = new Intent(ctx, TimetableViewsService.class);
    if (day != null) svc.putExtra(TimetableViewsService.EXTRA_DAY, day.toString());
    v.setRemoteAdapter(R.id.w_courses, svc);
    v.setEmptyView(R.id.w_courses, R.id.w_empty);
    v.setPendingIntentTemplate(R.id.w_courses, pi);   // item 点击（Factory 填 fill-in）
    try {
      fillHeader(v, day, payload);
    } catch (Exception e) {
      // 数据异常时保留空态文案，绝不让异常冒泡到小组件宿主
    }
    return v;
  }

  /** 头部与空态（列表本体由 TimetableViewsService 渲染） */
  private static void fillHeader(RemoteViews v, JSONObject day, JSONObject payload) {
    JSONArray courses = day == null ? null : day.optJSONArray("courses");
    int n = courses == null ? 0 : courses.length();

    Calendar now = Calendar.getInstance();
    String dateLine = String.format(Locale.CHINA, "%d月%d日 %s",
        now.get(Calendar.MONTH) + 1, now.get(Calendar.DAY_OF_MONTH),
        day == null ? "" : day.optString("wk", ""));
    String week = day == null ? "" : day.optString("week", "");
    if (!week.isEmpty()) dateLine += " · " + week;
    /* 日历层标记：label 由网页侧日视图生成（休息名 / 补班 / 按周X），页内同源 */
    JSONObject hol = day == null ? null : day.optJSONObject("holiday");
    if (hol != null) {
      String lb = hol.optString("label", "");
      if (!lb.isEmpty()) dateLine += " · " + lb;
    }
    String state = day == null ? "" : day.optString("status", "missing");
    long synced = day == null ? 0 : day.optLong("updated", 0);
    String hint = "";
    if ("missing".equals(state)) hint = "课表尚未同步";
    else if ("outside".equals(state)) hint = "当前日期不在已同步学期内";
    else if ("stale".equals(state) || ("ready".equals(state) &&
        (synced <= 0 || System.currentTimeMillis() - synced >= 86400000L))) {
      hint = "本地课表" + (synced > 0 ? " · " + android.text.format.DateFormat.format("M-d HH:mm", synced) : "");
    }
    if (n > 0 && !hint.isEmpty()) dateLine = hint + " · " + dateLine;
    v.setTextViewText(R.id.w_date, dateLine.trim());

    v.setViewVisibility(R.id.w_empty, n > 0 ? View.GONE : View.VISIBLE);
    if (n == 0) {
      JSONArray all = payload == null ? null : payload.optJSONArray("days");
      boolean stale = all != null && all.length() > 0;   // 有数据但今天不在推送范围内
      v.setTextViewText(R.id.w_empty, day == null
          ? (stale ? "课表数据已过期\n打开应用更新课表" : "未获取课表\n打开工大盒子查看课表")
          : !hint.isEmpty() ? hint + "\n点按查看课表" : "今日没有课程\n点按查看整周课表");
    }
  }

  /** days 里找 date == 今天 的条目（无数据/超出推送范围返回 null） */
  private static JSONObject pickToday(JSONObject payload) {
    if (payload == null) return null;
    JSONArray days = payload.optJSONArray("days");
    if (days == null) return null;
    Calendar now = Calendar.getInstance();
    String key = String.format(Locale.CHINA, "%04d-%02d-%02d",
        now.get(Calendar.YEAR), now.get(Calendar.MONTH) + 1, now.get(Calendar.DAY_OF_MONTH));
    for (int i = 0; i < days.length(); i++) {
      JSONObject d = days.optJSONObject(i);
      if (d != null && key.equals(d.optString("date"))) return d;
    }
    return null;
  }
}
