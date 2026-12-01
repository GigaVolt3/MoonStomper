package com.moonstomper.chat

import android.content.Context
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import io.flutter.plugin.common.EventChannel
import io.flutter.plugin.common.MethodCall
import io.flutter.plugin.common.MethodChannel



class AudioFocusHandler(private val context: Context) :
    AudioManager.OnAudioFocusChangeListener,
    EventChannel.StreamHandler, MethodChannel.MethodCallHandler {
    private val manager = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
    private var sink: EventChannel.EventSink? = null
    private var request: AudioFocusRequest? = null

    override fun onMethodCall(call: MethodCall, result: MethodChannel.Result) {
        when (call.method) {
            "acquire" -> {
                val ok = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    request = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK)
                        .setOnAudioFocusChangeListener(this, Handler(Looper.getMainLooper()))
                        .setAudioAttributes(
                            android.media.AudioAttributes.Builder()
                                .setUsage(android.media.AudioAttributes.USAGE_VOICE_COMMUNICATION)
                                .setContentType(android.media.AudioAttributes.CONTENT_TYPE_SPEECH)
                                .build(),
                        )
                        .build()
                    manager.requestAudioFocus(request!!) == AudioManager.AUDIOFOCUS_REQUEST_GRANTED
                } else {
                    @Suppress("DEPRECATION")
                    manager.requestAudioFocus(
                        this,
                        AudioManager.STREAM_VOICE_CALL,
                        AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK,
                    ) == AudioManager.AUDIOFOCUS_REQUEST_GRANTED
                }
                result.success(ok)
            }
            "release" -> {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && request != null) {
                    manager.abandonAudioFocusRequest(request!!)
                } else {
                    @Suppress("DEPRECATION") manager.abandonAudioFocus(this)
                }
                request = null
                result.success(true)
            }
            else -> result.notImplemented()
        }
    }

    override fun onListen(arguments: Any?, events: EventChannel.EventSink) {
        sink = events
    }

    override fun onCancel(arguments: Any?) {
        sink = null
    }

    override fun onAudioFocusChange(focusChange: Int) {
        val state = when (focusChange) {
            AudioManager.AUDIOFOCUS_GAIN -> "gain"
            AudioManager.AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK -> "duck"
            AudioManager.AUDIOFOCUS_LOSS, AudioManager.AUDIOFOCUS_LOSS_TRANSIENT -> "loss"
            else -> return
        }
        Handler(Looper.getMainLooper()).post {
            try { sink?.success(state) } catch (_: Exception) {}
        }
    }
}
