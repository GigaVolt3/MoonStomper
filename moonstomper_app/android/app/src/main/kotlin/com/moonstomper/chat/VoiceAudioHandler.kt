package com.moonstomper.chat

import android.content.Context
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioRecord
import android.media.MediaRecorder
import android.os.Handler
import android.os.Looper
import io.flutter.plugin.common.EventChannel
import io.flutter.plugin.common.MethodCall
import io.flutter.plugin.common.MethodChannel





class VoiceAudioHandler(private val context: Context) :
    EventChannel.StreamHandler, MethodChannel.MethodCallHandler {
    companion object {
        private const val SAMPLE_RATE = 48000
        private const val SAMPLES_PER_FRAME = 960
    }

    private var sink: EventChannel.EventSink? = null
    private var record: AudioRecord? = null
    private var thread: Thread? = null

    override fun onListen(arguments: Any?, events: EventChannel.EventSink) {
        sink = events
        if (thread != null) return
        try {
            val min = AudioRecord.getMinBufferSize(
                SAMPLE_RATE,
                AudioFormat.CHANNEL_IN_MONO,
                AudioFormat.ENCODING_PCM_16BIT,
            )
            val rec = AudioRecord(
                MediaRecorder.AudioSource.VOICE_COMMUNICATION,
                SAMPLE_RATE,
                AudioFormat.CHANNEL_IN_MONO,
                AudioFormat.ENCODING_PCM_16BIT,
                maxOf(min, SAMPLES_PER_FRAME * 2 * 4),
            )
            if (rec.state != AudioRecord.STATE_INITIALIZED) {
                rec.release()
                events.error("MIC_UNAVAILABLE", "AudioRecord not initialized", null)
                return
            }
            rec.startRecording()
            record = rec
            val t = Thread {
                val buf = ShortArray(SAMPLES_PER_FRAME)
                var frames = 0
                var acc = 0.0
                while (!Thread.currentThread().isInterrupted) {
                    val read = rec.read(buf, 0, buf.size)
                    if (read <= 0) continue
                    var sum = 0.0
                    for (i in 0 until read) {
                        val s = buf[i].toDouble() / 32768.0
                        sum += s * s
                    }
                    acc += kotlin.math.sqrt(sum / read)
                    if (++frames >= 5) {
                        val level = acc / frames
                        acc = 0.0
                        frames = 0
                        try {
                            Handler(Looper.getMainLooper()).post {
                                try { events.success(level) } catch (_: Exception) {}
                            }
                        } catch (_: Exception) {}
                    }
                }
            }
            thread = t
            t.start()
        } catch (e: SecurityException) {
            events.error("MIC_PERMISSION", e.message, null)
        } catch (e: Exception) {
            events.error("MIC_FAILED", e.message, null)
        }
    }

    override fun onCancel(arguments: Any?) {
        thread?.interrupt()
        thread = null
        try { record?.stop() } catch (_: Exception) {}
        record?.release()
        record = null
        sink = null
    }

    override fun onMethodCall(call: MethodCall, result: MethodChannel.Result) {
        when (call.method) {
            "setOutputVolume" -> {
                val value = (call.arguments as? Number)?.toFloat() ?: 1.0f
                try {
                    val manager = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
                    manager.mode = AudioManager.MODE_IN_COMMUNICATION
                    val max = manager.getStreamMaxVolume(AudioManager.STREAM_VOICE_CALL)
                    val index = (value.coerceIn(0f, 1f) * max).toInt()
                    manager.setStreamVolume(
                        AudioManager.STREAM_VOICE_CALL,
                        index,
                        0,
                    )
                    result.success(true)
                } catch (e: Exception) {
                    result.error("VOLUME_FAILED", e.message, null)
                }
            }
            else -> result.notImplemented()
        }
    }
}
