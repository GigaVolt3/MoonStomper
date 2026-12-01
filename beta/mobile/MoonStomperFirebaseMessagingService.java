package com.moonstomper.chat;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.media.AudioAttributes;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.service.notification.StatusBarNotification;
import android.util.Log;
import android.webkit.CookieManager;
import android.webkit.WebView;
import androidx.annotation.NonNull;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.app.RemoteInput;
import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Executors;
import org.json.JSONArray;
import org.json.JSONObject;

















public class MoonStomperFirebaseMessagingService extends FirebaseMessagingService {

    private static final String TAG = "MoonStomperFCM";
    public static final String CHANNEL_ID = "messages";

    private static final int MAX_INBOX_LINES = 5;
    public static final String PREFS_NAME = "moonstomper_fcm_prefs";
    public static final String KEY_FCM_TOKEN = "fcm_token";
    public static final String KEY_BACKEND_HOST = "backend_host";
    public static final String KEY_USER_ID = "current_user_id";
    public static final String KEY_DEVICE_ID = "device_id";
    public static final String KEY_REG_PENDING = "reg_pending";
    public static final String KEY_REG_AT = "reg_at";
    public static final String KEY_REG_CODE = "reg_code";
    public static final String KEY_LAST_MSG_AT = "last_msg_at";
    public static final String KEY_LAST_DISPLAY_AT = "last_display_at";
    public static final String KEY_LAST_TAP_AT = "last_tap_at";
    public static final String DEFAULT_HOST = "https://moonstomper.onrender.com";


    public static void createNotificationChannel(Context context) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager nm = context.getSystemService(NotificationManager.class);
            if (nm != null && nm.getNotificationChannel(CHANNEL_ID) == null) {
                NotificationChannel channel = new NotificationChannel(
                    CHANNEL_ID,
                    "Chat Messages",
                    NotificationManager.IMPORTANCE_HIGH
                );
                channel.setDescription("Notifications for mentions, replies, and chat messages");
                channel.enableLights(true);
                channel.setLightColor(0xFFFBBF24);
                channel.enableVibration(true);
                channel.setVibrationPattern(new long[]{0, 250, 150, 250});
                channel.setLockscreenVisibility(NotificationCompat.VISIBILITY_PRIVATE);

                AudioAttributes audioAttributes = new AudioAttributes.Builder()
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                    .setUsage(AudioAttributes.USAGE_NOTIFICATION)
                    .build();
                channel.setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION), audioAttributes);

                nm.createNotificationChannel(channel);
                Log.i(TAG, "Notification channel '" + CHANNEL_ID + "' created.");
            }
        }
    }


    public static String deviceId(Context context) {
        SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        String id = prefs.getString(KEY_DEVICE_ID, null);
        if (id == null || id.isEmpty()) {
            id = UUID.randomUUID().toString();
            prefs.edit().putString(KEY_DEVICE_ID, id).apply();
        }
        return id;
    }


    private static String sessionCookie(String host) {
        if (host == null || !host.startsWith("http")) return null;
        try {
            String cookie = CookieManager.getInstance().getCookie(host);
            if (cookie != null && (cookie.contains("jwt_token") || cookie.contains("connect.sid"))) {
                return cookie;
            }
        } catch (Exception ignored) {}
        return null;
    }


    private static List<String> candidateHosts(Context context, String targetHost) {
        LinkedHashSet<String> hosts = new LinkedHashSet<>();
        if (targetHost != null && targetHost.startsWith("http")) hosts.add(targetHost.trim());
        SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        String stored = prefs.getString(KEY_BACKEND_HOST, null);
        if (stored != null && stored.startsWith("http")) hosts.add(stored);
        MainActivity activity = MainActivity.getInstance();
        if (activity != null) {
            String origin = activity.getWebViewOrigin();
            if (origin != null) hosts.add(origin);
        }
        hosts.add(DEFAULT_HOST);
        return new ArrayList<>(hosts);
    }

    private static int postJson(String urlString, String cookie, JSONObject body) throws Exception {
        URL url = new URL(urlString);
        HttpURLConnection conn = (HttpURLConnection) url.openConnection();
        conn.setRequestMethod("POST");
        conn.setConnectTimeout(10000);
        conn.setReadTimeout(10000);
        conn.setDoOutput(true);
        conn.setRequestProperty("Content-Type", "application/json; charset=UTF-8");
        conn.setRequestProperty("Cookie", cookie);
        byte[] out = body.toString().getBytes(StandardCharsets.UTF_8);
        try (OutputStream os = conn.getOutputStream()) {
            os.write(out);
        }
        int code = conn.getResponseCode();
        conn.disconnect();
        return code;
    }

    private static int deleteJson(String urlString, String cookie, JSONObject body) throws Exception {
        URL url = new URL(urlString);
        HttpURLConnection conn = (HttpURLConnection) url.openConnection();
        conn.setRequestMethod("DELETE");
        conn.setConnectTimeout(10000);
        conn.setReadTimeout(10000);
        conn.setDoOutput(true);
        conn.setRequestProperty("Content-Type", "application/json; charset=UTF-8");
        if (cookie != null) conn.setRequestProperty("Cookie", cookie);
        byte[] out = body.toString().getBytes(StandardCharsets.UTF_8);
        try (OutputStream os = conn.getOutputStream()) {
            os.write(out);
        }
        int code = conn.getResponseCode();
        conn.disconnect();
        return code;
    }

    @Override
    public void onNewToken(@NonNull String token) {
        super.onNewToken(token);
        Log.i(TAG, "FCM onNewToken: " + preview(token));

        SharedPreferences prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        prefs.edit()
            .putString(KEY_FCM_TOKEN, token)
            .putLong("token_updated_at", System.currentTimeMillis())
            .putBoolean(KEY_REG_PENDING, true)
            .apply();

        MainActivity activity = MainActivity.getInstance();
        if (activity != null) {
            activity.onFcmTokenReceived(token);
        }
        registerTokenWithBackend(this, token, null);
    }

    @Override
    public void onMessageReceived(@NonNull RemoteMessage remoteMessage) {
        super.onMessageReceived(remoteMessage);
        Map<String, String> data = remoteMessage.getData();

        String title = remoteMessage.getNotification() != null ? remoteMessage.getNotification().getTitle() : null;
        String body = remoteMessage.getNotification() != null ? remoteMessage.getNotification().getBody() : null;
        String guildId = data != null ? emptyToNull(data.get("guildId")) : null;
        String channelId = data != null ? emptyToNull(data.get("channelId")) : null;
        String messageId = data != null ? emptyToNull(data.get("messageId")) : null;
        String notifId = data != null ? emptyToNull(data.get("notificationId")) : null;
        String rawPayload = data != null ? emptyToNull(data.get("payload")) : null;

        if (rawPayload != null) {
            try {
                JSONObject payload = new JSONObject(rawPayload);
                if (title == null || title.isEmpty()) title = payload.optString("title", null);
                if (body == null || body.isEmpty()) body = payload.optString("message", null);
                if (guildId == null) guildId = emptyToNull(payload.optString("guildId", null));
                if (channelId == null) channelId = emptyToNull(payload.optString("channelId", null));
                if (messageId == null) messageId = emptyToNull(payload.optString("messageId", null));
            } catch (Exception ignored) {}
        }
        if (title == null || title.trim().isEmpty()) title = "MoonStomper Chat";
        if (body == null || body.trim().isEmpty()) body = "New message received";

        SharedPreferences prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        prefs.edit().putLong(KEY_LAST_MSG_AT, System.currentTimeMillis()).apply();


        if (MainActivity.isAppInForeground() && MainActivity.isViewingChannel(guildId, channelId)) {
            Log.d(TAG, "Suppressed tray notification for active channel " + channelId);
            return;
        }

        final String fTitle = title, fBody = body;
        final String fGuild = guildId, fChan = channelId, fMsg = messageId, fNotifId = notifId, fPayload = rawPayload;

        if (!MainActivity.isAppInForeground()) {



            displayNotification(this, fTitle, fBody, fGuild, fChan, fMsg, fPayload, fNotifId);
            return;
        }



        new Handler(Looper.getMainLooper()).postDelayed(
            () -> displayUnlessJsPresented(fNotifId, fTitle, fBody, fGuild, fChan, fMsg, fPayload), 700);
    }

    private void displayUnlessJsPresented(String notifId, String title, String body,
                                          String guildId, String channelId, String messageId, String rawPayload) {
        if (notifId == null) {
            displayNotification(this, title, body, guildId, channelId, messageId, rawPayload, notifId);
            return;
        }
        MainActivity activity = MainActivity.getInstance();
        WebView wv = (activity != null && activity.getBridge() != null) ? activity.getBridge().getWebView() : null;
        if (wv == null) {
            displayNotification(this, title, body, guildId, channelId, messageId, rawPayload, notifId);
            return;
        }
        final String id = notifId.replace("\\", "").replace("'", "").replace("\"", "");
        String js = "(function(){try{return String(!!(window.MoonStomperHasPresented && window.MoonStomperHasPresented('" + id + "')))}catch(e){return 'false'}})()";
        try {
            wv.evaluateJavascript(js, result -> {
                String r = result != null ? result.replace("\"", "") : "";
                if ("true".equals(r)) {
                    Log.d(TAG, "JS already alerted for " + id + "; skipping native tray");
                } else {
                    displayNotification(this, title, body, guildId, channelId, messageId, rawPayload, notifId);
                }
            });
        } catch (Exception e) {
            displayNotification(this, title, body, guildId, channelId, messageId, rawPayload, notifId);
        }
    }











    public static void displayNotification(Context context, String title, String body,
                                           String guildId, String channelId, String messageId,
                                           String rawPayload, String notifId) {
        createNotificationChannel(context);

        boolean grouped = channelId != null && !channelId.isEmpty();
        String tag = grouped
            ? ("chan_" + channelId)
            : ("ntf_" + (notifId != null ? notifId : String.valueOf(System.currentTimeMillis())));
        int notifIdInt = tag.hashCode();

        Intent intent = new Intent(context, MainActivity.class);
        intent.setAction("OPEN_ACTIVITY");
        intent.addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        if (guildId != null && !guildId.isEmpty()) intent.putExtra("guildId", guildId);
        if (channelId != null && !channelId.isEmpty()) intent.putExtra("channelId", channelId);
        if (messageId != null && !messageId.isEmpty()) intent.putExtra("messageId", messageId);
        if (rawPayload != null) intent.putExtra("payload", rawPayload);
        if (notifId != null) intent.putExtra("notificationId", notifId);
        if (channelId != null && !channelId.isEmpty()) intent.putExtra("deepLink",
            "{\"channelId\":\"" + channelId + "\",\"guildId\":\"" + (guildId == null ? "" : guildId)
            + "\",\"messageId\":\"" + (messageId == null ? "" : messageId) + "\"}");

        int reqCode = notifIdInt;
        int pendingFlags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            pendingFlags |= PendingIntent.FLAG_IMMUTABLE;
        }
        PendingIntent pendingIntent = PendingIntent.getActivity(context, reqCode, intent, pendingFlags);

        SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        String inboxKey = "inbox_" + tag;
        String countKey = "count_" + tag;





        List<String> lines = new ArrayList<>();
        int total = 1;
        boolean alreadyPosted = false;
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                NotificationManager nm = context.getSystemService(NotificationManager.class);
                if (nm != null) {
                    for (StatusBarNotification sbn : nm.getActiveNotifications()) {
                        if (tag.equals(sbn.getTag()) && sbn.getId() == notifIdInt) {
                            alreadyPosted = true;
                            break;
                        }
                    }
                }
            }
        } catch (Exception ignored) {}
        if (alreadyPosted) {
            try {
                String raw = prefs.getString(inboxKey, null);
                if (raw != null) {
                    JSONArray arr = new JSONArray(raw);
                    for (int i = 0; i < arr.length(); i++) lines.add(arr.optString(i));
                }
            } catch (Exception ignored) {}
            total = prefs.getInt(countKey, Math.max(1, lines.size())) + 1;
        }
        lines.add(body);
        while (lines.size() > MAX_INBOX_LINES) lines.remove(0);
        try {
            JSONArray arr = new JSONArray();
            for (String l : lines) arr.put(l);
            prefs.edit().putString(inboxKey, arr.toString()).putInt(countKey, total).apply();
        } catch (Exception ignored) {}

        NotificationCompat.Builder builder = new NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_moon)
            .setColor(0xFFFBBF24)
            .setContentTitle(title)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setCategory(NotificationCompat.CATEGORY_MESSAGE)
            .setAutoCancel(true)




            .setOnlyAlertOnce(alreadyPosted)
            .setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION))
            .setContentIntent(pendingIntent)
            .setNumber(total);

        if (total <= 1) {
            builder.setContentText(body)
                .setStyle(new NotificationCompat.BigTextStyle().bigText(body));
        } else {
            NotificationCompat.InboxStyle style = new NotificationCompat.InboxStyle()
                .setBigContentTitle(title)
                .setSummaryText(total + " new message" + (total == 1 ? "" : "s"));
            for (String l : lines) style.addLine(l);
            builder.setContentText(lines.get(lines.size() - 1))
                .setStyle(style);
        }





        if (grouped && messageId != null && !messageId.isEmpty()) {
            try {




                androidx.core.app.RemoteInput remoteInput =
                    new androidx.core.app.RemoteInput.Builder(NotificationReplyReceiver.KEY_TEXT_REPLY)
                    .setLabel("Reply")
                    .build();
                Intent replyIntent = new Intent(context, NotificationReplyReceiver.class);
                replyIntent.setAction(NotificationReplyReceiver.ACTION_REPLY);
                if (guildId != null) replyIntent.putExtra(NotificationReplyReceiver.EXTRA_GUILD_ID, guildId);
                replyIntent.putExtra(NotificationReplyReceiver.EXTRA_CHANNEL_ID, channelId);
                replyIntent.putExtra(NotificationReplyReceiver.EXTRA_MESSAGE_ID, messageId);
                replyIntent.putExtra(NotificationReplyReceiver.EXTRA_TAG, tag);
                replyIntent.putExtra(NotificationReplyReceiver.EXTRA_NOTIF_ID, notifIdInt);
                int replyFlags = PendingIntent.FLAG_UPDATE_CURRENT;
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    replyFlags |= PendingIntent.FLAG_MUTABLE;
                }
                PendingIntent replyPending = PendingIntent.getBroadcast(
                    context, notifIdInt ^ 0x9E3779B9, replyIntent, replyFlags);
                builder.addAction(new NotificationCompat.Action.Builder(
                    R.drawable.ic_stat_moon, "Reply", replyPending)
                    .addRemoteInput(remoteInput)
                    .setAllowGeneratedReplies(true)
                    .build());
            } catch (Exception e) {
                Log.w(TAG, "Reply action attach failed: " + e.getMessage());
            }
        }

        try {
            NotificationManagerCompat.from(context).notify(tag, notifIdInt, builder.build());
            prefs.edit().putLong(KEY_LAST_DISPLAY_AT, System.currentTimeMillis()).apply();
            Log.i(TAG, "Tray notification posted tag=" + tag + " lines=" + lines.size() + "/" + total);
        } catch (SecurityException se) {
            Log.w(TAG, "Notification permission missing: " + se.getMessage());
        }
    }






    public static void registerTokenWithBackend(Context context, String token, String targetHost) {
        if (token == null || token.trim().isEmpty()) return;
        final Context ctx = context.getApplicationContext();

        Executors.newSingleThreadExecutor().execute(() -> {
            SharedPreferences prefs = ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
            int code = 0;
            boolean gotCookie = false;
            try {
                JSONObject body = new JSONObject();
                body.put("token", token);
                body.put("platform", "android");
                body.put("deviceId", deviceId(ctx));

                for (String host : candidateHosts(ctx, targetHost)) {
                    String cookie = sessionCookie(host);
                    if (cookie == null) continue;
                    gotCookie = true;
                    code = postJson(host + "/api/notifications/tokens", cookie, body);
                    if (code >= 200 && code < 300) {
                        prefs.edit()
                            .putString(KEY_BACKEND_HOST, host)
                            .putLong(KEY_REG_AT, System.currentTimeMillis())
                            .putInt(KEY_REG_CODE, code)
                            .putBoolean(KEY_REG_PENDING, false)
                            .apply();
                        Log.i(TAG, "Token registered with backend (HTTP " + code + ") host=" + host);
                        return;
                    }
                }
            } catch (Exception e) {
                Log.w(TAG, "Token registration failed: " + e.getMessage());
            }
            prefs.edit().putBoolean(KEY_REG_PENDING, true).putInt(KEY_REG_CODE, code).apply();
            Log.d(TAG, gotCookie
                ? ("Token registration deferred (HTTP " + code + ")")
                : "Token registration deferred (no session cookie yet)");
        });
    }








    public static boolean postChannelReply(Context context, String guildId, String channelId,
                                           String replyToMessageId, String content) {
        if (context == null || channelId == null || channelId.isEmpty()
                || content == null || content.trim().isEmpty()) return false;
        final Context ctx = context.getApplicationContext();
        try {
            JSONObject body = new JSONObject();
            body.put("content", content.length() > 2000 ? content.substring(0, 2000) : content);
            if (replyToMessageId != null && !replyToMessageId.isEmpty()) {
                body.put("reply_to", replyToMessageId);
            }
            String path = "/api/beta/servers/" + urlEncode(guildId) + "/"
                + urlEncode(channelId) + "/messages";
            for (String host : candidateHosts(ctx, null)) {
                String cookie = sessionCookie(host);
                if (cookie == null) continue;
                int code = postJson(host + path, cookie, body);
                if (code >= 200 && code < 300) return true;
                if (code == 401 || code == 403) return false;
            }
        } catch (Exception e) {
            Log.w(TAG, "postChannelReply failed: " + e.getMessage());
        }
        return false;
    }





    public static boolean markChannelRead(Context context, String guildId, String channelId,
                                          String lastReadId) {
        if (context == null || guildId == null || channelId == null || lastReadId == null) return false;
        final Context ctx = context.getApplicationContext();
        try {
            JSONObject body = new JSONObject();
            body.put("guildId", guildId);
            body.put("channelId", channelId);
            body.put("lastReadId", lastReadId);
            for (String host : candidateHosts(ctx, null)) {
                String cookie = sessionCookie(host);
                if (cookie == null) continue;
                int code = postJson(host + "/api/notifications/channel-read", cookie, body);
                if (code >= 200 && code < 300) return true;
                if (code == 401 || code == 403) return false;
            }
        } catch (Exception e) {
            Log.w(TAG, "markChannelRead failed: " + e.getMessage());
        }
        return false;
    }

    private static String urlEncode(String s) {
        if (s == null) return "";
        try { return java.net.URLEncoder.encode(s, "UTF-8"); } catch (Exception ignored) { return s; }
    }


    public static void unregisterTokenWithBackend(Context context, String token, String targetHost) {
        if (token == null || token.trim().isEmpty()) return;
        final Context ctx = context.getApplicationContext();

        Executors.newSingleThreadExecutor().execute(() -> {
            try {
                SharedPreferences prefs = ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
                JSONObject body = new JSONObject();
                body.put("token", token);
                for (String host : candidateHosts(ctx, targetHost)) {
                    String cookie = sessionCookie(host);
                    if (cookie == null) continue;
                    int code = deleteJson(host + "/api/notifications/tokens", cookie, body);
                    Log.i(TAG, "Token unregistration response HTTP " + code);
                    if (code >= 200 && code < 300) {
                        prefs.edit().putLong(KEY_REG_AT, 0).putBoolean(KEY_REG_PENDING, true).apply();
                    }
                    return;
                }
                Log.d(TAG, "No session cookie; skipping token unregistration");
            } catch (Exception e) {
                Log.w(TAG, "Failed to unregister token: " + e.getMessage());
            }
        });
    }

    private static String emptyToNull(String s) {
        return (s == null || s.trim().isEmpty()) ? null : s;
    }

    private static String preview(String token) {
        if (token == null) return "***";
        return token.length() > 14
            ? token.substring(0, 6) + "..." + token.substring(token.length() - 4)
            : "***";
    }
}
