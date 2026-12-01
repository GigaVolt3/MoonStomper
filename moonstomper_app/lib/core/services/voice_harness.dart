import 'dart:async';
import 'dart:io';

import 'package:flutter/foundation.dart';

import '../api/api_client.dart';
import 'voice_call_service.dart';
import 'voice_protocol.dart';

class VoiceHarness {
  VoiceHarness._();

  static String _setting(String key, String fallback) {
    final String compiled = switch (key) {
      'URL' => const String.fromEnvironment('VOICE_HARNESS_URL'),
      'USER' => const String.fromEnvironment('VOICE_HARNESS_USER'),
      'STAGE' => const String.fromEnvironment('VOICE_HARNESS_STAGE'),
      'TICKS' => const String.fromEnvironment('VOICE_HARNESS_TICKS'),
      'GUILD' => const String.fromEnvironment('VOICE_HARNESS_GUILD'),
      'CHANNEL' => const String.fromEnvironment('VOICE_HARNESS_CHANNEL'),
      'DEVICE' => const String.fromEnvironment('VOICE_HARNESS_DEVICE'),
      'CHANNEL2' => const String.fromEnvironment('VOICE_HARNESS_CHANNEL2'),
      _ => '',
    };
    if (compiled.isNotEmpty) return compiled;
    return Platform.environment['VOICE_HARNESS_$key'] ?? fallback;
  }

  static Future<void> maybeRun() async {
    const bool compiledEnabled = bool.fromEnvironment('VOICE_HARNESS');
    if (!compiledEnabled && Platform.environment['VOICE_HARNESS'] != '1') return;
    final String url = _setting('URL', 'http://127.0.0.1:8787');
    final String user = _setting('USER', 'u-flutter');
    final String stage = _setting('STAGE', 'join');
    final String guild = _setting('GUILD', 'harness');
    final String channel = _setting('CHANNEL', 'vc');
    final String inputHint = Platform.environment['VOICE_HARNESS_INPUT'] ?? '';
    final bool startMuted = Platform.environment['VOICE_HARNESS_MUTE'] == '1';
    final String previousUrl = ApiClient.instance.baseUrl;
    final String? previousToken = ApiClient.instance.authToken;

    void log(String msg) {

      debugPrint('[VOICE_HARNESS] $msg');
    }

    try {
      ApiClient.instance.setBaseUrl(url);
      final bool keepAuth = Platform.environment['VOICE_HARNESS_KEEP_AUTH'] == '1';
      final String? authOverride = Platform.environment['VOICE_HARNESS_AUTH'];
      if (authOverride != null && authOverride.isNotEmpty) {
        ApiClient.instance.setAuthToken(authOverride);
      } else if (!keepAuth) {
        ApiClient.instance.setAuthToken(user);
      }


      ApiClient.instance.onSessionExpired = () {
        if (!keepAuth) ApiClient.instance.setAuthToken(user);
      };
      final VoiceCallService voice = VoiceCallService.instance;
      voice.trace = log;
      final String deviceOverride = _setting('DEVICE', '');
      if (deviceOverride.isNotEmpty) {
        VoiceCallService.setDeviceIdForTest(deviceOverride);
        log('deviceId override=$deviceOverride');
      }
      if (Platform.environment['VOICE_HARNESS_NO_LEVEL'] == '1') {
        voice.disableLevelMeterForTest = true;
      }
      voice.revision.addListener(() {
        final String roster = voice.snapshot.participants
            .map((VoiceParticipant p) =>
                '${p.username}:m${p.muted ? 1 : 0}:d${p.deafened ? 1 : 0}:s${p.speaking ? 1 : 0}')
            .join(',');
        log('state connected=${voice.isConnected} peers=${voice.peerNames.length} '
            'muted=${voice.isMuted} deaf=${voice.isDeafened} '
            'localSpeaking=${voice.localSpeaking} quality=${voice.quality} '
            'roster=[$roster]');
      });
      log('stage=$stage joining=$url as=$user room=${voice.roomName(guild, channel)}');

      Future<void> doJoin(String channelId) async {
        await voice.join(
          guildId: guild,
          channelId: channelId,
          username: 'FlutterDesktop',
          userId: user,
        );
        log('joined room=${voice.room} channel=$channelId peerId=${voice.peerId}');
        if (inputHint.isNotEmpty) {
          final VoiceSnapshot snap = voice.snapshot;
          for (final dynamic d in snap.inputDevices) {
            if (d.label.toLowerCase().contains(inputHint.toLowerCase())) {
              await voice.switchAudioInput(d.deviceId);
              log('input=${d.label}');
              break;
            }
          }
        }
        if (startMuted) {
          await voice.setMuted(true);
          log('muted=${voice.isMuted}');
        }
      }

      switch (stage) {
        case 'ice':
          await voice.traceIceOnly();
          break;
        case 'mic':
          await voice.traceMicrophoneOnly();
          break;
        case 'pc':
          await voice.tracePeerConnectionOnly();
          break;
        case 'addtrack':
          await voice.traceAddTrackOnly();
          break;
        case 'transceiver':
          await voice.traceTransceiverOnly();
          break;
        case 'level':
          await voice.traceLevelOnly();
          break;
        case 'join':
          await doJoin(channel);
          log('joined peerId=${voice.peerId}');
          if (Platform.environment['VOICE_HARNESS_NO_TIMERS'] == '1') {
            voice.traceStopPeriodic();
            log('periodic work disabled');
          }
          final int ticks = int.tryParse(_setting('TICKS', '15')) ?? 15;
          for (int i = 0; i < ticks; i++) {
            log('tick $i wait');
            await Future<void>.delayed(const Duration(seconds: 2));
            final String stats = await voice.traceStatsSnapshot();
            log('tick $i peers=${voice.peerNames} quality=${voice.quality} stats=$stats');
          }
          await voice.leave();
          log('left cleanly');
          break;
        case 'controls':
          await doJoin(channel);
          log('controls joined ${voice.peerId}');
          await voice.setMuted(true);
          log('muted=${voice.isMuted}');
          await voice.setMuted(false);
          await voice.setDeafened(true);
          log('deafened=${voice.isDeafened}');
          await voice.setDeafened(false);
          final VoiceSnapshot snap = voice.snapshot;
          log('devices inputs=${snap.inputDevices.length} outputs=${snap.outputDevices.length}');
          if (snap.inputDevices.isNotEmpty) {
            await voice.switchAudioInput(snap.inputDevices.first.deviceId);
            log('switched input=${snap.inputDevices.first.label}');
          }
          if (snap.outputDevices.isNotEmpty) {
            await voice.switchAudioOutput(snap.outputDevices.first.deviceId);
            log('switched output=${snap.outputDevices.first.label}');
          }
          await voice.setPushToTalk(true);
          log('ptt=true speaking=${voice.localSpeaking}');
          await voice.setPushToTalk(false);
          await voice.leave();
          log('controls left cleanly');
          break;
        case 'switch':
          final String first = channel;
          final String second = _setting('CHANNEL2', 'chan-b');
          await doJoin(first);
          await Future<void>.delayed(const Duration(seconds: 8));
          log('before switch room=${voice.room} peers=${voice.peerNames}');
          await voice.leave();
          log('left room=$first');
          await doJoin(second);
          await Future<void>.delayed(const Duration(seconds: 8));
          log('after switch room=${voice.room} peers=${voice.peerNames}');
          await voice.leave();
          log('switch left cleanly');
          break;
        case 'cleanup':
          await doJoin(channel);
          await Future<void>.delayed(const Duration(seconds: 8));
          log('cleanup live=${voice.traceResources()}');
          await voice.setMuted(true);
          await voice.setDeafened(true);
          await Future<void>.delayed(const Duration(seconds: 2));
          log('cleanup controls muted=${voice.isMuted} '
              'deaf=${voice.isDeafened} roster=${voice.snapshot.participants
                  .map((VoiceParticipant p) =>
                      '${p.username}:m${p.muted ? 1 : 0}:d${p.deafened ? 1 : 0}')
                  .join(',')}');
          await voice.setDeafened(false);
          await voice.setMuted(false);
          await voice.leave();
          await Future<void>.delayed(const Duration(milliseconds: 500));
          log('cleanup after-leave=${voice.traceResources()}');
          break;
        default:
          log('unknown stage: $stage');
      }
    } catch (e) {
      log('FAILED: $e');
    } finally {
      ApiClient.instance.setBaseUrl(previousUrl);
      ApiClient.instance.setAuthToken(previousToken);
    }
  }
}
