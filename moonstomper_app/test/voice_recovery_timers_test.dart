import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:flutter_webrtc/flutter_webrtc.dart';
import 'package:moonstomper_app/core/services/voice_call_service.dart';
import 'package:moonstomper_app/core/services/voice_signaling.dart';

class _FakeVoiceApi implements VoiceApi {
  final List<String> postPaths = <String>[];

  @override
  Future<dynamic> get(String path) async => <String, dynamic>{};

  @override
  Future<dynamic> post(String path, {dynamic body}) async {
    postPaths.add(path);
    return <String, dynamic>{'ok': true};
  }

  @override
  Stream<String> openEvents(String path) => const Stream<String>.empty();
}

class _FakeDataChannel extends Fake implements RTCDataChannel {
  @override
  void Function(RTCDataChannelMessage data)? onMessage;

  @override
  void Function(RTCDataChannelState state)? onDataChannelState;

  @override
  RTCDataChannelState get state => RTCDataChannelState.RTCDataChannelOpen;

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
  int createOfferCalls = 0;
  Completer<RTCSessionDescription>? pendingOffer;

  @override
  RTCIceConnectionState get iceConnectionState => _iceState;

  set iceConnectionState(RTCIceConnectionState value) => _iceState = value;

  @override
  Future<RTCDataChannel> createDataChannel(
    String label,
    RTCDataChannelInit dataChannelDict,
  ) async =>
      _FakeDataChannel();

  @override
  Future<RTCSessionDescription> createOffer([
    Map<String, dynamic>? constraints,
  ]) async {
    createOfferCalls++;
    final Completer<RTCSessionDescription>? gate = pendingOffer;
    if (gate != null) {
      return gate.future;
    }
    return RTCSessionDescription(
      'v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\na=rtpmap:111 opus/48000/2\r\n',
      'offer',
    );
  }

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

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  test('5s ICE-disconnect recovery timer is cancelled by leave()', () async {
    final _FakeVoiceApi api = _FakeVoiceApi();
    final _FakePeerConnection pc = _FakePeerConnection();
    final VoiceCallService svc = VoiceCallService.forTesting(
      voiceApi: api,
      peerConnectionFactory: (_) async => pc,
      disconnectRetryDelay: const Duration(milliseconds: 30),
      recoveryRecheckDelay: const Duration(milliseconds: 40),
    );

    svc.seedSessionForTesting(room: 'vc-test', peerId: 'aaa');
    expect(await svc.ensurePeerForTesting('bbb'), isTrue);
    expect(svc.peerCountForTesting, 1);
    final int postsAfterSetup = api.postPaths.length;

    pc.iceConnectionState =
        RTCIceConnectionState.RTCIceConnectionStateDisconnected;
    pc.onIceConnectionState
        ?.call(RTCIceConnectionState.RTCIceConnectionStateDisconnected);
    expect(svc.activeRecoveryTimerCount, 1);

    await svc.leave();
    expect(svc.activeRecoveryTimerCount, 0);
    expect(svc.peerCountForTesting, 0);
    expect(svc.snapshot.quality, 'idle');
    final int revAfterLeave = svc.revision.value;

    await Future<void>.delayed(const Duration(milliseconds: 100));
    expect(pc.restartIceCalls, 0);
    expect(api.postPaths.length, postsAfterSetup);
    expect(svc.revision.value, revAfterLeave);
    expect(svc.snapshot.quality, 'idle');
  });

  test(
      '8s recovery timer is cancelled by disposeService() and late recovery '
      'cannot mutate a disposed session', () async {
    final _FakeVoiceApi api = _FakeVoiceApi();
    final _FakePeerConnection pc = _FakePeerConnection();
    final VoiceCallService svc = VoiceCallService.forTesting(
      voiceApi: api,
      peerConnectionFactory: (_) async => pc,
      disconnectRetryDelay: const Duration(milliseconds: 30),
      recoveryRecheckDelay: const Duration(milliseconds: 40),
    );

    svc.seedSessionForTesting(room: 'vc-test', peerId: 'aaa');
    expect(await svc.ensurePeerForTesting('bbb'), isTrue);

    pc.iceConnectionState = RTCIceConnectionState.RTCIceConnectionStateFailed;
    pc.onIceConnectionState
        ?.call(RTCIceConnectionState.RTCIceConnectionStateFailed);
    await Future<void>.delayed(const Duration(milliseconds: 5));
    expect(pc.restartIceCalls, 1);
    expect(svc.activeRecoveryTimerCount, 1);

    await svc.disposeService();
    expect(svc.isDisposedForTesting, isTrue);
    expect(svc.activeRecoveryTimerCount, 0);
    expect(svc.peerCountForTesting, 0);
    expect(svc.snapshot.quality, 'idle');

    final int revAfterDispose = svc.revision.value;
    final int postsAfterDispose = api.postPaths.length;

    // Wait past the re-check window, then deliver a late ICE event.
    await Future<void>.delayed(const Duration(milliseconds: 100));
    pc.onIceConnectionState
        ?.call(RTCIceConnectionState.RTCIceConnectionStateFailed);
    await Future<void>.delayed(const Duration(milliseconds: 100));

    expect(pc.restartIceCalls, 1);
    expect(api.postPaths.length, postsAfterDispose);
    expect(svc.revision.value, revAfterDispose);
    expect(svc.snapshot.quality, 'idle');
    expect(svc.activeRecoveryTimerCount, 0);
    expect(svc.peerCountForTesting, 0);
  });

  test('disposeService() mid-negotiation never schedules an orphan 8s timer',
      () async {
    final _FakeVoiceApi api = _FakeVoiceApi();
    final _FakePeerConnection pc = _FakePeerConnection();
    final VoiceCallService svc = VoiceCallService.forTesting(
      voiceApi: api,
      peerConnectionFactory: (_) async => pc,
      disconnectRetryDelay: const Duration(milliseconds: 30),
      recoveryRecheckDelay: const Duration(milliseconds: 40),
    );

    svc.seedSessionForTesting(room: 'vc-test', peerId: 'aaa');
    expect(await svc.ensurePeerForTesting('bbb'), isTrue);
    final int postsBeforeRecovery = api.postPaths.length;

    final Completer<RTCSessionDescription> offerGate =
        Completer<RTCSessionDescription>();
    pc.pendingOffer = offerGate;
    pc.iceConnectionState = RTCIceConnectionState.RTCIceConnectionStateFailed;
    pc.onIceConnectionState
        ?.call(RTCIceConnectionState.RTCIceConnectionStateFailed);
    await Future<void>.delayed(const Duration(milliseconds: 5));
    expect(pc.restartIceCalls, 1);

    await svc.disposeService();
    offerGate.complete(RTCSessionDescription('v=0\r\n', 'offer'));
    await Future<void>.delayed(const Duration(milliseconds: 100));

    expect(svc.activeRecoveryTimerCount, 0);
    expect(api.postPaths.length, postsBeforeRecovery);
    expect(svc.snapshot.quality, 'idle');
  });

  test('while joined, 5s disconnect retry and 8s re-check still fire',
      () async {
    final _FakeVoiceApi api = _FakeVoiceApi();
    final _FakePeerConnection pc = _FakePeerConnection();
    final VoiceCallService svc = VoiceCallService.forTesting(
      voiceApi: api,
      peerConnectionFactory: (_) async => pc,
      disconnectRetryDelay: const Duration(milliseconds: 30),
      recoveryRecheckDelay: const Duration(milliseconds: 40),
    );

    svc.seedSessionForTesting(room: 'vc-test', peerId: 'aaa');
    expect(await svc.ensurePeerForTesting('bbb'), isTrue);

    pc.iceConnectionState =
        RTCIceConnectionState.RTCIceConnectionStateDisconnected;
    pc.onIceConnectionState
        ?.call(RTCIceConnectionState.RTCIceConnectionStateDisconnected);
    expect(svc.activeRecoveryTimerCount, 1);

    // Wait for 30ms disconnect timer -> triggers restart #1 + 40ms re-check.
    await Future<void>.delayed(const Duration(milliseconds: 50));
    expect(pc.restartIceCalls, 1);
    expect(svc.activeRecoveryTimerCount, 1);

    // Wait for 40ms re-check -> triggers restart #2.
    await Future<void>.delayed(const Duration(milliseconds: 50));
    expect(pc.restartIceCalls, 2);

    await svc.disposeService();
    expect(svc.activeRecoveryTimerCount, 0);
  });
}
