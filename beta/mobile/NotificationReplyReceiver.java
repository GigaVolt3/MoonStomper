package com.moonstomper.chat;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.widget.Toast;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.app.RemoteInput;
import java.util.concurrent.Executors;













public class NotificationReplyReceiver extends BroadcastReceiver {

    private static final String TAG = "MoonStomperReply";

    public static final String ACTION_REPLY = "com.moonstomper.chat.NOTIF_REPLY";
    public static final String EXTRA_GUILD_ID = "guildId";
    public static final String EXTRA_CHANNEL_ID = "channelId";
    public static final String EXTRA_MESSAGE_ID = "messageId";
    public static final String EXTRA_TAG = "tag";
    public static final String EXTRA_NOTIF_ID = "notifId";
    public static final String KEY_TEXT_REPLY = "key_text_reply";

    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null || !ACTION_REPLY.equals(intent.getAction())) return;

        Bundle results = RemoteInput.getResultsFromIntent(intent);
        CharSequence cs = results != null ? results.getCharSequence(KEY_TEXT_REPLY) : null;
        final String text = cs != null ? cs.toString().trim() : "";
        final String guildId = intent.getStringExtra(EXTRA_GUILD_ID);
        final String channelId = intent.getStringExtra(EXTRA_CHANNEL_ID);
        final String messageId = intent.getStringExtra(EXTRA_MESSAGE_ID);
        final String tag = intent.getStringExtra(EXTRA_TAG);
        final int notifId = intent.getIntExtra(EXTRA_NOTIF_ID, 0);

        if (text.isEmpty() || channelId == null || channelId.isEmpty()) return;

        Executors.newSingleThreadExecutor().execute(() -> {
            boolean ok = MoonStomperFirebaseMessagingService.postChannelReply(
                context, guildId, channelId, messageId, text);
            if (ok) {
                MoonStomperFirebaseMessagingService.markChannelRead(
                    context, guildId, channelId, messageId);
                try {
                    if (tag != null) NotificationManagerCompat.from(context).cancel(tag, notifId);
                } catch (Exception ignored) {}
                Log.i(TAG, "Inline reply posted to " + channelId);
            } else {
                Log.w(TAG, "Inline reply failed (offline or logged out) — kept tray entry");
                new Handler(Looper.getMainLooper()).post(() -> {
                    try {
                        Toast.makeText(context.getApplicationContext(),
                            "Reply failed — open the app to retry", Toast.LENGTH_LONG).show();
                    } catch (Exception ignored) {}
                });
            }
        });
    }
}
