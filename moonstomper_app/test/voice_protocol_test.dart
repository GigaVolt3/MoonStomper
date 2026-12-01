import 'package:flutter_test/flutter_test.dart';
import 'package:moonstomper_app/core/services/voice_protocol.dart';

void main() {
  group('shared vc(beta) protocol', () {
    test('single canonical room matches browser/shell clients', () {
      expect(kVoiceRoom, 'vc-beta');
    });

    test('channel rooms use the shared vc-<channelId> contract', () {
      expect(voiceRoomForChannel('g1', '123456789012345678'),
          'vc-123456789012345678');
      expect(voiceRoomForChannel('g1', 'VC-LOUNGE'), 'vc-vc-lounge');
      expect(voiceRoomForChannel('g1', ''), 'vc-beta');

      final String longId = 'A' * 80;
      expect(voiceRoomForChannel('g1', longId).length, 32);
      expect(voiceRoomForChannel('g1', longId), 'vc-${'a' * 29}');
    });

    test('OptimizeAudioSdp rewrites existing Opus fmtp without renumbering PT', () {
      const String sdp = 'v=0\r\n'
          'm=audio 9 UDP/TLS/RTP/SAVPF 111 103\r\n'
          'a=rtpmap:111 opus/48000/2\r\n'
          'a=fmtp:111 minptime=10;useinbandfec=1\r\n'
          'a=rtpmap:103 ISAC/16000\r\n';
      final String out = VoiceProtocol.optimizeAudioSdp(sdp);
      expect(out, contains('a=rtpmap:111 opus/48000/2'));
      expect(
          out,
          contains(
              'a=fmtp:111 usedtx=1;useinbandfec=1;maxaveragebitrate=32000;'
              'stereo=0;sprop-stereo=0;cbr=0'));
      expect(out, isNot(contains('minptime')));
      expect(out, contains('a=rtpmap:103 ISAC/16000'));
    });

    test('SDP munging never eats the direction line after fmtp', () {
      const String sdp = 'v=0\r\n'
          'm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n'
          'a=rtpmap:111 opus/48000/2\r\n'
          'a=fmtp:111 minptime=10\r\n'
          'a=sendrecv\r\n';
      final String out = VoiceProtocol.optimizeAudioSdp(sdp);
      expect(out, contains('a=sendrecv'));
      expect(out.split('a=sendrecv').length, 2);
      expect(out, isNot(contains('minptime')));
    });

    test('LF-only Android SDP keeps sendrecv and gains no blank line', () {
      const String sdp = 'v=0\n'
          'm=audio 9 UDP/TLS/RTP/SAVPF 111\n'
          'a=rtpmap:111 opus/48000/2\n'
          'a=sendrecv\n';
      final String out = VoiceProtocol.optimizeAudioSdp(sdp);
      expect(out, contains('a=sendrecv'));
      expect(out, contains('a=fmtp:111 usedtx=1'));
      expect(out, isNot(contains('\n\n')));
      expect(out, isNot(contains('\r')));
    });

    test('OptimizeAudioSdp inserts fmtp after rtpmap when absent', () {
      const String sdp = 'v=0\r\na=rtpmap:96 opus/48000/2\r\nm=audio 9 RTP\r\n';
      final String out = VoiceProtocol.optimizeAudioSdp(sdp);
      final int a = out.indexOf('a=rtpmap:96');
      final int b = out.indexOf('a=fmtp:96');
      expect(a, lessThan(b));
      expect(b, greaterThan(0));
      expect(out.split('a=fmtp:96').length, 2);
    });

    test('offerer is the lexicographically smaller peer id', () {
      expect(VoiceProtocol.shouldDial('abc', 'abd'), isTrue);
      expect(VoiceProtocol.shouldDial('abd', 'abc'), isFalse);
      expect(VoiceProtocol.shouldDial('', 'abc'), isFalse);
    });

    test('parsePeers filters self and maps roster fields', () {
      final List<VoiceParticipant> peers = VoiceProtocol.parsePeers(
        <dynamic>[
          <String, dynamic>{
            'peerId': 'self',
            'username': 'Me',
          },
          <String, dynamic>{
            'peerId': 'other',
            'userId': '42',
            'username': 'Shell',
          },
        ],
        selfId: 'self',
      );
      expect(peers, hasLength(1));
      expect(peers.first.peerId, 'other');
      expect(peers.first.userId, '42');
      expect(peers.first.username, 'Shell');
    });

    test('tree neighbors include parent and children only', () {
      final VoiceTree tree = VoiceTree(
        root: 'a',
        parent: const <String, String>{'b': 'a', 'c': 'a', 'd': 'b'},
        children: const <String, List<String>>{
          'a': <String>['b', 'c'],
          'b': <String>['d'],
        },
      );
      expect(tree.neighbors('b'), <String>{'a', 'd'});
      expect(tree.neighbors('a'), <String>{'b', 'c'});
    });

    test('signals are ordered by id and addressed to peer or room', () {
      final List<VoiceSignal> signals = VoiceProtocol.parseSignals(<dynamic>[
        <String, dynamic>{
          'id': 7,
          'from': 'x',
          'to': '*',
          'type': 'candidate',
          'payload': <String, dynamic>{'candidate': 'candidate:1'},
        },
        <String, dynamic>{
          'id': 8,
          'from': 'y',
          'to': 'me',
          'type': 'offer',
          'payload': <String, dynamic>{'sdp': 'v=0'},
        },
      ]);
      expect(VoiceProtocol.maxSignalId(signals), 8);
      expect(signals.first.addressedTo('me'), isTrue);
      expect(signals.last.addressedTo('other'), isFalse);
      expect(signals.last.payload!['sdp'], 'v=0');
    });

    test('RMS of 16-bit PCM is non-zero for tone, zero for silence', () {
      final List<int> silence = List<int>.filled(64, 0);
      expect(VoiceProtocol.rms(silence), 0);
      final List<int> tone = <int>[];
      for (int i = 0; i < 32; i++) {
        tone
          ..add(0x00)
          ..add(0x40);
      }
      expect(VoiceProtocol.rms(tone), greaterThan(0.4));
    });

    test('split horizon stops forwarding back to source or origin', () {
      expect(
          VoiceProtocol.mayForward(
              origin: 'a', srcNeighbor: 'b', target: 'c', hop: 1),
          isTrue);
      expect(
          VoiceProtocol.mayForward(
              origin: 'a', srcNeighbor: 'b', target: 'b', hop: 1),
          isFalse);
      expect(
          VoiceProtocol.mayForward(
              origin: 'a', srcNeighbor: 'b', target: 'a', hop: 1),
          isFalse);
      expect(
          VoiceProtocol.mayForward(
              origin: 'a', srcNeighbor: 'b', target: 'c', hop: 4),
          isFalse);
    });
  });
}
