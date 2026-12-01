import 'package:flutter_test/flutter_test.dart';
import 'package:moonstomper_app/core/services/voice_protocol.dart';

void main() {
  group('voice session scope (channel isolation across reconnects)', () {
    test('room is derived from the Discord voice channel id', () {
      const String channel = '123456789012345678';
      final VoiceSessionScope scope = VoiceSessionScope.fromChannel(
        guildId: 'guild-1',
        channelId: channel,
        username: 'Tester',
        userId: 'u1',
      );
      expect(scope.room, 'vc-$channel');
      expect(scope.guildId, 'guild-1');
      expect(scope.channelId, channel);
      expect(scope.userId, 'u1');
    });

    test('two different channels never share a room', () {
      final VoiceSessionScope a = VoiceSessionScope.fromChannel(
          guildId: 'g1', channelId: '111', username: 'A');
      final VoiceSessionScope b = VoiceSessionScope.fromChannel(
          guildId: 'g1', channelId: '222', username: 'A');
      expect(a.room, isNot(b.room));
    });

    test('rejoin keeps the original room instead of falling back to the lobby',
        () {
      final VoiceSessionScope live = VoiceSessionScope.fromChannel(
        guildId: 'g1',
        channelId: 'voice-777',
        username: 'A',
        userId: 'u1',
      );


      final VoiceSessionScope resumed = VoiceSessionScope.fromChannel(
        guildId: live.guildId,
        channelId: live.channelId,
        username: live.username,
        userId: live.userId,
      );
      expect(resumed.room, 'vc-voice-777');
      expect(resumed.room, isNot(kVoiceRoom));
      expect(resumed.guildId, live.guildId);
      expect(resumed.channelId, live.channelId);
    });

    test('invalid/empty channel id falls back to the legacy lobby', () {
      expect(
          VoiceSessionScope.fromChannel(
                  guildId: 'g1', channelId: '', username: 'A')
              .room,
          kVoiceRoom);
    });
  });

  group('per-origin speaking attribution', () {
    const Map<String, String> tracks = <String, String>{
      'peerA:track-1': 'originA',
      'peerB:track-2': 'originB',
    };

    test('inbound track id resolves to exactly one origin', () {
      expect(VoiceProtocol.originForInboundTrack('track-1', tracks), 'originA');
      expect(VoiceProtocol.originForInboundTrack('track-2', tracks), 'originB');
    });

    test('unknown or empty ids never light up every participant', () {
      expect(VoiceProtocol.originForInboundTrack('track-999', tracks), isNull);
      expect(VoiceProtocol.originForInboundTrack('', tracks), isNull);
    });

    test('speaking hangover is long enough to bridge a stats poll', () {
      expect(VoiceProtocol.speakingHangover.inMilliseconds,
          greaterThan(2000));
    });
  });

  group('native audio device constraints', () {
    test('Windows sourceId lives in the legacy optional list the plugin reads',
        () {
      final Map<String, dynamic> c = VoiceProtocol.audioConstraints(
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        isMobile: false,
        isWindows: true,
        deviceId: 'mic-42',
      );


      expect(c['optional'], <Map<String, String>>[
        <String, String>{'sourceId': 'mic-42'},
      ]);
      expect(c.containsKey('deviceId'), isFalse);
      expect(c.containsKey('sourceId'), isFalse);
      expect(c['channelCount'], 1);
      expect(c['sampleRate'], 48000);
    });

    test('Android/non-Windows capture id stays in top-level deviceId', () {
      final Map<String, dynamic> c = VoiceProtocol.audioConstraints(
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        isMobile: true,
        deviceId: 'mic-42',
      );
      expect(c['deviceId'], 'mic-42');
      expect(c.containsKey('optional'), isFalse);
      expect(c['channelCount'], 1);
      expect(c['sampleRate'], 48000);
    });

    test('no device id never carries an exact empty map', () {
      final Map<String, dynamic> c = VoiceProtocol.audioConstraints(
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        isMobile: true,
      );
      expect(c.containsKey('sourceId'), isFalse);
      expect(c.containsKey('deviceId'), isFalse);
      expect(c.containsKey('optional'), isFalse);
      expect(c['noiseSuppression'], isFalse);
    });
  });

  group('shared wire contract with the website', () {
    test('Opus SDP munging keeps a single audio m-line and DTX/FEC', () {
      const String sdp = 'v=0\r\n'
          'm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n'
          'a=rtpmap:111 opus/48000/2\r\n';
      final String out = VoiceProtocol.optimizeAudioSdp(sdp);
      expect(out, contains('usedtx=1'));
      expect(out, contains('useinbandfec=1'));
      expect(out, contains('maxaveragebitrate=32000'));
      expect(out.split('m=audio').length, 2);
      expect(out, contains('\r\n'));
      expect(out, isNot(contains('\n\n')));
    });

    test('lower peer id offers, preventing duplicate offers on simultaneous join',
        () {
      expect(VoiceProtocol.shouldDial('aaa', 'bbb'), isTrue);
      expect(VoiceProtocol.shouldDial('bbb', 'aaa'), isFalse);
      expect(VoiceProtocol.shouldDial('', 'aaa'), isFalse);
    });

    test('split horizon never relays audio back to its origin or source', () {
      expect(
          VoiceProtocol.mayForward(
              origin: 'a', srcNeighbor: 'b', target: 'a', hop: 1),
          isFalse);
      expect(
          VoiceProtocol.mayForward(
              origin: 'a', srcNeighbor: 'b', target: 'b', hop: 1),
          isFalse);
      expect(
          VoiceProtocol.mayForward(
              origin: 'a', srcNeighbor: 'b', target: 'c', hop: 1),
          isTrue);
    });
  });
}
