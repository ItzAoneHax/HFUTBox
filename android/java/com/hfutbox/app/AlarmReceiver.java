package com.hfutbox.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.util.Log;

/** 定时查询入口：goAsync 允许在广播里跑数秒的网络任务 */
public class AlarmReceiver extends BroadcastReceiver {

  @Override
  public void onReceive(Context ctx, Intent intent) {
    final PendingResult result = goAsync();
    new Thread(() -> {
      try {
        SyncTask.run(ctx);
        Log.i("HFUTBox", "定时同步成功");
      } catch (Exception e) {
        Log.w("HFUTBox", "定时同步失败: " + e.getMessage());
      } finally {
        result.finish();
      }
    }, "hfutbox-sync").start();
  }
}
