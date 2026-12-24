package com.mine.finance;

import android.Manifest;
import android.database.Cursor;
import android.net.Uri;
import android.util.Log;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.Locale;
import java.util.regex.Pattern;

@CapacitorPlugin(
    name = "SmsInbox",
    permissions = {
        @Permission(alias = "sms", strings = { Manifest.permission.READ_SMS })
    }
)
public class SmsInboxPlugin extends Plugin {
    private static final String[] SMS_COLUMNS = { "_id", "address", "body", "date" };
    private static final Pattern AMOUNT = Pattern.compile(
        "(?i)(?:\\b(?:ETB|Birr|Br)\\s*[\\d,]+(?:\\.\\d{1,2})?|\\b[\\d,]+(?:\\.\\d{1,2})?\\s*(?:ETB|Birr|Br)\\b|\\bamount\\s*(?:is|:)?\\s*[\\d,]+)"
    );
    private static final Pattern DIRECTION = Pattern.compile(
        "(?i)\\b(received|credited|deposit(?:ed)?|refund(?:ed)?|sent|debited|deducted|charged|withdraw(?:n|al)|cash out|paid|purchase(?:d|s)?|payment|transferred|bought|recharged|airtime|data|bundle|package)\\b|ገቢ|ወጪ|ተቀበለ|ተከፈለ|ተቀነሰ"
    );
    private static final Pattern CBE_WORD = Pattern.compile("\\bcbe\\b");
    private static final Pattern BOA_WORD = Pattern.compile("\\bboa\\b");
    private static final Pattern FAILED = Pattern.compile(
        "\\b(?:insufficient\\s+(?:account\\s+)?(?:balance|funds)|(?:transaction|payment|transfer|withdrawal)\\s+(?:has\\s+)?(?:failed|declined|rejected|unsuccessful)|(?:failed|declined|rejected|unsuccessful)\\s+(?:transaction|payment|transfer|withdrawal))\\b",
        Pattern.CASE_INSENSITIVE
    );

    @PluginMethod
    public void scan(PluginCall call) {
        if (getPermissionState("sms") != PermissionState.GRANTED) {
            requestPermissionForAlias("sms", call, "smsPermissionCallback");
            return;
        }
        scanInbox(call, 0L);
    }

    @PluginMethod
    public void scanGranted(PluginCall call) {
        if (getPermissionState("sms") != PermissionState.GRANTED) {
            JSObject result = new JSObject();
            result.put("messages", new JSArray());
            result.put("permissionGranted", false);
            call.resolve(result);
            return;
        }
        scanInbox(call, Math.max(0L, call.getLong("since", 0L)));
    }

    @PermissionCallback
    private void smsPermissionCallback(PluginCall call) {
        if (getPermissionState("sms") != PermissionState.GRANTED) {
            call.reject("SMS permission was denied. You can still paste or import a file.");
            return;
        }
        scanInbox(call, 0L);
    }

    private void scanInbox(PluginCall call, long since) {
        JSArray messages = new JSArray();
        Uri inbox = Uri.parse("content://sms/inbox");
        try (Cursor cursor = getContext().getContentResolver().query(
            inbox,
            SMS_COLUMNS,
            since > 0 ? "date >= ?" : null,
            since > 0 ? new String[] { Long.toString(since) } : null,
            "date DESC"
        )) {
            if (cursor == null) {
                call.reject("Android could not open the SMS inbox.");
                return;
            }
            int idColumn = cursor.getColumnIndexOrThrow("_id");
            int addressColumn = cursor.getColumnIndexOrThrow("address");
            int bodyColumn = cursor.getColumnIndexOrThrow("body");
            int dateColumn = cursor.getColumnIndexOrThrow("date");
            while (cursor.moveToNext()) {
                String address = cursor.getString(addressColumn);
                String body = cursor.getString(bodyColumn);
                if ((!isSupportedSender(address) && !isKnownProviderMessage(body)) || !isTransactionMessage(body)) continue;
                JSObject sms = new JSObject();
                sms.put("messageId", cursor.getString(idColumn));
                sms.put("senderId", address);
                sms.put("body", body);
                sms.put("timestamp", cursor.getLong(dateColumn));
                messages.put(sms);
            }
            JSObject result = new JSObject();
            result.put("messages", messages);
            result.put("permissionGranted", true);
            call.resolve(result);
        } catch (Exception exception) {
            Log.e("MineSmsInbox", "Unable to scan SMS inbox", exception);
            call.reject("Unable to read the SMS inbox. You can still paste or import a file.", exception);
        }
    }

    private boolean isSupportedSender(String sender) {
        if (sender == null) return false;
        String normalized = sender.trim().toUpperCase(Locale.ROOT);
        String digits = normalized.replaceAll("\\D", "");
        if ("CBE".equals(normalized) || "BOA".equals(normalized) || "127".equals(digits)) return true;
        String searchable = normalized.toLowerCase(Locale.ROOT);
        return searchable.contains("telebirr")
            || searchable.contains("commercial bank of ethiopia")
            || searchable.contains("abyssinia")
            || searchable.contains("dashen");
    }

    private boolean isKnownProviderMessage(String body) {
        if (body == null) return false;
        String searchable = body.toLowerCase(Locale.ROOT);
        return searchable.contains("telebirr")
            || searchable.contains("ethio telecom")
            || searchable.contains("ethiotelecom")
            || searchable.contains("commercial bank of ethiopia")
            || CBE_WORD.matcher(searchable).find()
            || searchable.contains("bank of abyssinia")
            || BOA_WORD.matcher(searchable).find()
            || searchable.contains("dashen");
    }

    private boolean isTransactionMessage(String body) {
        return body != null
            && !FAILED.matcher(body).find()
            && AMOUNT.matcher(body).find() && DIRECTION.matcher(body).find();
    }
}
