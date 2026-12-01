package com.moonstomper.chat

import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import androidx.core.content.FileProvider
import com.google.firebase.messaging.FirebaseMessaging
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.EventChannel
import io.flutter.plugin.common.MethodChannel
import java.io.File

class MainActivity : FlutterActivity() {
    private val CHANNEL = "com.moonstomper.chat/fcm"
    private val UPDATE_CHANNEL = "com.moonstomper.chat/update_installer"
    private val DEEP_LINK_CHANNEL = "com.moonstomper.chat/deeplink"
    private val VOICE_CHANNEL = "com.moonstomper.chat/voice"
    private var methodChannel: MethodChannel? = null
    private var deepLinkChannel: MethodChannel? = null
    private var pendingDeepLink: String? = null

    companion object {
        var instance: MainActivity? = null
        var pendingNotificationPayload: Map<String, Any?>? = null

        fun onTokenReceived(token: String) {
            instance?.runOnUiThread {
                instance?.methodChannel?.invokeMethod("onTokenReceived", token)
            }
        }

        fun onNotificationTap(payload: Map<String, Any?>) {
            if (instance != null && instance?.methodChannel != null) {
                instance?.runOnUiThread {
                    instance?.methodChannel?.invokeMethod("onNotificationTap", payload)
                }
            } else {
                pendingNotificationPayload = payload
            }
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        instance = this
        pendingDeepLink = intent?.data?.toString()

        intent?.extras?.let { bundle ->
            val payload = mutableMapOf<String, Any?>()
            for (key in bundle.keySet()) {
                payload[key] = bundle.get(key)
            }
            if (payload.isNotEmpty()) {
                pendingNotificationPayload = payload
            }
        }
    }

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        methodChannel = MethodChannel(flutterEngine.dartExecutor.binaryMessenger, CHANNEL)
        methodChannel?.setMethodCallHandler { call, result ->
            when (call.method) {
                "getFcmToken" -> {
                    FirebaseMessaging.getInstance().token
                        .addOnCompleteListener { task ->
                            if (task.isSuccessful) {
                                result.success(task.result)
                            } else {
                                result.error("TOKEN_ERROR", task.exception?.message, null)
                            }
                        }
                }
                else -> result.notImplemented()
            }
        }



        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, UPDATE_CHANNEL)
            .setMethodCallHandler { call, result ->
                when (call.method) {
                    "installApk" -> {
                        val path = call.argument<String>("path")
                        if (path.isNullOrBlank()) {
                            result.error("INVALID_PATH", "No APK path supplied", null)
                            return@setMethodCallHandler
                        }
                        try {
                            val apk = File(path)
                            if (!apk.exists()) {
                                result.error("FILE_NOT_FOUND", "Downloaded APK is missing", null)
                                return@setMethodCallHandler
                            }
                            val uri: Uri = FileProvider.getUriForFile(
                                this@MainActivity,
                                "${applicationContext.packageName}.fileprovider",
                                apk
                            )
                            val intent = Intent(Intent.ACTION_VIEW).apply {
                                setDataAndType(uri, "application/vnd.android.package-archive")
                                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                            }
                            if (intent.resolveActivity(packageManager) == null) {
                                result.error("NO_INSTALLER", "No package installer available", null)
                                return@setMethodCallHandler
                            }
                            startActivity(intent)
                            result.success(true)
                        } catch (e: Exception) {
                            result.error("INSTALL_FAILED", e.message, null)
                        }
                    }
                    else -> result.notImplemented()
                }
            }



        deepLinkChannel = MethodChannel(
            flutterEngine.dartExecutor.binaryMessenger,
            DEEP_LINK_CHANNEL
        )
        deepLinkChannel?.setMethodCallHandler { call, result ->
            when (call.method) {
                "consumeInitialLink" -> {
                    result.success(pendingDeepLink)
                    pendingDeepLink = null
                }
                else -> result.notImplemented()
            }
        }
        pendingDeepLink?.let { link ->
            deepLinkChannel?.invokeMethod("onDeepLink", link)
            pendingDeepLink = null
        }

        val pcmAudio = PcmAudioHandler()
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "com.moonstomper.chat/pcm_out")
            .setMethodCallHandler(pcmAudio)
        EventChannel(flutterEngine.dartExecutor.binaryMessenger, "com.moonstomper.chat/pcm_in")
            .setStreamHandler(pcmAudio)

        val voiceAudio = VoiceAudioHandler(this)
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "com.moonstomper.chat/vc_audio")
            .setMethodCallHandler(voiceAudio)
        EventChannel(flutterEngine.dartExecutor.binaryMessenger, "com.moonstomper.chat/vc_level")
            .setStreamHandler(voiceAudio)

        val focus = AudioFocusHandler(this)
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "com.moonstomper.chat/vc_focus")
            .setMethodCallHandler(focus)
        EventChannel(flutterEngine.dartExecutor.binaryMessenger, "com.moonstomper.chat/vc_focus_events")
            .setStreamHandler(focus)

        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, VOICE_CHANNEL)
            .setMethodCallHandler { call, result ->
                when (call.method) {
                    "startVoice" -> {
                        val intent = Intent(this@MainActivity, VoiceForegroundService::class.java)
                        intent.action = VoiceForegroundService.ACTION_START
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                            startForegroundService(intent)
                        } else {
                            startService(intent)
                        }
                        result.success(true)
                    }
                    "stopVoice" -> {
                        val intent = Intent(this@MainActivity, VoiceForegroundService::class.java)
                        intent.action = VoiceForegroundService.ACTION_STOP
                        startService(intent)
                        result.success(true)
                    }
                    else -> result.notImplemented()
                }
            }

        pendingNotificationPayload?.let { payload ->
            methodChannel?.invokeMethod("onNotificationTap", payload)
            pendingNotificationPayload = null
        }
    }

    override fun onNewIntent(intent: android.content.Intent) {
        super.onNewIntent(intent)
        intent.data?.toString()?.let { link ->
            if (deepLinkChannel != null) {
                deepLinkChannel?.invokeMethod("onDeepLink", link)
            } else {
                pendingDeepLink = link
            }
        }
    }

    override fun onDestroy() {
        if (instance == this) instance = null
        super.onDestroy()
    }
}
