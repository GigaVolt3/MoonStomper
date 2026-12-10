package com.moonstomper.chat

import android.content.Intent
import android.os.Build
import android.os.Bundle
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.EventChannel
import io.flutter.plugin.common.MethodChannel

// Push notifications are handled entirely by the FlutterFire plugins
// (firebase_messaging + flutter_local_notifications); the previous custom
// FCM MethodChannel bridge lost warm-tap and cold-start payloads and has
// been removed.
class MainActivity : FlutterActivity() {
    private val UPDATE_CHANNEL = "com.moonstomper.chat/update_installer"
    private val DEEP_LINK_CHANNEL = "com.moonstomper.chat/deeplink"
    private val VOICE_CHANNEL = "com.moonstomper.chat/voice"
    private var deepLinkChannel: MethodChannel? = null
    private var pendingDeepLink: String? = null

    companion object {
        var instance: MainActivity? = null
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        instance = this
        pendingDeepLink = intent?.data?.toString()
    }

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)

        val updateInstaller = UpdateInstallerHelper(this)
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, UPDATE_CHANNEL)
            .setMethodCallHandler(updateInstaller)
        EventChannel(flutterEngine.dartExecutor.binaryMessenger, "com.moonstomper.chat/update_installer_events")
            .setStreamHandler(updateInstaller)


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
