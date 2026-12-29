package com.hfutbox.app;

import android.content.Context;
import android.content.Intent;
import android.graphics.Color;
import android.view.View;
import android.widget.RemoteViews;
import android.widget.RemoteViewsService;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.Calendar;
import java.util.Locale;

/** 课次列表数据源（运行在小组件宿主 launcher 进程）：RemoteViews 的 ListView
 * 行不能由 AppWidgetProvider 逐个 setTextView，必须经本 Factory 逐行构造。
 *
 * 数据传递：launcher 进程读不了应用私有 files 目录，也无需为此暴露
 * ContentProvider——当天课表 JSON 由 TimetableWidget.build 塞进 service
 * Intent extras（仅几 KB，binder 安全），跨天翻转时由 widget 重建携带新数据。
 * 行渲染规则与页内一致：时间列课程色；名称按时段着色（进行中=课程色 /
 * 已结束=灰 / 未开始=正文）；有教室显示教室，无教室该行隐藏不显示时段。 */
public class TimetableViewsService extends RemoteViewsService {
  static final String EXTRA_DAY = "day";

  @Override
  public RemoteViewsFactory onGetViewFactory(Intent intent) {
    return new Factory(getApplicationContext(), intent.getStringExtra(EXTRA_DAY));
  }

  static class Factory implements RemoteViewsService.RemoteViewsFactory {
    private final Context ctx;
    private final String dayJson;
    private JSONArray courses = new JSONArray();
    private int nowMin;   // 绑定时刻的快照（列表不按分钟刷新，着色近似即可）

    Factory(Context ctx, String dayJson) {
      this.ctx = ctx;
      this.dayJson = dayJson;
    }

    @Override public void onCreate() { }
    @Override public void onDestroy() { }

    @Override public void onDataSetChanged() {
      courses = new JSONArray();
      try {
        JSONArray list = new JSONObject(dayJson == null ? "" : dayJson).optJSONArray("courses");
        if (list != null) courses = list;
      } catch (Exception e) { /* 解析失败保持空列表，空态由 setEmptyView 兜底 */ }
      Calendar now = Calendar.getInstance();
      nowMin = now.get(Calendar.HOUR_OF_DAY) * 60 + now.get(Calendar.MINUTE);
    }

    @Override public int getCount() { return courses.length(); }

    @Override public RemoteViews getViewAt(int pos) {
      RemoteViews v = new RemoteViews(ctx.getPackageName(), R.layout.widget_timetable_item);
      JSONObject c = courses.optJSONObject(pos);
      if (c == null) return v;
      int s = c.optInt("s", -1), e = c.optInt("e", -1);
      int col = parse(c.optString("c", ""), ctx.getColor(R.color.w_accent));
      v.setTextViewText(R.id.w_time, hm(s));
      v.setTextColor(R.id.w_time, col);
      v.setTextViewText(R.id.w_name, c.optString("n", ""));
      String room = c.optString("r", "");
      if (c.optBoolean("conflict")) room = room.isEmpty() ? "时间重叠" : "时间重叠 · " + room;
      if (room.isEmpty()) {
        v.setViewVisibility(R.id.w_meta, View.GONE);
      } else {
        v.setViewVisibility(R.id.w_meta, View.VISIBLE);
        v.setTextViewText(R.id.w_meta, room);
      }
      int sm = mins(s), em = mins(e);
      if (s >= 0 && nowMin >= sm && (e < 0 || nowMin < em)) {
        v.setTextColor(R.id.w_name, col);
      } else if (s >= 0 && nowMin >= em) {
        v.setTextColor(R.id.w_name, ctx.getColor(R.color.w_sub));
      } else {
        v.setTextColor(R.id.w_name, ctx.getColor(R.color.w_text));
      }
      v.setOnClickFillInIntent(R.id.w_item, new Intent());   // 配合 template 深链进课表
      return v;
    }

    @Override public long getItemId(int pos) { return pos; }
    @Override public boolean hasStableIds() { return false; }
    @Override public int getViewTypeCount() { return 1; }
    @Override public RemoteViews getLoadingView() { return null; }

    private static int parse(String hex, int fallback) {
      try {
        return Color.parseColor(hex);
      } catch (Exception e) {
        return fallback;
      }
    }

    private static String hm(int v) {
      if (v < 0) return "";
      return String.format(Locale.CHINA, "%02d:%02d", v / 100, v % 100);
    }

    private static int mins(int v) {
      return v < 0 ? 0 : v / 100 * 60 + v % 100;
    }
  }
}
