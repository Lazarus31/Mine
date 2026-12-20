package com.mine.finance;

import android.Manifest;
import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import org.json.JSONArray;
import org.json.JSONObject;
import java.time.Instant;

@CapacitorPlugin(name = "PlanningNotifications", permissions = {
    @Permission(alias = "notifications", strings = { Manifest.permission.POST_NOTIFICATIONS })
})
public class PlanningNotificationsPlugin extends Plugin {
    @PluginMethod
    public void enable(PluginCall call) {
        if (Build.VERSION.SDK_INT >= 33 && getPermissionState("notifications") != PermissionState.GRANTED) {
            requestPermissionForAlias("notifications", call, "notificationPermissionCallback");
            return;
        }
        finishPermission(call);
    }

    @PermissionCallback
    private void notificationPermissionCallback(PluginCall call) {
        finishPermission(call);
    }

    private void finishPermission(PluginCall call) {
        JSObject result = new JSObject();
        boolean allowed = Build.VERSION.SDK_INT < 33 || getPermissionState("notifications") == PermissionState.GRANTED;
        result.put("display", allowed ? "granted" : "denied");
        call.resolve(result);
    }

    @PluginMethod
    public void schedule(PluginCall call) {
        try {
            JSONArray notices = call.getArray("notifications");
            if (notices == null) throw new IllegalArgumentException("Missing notifications");
            for (int index = 0; index < notices.length(); index++) {
                JSONObject notice = notices.getJSONObject(index);
                int id = notice.getInt("id");
                long at = Instant.parse(notice.getJSONObject("schedule").getString("at")).toEpochMilli();
                JSONObject entry = new JSONObject();
                entry.put("id", id);
                entry.put("at", at);
                entry.put("title", notice.getString("title"));
                entry.put("body", notice.getString("body"));
                PlanningReminderReceiver.save(getContext(), id, entry);
                PlanningReminderReceiver.schedule(getContext(), id, at);
            }
            call.resolve();
        } catch (Exception error) {
            call.reject("Could not schedule reminders.", error);
        }
    }

    @PluginMethod
    public void cancel(PluginCall call) {
        try {
            JSONArray notices = call.getArray("notifications");
            if (notices != null) for (int index = 0; index < notices.length(); index++) {
                int id = notices.getJSONObject(index).getInt("id");
                AlarmManager alarms = (AlarmManager) getContext().getSystemService(Context.ALARM_SERVICE);
                alarms.cancel(PlanningReminderReceiver.pending(getContext(), id));
                PlanningReminderReceiver.save(getContext(), id, null);
            }
            call.resolve();
        } catch (Exception error) {
            call.reject("Could not cancel reminders.", error);
        }
    }
}
