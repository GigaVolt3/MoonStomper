package com.moonstomper.chat;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.graphics.Color;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;

public class VoiceForegroundService extends Service {
    public static final String CHANNEL_ID = "moonstomper_voice_channel";
    public static final int NOTIFICATION_ID = 2001;

    public static final String ACTION_START = "com.moonstomper.chat.ACTION_START";
    public static final String ACTION_STOP = "com.moonstomper.chat.ACTION_STOP";
    public static final String ACTION_UPDATE = "com.moonstomper.chat.ACTION_UPDATE";
    public static final String ACTION_TOGGLE_MUTE = "com.moonstomper.chat.ACTION_TOGGLE_MUTE";
    public static final String ACTION_TOGGLE_DEAFEN = "com.moonstomper.chat.ACTION_TOGGLE_DEAFEN";
    public static final String ACTION_DISCONNECT = "com.moonstomper.chat.ACTION_DISCONNECT";

    public static final String EXTRA_CHANNEL_NAME = "channelName";
    public static final String EXTRA_MUTED = "muted";
    public static final String EXTRA_DEAFENED = "deafened";

    private static boolean isRunning = false;
    private PowerManager.WakeLock wakeLock;
    private String currentChannel = "Voice Channel";
    private boolean isMuted = false;
    private boolean isDeafened = false;

    public static boolean isServiceRunning() {
        return isRunning;
    }

    public static void startService(Context context, String channelName, boolean muted, boolean deafened) {
        try {
            Intent intent = new Intent(context, VoiceForegroundService.class);
            intent.setAction(ACTION_START);
            intent.putExtra(EXTRA_CHANNEL_NAME, channelName);
            intent.putExtra(EXTRA_MUTED, muted);
            intent.putExtra(EXTRA_DEAFENED, deafened);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                context.startForegroundService(intent);
            } else {
                context.startService(intent);
            }
        } catch (Exception e) {
            e.printStackTrace();
        }
    }

    public static void updateService(Context context, String channelName, boolean muted, boolean deafened) {
        try {
            Intent intent = new Intent(context, VoiceForegroundService.class);
            intent.setAction(ACTION_UPDATE);
            intent.putExtra(EXTRA_CHANNEL_NAME, channelName);
            intent.putExtra(EXTRA_MUTED, muted);
            intent.putExtra(EXTRA_DEAFENED, deafened);
            context.startService(intent);
        } catch (Exception ignored) {}
    }

    public static void stopService(Context context) {
        try {
            Intent intent = new Intent(context, VoiceForegroundService.class);
            intent.setAction(ACTION_STOP);
            context.startService(intent);
        } catch (Exception ignored) {}
    }

    @Override
    public void onCreate() {
        super.onCreate();
        createNotificationChannel();
        try {
            PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
            if (pm != null) {
                wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "MoonStomper::VoiceCallWakeLock");
                wakeLock.acquire(4 * 60 * 60 * 1000L);
            }
        } catch (Exception ignored) {}
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null) {
            String action = intent.getAction();
            if (ACTION_STOP.equals(action)) {
                stopForegroundAndSelf();
                return START_NOT_STICKY;
            } else if (ACTION_TOGGLE_MUTE.equals(action)) {
                MainActivity.triggerVoiceAction("mute");
            } else if (ACTION_TOGGLE_DEAFEN.equals(action)) {
                MainActivity.triggerVoiceAction("deafen");
            } else if (ACTION_DISCONNECT.equals(action)) {
                MainActivity.triggerVoiceAction("leave");
                stopForegroundAndSelf();
                return START_NOT_STICKY;
            }

            if (intent.hasExtra(EXTRA_CHANNEL_NAME)) {
                currentChannel = intent.getStringExtra(EXTRA_CHANNEL_NAME);
            }
            if (intent.hasExtra(EXTRA_MUTED)) {
                isMuted = intent.getBooleanExtra(EXTRA_MUTED, false);
            }
            if (intent.hasExtra(EXTRA_DEAFENED)) {
                isDeafened = intent.getBooleanExtra(EXTRA_DEAFENED, false);
            }
        }

        Notification notification = buildOngoingNotification();
        try {
            startForeground(NOTIFICATION_ID, notification);
            isRunning = true;
        } catch (Exception e) {
            e.printStackTrace();
        }


        return START_STICKY;
    }

    private void stopForegroundAndSelf() {
        isRunning = false;
        try {
            if (wakeLock != null && wakeLock.isHeld()) {
                wakeLock.release();
            }
        } catch (Exception ignored) {}
        try {
            stopForeground(true);
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) {
                nm.cancel(NOTIFICATION_ID);
            }
        } catch (Exception ignored) {}
        stopSelf();
    }

    @Override
    public void onTaskRemoved(Intent rootIntent) {




        if (!isRunning) return;
        try {
            Intent i = new Intent(getApplicationContext(), MainActivity.class);
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
            startActivity(i);
        } catch (Exception ignored) {


        }
    }

    @Override
    public void onDestroy() {
        isRunning = false;
        try {
            if (wakeLock != null && wakeLock.isHeld()) {
                wakeLock.release();
            }
        } catch (Exception ignored) {}
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private void createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) {
                NotificationChannel channel = new NotificationChannel(
                    CHANNEL_ID,
                    "Voice Chat Active",
                    NotificationManager.IMPORTANCE_LOW
                );
                channel.setDescription("Ongoing voice chat call controls");
                channel.setShowBadge(false);
                channel.enableLights(false);
                channel.enableVibration(false);
                channel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
                nm.createNotificationChannel(channel);
            }
        }
    }

    private Notification buildOngoingNotification() {
        Notification.Builder builder;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            builder = new Notification.Builder(this, CHANNEL_ID);
        } else {
            builder = new Notification.Builder(this);
        }


        Intent openAppIntent = new Intent(this, MainActivity.class);
        openAppIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) flags |= PendingIntent.FLAG_IMMUTABLE;
        PendingIntent contentPendingIntent = PendingIntent.getActivity(this, 0, openAppIntent, flags);


        Intent muteIntent = new Intent(this, VoiceForegroundService.class).setAction(ACTION_TOGGLE_MUTE);
        PendingIntent mutePending = PendingIntent.getService(this, 1, muteIntent, flags);


        Intent deafenIntent = new Intent(this, VoiceForegroundService.class).setAction(ACTION_TOGGLE_DEAFEN);
        PendingIntent deafenPending = PendingIntent.getService(this, 2, deafenIntent, flags);


        Intent disconnectIntent = new Intent(this, VoiceForegroundService.class).setAction(ACTION_DISCONNECT);
        PendingIntent disconnectPending = PendingIntent.getService(this, 3, disconnectIntent, flags);

        String subText = isDeafened ? "🔕 Deafened" : (isMuted ? "🔇 Muted" : "🟢 Mic Live");
        String channelDisplay = currentChannel != null && !currentChannel.isEmpty() ? currentChannel : "vc(beta)";

        builder.setContentTitle("Connected to " + channelDisplay)
               .setContentText(subText + " · Tap to return")
               .setContentIntent(contentPendingIntent)
               .setOngoing(true)
               .setAutoCancel(false)
               .setSmallIcon(android.R.drawable.stat_sys_speakerphone);

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
            builder.setColor(Color.parseColor("#5865f2"));
            builder.setVisibility(Notification.VISIBILITY_PUBLIC);
            builder.setCategory(Notification.CATEGORY_CALL);
        }


        builder.addAction(new Notification.Action.Builder(
            null,
            isMuted ? "🎙️ Unmute" : "🔇 Mute",
            mutePending
        ).build());

        builder.addAction(new Notification.Action.Builder(
            null,
            isDeafened ? "🔊 Undeafen" : "🔕 Deafen",
            deafenPending
        ).build());

        builder.addAction(new Notification.Action.Builder(
            null,
            "📞 Disconnect",
            disconnectPending
        ).build());

        return builder.build();
    }
}
