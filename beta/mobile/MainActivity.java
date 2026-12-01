package com.moonstomper.chat;

import android.Manifest;
import android.animation.ValueAnimator;
import android.app.DownloadManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.graphics.Color;
import android.graphics.PixelFormat;
import android.graphics.drawable.GradientDrawable;
import android.media.AudioDeviceInfo;
import android.media.AudioManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.util.DisplayMetrics;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.WindowManager;
import android.view.animation.DecelerateInterpolator;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import androidx.core.content.FileProvider;
import com.getcapacitor.BridgeActivity;
import android.content.SharedPreferences;
import android.util.Log;
import com.google.firebase.messaging.FirebaseMessaging;
import java.io.File;
import java.util.List;
import java.util.concurrent.Executors;
import org.json.JSONObject;

public class MainActivity extends BridgeActivity {

    private static final String TAG = "MoonStomperNative";

    private static MainActivity instance;
    private MoonStomperBridge bridge;



    private static volatile boolean inCall = false;



    private MoonStomperNativeBridge nativeBridge = null;


    private static volatile boolean isAppForeground = false;
    private static volatile String activeGuildId = null;
    private static volatile String activeChannelId = null;
    private static volatile String cachedFcmToken = null;


    private final Handler regHandler = new Handler(Looper.getMainLooper());
    private int regAttempts = 0;
    private final Runnable regTicker = this::retryTokenRegistration;


    private String pendingDeepLinkJson = null;


    static final String KEY_PENDING_APK_DL = "pendingApkDownloadId";
    private BroadcastReceiver downloadReceiver = null;

    public static boolean isAppInForeground() {
        return isAppForeground;
    }

    public static boolean isViewingChannel(String guildId, String channelId) {
        if (!isAppForeground) return false;
        if (channelId == null || activeChannelId == null) return false;
        if (guildId != null && activeGuildId != null && !guildId.equals(activeGuildId)) return false;
        return channelId.equals(activeChannelId);
    }

    public static void setActiveChannel(String guildId, String channelId) {
        activeGuildId = guildId;
        activeChannelId = channelId;
    }

    public static MainActivity getInstance() {
        return instance;
    }

    public static void triggerVoiceAction(final String action) {
        if (instance != null) {
            instance.runOnUiThread(() -> {
                WebView wv = instance.getBridge() != null ? instance.getBridge().getWebView() : null;
                if (wv != null) {
                    if ("mute".equalsIgnoreCase(action)) {
                        wv.evaluateJavascript("window.MoonStomperVoiceToggleMute && window.MoonStomperVoiceToggleMute()", null);
                    } else if ("deafen".equalsIgnoreCase(action)) {
                        wv.evaluateJavascript("window.MoonStomperVoiceToggleDeafen && window.MoonStomperVoiceToggleDeafen()", null);
                    } else if ("leave".equalsIgnoreCase(action)) {
                        wv.evaluateJavascript("window.MoonStomperVoiceLeave && window.MoonStomperVoiceLeave()", null);
                    }
                }
            });
        }
    }

    @Override
    public void onCreate(Bundle savedInstanceState) {
        instance = this;
        super.onCreate(savedInstanceState);
        MoonStomperFirebaseMessagingService.createNotificationChannel(this);
        registerApkDownloadReceiver();
        configureWebView();
        handleAuthIntent(getIntent());
        handleNotificationDeepLink(getIntent());
        requestNotificationPermission();
        initFcmToken();
    }

    @Override
    public void onResume() {
        super.onResume();
        isAppForeground = true;
        startRegistrationTicker();
    }

    @Override
    public void onPause() {
        super.onPause();
        isAppForeground = false;
        regHandler.removeCallbacks(regTicker);
    }



    private void startRegistrationTicker() {
        regHandler.removeCallbacks(regTicker);
        regHandler.post(regTicker);
    }

    private void retryTokenRegistration() {
        try {
            SharedPreferences prefs = getSharedPreferences(MoonStomperFirebaseMessagingService.PREFS_NAME, Context.MODE_PRIVATE);
            boolean pending = prefs.getBoolean(MoonStomperFirebaseMessagingService.KEY_REG_PENDING, true);
            String token = prefs.getString(MoonStomperFirebaseMessagingService.KEY_FCM_TOKEN, null);
            if (pending && token != null && !token.isEmpty() && regAttempts < 40) {
                regAttempts++;
                MoonStomperFirebaseMessagingService.registerTokenWithBackend(this, token, null);
            }
        } catch (Exception ignored) {}
        regHandler.postDelayed(regTicker, 15000);
    }



    private void requestNotificationPermission() {
        if (Build.VERSION.SDK_INT >= 33) {
            try {
                if (checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                    requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, 4410);
                }
            } catch (Exception ignored) {}
        }
    }






    private void registerApkDownloadReceiver() {
        downloadReceiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context ctx, Intent intent) {
                long id = intent != null ? intent.getLongExtra(DownloadManager.EXTRA_DOWNLOAD_ID, -1) : -1;
                long pending = getSharedPreferences(MoonStomperFirebaseMessagingService.PREFS_NAME, Context.MODE_PRIVATE)
                    .getLong(KEY_PENDING_APK_DL, -1);
                if (id <= 0 || id != pending) return;
                Executors.newSingleThreadExecutor().execute(() -> launchApkInstaller(ctx, id));
            }
        };
        IntentFilter filter = new IntentFilter(DownloadManager.ACTION_DOWNLOAD_COMPLETE);
        try {
            if (Build.VERSION.SDK_INT >= 34) {
                registerReceiver(downloadReceiver, filter, Context.RECEIVER_EXPORTED);
            } else {
                registerReceiver(downloadReceiver, filter);
            }
        } catch (Exception e) {
            Log.w(TAG, "APK download receiver register failed: " + e.getMessage());
        }
    }



    static void launchApkInstaller(Context ctx, long dlId) {
        DownloadManager dm = (DownloadManager) ctx.getSystemService(Context.DOWNLOAD_SERVICE);
        if (dm == null) return;
        String localUri = null;
        int status = 0;
        Cursor c = null;
        try {
            c = dm.query(new DownloadManager.Query().setFilterById(dlId));
            if (c != null && c.moveToFirst()) {
                status = c.getInt(c.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS));
                localUri = c.getString(c.getColumnIndexOrThrow(DownloadManager.COLUMN_LOCAL_URI));
            }
        } catch (Exception e) {
            Log.w(TAG, "APK download query failed: " + e.getMessage());
        } finally {
            if (c != null) try { c.close(); } catch (Exception ignored) {}
        }
        if (status != DownloadManager.STATUS_SUCCESSFUL || localUri == null) {
            Log.w(TAG, "APK download did not complete cleanly (status=" + status + ")");
            return;
        }
        try {
            File apk = new File(Uri.parse(localUri).getPath());
            if (!apk.exists() || apk.length() < 1000) {
                Log.w(TAG, "APK file missing after download");
                return;
            }
            Uri contentUri = FileProvider.getUriForFile(ctx, ctx.getPackageName() + ".fileprovider", apk);
            Intent install = new Intent(Intent.ACTION_VIEW);
            install.setDataAndType(contentUri, "application/vnd.android.package.archive");
            install.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            ctx.startActivity(install);
            ctx.getSharedPreferences(MoonStomperFirebaseMessagingService.PREFS_NAME, Context.MODE_PRIVATE)
                .edit().remove(KEY_PENDING_APK_DL).apply();
            Log.i(TAG, "APK installer launched for " + apk.getName());
        } catch (Exception e) {
            Log.w(TAG, "APK install launch failed: " + e.getMessage());
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleAuthIntent(intent);
        handleNotificationDeepLink(intent);
    }

    @Override
    public void onDestroy() {
        regHandler.removeCallbacks(regTicker);
        if (downloadReceiver != null) {
            try { unregisterReceiver(downloadReceiver); } catch (Exception ignored) {}
            downloadReceiver = null;
        }
        if (bridge != null) {
            bridge.cleanup();
        }
        if (instance == this) {
            instance = null;
        }
        super.onDestroy();
    }

    private void configureWebView() {
        runOnUiThread(() -> {
            WebView webView = getBridge() != null ? getBridge().getWebView() : null;
            if (webView != null) {
                WebSettings settings = webView.getSettings();
                settings.setDomStorageEnabled(true);
                settings.setDatabaseEnabled(true);
                settings.setMediaPlaybackRequiresUserGesture(false);
                String ua = settings.getUserAgentString();
                if (ua != null && !ua.contains("MoonStomperApp")) {
                    settings.setUserAgentString(ua + " MoonStomperApp/0.1.24");
                }
                CookieManager cookieManager = CookieManager.getInstance();
                cookieManager.setAcceptCookie(true);
                cookieManager.setAcceptThirdPartyCookies(webView, true);






                webView.setDownloadListener((url, userAgent, contentDisposition, mimetype, contentLength) -> {
                    try {
                        if (url != null && url.toLowerCase().contains(".apk")) {
                            if (nativeBridge != null && nativeBridge.downloadAndInstallApk(url)) return;
                        }
                        if (url == null) return;
                        DownloadManager dm = (DownloadManager) getSystemService(Context.DOWNLOAD_SERVICE);
                        if (dm == null) return;
                        DownloadManager.Request req = new DownloadManager.Request(Uri.parse(url));
                        String name = android.webkit.URLUtil.guessFileName(url, contentDisposition, mimetype);
                        if (mimetype != null && !mimetype.isEmpty()) req.setMimeType(mimetype);
                        req.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
                        req.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, name);
                        if (userAgent != null) req.addRequestHeader("User-Agent", userAgent);
                        try {
                            String cookie = CookieManager.getInstance().getCookie(url);
                            if (cookie != null) req.addRequestHeader("Cookie", cookie);
                        } catch (Exception ignored) {}
                        dm.enqueue(req);
                    } catch (Exception ignored) {}
                });

                if (bridge == null) {
                    bridge = new MoonStomperBridge(this, webView);
                    webView.addJavascriptInterface(bridge, "MoonStomperAudio");
                    webView.addJavascriptInterface(bridge, "MoonStomperOverlay");
                    nativeBridge = new MoonStomperNativeBridge(this);
                    webView.addJavascriptInterface(nativeBridge, "MoonStomperNative");
                }
            } else {
                new Handler(Looper.getMainLooper()).postDelayed(this::configureWebView, 200);
            }
        });
    }

    private void handleAuthIntent(Intent intent) {
        if (intent == null) return;
        Uri data = intent.getData();
        if (data != null && "moonstomper".equalsIgnoreCase(data.getScheme()) && "auth".equalsIgnoreCase(data.getHost())) {
            String code = data.getQueryParameter("code");
            String host = data.getQueryParameter("host");
            if (code != null && !code.trim().isEmpty()) {
                final String safeCode = code.trim();
                final String safeHost = (host != null && host.startsWith("http")) ? host.trim() : null;
                postAuthRedirection(safeCode, safeHost, 0);
            }
        }
    }

    private void postAuthRedirection(final String code, final String host, final int attempt) {
        if (attempt > 20) return;
        runOnUiThread(() -> {
            WebView webView = getBridge() != null ? getBridge().getWebView() : null;
            if (webView != null) {
                String targetBase = host;
                if (targetBase == null) {
                    String currentUrl = webView.getUrl();
                    if (currentUrl != null && currentUrl.startsWith("http")) {
                        try {
                            Uri currentUri = Uri.parse(currentUrl);
                            targetBase = currentUri.getScheme() + "://" + currentUri.getAuthority();
                        } catch (Exception ignored) {}
                    }
                }
                if (targetBase == null) {
                    targetBase = "https://moonstomper.onrender.com";
                }
                String targetUrl = targetBase + "/auth/device?code=" + Uri.encode(code);
                webView.loadUrl(targetUrl);
            } else {
                new Handler(Looper.getMainLooper()).postDelayed(() -> {
                    postAuthRedirection(code, host, attempt + 1);
                }, 300);
            }
        });
    }




    public static class MoonStomperBridge {
        private final MainActivity activity;
        private final WebView webView;
        private String currentRoute = "speaker";


        private WindowManager windowManager;
        private View floatingView;
        private WindowManager.LayoutParams overlayParams;
        private boolean isOverlayShowing = false;
        private boolean isExpanded = false;

        private LinearLayout rootPill;
        private TextView avatarIcon;
        private LinearLayout controlsContainer;
        private TextView titleText;
        private TextView muteBtn;
        private TextView deafenBtn;
        private TextView leaveBtn;

        public MoonStomperBridge(MainActivity activity, WebView webView) {
            this.activity = activity;
            this.webView = webView;
        }

        private static int dpToPx(Context context, int dp) {
            return (int) TypedValue.applyDimension(
                TypedValue.COMPLEX_UNIT_DIP, dp, context.getResources().getDisplayMetrics()
            );
        }

        private static GradientDrawable makeGlassPill(int bgColor, int strokeColor, int strokeWidthDp, int cornerRadiusDp, Context context) {
            GradientDrawable gd = new GradientDrawable();
            gd.setColor(bgColor);
            gd.setCornerRadius(dpToPx(context, cornerRadiusDp));
            if (strokeColor != 0 && strokeWidthDp > 0) {
                gd.setStroke(dpToPx(context, strokeWidthDp), strokeColor);
            }
            return gd;
        }



        @JavascriptInterface
        public boolean hasOverlayPermission() {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                return Settings.canDrawOverlays(activity);
            }
            return true;
        }

        @JavascriptInterface
        public void requestOverlayPermission() {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                if (!Settings.canDrawOverlays(activity)) {
                    try {
                        Intent intent = new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                                Uri.parse("package:" + activity.getPackageName()));
                        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                        activity.startActivity(intent);
                    } catch (Exception e) {
                        try {
                            Intent intent = new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION);
                            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                            activity.startActivity(intent);
                        } catch (Exception ignored) {}
                    }
                }
            }
        }

        @JavascriptInterface
        public void showFloatingOverlay(final boolean show) {
            activity.runOnUiThread(() -> {
                if (show) {
                    if (!hasOverlayPermission()) {
                        requestOverlayPermission();
                        return;
                    }
                    buildAndShowOverlay();
                } else {
                    hideOverlay();
                }
            });
        }

        @JavascriptInterface
        public void updateOverlayState(final boolean inCall, final boolean muted, final boolean deafened, final boolean speaking, final String channelName) {
            MainActivity.inCall = inCall;
            activity.runOnUiThread(() -> {
                if (!inCall) {
                    hideOverlay();
                    VoiceForegroundService.stopService(activity);
                    return;
                }


                VoiceForegroundService.startService(activity, channelName, muted, deafened);

                if (!isOverlayShowing) return;

                if (rootPill != null) {
                    int strokeColor = speaking ? Color.parseColor("#23a55a") : (muted ? Color.parseColor("#da373c") : Color.parseColor("#353745"));
                    int strokeWidth = speaking ? 3 : 2;
                    rootPill.setBackground(makeGlassPill(Color.parseColor("#12131a"), strokeColor, strokeWidth, 24, activity));
                }

                if (titleText != null && channelName != null && !channelName.isEmpty()) {
                    titleText.setText("🟢 " + channelName);
                }

                if (muteBtn != null) {
                    muteBtn.setText(muted ? "🔇" : "🎙️");
                    muteBtn.setBackground(makeGlassPill(muted ? Color.parseColor("#da373c") : Color.parseColor("#232530"), 0, 0, 18, activity));
                }

                if (deafenBtn != null) {
                    deafenBtn.setText(deafened ? "🔕" : "🔊");
                    deafenBtn.setBackground(makeGlassPill(deafened ? Color.parseColor("#da373c") : Color.parseColor("#232530"), 0, 0, 18, activity));
                }
            });
        }

        private void buildAndShowOverlay() {
            if (isOverlayShowing && floatingView != null) return;

            Context appCtx = activity.getApplicationContext();
            windowManager = (WindowManager) appCtx.getSystemService(Context.WINDOW_SERVICE);
            if (windowManager == null) return;

            int layoutType = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                    ? WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
                    : WindowManager.LayoutParams.TYPE_PHONE;

            overlayParams = new WindowManager.LayoutParams(
                    WindowManager.LayoutParams.WRAP_CONTENT,
                    WindowManager.LayoutParams.WRAP_CONTENT,
                    layoutType,
                    WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE | WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS,
                    PixelFormat.TRANSLUCENT
            );
            overlayParams.gravity = Gravity.TOP | Gravity.START;

            DisplayMetrics dm = activity.getResources().getDisplayMetrics();
            overlayParams.x = Math.max(16, dm.widthPixels - dpToPx(activity, 260));
            overlayParams.y = dpToPx(activity, 130);


            rootPill = new LinearLayout(activity);
            rootPill.setOrientation(LinearLayout.HORIZONTAL);
            rootPill.setGravity(Gravity.CENTER_VERTICAL);
            rootPill.setPadding(dpToPx(activity, 6), dpToPx(activity, 4), dpToPx(activity, 8), dpToPx(activity, 4));
            rootPill.setBackground(makeGlassPill(Color.parseColor("#12131a"), Color.parseColor("#353745"), 2, 24, activity));
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                rootPill.setElevation(dpToPx(activity, 16));
            }


            avatarIcon = new TextView(activity);
            avatarIcon.setText("🌙");
            avatarIcon.setTextSize(TypedValue.COMPLEX_UNIT_SP, 17);
            avatarIcon.setGravity(Gravity.CENTER);
            LinearLayout.LayoutParams iconParams = new LinearLayout.LayoutParams(dpToPx(activity, 38), dpToPx(activity, 38));
            iconParams.setMargins(0, 0, dpToPx(activity, 6), 0);
            avatarIcon.setLayoutParams(iconParams);
            avatarIcon.setBackground(makeGlassPill(Color.parseColor("#272936"), Color.parseColor("#5865f2"), 1, 19, activity));
            avatarIcon.setOnClickListener(v -> bringAppToFront());


            controlsContainer = new LinearLayout(activity);
            controlsContainer.setOrientation(LinearLayout.HORIZONTAL);
            controlsContainer.setGravity(Gravity.CENTER_VERTICAL);


            titleText = new TextView(activity);
            titleText.setText("🟢 vc(beta)");
            titleText.setTextColor(Color.parseColor("#f2f3f5"));
            titleText.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
            titleText.setPadding(dpToPx(activity, 4), 0, dpToPx(activity, 8), 0);
            titleText.setOnClickListener(v -> bringAppToFront());


            muteBtn = new TextView(activity);
            muteBtn.setText("🎙️");
            muteBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
            muteBtn.setGravity(Gravity.CENTER);
            LinearLayout.LayoutParams muteParams = new LinearLayout.LayoutParams(dpToPx(activity, 36), dpToPx(activity, 36));
            muteParams.setMargins(0, 0, dpToPx(activity, 4), 0);
            muteBtn.setLayoutParams(muteParams);
            muteBtn.setBackground(makeGlassPill(Color.parseColor("#232530"), 0, 0, 18, activity));
            muteBtn.setOnClickListener(v -> runJs("window.MoonStomperVoiceToggleMute && window.MoonStomperVoiceToggleMute()"));


            deafenBtn = new TextView(activity);
            deafenBtn.setText("🔊");
            deafenBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
            deafenBtn.setGravity(Gravity.CENTER);
            LinearLayout.LayoutParams deafenParams = new LinearLayout.LayoutParams(dpToPx(activity, 36), dpToPx(activity, 36));
            deafenParams.setMargins(0, 0, dpToPx(activity, 4), 0);
            deafenBtn.setLayoutParams(deafenParams);
            deafenBtn.setBackground(makeGlassPill(Color.parseColor("#232530"), 0, 0, 18, activity));
            deafenBtn.setOnClickListener(v -> runJs("window.MoonStomperVoiceToggleDeafen && window.MoonStomperVoiceToggleDeafen()"));


            leaveBtn = new TextView(activity);
            leaveBtn.setText("📞");
            leaveBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
            leaveBtn.setGravity(Gravity.CENTER);
            LinearLayout.LayoutParams leaveParams = new LinearLayout.LayoutParams(dpToPx(activity, 36), dpToPx(activity, 36));
            leaveParams.setMargins(0, 0, dpToPx(activity, 4), 0);
            leaveBtn.setLayoutParams(leaveParams);
            leaveBtn.setBackground(makeGlassPill(Color.parseColor("#da373c"), 0, 0, 18, activity));
            leaveBtn.setOnClickListener(v -> {
                runJs("window.MoonStomperVoiceLeave && window.MoonStomperVoiceLeave()");
                hideOverlay();
            });


            TextView closeBtn = new TextView(activity);
            closeBtn.setText("✕");
            closeBtn.setTextColor(Color.parseColor("#949ba4"));
            closeBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
            closeBtn.setGravity(Gravity.CENTER);
            LinearLayout.LayoutParams closeParams = new LinearLayout.LayoutParams(dpToPx(activity, 22), dpToPx(activity, 22));
            closeBtn.setLayoutParams(closeParams);
            closeBtn.setOnClickListener(v -> hideOverlay());

            controlsContainer.addView(titleText);
            controlsContainer.addView(muteBtn);
            controlsContainer.addView(deafenBtn);
            controlsContainer.addView(leaveBtn);
            controlsContainer.addView(closeBtn);

            rootPill.addView(avatarIcon);
            rootPill.addView(controlsContainer);


            rootPill.setOnTouchListener(new View.OnTouchListener() {
                private int initialX, initialY;
                private float initialTouchX, initialTouchY;
                private boolean moved = false;

                @Override
                public boolean onTouch(View v, MotionEvent event) {
                    switch (event.getAction()) {
                        case MotionEvent.ACTION_DOWN:
                            initialX = overlayParams.x;
                            initialY = overlayParams.y;
                            initialTouchX = event.getRawX();
                            initialTouchY = event.getRawY();
                            moved = false;
                            return true;
                        case MotionEvent.ACTION_MOVE:
                            int dx = (int) (event.getRawX() - initialTouchX);
                            int dy = (int) (event.getRawY() - initialTouchY);
                            if (Math.abs(dx) > 10 || Math.abs(dy) > 10) {
                                moved = true;
                            }
                            overlayParams.x = initialX + dx;
                            overlayParams.y = initialY + dy;
                            try {
                                windowManager.updateViewLayout(rootPill, overlayParams);
                            } catch (Exception ignored) {}
                            return true;
                        case MotionEvent.ACTION_UP:
                            if (!moved) {
                                bringAppToFront();
                            } else {
                                snapOverlayToEdge();
                            }
                            return true;
                    }
                    return false;
                }
            });

            floatingView = rootPill;
            try {
                windowManager.addView(floatingView, overlayParams);
                isOverlayShowing = true;
            } catch (Exception e) {
                e.printStackTrace();
            }
        }

        private void snapOverlayToEdge() {
            if (windowManager == null || floatingView == null || overlayParams == null) return;
            DisplayMetrics dm = activity.getResources().getDisplayMetrics();
            int screenWidth = dm.widthPixels;
            int viewWidth = floatingView.getWidth();
            if (viewWidth <= 0) viewWidth = dpToPx(activity, 240);

            final int startX = overlayParams.x;
            final int targetX = (startX + viewWidth / 2 < screenWidth / 2) ? dpToPx(activity, 12) : (screenWidth - viewWidth - dpToPx(activity, 12));

            ValueAnimator anim = ValueAnimator.ofInt(startX, targetX);
            anim.setDuration(220);
            anim.setInterpolator(new DecelerateInterpolator());
            anim.addUpdateListener(animation -> {
                if (overlayParams != null && floatingView != null && isOverlayShowing) {
                    overlayParams.x = (int) animation.getAnimatedValue();
                    try {
                        windowManager.updateViewLayout(floatingView, overlayParams);
                    } catch (Exception ignored) {}
                }
            });
            anim.start();
        }

        private void bringAppToFront() {
            try {
                Intent launchIntent = new Intent(activity, MainActivity.class);
                launchIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT);
                activity.startActivity(launchIntent);
            } catch (Exception ignored) {}
        }

        private void hideOverlay() {
            if (isOverlayShowing && floatingView != null && windowManager != null) {
                try {
                    windowManager.removeView(floatingView);
                } catch (Exception ignored) {}
                floatingView = null;
                isOverlayShowing = false;
            }
        }

        public void cleanup() {
            hideOverlay();



            if (MainActivity.inCall) return;
            resetAudio();
            VoiceForegroundService.stopService(activity);
        }

        private void runJs(final String js) {
            activity.runOnUiThread(() -> {
                if (webView != null) {
                    webView.evaluateJavascript(js, null);
                }
            });
        }



        @JavascriptInterface
        public void setAudioRoute(final String route) {
            activity.runOnUiThread(() -> {
                try {
                    AudioManager am = (AudioManager) activity.getSystemService(Context.AUDIO_SERVICE);
                    if (am == null) return;

                    currentRoute = route != null ? route : "speaker";
                    am.setMode(AudioManager.MODE_IN_COMMUNICATION);

                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                        List<AudioDeviceInfo> devices = am.getAvailableCommunicationDevices();
                        AudioDeviceInfo targetDev = null;
                        if ("earpiece".equalsIgnoreCase(route)) {
                            for (AudioDeviceInfo d : devices) {
                                if (d.getType() == AudioDeviceInfo.TYPE_BUILTIN_EARPIECE) {
                                    targetDev = d;
                                    break;
                                }
                            }
                        } else if ("bluetooth".equalsIgnoreCase(route) || "headset".equalsIgnoreCase(route)) {
                            for (AudioDeviceInfo d : devices) {
                                int t = d.getType();
                                if (t == AudioDeviceInfo.TYPE_BLUETOOTH_SCO || t == AudioDeviceInfo.TYPE_BLUETOOTH_A2DP || t == AudioDeviceInfo.TYPE_WIRED_HEADSET) {
                                    targetDev = d;
                                    break;
                                }
                            }
                        } else {
                            for (AudioDeviceInfo d : devices) {
                                if (d.getType() == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER) {
                                    targetDev = d;
                                    break;
                                }
                            }
                        }
                        if (targetDev != null) {
                            am.setCommunicationDevice(targetDev);
                        }
                    }

                    if ("earpiece".equalsIgnoreCase(route)) {
                        try { am.stopBluetoothSco(); am.setBluetoothScoOn(false); } catch (Exception ignored) {}
                        am.setSpeakerphoneOn(false);
                    } else if ("bluetooth".equalsIgnoreCase(route) || "headset".equalsIgnoreCase(route)) {
                        am.setSpeakerphoneOn(false);
                        try { am.startBluetoothSco(); am.setBluetoothScoOn(true); } catch (Exception ignored) {}
                    } else {
                        try { am.stopBluetoothSco(); am.setBluetoothScoOn(false); } catch (Exception ignored) {}
                        am.setSpeakerphoneOn(true);
                    }
                } catch (Exception e) {
                    e.printStackTrace();
                }
            });
        }

        @JavascriptInterface
        public String getAudioRoute() {
            return currentRoute != null ? currentRoute : "speaker";
        }

        @JavascriptInterface
        public boolean isBluetoothConnected() {
            try {
                AudioManager am = (AudioManager) activity.getSystemService(Context.AUDIO_SERVICE);
                if (am == null) return false;
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                    AudioDeviceInfo[] devices = am.getDevices(AudioManager.GET_DEVICES_OUTPUTS);
                    for (AudioDeviceInfo d : devices) {
                        int t = d.getType();
                        if (t == AudioDeviceInfo.TYPE_BLUETOOTH_SCO || t == AudioDeviceInfo.TYPE_BLUETOOTH_A2DP) return true;
                    }
                }
            } catch (Exception ignored) {}
            return false;
        }

        @JavascriptInterface
        public boolean isWiredHeadsetConnected() {
            try {
                AudioManager am = (AudioManager) activity.getSystemService(Context.AUDIO_SERVICE);
                if (am == null) return false;
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                    AudioDeviceInfo[] devices = am.getDevices(AudioManager.GET_DEVICES_OUTPUTS);
                    for (AudioDeviceInfo d : devices) {
                        int t = d.getType();
                        if (t == AudioDeviceInfo.TYPE_WIRED_HEADSET || t == AudioDeviceInfo.TYPE_WIRED_HEADPHONES || t == AudioDeviceInfo.TYPE_USB_HEADSET) return true;
                    }
                } else {
                    return am.isWiredHeadsetOn();
                }
            } catch (Exception ignored) {}
            return false;
        }

        @JavascriptInterface
        public void resetAudio() {
            activity.runOnUiThread(() -> {
                try {
                    AudioManager am = (AudioManager) activity.getSystemService(Context.AUDIO_SERVICE);
                    if (am == null) return;
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                        am.clearCommunicationDevice();
                    }
                    try { am.stopBluetoothSco(); am.setBluetoothScoOn(false); } catch (Exception ignored) {}
                    am.setSpeakerphoneOn(false);
                    am.setMode(AudioManager.MODE_NORMAL);
                } catch (Exception ignored) {}
            });
        }
    }

    private void initFcmToken() {
        try {
            SharedPreferences prefs = getSharedPreferences(MoonStomperFirebaseMessagingService.PREFS_NAME, Context.MODE_PRIVATE);
            cachedFcmToken = prefs.getString(MoonStomperFirebaseMessagingService.KEY_FCM_TOKEN, null);

            FirebaseMessaging.getInstance().getToken().addOnCompleteListener(task -> {
                if (!task.isSuccessful()) {
                    Log.w("MoonStomperFCM", "Fetching FCM registration token failed", task.getException());
                    return;
                }
                String token = task.getResult();
                if (token != null && !token.trim().isEmpty()) {
                    onFcmTokenReceived(token);
                }
            });
        } catch (Exception e) {
            Log.w("MoonStomperFCM", "Firebase init error: " + e.getMessage());
        }
    }

    public void onFcmTokenReceived(String token) {
        cachedFcmToken = token;
        SharedPreferences prefs = getSharedPreferences(MoonStomperFirebaseMessagingService.PREFS_NAME, Context.MODE_PRIVATE);
        prefs.edit().putString(MoonStomperFirebaseMessagingService.KEY_FCM_TOKEN, token).apply();

        runOnUiThread(() -> {
            WebView wv = getBridge() != null ? getBridge().getWebView() : null;
            if (wv != null) {
                wv.evaluateJavascript("window.onMoonStomperFcmToken && window.onMoonStomperFcmToken('" + token + "')", null);
            }
        });
    }




    private void handleNotificationDeepLink(Intent intent) {
        if (intent == null) return;
        try {
            getSharedPreferences(MoonStomperFirebaseMessagingService.PREFS_NAME, Context.MODE_PRIVATE)
                .edit().putLong(MoonStomperFirebaseMessagingService.KEY_LAST_TAP_AT, System.currentTimeMillis()).apply();
        } catch (Exception ignored) {}

        String guildId = trimToNull(intent.getStringExtra("guildId"));
        String channelId = trimToNull(intent.getStringExtra("channelId"));
        String messageId = trimToNull(intent.getStringExtra("messageId"));
        String notifId = trimToNull(intent.getStringExtra("notificationId"));
        String deepLink = trimToNull(intent.getStringExtra("deepLink"));
        String payload = trimToNull(intent.getStringExtra("payload"));

        if (payload != null) {
            try {
                JSONObject p = new JSONObject(payload);
                if (guildId == null) guildId = trimToNull(p.optString("guildId", null));
                if (channelId == null) channelId = trimToNull(p.optString("channelId", null));
                if (messageId == null) messageId = trimToNull(p.optString("messageId", null));
                if (deepLink == null) deepLink = trimToNull(p.optString("deepLink", null));
                if (notifId == null) notifId = trimToNull(p.optString("id", null));
            } catch (Exception ignored) {}
        }

        if (notifId != null) {
            injectWhenReady("window.MoonStomperMarkPresented && window.MoonStomperMarkPresented('" + jsEscape(notifId) + "')", 0);
        }

        if (channelId == null) return;

        try {
            JSONObject link = new JSONObject();
            link.put("channelId", channelId);
            link.put("guildId", guildId != null ? guildId : "");
            link.put("messageId", messageId != null ? messageId : "");
            if (deepLink != null) {
                try { link.put("deepLink", new JSONObject(deepLink)); }
                catch (Exception je) { link.put("deepLink", null); }
            }
            pendingDeepLinkJson = link.toString();
        } catch (Exception e) {
            Log.w(TAG, "Deep link build failed: " + e.getMessage());
            return;
        }
        injectDeepLink(0);
    }

    private void injectDeepLink(final int attempt) {
        final String json = pendingDeepLinkJson;
        if (json == null || attempt > 120) return;
        runOnUiThread(() -> {
            WebView wv = getBridge() != null ? getBridge().getWebView() : null;
            if (wv == null) {
                if (attempt < 120) {
                    new Handler(Looper.getMainLooper()).postDelayed(() -> injectDeepLink(attempt + 1), 500);
                }
                return;
            }
            String js = "(function(){try{var f=window.MoonStomperHandleDeepLink;if(!f)return 'waiting';f(" + json + ");return 'ok'}catch(e){return 'err'}})()";
            try {
                wv.evaluateJavascript(js, result -> {
                    String r = result != null ? result.replace("\"", "") : "";
                    if ("ok".equals(r) || "err".equals(r)) {
                        if ("ok".equals(r)) pendingDeepLinkJson = null;
                        Log.i(TAG, "Deep link injected: " + r);
                    } else if (attempt < 120) {
                        new Handler(Looper.getMainLooper()).postDelayed(() -> injectDeepLink(attempt + 1), 500);
                    }
                });
            } catch (Exception e) {
                if (attempt < 120) {
                    new Handler(Looper.getMainLooper()).postDelayed(() -> injectDeepLink(attempt + 1), 500);
                }
            }
        });
    }

    private void injectWhenReady(final String js, final int attempt) {
        if (attempt > 60) return;
        runOnUiThread(() -> {
            WebView wv = getBridge() != null ? getBridge().getWebView() : null;
            if (wv == null) {
                new Handler(Looper.getMainLooper()).postDelayed(() -> injectWhenReady(js, attempt + 1), 500);
                return;
            }
            try { wv.evaluateJavascript(js, null); }
            catch (Exception ignored) {}
        });
    }


    private static volatile String cachedWebViewOrigin = null;

    public String getWebViewOrigin() {
        if (Looper.myLooper() != Looper.getMainLooper()) {


            try {
                final String[] box = new String[1];
                final java.util.concurrent.CountDownLatch latch = new java.util.concurrent.CountDownLatch(1);
                runOnUiThread(() -> { box[0] = readOriginOnUi(); latch.countDown(); });
                if (latch.await(400, java.util.concurrent.TimeUnit.MILLISECONDS) && box[0] != null) {
                    return box[0];
                }
            } catch (InterruptedException ie) {
                Thread.currentThread().interrupt();
            }
            return cachedWebViewOrigin;
        }
        return readOriginOnUi();
    }

    private String readOriginOnUi() {
        try {
            WebView wv = getBridge() != null ? getBridge().getWebView() : null;
            String url = wv != null ? wv.getUrl() : null;
            if (url != null && url.startsWith("http")) {
                Uri u = Uri.parse(url);
                String origin = u.getScheme() + "://" + u.getAuthority();
                cachedWebViewOrigin = origin;
                return origin;
            }
        } catch (Exception ignored) {}
        return cachedWebViewOrigin;
    }

    private static String trimToNull(String s) {
        if (s == null) return null;
        String t = s.trim();
        return t.isEmpty() || "null".equals(t) ? null : t;
    }

    private static String jsEscape(String s) {
        return s.replace("\\", "").replace("'", "").replace("\"", "").replace("<", "");
    }

    public static class MoonStomperNativeBridge {
        private final MainActivity activity;

        public MoonStomperNativeBridge(MainActivity activity) {
            this.activity = activity;
        }

        @JavascriptInterface
        public String getFcmToken() {
            if (cachedFcmToken != null && !cachedFcmToken.isEmpty()) return cachedFcmToken;
            SharedPreferences prefs = activity.getSharedPreferences(MoonStomperFirebaseMessagingService.PREFS_NAME, Context.MODE_PRIVATE);
            return prefs.getString(MoonStomperFirebaseMessagingService.KEY_FCM_TOKEN, "");
        }

        @JavascriptInterface
        public void onUserAuthenticated(String userId, String host) {
            SharedPreferences prefs = activity.getSharedPreferences(MoonStomperFirebaseMessagingService.PREFS_NAME, Context.MODE_PRIVATE);
            SharedPreferences.Editor edit = prefs.edit();
            if (userId != null && !userId.isEmpty()) edit.putString(MoonStomperFirebaseMessagingService.KEY_USER_ID, userId);
            if (host != null && host.startsWith("http")) edit.putString(MoonStomperFirebaseMessagingService.KEY_BACKEND_HOST, host);
            edit.apply();

            String token = getFcmToken();
            if (token != null && !token.isEmpty()) {
                MoonStomperFirebaseMessagingService.registerTokenWithBackend(activity, token, host);
            }
        }

        @JavascriptInterface
        public void setActiveChannel(String guildId, String channelId) {
            MainActivity.setActiveChannel(guildId, channelId);
        }


        @JavascriptInterface
        public void requestRegistration() {
            String token = getFcmToken();
            if (token != null && !token.isEmpty()) {
                MoonStomperFirebaseMessagingService.registerTokenWithBackend(activity, token, null);
            }
        }







        @JavascriptInterface
        public boolean downloadAndInstallApk(String url) {
            if (url == null || url.trim().isEmpty()) return false;
            String u = url.trim();
            try {
                Uri parsed = Uri.parse(u);
                String scheme = parsed.getScheme();
                String host = parsed.getHost();
                String origin = activity.getWebViewOrigin();
                if (host == null || origin == null) return false;
                if (!"https".equalsIgnoreCase(scheme) && !"http".equalsIgnoreCase(scheme)) return false;
                String originHost = Uri.parse(origin).getHost();
                if (originHost == null || !host.equalsIgnoreCase(originHost)) return false;

                DownloadManager dm = (DownloadManager) activity.getSystemService(Context.DOWNLOAD_SERVICE);
                if (dm == null) return false;

                String fileName = "MoonStomperChat-update.apk";
                String last = parsed.getLastPathSegment();
                if (last != null && last.toLowerCase().endsWith(".apk")) fileName = last;

                DownloadManager.Request req = new DownloadManager.Request(parsed);
                req.setTitle("MoonStomper update");
                req.setDescription("Downloading update…");
                req.setMimeType("application/vnd.android.package.archive");
                req.setDestinationInExternalFilesDir(activity, Environment.DIRECTORY_DOWNLOADS, fileName);
                req.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
                try {
                    String cookie = CookieManager.getInstance().getCookie(u);
                    if (cookie != null) req.addRequestHeader("Cookie", cookie);
                } catch (Exception ignored) {}

                long dlId = dm.enqueue(req);
                activity.getSharedPreferences(MoonStomperFirebaseMessagingService.PREFS_NAME, Context.MODE_PRIVATE)
                    .edit().putLong(MainActivity.KEY_PENDING_APK_DL, dlId).apply();
                Log.i(TAG, "APK update download enqueued id=" + dlId + " file=" + fileName);
                return true;
            } catch (Exception e) {
                Log.w(TAG, "downloadAndInstallApk failed: " + e.getMessage());
                return false;
            }
        }


        @JavascriptInterface
        public String consumePendingDeepLink() {
            String json = activity.pendingDeepLinkJson;
            activity.pendingDeepLinkJson = null;
            return json != null ? json : "";
        }


        @JavascriptInterface
        public String getDiagnostics() {
            try {
                SharedPreferences prefs = activity.getSharedPreferences(MoonStomperFirebaseMessagingService.PREFS_NAME, Context.MODE_PRIVATE);
                JSONObject out = new JSONObject();
                String token = prefs.getString(MoonStomperFirebaseMessagingService.KEY_FCM_TOKEN, null);
                out.put("tokenPresent", token != null && !token.isEmpty());
                out.put("tokenPreview", token != null && token.length() > 14
                    ? token.substring(0, 6) + "..." + token.substring(token.length() - 4) : "");
                out.put("deviceId", MoonStomperFirebaseMessagingService.deviceId(activity));
                out.put("userId", prefs.getString(MoonStomperFirebaseMessagingService.KEY_USER_ID, ""));
                out.put("host", prefs.getString(MoonStomperFirebaseMessagingService.KEY_BACKEND_HOST, MoonStomperFirebaseMessagingService.DEFAULT_HOST));
                out.put("regPending", prefs.getBoolean(MoonStomperFirebaseMessagingService.KEY_REG_PENDING, true));
                out.put("regAt", prefs.getLong(MoonStomperFirebaseMessagingService.KEY_REG_AT, 0));
                out.put("regCode", prefs.getInt(MoonStomperFirebaseMessagingService.KEY_REG_CODE, 0));
                out.put("lastMsgAt", prefs.getLong(MoonStomperFirebaseMessagingService.KEY_LAST_MSG_AT, 0));
                out.put("lastDisplayAt", prefs.getLong(MoonStomperFirebaseMessagingService.KEY_LAST_DISPLAY_AT, 0));
                out.put("lastTapAt", prefs.getLong(MoonStomperFirebaseMessagingService.KEY_LAST_TAP_AT, 0));
                out.put("foreground", isAppForeground);
                out.put("activeChannelId", activeChannelId != null ? activeChannelId : "");
                boolean perm = true;
                if (Build.VERSION.SDK_INT >= 33) {
                    try {
                        perm = activity.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)
                            == PackageManager.PERMISSION_GRANTED;
                    } catch (Exception ignored) {}
                }
                out.put("postNotificationsPermission", perm);
                out.put("channel", MoonStomperFirebaseMessagingService.CHANNEL_ID);
                return out.toString();
            } catch (Exception e) {
                return "{}";
            }
        }

        @JavascriptInterface
        public void onUserLoggedOut() {
            String token = getFcmToken();
            SharedPreferences prefs = activity.getSharedPreferences(MoonStomperFirebaseMessagingService.PREFS_NAME, Context.MODE_PRIVATE);
            String host = prefs.getString(MoonStomperFirebaseMessagingService.KEY_BACKEND_HOST, MoonStomperFirebaseMessagingService.DEFAULT_HOST);
            prefs.edit().remove(MoonStomperFirebaseMessagingService.KEY_USER_ID).apply();
            MainActivity.setActiveChannel(null, null);

            if (token != null && !token.isEmpty()) {
                MoonStomperFirebaseMessagingService.unregisterTokenWithBackend(activity, token, host);
            }
        }
    }
}
