package com.moonstomper.chat

import android.media.AudioFormat
import android.media.AudioRecord
import android.media.AudioTrack
import android.media.MediaRecorder
import android.os.Handler
import android.os.Looper
import io.flutter.plugin.common.EventChannel
import io.flutter.plugin.common.MethodCall
import io.flutter.plugin.common.MethodChannel


class PcmAudioHandler : EventChannel.StreamHandler, MethodChannel.MethodCallHandler {
    companion object {
        private const val SAMPLE_RATE = 48000
        private const val CHANNEL_CONFIG = AudioFormat.CHANNEL_IN_MONO
        private const val AUDIO_FORMAT = AudioFormat.ENCODING_PCM_16BIT
    }

    private var record: AudioRecord? = null
    private var track: AudioTrack? = null
    private var recordThread: Thread? = null
    private var events: EventChannel.EventSink? = null

    override fun onListen(arguments: Any?, sink: EventChannel.EventSink) {
        events = sink
        startCapture()
    }

    override fun onCancel(arguments: Any?) {
        stopCapture()
        events = null
    }

    private fun startCapture() {
        if (recordThread != null) return
        val min = AudioRecord.getMinBufferSize(SAMPLE_RATE, CHANNEL_CONFIG, AUDIO_FORMAT)
        val bufferSize = maxOf(min, 1920 * 4)
        val rec = AudioRecord(
            MediaRecorder.AudioSource.MIC,
            SAMPLE_RATE,
            CHANNEL_CONFIG,
            AUDIO_FORMAT,
            bufferSize,
        )
        record = rec
        rec.startRecording()
        val thread = Thread {
            val buffer = ByteArray(1920)
            while (!Thread.currentThread().isInterrupted) {
                val read = rec.read(buffer, 0, buffer.size)
                if (read > 0) {
                    val chunk = buffer.copyOf(read)



                    Handler(Looper.getMainLooper()).post {
                        events?.success(chunk)
                    }
                }
            }
        }
        recordThread = thread
        thread.start()
    }

    private fun stopCapture() {
        recordThread?.interrupt()
        recordThread = null
        try { record?.stop() } catch (_: Exception) {}
        record?.release()
        record = null
    }

    override fun onMethodCall(call: MethodCall, result: MethodChannel.Result) {
        when (call.method) {
            "play" -> {
                val bytes = call.arguments<ByteArray>()
                if (bytes == null) {
                    result.error("NO_PCM", "No PCM payload", null)
                    return
                }
                try {
                    if (track == null) {
                        val min = AudioTrack.getMinBufferSize(
                            SAMPLE_RATE,
                            AudioFormat.CHANNEL_OUT_MONO,
                            AUDIO_FORMAT,
                        )
                        track = AudioTrack(
                            android.media.AudioManager.STREAM_VOICE_CALL,
                            SAMPLE_RATE,
                            AudioFormat.CHANNEL_OUT_MONO,
                            AUDIO_FORMAT,
                            maxOf(min, bytes.size * 2),
                            AudioTrack.MODE_STREAM,
                        )
                        track?.play()
                    }
                    track?.write(bytes, 0, bytes.size, AudioTrack.WRITE_BLOCKING)
                    result.success(true)
                } catch (e: Exception) {
                    result.error("PLAY_FAILED", e.message, null)
                }
            }
            "stop" -> {
                try { track?.stop() } catch (_: Exception) {}
                track?.release()
                track = null
                stopCapture()
                result.success(true)
            }
            else -> result.notImplemented()
        }
    }
}
