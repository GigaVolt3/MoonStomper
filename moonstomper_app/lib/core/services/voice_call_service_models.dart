part of 'voice_call_service.dart';

// Models for the voice call service.
//
// PRJ-87 slice 8: moved verbatim from voice_call_service.dart into a part so
// the same library keeps private access and the public class names/importers
// are unchanged.

class _FwdAnnounce {
  const _FwdAnnounce({required this.origin, required this.hop});
  final String origin;
  final int hop;
}

class _Peer {
  _Peer({required this.id, required this.pc, required this.polite});

  final String id;
  final RTCPeerConnection pc;
  final bool polite;
  final Set<String> forwarded = <String>{};
  final Map<String, String> forwardedTrackIds = <String, String>{};
  final List<Map<String, dynamic>> pendingCandidates = <Map<String, dynamic>>[];
  final List<_FwdAnnounce> pendingForward = <_FwdAnnounce>[];
  final Map<String, String> originByTrack = <String, String>{};
  final Map<String, String> streamByOrigin = <String, String>{};
  RTCDataChannel? dc;
  bool closed = false;
  Timer? iceDisconnectTimer;
  Timer? recoveryRecheckTimer;




  final Completer<void> ready = Completer<void>();
}


class VoiceSnapshot {
  const VoiceSnapshot({
    required this.connected,
    required this.status,
    required this.participants,
    required this.muted,
    required this.deafened,
    required this.localSpeaking,
    required this.inputDevices,
    required this.outputDevices,
    required this.quality,
  });

  final bool connected;
  final VoiceLinkStatus status;
  final List<VoiceParticipant> participants;
  final bool muted;
  final bool deafened;
  final bool localSpeaking;
  final List<MediaDeviceInfo> inputDevices;
  final List<MediaDeviceInfo> outputDevices;
  final String quality;
}


class VoiceResourceSnapshot {
  const VoiceResourceSnapshot({
    required this.peers,
    required this.renderers,
    required this.originStreams,
    required this.localTrackCopies,
    required this.peerStreams,
    required this.micLive,
    required this.statsTimer,
    required this.levelTimer,
    required this.levelSubscription,
    required this.focusSubscription,
    required this.signaling,
    required this.lifecycleObserver,
  });

  final int peers;
  final int renderers;
  final int originStreams;
  final int localTrackCopies;
  final int peerStreams;
  final bool micLive;
  final bool statsTimer;
  final bool levelTimer;
  final bool levelSubscription;
  final bool focusSubscription;
  final bool signaling;
  final bool lifecycleObserver;

  bool get clean =>
      peers == 0 &&
      renderers == 0 &&
      originStreams == 0 &&
      localTrackCopies == 0 &&
      peerStreams == 0 &&
      !micLive &&
      !statsTimer &&
      !levelTimer &&
      !levelSubscription &&
      !focusSubscription &&
      !signaling &&
      !lifecycleObserver;

  @override
  String toString() => 'peers=$peers renderers=$renderers '
      'originStreams=$originStreams localTracks=$localTrackCopies '
      'peerStreams=$peerStreams micLive=$micLive stats=$statsTimer '
      'levelTimer=$levelTimer levelSub=$levelSubscription '
      'focusSub=$focusSubscription signaling=$signaling '
      'observer=$lifecycleObserver clean=$clean';
}
