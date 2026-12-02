import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:flutter_webrtc/flutter_webrtc.dart';

import 'voice_call_device_helpers.dart';
import 'voice_protocol.dart';
import 'voice_settings.dart';

/// Collaborator owning audio input/output device enumeration, hardware mic
/// selection, local microphone stream/track acquisition, and output routing.
///
/// PRJ-96: extracted from [VoiceCallService] with behaviour preserved.
class VoiceDeviceCaptureManager {
  VoiceDeviceCaptureManager({
    Future<List<MediaDeviceInfo>> Function()? enumerateDevices,
    Future<MediaStream> Function(Map<String, dynamic>)? getUserMedia,
    Future<void> Function(String)? selectAudioInput,
    Future<void> Function(String)? selectAudioOutput,
  })  : _enumerateDevicesFn =
            enumerateDevices ?? (() => navigator.mediaDevices.enumerateDevices()),
        _getUserMediaFn = getUserMedia ??
            ((Map<String, dynamic> constraints) =>
                navigator.mediaDevices.getUserMedia(constraints)),
        _selectAudioInputFn = selectAudioInput ?? Helper.selectAudioInput,
        _selectAudioOutputFn = selectAudioOutput ?? Helper.selectAudioOutput;

  final Future<List<MediaDeviceInfo>> Function() _enumerateDevicesFn;
  final Future<MediaStream> Function(Map<String, dynamic>) _getUserMediaFn;
  final Future<void> Function(String) _selectAudioInputFn;
  final Future<void> Function(String) _selectAudioOutputFn;

  MediaStream? _localStream;
  MediaStreamTrack? _localTrack;
  List<MediaDeviceInfo> _inputs = const <MediaDeviceInfo>[];
  List<MediaDeviceInfo> _outputs = const <MediaDeviceInfo>[];
  String? _resolvedInputId;

  MediaStream? get localStream => _localStream;
  MediaStreamTrack? get localTrack => _localTrack;
  List<MediaDeviceInfo> get inputs => _inputs;
  List<MediaDeviceInfo> get outputs => _outputs;
  bool get hasMicLive => _localTrack != null || _localStream != null;

  void selectInputDevice(VoiceSettings settings, String deviceId) {
    settings.inputDeviceId = deviceId;
    _resolvedInputId = deviceId;
  }

  Map<String, dynamic> audioConstraints(
    VoiceSettings settings, {
    required bool isMobilePlatform,
    String? deviceId,
  }) =>
      VoiceProtocol.audioConstraints(
        echoCancellation: settings.echoCancellation,
        noiseSuppression: settings.noiseSuppression,
        autoGainControl: settings.autoGainControl,
        isMobile: isMobilePlatform,
        isWindows: defaultTargetPlatform == TargetPlatform.windows,
        deviceId: deviceId,
      );

  Future<String?> resolveInputDeviceId({
    required VoiceSettings settings,
    required MethodChannel audioChannel,
    required void Function(String) onTrace,
    required VoidCallback onChanged,
    String? preferred,
    bool forceRefresh = false,
  }) async {
    final String? requested =
        (preferred != null && preferred.isNotEmpty) ? preferred : null;
    if (!forceRefresh &&
        _resolvedInputId != null &&
        (requested == null || requested == _resolvedInputId)) {
      return _resolvedInputId;
    }
    if (_inputs.isEmpty) {
      await enumerateDevices(onTrace: onTrace, onChanged: onChanged);
    }
    final String? saved = requested ?? settings.inputDeviceId;
    final bool savedKnown = saved != null &&
        saved.isNotEmpty &&
        (_inputs.isEmpty ||
            _inputs.any((MediaDeviceInfo d) => d.deviceId == saved));
    if (savedKnown) return _resolvedInputId = saved;
    if (defaultTargetPlatform != TargetPlatform.windows) {
      return _resolvedInputId =
          (saved != null && saved.isNotEmpty) ? saved : null;
    }
    String? resolved;
    try {
      resolved = await audioChannel.invokeMethod<String>('getDefaultInput');
    } catch (e) {
      onTrace('getDefaultInput failed: $e');
    }
    if (resolved == null ||
        resolved.isEmpty ||
        (_inputs.isNotEmpty &&
            !_inputs.any((MediaDeviceInfo d) => d.deviceId == resolved))) {
      resolved = pickHardwareInput(_inputs);
    }
    if (resolved != null && resolved.isNotEmpty) {
      settings.inputDeviceId = resolved;
      onTrace('mic device resolved: $resolved');
      return _resolvedInputId = resolved;
    }
    onTrace('mic device unresolved; native capture will use device 0');
    return _resolvedInputId = null;
  }

  void _traceMicSettings(MediaStream stream, void Function(String) onTrace) {
    final List<MediaStreamTrack> tracks = stream.getAudioTracks();
    if (tracks.isEmpty) return;
    try {
      final Map<String, dynamic> settings = tracks.first.getSettings();
      onTrace('mic opened track=${tracks.first.id} '
          'device=${settings['deviceId']} '
          'ec=${settings['echoCancellation']} '
          'ns=${settings['noiseSuppression']} '
          'agc=${settings['autoGainControl']}');
    } catch (_) {}
  }

  Future<MediaStream> openMic({
    required VoiceSettings settings,
    required MethodChannel audioChannel,
    required bool isMobilePlatform,
    required void Function(String) onTrace,
    required VoidCallback onChanged,
    String? deviceId,
  }) async {
    final String? resolved = await resolveInputDeviceId(
      settings: settings,
      audioChannel: audioChannel,
      onTrace: onTrace,
      onChanged: onChanged,
      preferred: deviceId,
    );
    Future<MediaStream> grab(String? id) async {
      final MediaStream stream = await _getUserMediaFn(<String, dynamic>{
        'audio': audioConstraints(
          settings,
          isMobilePlatform: isMobilePlatform,
          deviceId: id,
        ),
        'video': false,
      });
      _traceMicSettings(stream, onTrace);
      return stream;
    }

    if (resolved != null && resolved.isNotEmpty) {
      try {
        await _selectAudioInputFn(resolved);
      } catch (e) {
        onTrace('selectAudioInput($resolved) failed: $e');
      }
    }
    try {
      return await grab(resolved);
    } catch (e) {
      if (resolved == null || resolved.isEmpty) rethrow;
      onTrace('mic device $resolved unavailable ($e); resolving default input');
      if (settings.inputDeviceId == resolved) settings.inputDeviceId = null;
      _resolvedInputId = null;
      final String? fallback = await resolveInputDeviceId(
        settings: settings,
        audioChannel: audioChannel,
        onTrace: onTrace,
        onChanged: onChanged,
        forceRefresh: true,
      );
      if (fallback != null && fallback.isNotEmpty && fallback != resolved) {
        try {
          await _selectAudioInputFn(fallback);
        } catch (_) {}
        return grab(fallback);
      }
      return grab(null);
    }
  }

  Future<void> acquireMic({
    required VoiceSettings settings,
    required MethodChannel audioChannel,
    required bool isMobilePlatform,
    required void Function(String) onTrace,
    required VoidCallback onChanged,
    required VoidCallback onGateApply,
    String? deviceId,
  }) async {
    final MediaStream? previous = _localStream;
    try {
      _localStream = await openMic(
        settings: settings,
        audioChannel: audioChannel,
        isMobilePlatform: isMobilePlatform,
        onTrace: onTrace,
        onChanged: onChanged,
        deviceId: deviceId,
      );
      final List<MediaStreamTrack> tracks = _localStream!.getAudioTracks();
      if (tracks.isEmpty) throw StateError('No microphone track available');
      _localTrack = tracks.first;
    } catch (_) {
      _localStream = previous;
      rethrow;
    }

    if (previous != null) {
      for (final MediaStreamTrack t in previous.getAudioTracks()) {
        await t.stop();
      }
      await previous.dispose();
    }
    onGateApply();
  }

  Future<void> enumerateDevices({
    required void Function(String) onTrace,
    required VoidCallback onChanged,
  }) async {
    try {
      final List<MediaDeviceInfo> all = await _enumerateDevicesFn();
      _inputs =
          all.where((MediaDeviceInfo d) => d.kind == 'audioinput').toList();
      _outputs = all
          .where((MediaDeviceInfo d) => d.kind == 'audiooutput')
          .toList(growable: false);
      onTrace(
          'inputs=${_inputs.map((MediaDeviceInfo d) => '${d.label}|${d.deviceId}').join(', ')}');
      onChanged();
    } catch (_) {}
  }

  Future<bool> switchAudioOutput(
    VoiceSettings settings,
    String deviceId, {
    required VoidCallback onChanged,
  }) async {
    try {
      await _selectAudioOutputFn(deviceId);
      settings.outputDeviceId = deviceId;
      onChanged();
      return true;
    } catch (e) {
      debugPrint('[Voice] output switch failed: $e');
      return false;
    }
  }

  Future<void> setOutputVolume(
    MethodChannel audioChannel,
    double volume,
  ) async {
    final double v = volume.clamp(0.0, 1.0).toDouble();
    try {
      await audioChannel.invokeMethod<bool>('setOutputVolume', v);
    } on MissingPluginException catch (_) {}
  }

  Future<void> disposeLocal({bool clearResolvedInput = false}) async {
    try {
      await _localStream?.dispose();
    } catch (_) {}
    _localStream = null;
    _localTrack = null;
    if (clearResolvedInput) {
      _resolvedInputId = null;
    }
  }
}
