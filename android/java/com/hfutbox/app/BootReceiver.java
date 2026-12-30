package com.hfutbox.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** 开机后重新挂载定时任务（AlarmManager 的闹钟重启即失效） */
public class BootReceiver extends BroadcastReceiver {

  @Override
  public void onReceive(Context ctx, Intent intent) {
    if (Intent.ACTION_BOOT_COMPLETED.equals(intent.getAction())) {
      MainActivity.scheduleSync(ctx);
      Notifier.rescheduleWasherAlarmIfPending(ctx);
      Notifier.rescheduleDeadlineRemindersIfPending(ctx);
    }
  }
}
