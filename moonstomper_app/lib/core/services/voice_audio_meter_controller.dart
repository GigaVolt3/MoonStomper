import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:flutter_webrtc/flutter_webrtc.dart';

import 'voice_settings.dart';

/// Collaborator owning voice level metering (Android event stream and desktop
/// WebRTC stats polling), Android audio focus handling, and the local
/// mute/deafen/PTT/VAD speech gate state.
///
/// PRJ-96: extracted from [VoiceCallService] with behaviour preserved.
class VoiceAudioMeterController {
  StreamSubscription<dynamic>? _levelSub;
  StreamSubscription<dynamic>? _focusSub;
  Timer? _localLevelTimer;
  bool _levelPolling = false;
  bool _inputLevelAvailable = false;

  bool _focusLost = false;
  bool _muted = false;
  bool _deafened = false;
  bool _pttActive = false;
  bool _localSpeaking = false;
  bool _speechGate = true;
  int _quietTicks = 0;
  double _lastLevel = 0;
  DateTime _lastLevelAt = DateTime.fromMillisecondsSinceEpoch(0);

  bool get isMuted => _muted;
  bool get isDeafened => _deafened;
  bool get localSpeaking => _localSpeaking;
  bool get isFocusLost => _focusLost;
  bool get pushToTalkActive => _pttActive;
  bool get inputLevelAvailable => _inputLevelAvailable;
  bool get hasLevelTimer => _localLevelTimer != null;
  bool get hasLevelSubscription => _levelSub != null;
  bool get hasFocusSubscription => _focusSub != null;

  bool isGateOpen({required bool pttEnabled}) {
    final bool pttHeld = !pttEnabled || _pttActive;
    return !_muted && !_deafened && !_focusLost && pttHeld;
  }

  void applyTrackGates(
    MediaStreamTrack? localTrack,
    Iterable<MediaStreamTrack> clones, {
    required bool pttEnabled,
  }) {
    final bool open = isGateOpen(pttEnabled: pttEnabled);
    if (localTrack != null && localTrack.enabled != open) {
      localTrack.enabled = open;
    }
    for (final MediaStreamTrack clone in clones) {
      if (clone.enabled != open) {
        clone.enabled = open;
      }
    }
  }

  void setTestSpeaking(bool speaking) {
    _localSpeaking = speaking;
  }

  void clearPtt() {
    _pttActive = false;
  }

  void traceFocus(
    String state, {
    required void Function(String) onTrace,
    required VoidCallback onGateChanged,
    required VoidCallback onChanged,
  }) {
    debugPrint('[Voice] focus: $state');
    _focusLost = state == 'loss' || state == 'duck';
    onGateChanged();
    onTrace('focus: $state lost=$_focusLost');
    onChanged();
  }

  Future<void> startFocusMeter({
    required MethodChannel focusChannel,
    required EventChannel focusEvents,
    required void Function(String) onFocusEvent,
  }) async {
    if (defaultTargetPlatform != TargetPlatform.android) return;
    try {
      await focusChannel.invokeMethod<bool>('acquire');
    } on MissingPluginException catch (_) {}
    await _focusSub?.cancel();
    _focusSub = focusEvents.receiveBroadcastStream().listen((dynamic e) {
      onFocusEvent(e.toString());
    }, onError: (Object _) {});
  }

  Future<void> releaseFocus(MethodChannel focusChannel) async {
    _focusLost = false;
    if (defaultTargetPlatform == TargetPlatform.android) {
      try {
        await focusChannel.invokeMethod<bool>('release');
      } on MissingPluginException catch (_) {}
    }
  }

  Future<void> startLevelMeter({
    required bool disabled,
    required VoiceSettings settings,
    required EventChannel levelChannel,
    required bool Function() hasLocalTrack,
    required bool Function() hasPeers,
    required Future<List<StatsReport>>? Function() pollFirstPeerStats,
    required void Function(bool speaking) onSpeakingChanged,
    required VoidCallback onGateChanged,
    required VoidCallback onChanged,
  }) async {
    await _levelSub?.cancel();
    _levelSub = null;
    _localLevelTimer?.cancel();
    _localLevelTimer = null;
    if (disabled) return;
    if (!settings.vadEnabled && !settings.pttEnabled) return;
    if (defaultTargetPlatform == TargetPlatform.android) {
      _levelSub = levelChannel.receiveBroadcastStream().listen(
        (dynamic event) {
          final double level = (event as num?)?.toDouble() ?? 0;
          onLevel(
            level,
            settings: settings,
            onSpeakingChanged: onSpeakingChanged,
            onGateChanged: onGateChanged,
            onChanged: onChanged,
          );
        },
        onError: (Object e) {
          debugPrint('[Voice] level meter unavailable: $e');
        },
      );
      return;
    }

    _localLevelTimer =
        Timer.periodic(const Duration(milliseconds: 500), (Timer _) async {
      if (!hasLocalTrack()) return;

      if (!hasPeers()) {
        if (DateTime.now().difference(_lastLevelAt) >
            const Duration(seconds: 2)) {
          onLevel(
            0,
            settings: settings,
            onSpeakingChanged: onSpeakingChanged,
            onGateChanged: onGateChanged,
            onChanged: onChanged,
          );
        }
        return;
      }
      if (_levelPolling) return;
      _levelPolling = true;
      try {
        final Future<List<StatsReport>>? statsFuture = pollFirstPeerStats();
        if (statsFuture == null) return;
        final List<StatsReport> reports = await statsFuture;
        bool found = false;
        for (final StatsReport r in reports) {
          if (r.type != 'media-source' && r.type != 'outbound-rtp') continue;
          final dynamic raw = r.values['audioLevel'];
          if (raw is num) {
            _inputLevelAvailable = true;
            found = true;
            onLevel(
              raw.toDouble().clamp(0.0, 1.0).toDouble(),
              settings: settings,
              onSpeakingChanged: onSpeakingChanged,
              onGateChanged: onGateChanged,
              onChanged: onChanged,
            );
            break;
          }
        }

        if (!found &&
            DateTime.now().difference(_lastLevelAt) >
                const Duration(seconds: 2)) {
          onLevel(
            0,
            settings: settings,
            onSpeakingChanged: onSpeakingChanged,
            onGateChanged: onGateChanged,
            onChanged: onChanged,
          );
        }
      } catch (_) {
      } finally {
        _levelPolling = false;
      }
    });
  }

  void onLevel(
    double level, {
    required VoiceSettings settings,
    required void Function(bool speaking) onSpeakingChanged,
    required VoidCallback onGateChanged,
    required VoidCallback onChanged,
  }) {
    _lastLevel = level;
    _lastLevelAt = DateTime.now();
    final bool detected = level >= settings.sensitivity;
    if (detected) {
      _quietTicks = 0;
    } else if (level < settings.sensitivity * 0.6) {
      _quietTicks++;
    }
    bool speaking;
    if (settings.pttEnabled) {
      speaking = _pttActive;
    } else if (settings.vadEnabled) {
      if (detected) _speechGate = true;
      if (_quietTicks >= 10) _speechGate = false;
      speaking = _speechGate;
    } else {
      speaking = true;
    }
    if (speaking != _localSpeaking) {
      _localSpeaking = speaking;
      onSpeakingChanged(speaking);
      onChanged();
    }
    onGateChanged();
  }

  void setPushToTalk(
    bool active, {
    required bool testMode,
    required VoiceSettings settings,
    required void Function(bool speaking) onSpeakingChanged,
    required VoidCallback onGateChanged,
    required VoidCallback onChanged,
  }) {
    if (testMode) {
      _pttActive = active;
      _localSpeaking = active;
      onChanged();
      return;
    }
    _pttActive = active;
    onLevel(
      settings.vadEnabled ? _lastLevel : 1.0,
      settings: settings,
      onSpeakingChanged: onSpeakingChanged,
      onGateChanged: onGateChanged,
      onChanged: onChanged,
    );
    onChanged();
  }

  /// Updates mute state; returns true if local speaking dropped from true->false.
  bool setMuted(bool muted) {
    _muted = muted;
    if (muted && _localSpeaking) {
      _localSpeaking = false;
      return true;
    }
    return false;
  }

  /// Updates deafen state; returns true if local speaking dropped from true->false.
  bool setDeafened(bool deafened) {
    _deafened = deafened;
    if (deafened && _localSpeaking) {
      _localSpeaking = false;
      return true;
    }
    return false;
  }

  Future<void> stopStreams({bool resetAvailability = false}) async {
    _localLevelTimer?.cancel();
    _localLevelTimer = null;
    if (resetAvailability) {
      _levelPolling = false;
      _inputLevelAvailable = false;
    }
    await _levelSub?.cancel();
    _levelSub = null;
    await _focusSub?.cancel();
    _focusSub = null;
  }

  void resetSessionFlags() {
    _muted = false;
    _deafened = false;
    _pttActive = false;
    _localSpeaking = false;
    _speechGate = true;
    _quietTicks = 0;
  }
}
