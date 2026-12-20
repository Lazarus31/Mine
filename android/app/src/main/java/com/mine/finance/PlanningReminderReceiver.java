package com.mine.finance;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import org.json.JSONObject;
import java.util.Map;

public class PlanningReminderReceiver extends BroadcastReceiver {
    private static final String CHANNEL = "mine_planning";
    private static final String STORE = "mine_planning_reminders";

    static PendingIntent pending(Context context, int id) {
        Intent intent = new Intent(context, PlanningReminderReceiver.class);
        intent.putExtra("id", id);
        return PendingIntent.getBroadcast(context, id, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    static void schedule(Context context, int id, long at) {
        AlarmManager alarms = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, Math.max(at, System.currentTimeMillis() + 1000), pending(context, id));
    }

    static synchronized void save(Context context, int id, JSONObject entry) {
        SharedPreferences.Editor editor = context.getSharedPreferences(STORE, Context.MODE_PRIVATE).edit();
        if (entry == null) editor.remove(String.valueOf(id));
        else editor.putString(String.valueOf(id), entry.toString());
        editor.apply();
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        SharedPreferences store = context.getSharedPreferences(STORE, Context.MODE_PRIVATE);
        if (Intent.ACTION_BOOT_COMPLETED.equals(intent.getAction())) {
            for (Map.Entry<String, ?> row : store.getAll().entrySet()) {
                try {
                    JSONObject entry = new JSONObject(String.valueOf(row.getValue()));
                    long at = entry.getLong("at");
                    int id = entry.getInt("id");
                    if (at > System.currentTimeMillis()) schedule(context, id, at);
                    else save(context, id, null);
                } catch (Exception ignored) { }
            }
            return;
        }
        int id = intent.getIntExtra("id", 0);
        String stored = store.getString(String.valueOf(id), null);
        if (stored == null) return;
        save(context, id, null);
        try {
            JSONObject entry = new JSONObject(stored);
            NotificationManager manager = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
            if (Build.VERSION.SDK_INT >= 26) {
                manager.createNotificationChannel(new NotificationChannel(CHANNEL, "Financial reminders", NotificationManager.IMPORTANCE_DEFAULT));
            }
            Intent open = new Intent(context, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
            PendingIntent tap = PendingIntent.getActivity(context, 0, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            Notification.Builder builder = new Notification.Builder(context, CHANNEL)
                .setSmallIcon(android.R.drawable.ic_dialog_info)
                .setContentTitle(entry.getString("title"))
                .setContentText(entry.getString("body"))
                .setContentIntent(tap)
                .setAutoCancel(true);
            manager.notify(id, builder.build());
        } catch (Exception ignored) {
            // Notification permission may have been revoked.
        }
    }
}
