package com.moonstomper.chat;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.media.RingtoneManager;
import android.os.Build;
import android.util.Log;
import androidx.annotation.NonNull;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;
import java.util.Map;
import org.json.JSONObject;

public class MoonStomperFirebaseMessagingService extends FirebaseMessagingService {

    private static final String TAG = "MoonStomperFCM";
    public static final String CHANNEL_ID = "messages";

    @Override
    public void onNewToken(@NonNull String token) {
        super.onNewToken(token);
        Log.i(TAG, "FCM onNewToken: " + (token.length() > 10 ? token.substring(0, 10) + "..." : token));
        MainActivity.Companion.onTokenReceived(token);
    }

    @Override
    public void onMessageReceived(@NonNull RemoteMessage remoteMessage) {
        super.onMessageReceived(remoteMessage);

        Map<String, String> data = remoteMessage.getData();
        String title = remoteMessage.getNotification() != null ? remoteMessage.getNotification().getTitle() : null;
        String body = remoteMessage.getNotification() != null ? remoteMessage.getNotification().getBody() : null;

        if (data != null) {
            if (title == null || title.isEmpty()) title = data.get("title");
            if (body == null || body.isEmpty()) body = data.get("body");
            if (body == null || body.isEmpty()) body = data.get("message");

            String rawPayload = data.get("payload");
            if (rawPayload != null && !rawPayload.isEmpty()) {
                try {
                    JSONObject payload = new JSONObject(rawPayload);
                    if (title == null || title.isEmpty()) title = payload.optString("title", null);
                    if (body == null || body.isEmpty()) body = payload.optString("message", payload.optString("body", null));
                } catch (Exception ignored) {}
            }
        }

        if (title == null || title.trim().isEmpty()) title = "MoonStomper";
        if (body == null || body.trim().isEmpty()) body = "New notification received";

        displayTrayNotification(title, body, data);
    }

    private void displayTrayNotification(String title, String body, Map<String, String> data) {
        try {
            ensureNotificationChannel();

            Intent intent = new Intent(this, MainActivity.class);
            intent.addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
            if (data != null) {
                for (Map.Entry<String, String> entry : data.entrySet()) {
                    intent.putExtra(entry.getKey(), entry.getValue());
                }
            }

            int flags = PendingIntent.FLAG_UPDATE_CURRENT;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                flags |= PendingIntent.FLAG_IMMUTABLE;
            }

            int reqCode = (int) (System.currentTimeMillis() % 100000);
            PendingIntent pendingIntent = PendingIntent.getActivity(this, reqCode, intent, flags);

            int notifId = (int) (System.currentTimeMillis() / 1000);
            if (data != null && data.containsKey("channelId") && data.get("channelId") != null) {
                notifId = data.get("channelId").hashCode();
            }

            NotificationCompat.Builder builder = new NotificationCompat.Builder(this, CHANNEL_ID)
                .setSmallIcon(R.mipmap.ic_launcher)
                .setContentTitle(title)
                .setContentText(body)
                .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setAutoCancel(true)
                .setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION))
                .setContentIntent(pendingIntent);

            NotificationManagerCompat.from(this).notify(notifId, builder.build());
            Log.i(TAG, "Displayed tray notification: id=" + notifId + " title=" + title);
        } catch (Exception e) {
            Log.e(TAG, "Failed to display tray notification: " + e.getMessage(), e);
        }
    }

    private void ensureNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager nm = getSystemService(NotificationManager.class);
            if (nm != null && nm.getNotificationChannel(CHANNEL_ID) == null) {
                NotificationChannel channel = new NotificationChannel(
                    CHANNEL_ID,
                    "Chat Messages",
                    NotificationManager.IMPORTANCE_HIGH
                );
                channel.setDescription("Notifications for mentions, replies, and community alerts");
                channel.enableLights(true);
                channel.enableVibration(true);
                nm.createNotificationChannel(channel);
            }
        }
    }
}
