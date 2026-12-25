package com.hfutbox.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** 洗衣完成倒计时到期广播：弹出原生取衣通知并清理闹钟记录 */
public class ReminderReceiver extends BroadcastReceiver {

  @Override
  public void onReceive(Context ctx, Intent intent) {
    if (intent == null || !Notifier.ACTION_WASHER_DONE.equals(intent.getAction())) return;
    Notifier.clearWasherAlarmRecord(ctx);
    Notifier.notifyWasherDone(ctx,
        intent.getStringExtra(Notifier.EXTRA_LABEL),
        intent.getStringExtra(Notifier.EXTRA_MODE),
        intent.getStringExtra(Notifier.EXTRA_DEV));
  }
}
