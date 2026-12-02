import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:flutter_webrtc/flutter_webrtc.dart';
import 'package:moonstomper_app/core/services/voice_call_service.dart';
import 'package:moonstomper_app/core/services/voice_protocol.dart';
import 'package:moonstomper_app/core/services/voice_settings.dart';
import 'package:moonstomper_app/core/services/voice_signaling.dart';

class _FakeMediaStreamTrack extends Fake implements MediaStreamTrack {
  _FakeMediaStreamTrack(this._id);

  final String _id;
  bool stopped = false;
  bool _enabled = true;

  @override
  String? get id => _id;

  @override
  String? get kind => 'audio';

  @override
  bool get enabled => _enabled;

  @override
  set enabled(bool value) => _enabled = value;

  @override
  Map<String, dynamic> getSettings() => <String, dynamic>{
        'deviceId': 'dev-$_id',
        'echoCancellation': true,
        'noiseSuppression': true,
        'autoGainControl': true,
      };

  @override
  Future<void> stop() async {
    stopped = true;
  }
}

class _FakeMediaStream extends Fake implements MediaStream {
  _FakeMediaStream(this._id, this.audioTracks);

  final String _id;
  final List<_FakeMediaStreamTrack> audioTracks;
  bool disposed = false;

  @override
  String get id => _id;

  @override
  List<MediaStreamTrack> getAudioTracks() => audioTracks;

  @override
  Future<void> dispose() async {
    disposed = true;
  }
}

class _FakeRtpSender extends Fake implements RTCRtpSender {
  _FakeRtpSender(this._track);

  MediaStreamTrack? _track;
  final List<String?> replacedTrackIds = <String?>[];

  @override
  MediaStreamTrack? get track => _track;

  @override
  Future<void> replaceTrack(MediaStreamTrack? track) async {
    _track = track;
    replacedTrackIds.add(track?.id);
  }
}

class _FakeDataChannel extends Fake implements RTCDataChannel {
  @override
  void Function(RTCDataChannelMessage data)? onMessage;

  @override
  void Function(RTCDataChannelState state)? onDataChannelState;

  @override
  RTCDataChannelState get state => RTCDataChannelState.RTCDataChannelOpen;

  @override
  Future<void> send(RTCDataChannelMessage message) async {}

  @override
  Future<void> close() async {}
}

class _FakePeerConnection extends Fake implements RTCPeerConnection {
  @override
  void Function(RTCIceCandidate candidate)? onIceCandidate;

  @override
  void Function(RTCTrackEvent event)? onTrack;

  @override
  void Function(RTCDataChannel channel)? onDataChannel;

  @override
  void Function(RTCIceConnectionState state)? onIceConnectionState;

  RTCIceConnectionState _iceState =
      RTCIceConnectionState.RTCIceConnectionStateConnected;
  bool closed = false;
  int restartIceCalls = 0;
  final List<_FakeRtpSender> fakeSenders = <_FakeRtpSender>[];

  @override
  RTCIceConnectionState get iceConnectionState => _iceState;

  set iceConnectionState(RTCIceConnectionState value) => _iceState = value;

  @override
  Future<RTCRtpSender> addTrack(
    MediaStreamTrack track, [
    MediaStream? stream,
  ]) async {
    final _FakeRtpSender sender = _FakeRtpSender(track);
    fakeSenders.add(sender);
    return sender;
  }

  @override
  Future<List<RTCRtpSender>> getSenders() async => fakeSenders;

  @override
  Future<RTCDataChannel> createDataChannel(
    String label,
    RTCDataChannelInit dataChannelDict,
  ) async =>
      _FakeDataChannel();

  @override
  Future<RTCSessionDescription> createOffer([
    Map<String, dynamic>? constraints,
  ]) async =>
      RTCSessionDescription(
        'v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\na=rtpmap:111 opus/48000/2\r\n',
        'offer',
      );

  @override
  Future<void> setLocalDescription(RTCSessionDescription description) async {}

  @override
  Future<void> restartIce() async {
    restartIceCalls++;
  }

  @override
  Future<void> close() async {
    closed = true;
  }
}

class _FakeVoiceApi implements VoiceApi {
  final StreamController<String> _events =
      StreamController<String>.broadcast();
  final List<Map<String, dynamic>> posts = <Map<String, dynamic>>[];
  Future<dynamic> Function(String path, dynamic body)? onPost;

  @override
  Future<dynamic> get(String path) async => <String, dynamic>{
        'signals': <dynamic>[],
        'peers': <dynamic>[],
        'tree': <String, dynamic>{},
      };

  @override
  Future<dynamic> post(String path, {dynamic body}) async {
    posts.add(<String, dynamic>{'path': path, 'body': body});
    if (onPost != null) {
      return onPost!(path, body);
    }
    return <String, dynamic>{'ok': true};
  }

  @override
  Stream<String> openEvents(String path) => _events.stream;

  void emit(String frame) => _events.add(frame);

  Future<void> close() => _events.close();
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  setUp(() {
    VoiceCallService.setDeviceIdForTest('test-device-1');
    VoiceSettings.instance.inputDeviceId = null;
    VoiceSettings.instance.outputDeviceId = null;
    VoiceSettings.instance.pttEnabled = false;
    VoiceSettings.instance.vadEnabled = false;
  });

  tearDown(() {
    VoiceCallService.setDeviceIdForTest(null);
  });

  test('characterization: join and leave lifecycle cleans all resources',
      () async {
    final _FakeVoiceApi api = _FakeVoiceApi();
    addTearDown(api.close);
    api.onPost = (String path, dynamic body) async {
      if (path.endsWith('/join')) {
        return <String, dynamic>{
          'peerId': 'aaa',
          'peers': <dynamic>[
            <String, dynamic>{'peerId': 'aaa', 'username': 'Self'},
            <String, dynamic>{'peerId': 'bbb', 'username': 'PeerB'},
          ],
          'tree': <String, dynamic>{},
        };
      }
      return <String, dynamic>{'ok': true};
    };

    int seq = 0;
    final List<_FakeMediaStream> createdStreams = <_FakeMediaStream>[];
    final List<_FakePeerConnection> createdPcs = <_FakePeerConnection>[];
    final VoiceCallService svc = VoiceCallService.forTesting(
      voiceApi: api,
      iceServersProvider: () async => <dynamic>[],
      enumerateDevices: () async => <MediaDeviceInfo>[
        MediaDeviceInfo(
          deviceId: 'mic-1',
          groupId: 'g1',
          kind: 'audioinput',
          label: 'Mic 1',
        ),
      ],
      selectAudioInput: (_) async {},
      selectAudioOutput: (_) async {},
      getUserMedia: (_) async {
        final int n = ++seq;
        final _FakeMediaStream stream = _FakeMediaStream(
          'stream-$n',
          <_FakeMediaStreamTrack>[_FakeMediaStreamTrack('track-$n')],
        );
        createdStreams.add(stream);
        return stream;
      },
      peerConnectionFactory: (_) async {
        final _FakePeerConnection pc = _FakePeerConnection();
        createdPcs.add(pc);
        return pc;
      },
    );
    svc.disableLevelMeterForTest = true;

    final int epochBeforeJoin = svc.epochForTesting;
    await svc.join(
      guildId: 'g1',
      channelId: 'ch-1',
      username: 'Self',
      userId: 'u1',
    );
    await Future<void>.delayed(const Duration(milliseconds: 20));

    expect(svc.epochForTesting, epochBeforeJoin + 1);
    expect(svc.isConnected, isTrue);
    expect(svc.peerId, 'aaa');
    expect(svc.peerCountForTesting, 1);
    expect(svc.peerNames, <String>['PeerB']);
    expect(svc.snapshot.quality, 'live');
    expect(createdPcs, hasLength(1));
    expect(createdStreams, hasLength(2)); // 1 local + 1 per-peer capture

    final int epochBeforeLeave = svc.epochForTesting;
    await svc.leave();

    expect(svc.epochForTesting, epochBeforeLeave + 1);
    expect(svc.isConnected, isFalse);
    expect(svc.peerId, isNull);
    expect(svc.peerCountForTesting, 0);
    expect(svc.snapshot.participants, isEmpty);
    expect(svc.snapshot.quality, 'idle');
    expect(api.posts.any((Map<String, dynamic> p) =>
        (p['path'] as String).endsWith('/leave')), isTrue);
    expect(createdPcs.single.closed, isTrue);
    for (final _FakeMediaStream s in createdStreams) {
      expect(s.disposed, isTrue);
    }
    expect(createdStreams[1].audioTracks.single.stopped, isTrue);
    expect(svc.traceResources().clean, isTrue);

    await svc.disposeService();
  });

  test('characterization: peer replace disposes departed and keeps active',
      () async {
    final _FakeVoiceApi api = _FakeVoiceApi();
    addTearDown(api.close);
    final Map<String, _FakePeerConnection> pcs =
        <String, _FakePeerConnection>{};
    int pcIndex = 0;
    final List<String> order = <String>[];

    final VoiceCallService svc = VoiceCallService.forTesting(
      voiceApi: api,
      peerConnectionFactory: (_) async {
        final _FakePeerConnection pc = _FakePeerConnection();
        pcs['pc-${++pcIndex}'] = pc;
        return pc;
      },
    );
    svc.disableLevelMeterForTest = true;
    svc.seedSessionForTesting(room: 'vc-replace', peerId: 'aaa');

    svc.applyRosterForTesting(const <VoiceParticipant>[
      VoiceParticipant(peerId: 'bbb', username: 'Bob'),
      VoiceParticipant(peerId: 'ccc', username: 'Cara'),
    ]);
    await Future<void>.delayed(const Duration(milliseconds: 20));
    expect(svc.peerCountForTesting, 2);
    expect(svc.peerNames, containsAll(<String>['Bob', 'Cara']));
    final _FakePeerConnection bobPc = pcs['pc-1']!;
    final _FakePeerConnection caraPc = pcs['pc-2']!;
    expect(bobPc.closed, isFalse);
    expect(caraPc.closed, isFalse);

    // Replace Bob with Dan while keeping Cara.
    svc.applyRosterForTesting(const <VoiceParticipant>[
      VoiceParticipant(peerId: 'ccc', username: 'Cara'),
      VoiceParticipant(peerId: 'ddd', username: 'Dan'),
    ]);
    await Future<void>.delayed(const Duration(milliseconds: 20));

    expect(bobPc.closed, isTrue);
    expect(caraPc.closed, isFalse);
    expect(svc.peerCountForTesting, 2);
    expect(svc.peerNames, containsAll(<String>['Cara', 'Dan']));
    expect(svc.peerNames, isNot(contains('Bob')));
    order.addAll(svc.peerNames);
    expect(order, hasLength(2));

    // A 'bye' signal for Cara disposes Cara cleanly.
    await svc.handleSignalForTesting(const VoiceSignal(
      id: 1,
      from: 'ccc',
      to: 'aaa',
      type: 'bye',
    ));
    expect(caraPc.closed, isTrue);
    expect(svc.peerCountForTesting, 1);
    expect(svc.peerNames, <String>['Dan']);

    await svc.disposeService();
  });

  test('characterization: capture switch replaces local and peer tracks',
      () async {
    final _FakeVoiceApi api = _FakeVoiceApi();
    addTearDown(api.close);
    api.onPost = (String path, dynamic body) async {
      if (path.endsWith('/join')) {
        return <String, dynamic>{
          'peerId': 'aaa',
          'peers': <dynamic>[
            <String, dynamic>{'peerId': 'aaa', 'username': 'Self'},
            <String, dynamic>{'peerId': 'bbb', 'username': 'PeerB'},
          ],
          'tree': <String, dynamic>{},
        };
      }
      return <String, dynamic>{'ok': true};
    };

    int seq = 0;
    final List<String?> selectedInputs = <String?>[];
    final List<_FakeMediaStream> streams = <_FakeMediaStream>[];
    final List<_FakePeerConnection> pcs = <_FakePeerConnection>[];

    final VoiceCallService svc = VoiceCallService.forTesting(
      voiceApi: api,
      iceServersProvider: () async => <dynamic>[],
      enumerateDevices: () async => <MediaDeviceInfo>[
        MediaDeviceInfo(
          deviceId: 'mic-1',
          groupId: 'g1',
          kind: 'audioinput',
          label: 'Mic 1',
        ),
        MediaDeviceInfo(
          deviceId: 'mic-2',
          groupId: 'g1',
          kind: 'audioinput',
          label: 'Mic 2',
        ),
      ],
      selectAudioInput: (String id) async => selectedInputs.add(id),
      selectAudioOutput: (_) async {},
      getUserMedia: (Map<String, dynamic> _) async {
        final int n = ++seq;
        final _FakeMediaStream s = _FakeMediaStream(
          'stream-$n',
          <_FakeMediaStreamTrack>[_FakeMediaStreamTrack('track-$n')],
        );
        streams.add(s);
        return s;
      },
      peerConnectionFactory: (_) async {
        final _FakePeerConnection pc = _FakePeerConnection();
        pcs.add(pc);
        return pc;
      },
    );
    svc.disableLevelMeterForTest = true;

    await svc.join(guildId: 'g1', channelId: 'ch-cap', username: 'Self');
    await Future<void>.delayed(const Duration(milliseconds: 20));
    await svc.setMuted(true);

    final String? initialLocalTrackId = svc.localTrackIdForTesting;
    final String initialCloneTrackId = svc.peerCloneTrackIdsForTesting['bbb']!;
    expect(initialLocalTrackId, 'track-1');
    expect(initialCloneTrackId, 'track-2');
    expect(streams[0].audioTracks.single.enabled, isFalse);
    expect(streams[1].audioTracks.single.enabled, isFalse);

    await svc.switchAudioInput('mic-2');

    expect(VoiceSettings.instance.inputDeviceId, 'mic-2');
    expect(selectedInputs, contains('mic-2'));
    // Previous local stream (#0) and peer clone stream (#1) are stopped & disposed.
    expect(streams[0].disposed, isTrue);
    expect(streams[0].audioTracks.single.stopped, isTrue);
    expect(streams[1].disposed, isTrue);
    expect(streams[1].audioTracks.single.stopped, isTrue);
    // New local (#2 -> track-3) and peer clone (#3 -> track-4) stay muted.
    expect(svc.localTrackIdForTesting, 'track-3');
    expect(svc.peerCloneTrackIdsForTesting['bbb'], 'track-4');
    expect(streams[2].audioTracks.single.enabled, isFalse);
    expect(streams[3].audioTracks.single.enabled, isFalse);
    expect(pcs.single.fakeSenders.single.replacedTrackIds, <String?>['track-4']);

    await svc.disposeService();
  });

  test(
      'characterization: recovery epoch aborts stale join, stale peer setup, '
      'and stale SSE callbacks', () async {
    final _FakeVoiceApi api = _FakeVoiceApi();
    addTearDown(api.close);
    final Completer<dynamic> joinGate = Completer<dynamic>();
    api.onPost = (String path, dynamic body) async {
      if (path.endsWith('/join')) return joinGate.future;
      return <String, dynamic>{'ok': true};
    };

    final VoiceCallService svc = VoiceCallService.forTesting(
      voiceApi: api,
      iceServersProvider: () async => <dynamic>[],
      enumerateDevices: () async => <MediaDeviceInfo>[],
      selectAudioInput: (_) async {},
      selectAudioOutput: (_) async {},
      getUserMedia: (_) async => _FakeMediaStream(
        's1',
        <_FakeMediaStreamTrack>[_FakeMediaStreamTrack('t1')],
      ),
    );
    svc.disableLevelMeterForTest = true;

    final Future<void> pendingJoin =
        svc.join(guildId: 'g1', channelId: 'ch-ep', username: 'Self');
    await Future<void>.delayed(const Duration(milliseconds: 10));

    // Leave while join is in flight -> bumps epoch.
    await svc.leave();
    joinGate.complete(<String, dynamic>{
      'peerId': 'aaa',
      'peers': <dynamic>[
        <String, dynamic>{'peerId': 'bbb', 'username': 'LatePeer'},
      ],
      'tree': <String, dynamic>{},
    });
    await pendingJoin;

    expect(svc.isConnected, isFalse);
    expect(svc.peerCountForTesting, 0);
    expect(
      api.posts.where((Map<String, dynamic> p) =>
          (p['path'] as String).endsWith('/leave')),
      isNotEmpty,
    );

    // Mid-_ensurePeer leave() aborts peer creation and closes orphan pc.
    final Completer<_FakePeerConnection> pcGate =
        Completer<_FakePeerConnection>();
    final _FakePeerConnection latePc = _FakePeerConnection();
    final VoiceCallService svc2 = VoiceCallService.forTesting(
      voiceApi: api,
      peerConnectionFactory: (_) => pcGate.future,
    );
    svc2.disableLevelMeterForTest = true;
    svc2.seedSessionForTesting(room: 'vc-ep2', peerId: 'aaa');

    final Future<bool> ensureFuture = svc2.ensurePeerForTesting('bbb');
    await Future<void>.delayed(const Duration(milliseconds: 5));
    await svc2.leave();
    pcGate.complete(latePc);
    expect(await ensureFuture, isFalse);
    expect(latePc.closed, isTrue);
    expect(svc2.peerCountForTesting, 0);

    // Emitting a stale SSE roster frame after leave() leaves state untouched.
    api.emit('{"type":"roster","peers":[{"peerId":"ccc","username":"Ghost"}]}');
    await Future<void>.delayed(const Duration(milliseconds: 10));
    expect(svc.snapshot.participants, isEmpty);
    expect(svc.peerCountForTesting, 0);

    await svc.disposeService();
    await svc2.disposeService();
  });
}
