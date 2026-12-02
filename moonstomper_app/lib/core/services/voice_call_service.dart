import 'dart:async';
import 'dart:convert';
import 'dart:math';

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_webrtc/flutter_webrtc.dart';

import '../api/api_client.dart';
import '../api/api_endpoints.dart';
import '../storage/local_storage.dart';
import 'discord_voice_bridge.dart';
import 'voice_api_client.dart';
import 'voice_protocol.dart';
import 'voice_settings.dart';
import 'voice_call_device_helpers.dart';
import 'voice_signaling.dart';

part 'voice_call_service_models.dart';

class VoiceCallService with WidgetsBindingObserver {
  VoiceCallService._({
    VoiceApi? voiceApi,
    Future<RTCPeerConnection> Function(Map<String, dynamic>)?
        peerConnectionFactory,
    Future<List<MediaDeviceInfo>> Function()? enumerateDevices,
    Future<MediaStream> Function(Map<String, dynamic>)? getUserMedia,
    Future<void> Function(String)? selectAudioInput,
    Future<void> Function(String)? selectAudioOutput,
    Future<List<dynamic>> Function()? iceServersProvider,
    Duration disconnectRetryDelay = const Duration(seconds: 5),
    Duration recoveryRecheckDelay = const Duration(seconds: 8),
  })  : _customVoiceApi = voiceApi,
        _voiceApi = voiceApi,
        _peerConnectionFactory = peerConnectionFactory ?? createPeerConnection,
        _enumerateDevicesFn =
            enumerateDevices ?? (() => navigator.mediaDevices.enumerateDevices()),
        _getUserMediaFn =
            getUserMedia ?? navigator.mediaDevices.getUserMedia,
        _selectAudioInputFn = selectAudioInput ?? Helper.selectAudioInput,
        _selectAudioOutputFn = selectAudioOutput ?? Helper.selectAudioOutput,
        _iceServersFn = iceServersProvider,
        _disconnectRetryDelay = disconnectRetryDelay,
        _recoveryRecheckDelay = recoveryRecheckDelay;

  static final VoiceCallService instance = VoiceCallService._();

  @visibleForTesting
  factory VoiceCallService.forTesting({
    VoiceApi? voiceApi,
    Future<RTCPeerConnection> Function(Map<String, dynamic>)?
        peerConnectionFactory,
    Future<List<MediaDeviceInfo>> Function()? enumerateDevices,
    Future<MediaStream> Function(Map<String, dynamic>)? getUserMedia,
    Future<void> Function(String)? selectAudioInput,
    Future<void> Function(String)? selectAudioOutput,
    Future<List<dynamic>> Function()? iceServersProvider,
    Duration disconnectRetryDelay = const Duration(seconds: 5),
    Duration recoveryRecheckDelay = const Duration(seconds: 8),
  }) =>
      VoiceCallService._(
        voiceApi: voiceApi,
        peerConnectionFactory: peerConnectionFactory,
        enumerateDevices: enumerateDevices,
        getUserMedia: getUserMedia,
        selectAudioInput: selectAudioInput,
        selectAudioOutput: selectAudioOutput,
        iceServersProvider: iceServersProvider,
        disconnectRetryDelay: disconnectRetryDelay,
        recoveryRecheckDelay: recoveryRecheckDelay,
      );

  static const MethodChannel _voiceChannel =
      MethodChannel('com.moonstomper.chat/voice');
  static const EventChannel _levelChannel =
      EventChannel('com.moonstomper.chat/vc_level');
  static const MethodChannel _audioChannel =
      MethodChannel('com.moonstomper.chat/vc_audio');
  static const MethodChannel _focusChannel =
      MethodChannel('com.moonstomper.chat/vc_focus');
  static const EventChannel _focusEvents =
      EventChannel('com.moonstomper.chat/vc_focus_events');

  final ApiClient _api = ApiClient.instance;
  final VoiceSettings _settings = VoiceSettings.instance;
  final VoiceApi? _customVoiceApi;
  VoiceApi? _voiceApi;
  final Future<RTCPeerConnection> Function(Map<String, dynamic>)
      _peerConnectionFactory;
  final Future<List<MediaDeviceInfo>> Function() _enumerateDevicesFn;
  final Future<MediaStream> Function(Map<String, dynamic>) _getUserMediaFn;
  final Future<void> Function(String) _selectAudioInputFn;
  final Future<void> Function(String) _selectAudioOutputFn;
  final Future<List<dynamic>> Function()? _iceServersFn;
  final Duration _disconnectRetryDelay;
  final Duration _recoveryRecheckDelay;
  VoiceSignalingClient? _sig;

  final Map<String, _Peer> _peers = <String, _Peer>{};


  final Map<String, MediaStreamTrack> _localClones = <String, MediaStreamTrack>{};
  final Map<String, MediaStream> _peerStreams = <String, MediaStream>{};
  final Map<String, MediaStreamTrack> _originTracks = <String, MediaStreamTrack>{};
  final Map<String, String> _originSource = <String, String>{};
  final Map<String, int> _originHop = <String, int>{};
  final Map<String, MediaStream> _originStreams = <String, MediaStream>{};
  final Map<String, RTCVideoRenderer> _renderers = <String, RTCVideoRenderer>{};
  final Set<String> _initializedRenderers = <String>{};
  final Map<String, VoiceParticipant> _participants = <String, VoiceParticipant>{};
  final Map<String, Future<void>> _negotiation = <String, Future<void>>{};
  final Map<String, String> _trackOrigin = <String, String>{};


  final Map<String, String> _trackIdOrigin = <String, String>{};
  final Map<String, DateTime> _remoteSpeakingUntil = <String, DateTime>{};
  final Map<String, int> _iceRestartBudget = <String, int>{};
  Future<void>? _rejoinTask;


  int _rejoinAbort = 0;
  bool _inRejoin = false;
  VoiceSessionScope? _sessionScope;

  MediaStream? _localStream;
  MediaStreamTrack? _localTrack;
  StreamSubscription<dynamic>? _levelSub;
  StreamSubscription<dynamic>? _focusSub;
  bool _focusLost = false;
  Timer? _statsTimer;
  Timer? _localLevelTimer;
  final Set<Timer> _recoveryTimers = <Timer>{};
  bool _levelPolling = false;
  int _epoch = 0;
  bool _inputLevelAvailable = false;
  String? _room;
  String? _guildId;
  String? _channelId;
  String? _username;
  String? _userId;
  String? _peerId;
  Map<String, dynamic> _peerConfig = <String, dynamic>{};
  VoiceTree _tree = const VoiceTree();

  bool _muted = false;
  bool _deafened = false;
  bool _pttActive = false;
  bool _localSpeaking = false;
  bool _speechGate = true;
  int _quietTicks = 0;
  String _quality = 'connecting';
  List<MediaDeviceInfo> _inputs = const <MediaDeviceInfo>[];
  List<MediaDeviceInfo> _outputs = const <MediaDeviceInfo>[];


  String? _resolvedInputId;

  bool _observingLifecycle = false;
  bool _disposed = false;

  final ValueNotifier<int> revision = ValueNotifier<int>(0);


  void Function(String)? trace;


  bool disableLevelMeterForTest = false;


  static bool testMode = false;



  @visibleForTesting
  int get activeRecoveryTimerCount => _recoveryTimers.length;

  @visibleForTesting
  bool get isDisposedForTesting => _disposed;

  @visibleForTesting
  int get peerCountForTesting => _peers.length;

  @visibleForTesting
  int get epochForTesting => _epoch;

  @visibleForTesting
  String? get localTrackIdForTesting => _localTrack?.id;

  @visibleForTesting
  Map<String, String> get peerCloneTrackIdsForTesting =>
      <String, String>{
        for (final MapEntry<String, MediaStreamTrack> e in _localClones.entries)
          e.key: e.value.id ?? '',
      };

  @visibleForTesting
  void applyRosterForTesting(
    List<VoiceParticipant> peers, [
    VoiceTree tree = const VoiceTree(),
  ]) =>
      _onRoster(peers, tree);

  @visibleForTesting
  Future<void> handleSignalForTesting(VoiceSignal signal) =>
      _handleSignal(signal);

  @visibleForTesting
  void seedSessionForTesting({
    required String room,
    required String peerId,
    VoiceSignalingClient? sig,
  }) {
    _epoch++;
    _room = room;
    _peerId = peerId;
    _sig = sig;
    _quality = 'connected';
  }

  @visibleForTesting
  Future<bool> ensurePeerForTesting(String id) async =>
      await _ensurePeer(id) != null;

  @visibleForTesting
  int leaveCalls = 0;
  void _t(String message) => trace?.call(message);

  void _changed() {
    if (_disposed) return;
    revision.value++;
  }




  void _safeNative<T>(Future<T>? future, [String label = 'native']) {
    if (future == null) return;
    unawaited(future.then((dynamic _) {},
        onError: (Object e) => _t('$label dispose ignored: $e')));
  }

  bool get _isMobilePlatform =>
      defaultTargetPlatform == TargetPlatform.android ||
      defaultTargetPlatform == TargetPlatform.iOS;



  static String? deviceIdOverride;
  static void setDeviceIdForTest(String? id) => deviceIdOverride = id;

  static String _deviceId() {
    if (deviceIdOverride != null && deviceIdOverride!.isNotEmpty) {
      return deviceIdOverride!;
    }
    final LocalStorage store = LocalStorage.instance;
    String? id = store.getString('vc_device_id');
    if (id == null || id.isEmpty) {
      id = 'fl-${DateTime.now().microsecondsSinceEpoch}-'
          '${Random().nextInt(1 << 30).toRadixString(36)}';
      store.setString('vc_device_id', id);
    }
    return id;
  }

  bool get isConnected => _peerId != null;
  bool get isMuted => _muted;
  bool get isDeafened => _deafened;
  bool get localSpeaking => _localSpeaking;
  bool get isFocusLost => _focusLost;
  bool get pushToTalkActive => _pttActive;
  String get quality => _quality;
  String? get peerId => _peerId;
  String? get room => _room;
  String? get guildId => _guildId;
  String? get channelId => _channelId;
  String? get userId => _userId;
  String? get username => _username;
  List<String> get peerNames => _participants.values
      .map((VoiceParticipant p) => p.username)
      .toList(growable: false);
  MediaStream? get localStream => _localStream;
  Map<String, RTCVideoRenderer> get renderers => Map.unmodifiable(_renderers);
  VoiceSettings get settings => _settings;

  VoiceSnapshot get snapshot => VoiceSnapshot(
        connected: isConnected,
        status: _sig?.status ?? VoiceLinkStatus.idle,
        participants: List<VoiceParticipant>.unmodifiable(
            _participants.values.toList(growable: false)),
        muted: _muted,
        deafened: _deafened,
        localSpeaking: _localSpeaking,
        inputDevices: _inputs,
        outputDevices: _outputs,
        quality: _quality,
      );




  String roomName(String guildId, String channelId) =>
      voiceRoomForChannel(guildId, channelId);



  Future<void> traceIceOnly() async {
    final List<dynamic> servers = await _iceServers();
    _t('ice servers: ${servers.length}');
  }

  Future<void> traceMicrophoneOnly() async {
    _t('getUserMedia: begin');
    await _acquireMic();
    _t('getUserMedia: ${_localTrack?.id}');
    await _localStream?.dispose();
    _localStream = null;
    _localTrack = null;
  }

  Future<void> traceAddTrackOnly() async {
    final List<dynamic> servers = await _iceServers();
    _t('addtrack: getUserMedia');
    await _acquireMic();
    _t('addtrack: createPeerConnection');
    final RTCPeerConnection pc =
        await createPeerConnection(<String, dynamic>{'iceServers': servers});
    _t('addtrack: addTrack begin');
    await pc.addTrack(_localTrack!, _localStream!);
    _t('addtrack: addTrack ok');
    await pc.close();
    await _localStream?.dispose();
    _localStream = null;
    _localTrack = null;
  }

  Future<void> traceLevelOnly() async {
    _t('level: listen begin');
    await _startLevelMeter();
    _t('level: listening');
    await Future<void>.delayed(const Duration(seconds: 3));
    _t('level: waited');
    await _levelSub?.cancel();
    _levelSub = null;
  }

  Future<void> traceTransceiverOnly() async {
    final List<dynamic> servers = await _iceServers();
    await _acquireMic();
    final RTCPeerConnection pc =
        await createPeerConnection(<String, dynamic>{'iceServers': servers});
    _t('transceiver: addTransceiver begin');
    await pc.addTransceiver(
      kind: RTCRtpMediaType.RTCRtpMediaTypeAudio,
      init: RTCRtpTransceiverInit(direction: TransceiverDirection.SendRecv),
    );
    _t('transceiver: sender.replaceTrack begin');
    final List<RTCRtpSender> senders = await pc.getSenders();
    if (senders.isNotEmpty) await senders.first.replaceTrack(_localTrack);
    _t('transceiver: ok');
    await pc.close();
    await _localStream?.dispose();
    _localStream = null;
    _localTrack = null;
  }

  Future<void> tracePeerConnectionOnly() async {
    final List<dynamic> servers = await _iceServers();
    _t('createPeerConnection: begin');
    final RTCPeerConnection pc =
        await createPeerConnection(<String, dynamic>{'iceServers': servers});
    _t('createPeerConnection: ok');
    await pc.close();
  }

  Future<void> join({
    required String guildId,
    required String channelId,
    required String username,
    String? userId,
    String? prevPeerId,
  }) async {
    if (testMode) {
      _peerId = 'test-peer';
      _participants
        ..clear()
        ..addAll(<String, VoiceParticipant>{
          'test-remote': const VoiceParticipant(
            peerId: 'test-remote', username: 'Web Peer', speaking: true),
        });
      _localSpeaking = true;
      _quality = 'connected · 12ms';
      _changed();
      return;
    }
    _t('join: begin');
    if (_peerId != null) return;
    final int epoch = ++_epoch;
    final String room = roomName(guildId, channelId);
    final VoiceApi voiceApi = _customVoiceApi ?? VoiceApiClient();
    _voiceApi = voiceApi;
    _guildId = guildId;
    _channelId = channelId;
    _username = username;
    _userId = userId;
    _room = room;
    _sessionScope = VoiceSessionScope.fromChannel(
      guildId: guildId,
      channelId: channelId,
      username: username,
      userId: userId,
    );
    _t('join: room=$room channel=$channelId');

    try {
      if (!_observingLifecycle) {
        WidgetsBinding.instance.addObserver(this);
        _settings.addListener(_onSettingsChanged);
        _observingLifecycle = true;
      }


      _t('join: volume deferred');




      await _enumerateDevices();
      _t('join: acquiring mic');
      await _acquireMic(deviceId: _settings.inputDeviceId);
      _t('join: mic ready');




      final String? savedOutput = _settings.outputDeviceId;
      if (savedOutput != null && savedOutput.isNotEmpty) {
        await switchAudioOutput(savedOutput);
      }
      final List<dynamic> servers = await _iceServers();


      _peerConfig = <String, dynamic>{'iceServers': servers};

      final VoiceSignalingClient sig = VoiceSignalingClient(
        api: voiceApi,
        room: room,
        onRoster: (List<VoiceParticipant> peers, VoiceTree tree) {
          if (epoch == _epoch && !_disposed) _onRoster(peers, tree);
        },
        onSignal: (VoiceSignal s) {
          if (epoch != _epoch || _disposed) return;


          unawaited(Future<void>.sync(() => _handleSignal(s)).then((dynamic _) {},
              onError: (Object e) => _t('signal ${s.type} failed: $e')));
        },
        onStatus: (VoiceLinkStatus s) {
          if (epoch != _epoch || _disposed) return;
          _quality = s.name;
          _changed();
        },
        onSessionLost: (String oldPeerId) {
          if (epoch == _epoch && !_disposed) {
            unawaited(Future<void>.sync(() => _rejoin(oldPeerId)).then((dynamic _) {},
                onError: (Object e) => _t('rejoin failed: $e')));
          }
        },
        onDebug: (String msg) => debugPrint('[Voice] $msg'),
      );
      sig.trace = trace;
      _sig = sig;
      _t('join: POST join');
      final VoiceJoinResult joined = await sig.join(
        username: username,
        isMobile: _isMobilePlatform,
        deviceId: _deviceId(),
        guildId: guildId,
        channelId: channelId,
        prevPeerId: prevPeerId,
      );
      if (epoch != _epoch) {

        await sig.leave();
        return;
      }
      _t('join: accepted peerId=${joined.peerId}');
      _peerId = joined.peerId;
      _t('join: roster ${joined.peers.length} peers');
      _onRoster(joined.peers, joined.tree);
      _t('join: roster applied');
      await _enumerateDevices();
      _t('join: devices enumerated');
      await _startLevelMeter();
      await _startFocusMeter();
      _t('join: level meter started');
      _startStats();
      _t('join: stats started');


      if (defaultTargetPlatform == TargetPlatform.android) {
        _t('join: startVoice begin');
        try {
          await _voiceChannel.invokeMethod<bool>('startVoice');
        } on MissingPluginException catch (_) {}
      }
      _t('join: native voice channel done');




      _quality = 'live';
      _changed();

      if (_settings.discordBridgeEnabled) unawaited(_connectBridge());
    } catch (e) {


      if (epoch == _epoch) await leave();
      rethrow;
    }
  }



  Future<void> setDiscordBridge(bool enabled) async {
    _settings.discordBridgeEnabled = enabled;
    if (!enabled) {
      await DiscordVoiceBridge.instance.disconnect();
      _t('discord bridge: disabled');
      return;
    }
    await _connectBridge();
  }

  Future<void> _connectBridge() async {
    if (_peerId == null || testMode) return;
    final String guild = _guildId ?? '';
    final String user = _userId ?? '';
    if (guild.isEmpty || user.isEmpty) {
      _t('discord bridge: no guild/user scope, skipping');
      return;
    }
    try {


      await DiscordVoiceBridge.instance.setUplinkEnabled(_peers.isEmpty);
      await DiscordVoiceBridge.instance.connect(guildId: guild, userId: user);
      DiscordVoiceBridge.instance
          .setCallState(muted: _muted, deafened: _deafened);
      DiscordVoiceBridge.instance.onOpusFrame = (Uint8List frame) {
        if (!DiscordVoiceBridge.instance.isAnchor || _deafened) return;
        final String encoded = base64Encode(frame);
        for (final _Peer peer in _peers.values.toList(growable: false)) {
          if (!peer.closed) {
            _sendCtrl(peer, <String, dynamic>{
              't': 'bridge',
              'data': encoded,
              'origin': _peerId,
            });
          }
        }
      };
      _t('discord bridge: connected');
    } catch (e) {
      _t('discord bridge: connect failed ($e)');
    }
  }

  Future<List<dynamic>> _iceServers() async {
    final Future<List<dynamic>> Function()? iceFn = _iceServersFn;
    if (iceFn != null) {
      return iceFn();
    }
    try {
      final dynamic res = await _api.get(ApiEndpoints.voiceIceServers,
          useCache: false);
      if (res is Map && res['iceServers'] is List) {
        return res['iceServers'] as List<dynamic>;
      }
    } catch (_) {}
    return <dynamic>[
      <String, dynamic>{'urls': 'stun:stun.l.google.com:19302'},
    ];
  }




  Map<String, dynamic> _audioConstraints({String? deviceId}) =>
      VoiceProtocol.audioConstraints(
        echoCancellation: _settings.echoCancellation,
        noiseSuppression: _settings.noiseSuppression,
        autoGainControl: _settings.autoGainControl,
        isMobile: _isMobilePlatform,
        isWindows: defaultTargetPlatform == TargetPlatform.windows,
        deviceId: deviceId,
      );





  Future<String?> _resolveInputDeviceId({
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
    if (_inputs.isEmpty) await _enumerateDevices();
    final String? saved = requested ?? _settings.inputDeviceId;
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
      resolved = await _audioChannel.invokeMethod<String>('getDefaultInput');
    } catch (e) {
      _t('getDefaultInput failed: $e');
    }
    if (resolved == null ||
        resolved.isEmpty ||
        (_inputs.isNotEmpty &&
            !_inputs.any((MediaDeviceInfo d) => d.deviceId == resolved))) {
      resolved = pickHardwareInput(_inputs);
    }
    if (resolved != null && resolved.isNotEmpty) {
      _settings.inputDeviceId = resolved;
      _t('mic device resolved: $resolved');
      return _resolvedInputId = resolved;
    }
    _t('mic device unresolved; native capture will use device 0');
    return _resolvedInputId = null;
  }

  void _traceMicSettings(MediaStream stream) {
    final List<MediaStreamTrack> tracks = stream.getAudioTracks();
    if (tracks.isEmpty) return;
    try {
      final Map<String, dynamic> settings = tracks.first.getSettings();
      _t('mic opened track=${tracks.first.id} '
          'device=${settings['deviceId']} '
          'ec=${settings['echoCancellation']} '
          'ns=${settings['noiseSuppression']} '
          'agc=${settings['autoGainControl']}');
    } catch (_) {}
  }

  Future<MediaStream> _openMic({String? deviceId}) async {
    final String? resolved = await _resolveInputDeviceId(preferred: deviceId);
    Future<MediaStream> grab(String? id) async {
      final MediaStream stream =
          await _getUserMediaFn(<String, dynamic>{
        'audio': _audioConstraints(deviceId: id),
        'video': false,
      });
      _traceMicSettings(stream);
      return stream;
    }



    if (resolved != null && resolved.isNotEmpty) {
      try {
        await _selectAudioInputFn(resolved);
      } catch (e) {
        _t('selectAudioInput($resolved) failed: $e');
      }
    }
    try {
      return await grab(resolved);
    } catch (e) {


      if (resolved == null || resolved.isEmpty) rethrow;
      _t('mic device $resolved unavailable ($e); resolving default input');
      if (_settings.inputDeviceId == resolved) _settings.inputDeviceId = null;
      _resolvedInputId = null;
      final String? fallback =
          await _resolveInputDeviceId(forceRefresh: true);
      if (fallback != null && fallback.isNotEmpty && fallback != resolved) {
        try {
          await _selectAudioInputFn(fallback);
        } catch (_) {}
        return grab(fallback);
      }
      return grab(null);
    }
  }

  Future<void> _acquireMic({String? deviceId}) async {
    final MediaStream? previous = _localStream;
    try {
      _localStream = await _openMic(deviceId: deviceId);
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
    _applyGate();
  }




  Future<void> _replacePeerCaptures({String? deviceId}) async {
    final int epoch = _epoch;
    for (final _Peer peer in _peers.values.toList(growable: false)) {
      if (peer.closed || _disposed) continue;
      MediaStream? fresh;
      List<MediaStreamTrack>? tracks;
      bool committed = false;
      try {
        fresh = await _openMic(deviceId: deviceId);
        tracks = fresh.getAudioTracks();

        if (epoch != _epoch || _disposed || peer.closed || _peers[peer.id] != peer ||
            tracks.isEmpty) {
          continue;
        }


        final String? localTrackId = _localClones[peer.id]?.id;
        final List<RTCRtpSender> senders = await peer.pc.getSenders();
        if (epoch != _epoch || _disposed || peer.closed || _peers[peer.id] != peer) continue;
        for (final RTCRtpSender sender in senders) {
          if (epoch != _epoch || _disposed || peer.closed || _peers[peer.id] != peer) break;
          if (sender.track == null ||
              localTrackId == null ||
              sender.track!.id != localTrackId) {
            continue;
          }
          await sender.replaceTrack(tracks.first);
        }
        if (epoch != _epoch || _disposed || peer.closed || _peers[peer.id] != peer) continue;
        final MediaStream? oldStream = _peerStreams[peer.id];
        final MediaStreamTrack? oldTrack = _localClones[peer.id];
        _peerStreams[peer.id] = fresh;
        _localClones[peer.id] = tracks.first;
        committed = true;
        if (oldTrack != null) await oldTrack.stop();
        if (oldStream != null) await oldStream.dispose();
      } catch (e) {
        debugPrint('[Voice] capture swap failed for ${peer.id}: $e');
      } finally {

        if (!committed && fresh != null) {
          for (final MediaStreamTrack t in tracks ?? <MediaStreamTrack>[]) {
            try { await t.stop(); } catch (_) {}
          }
          try { await fresh.dispose(); } catch (_) {}
        }
      }
    }
    _applyGate();
  }

  Future<void> _enumerateDevices() async {
    try {
      final List<MediaDeviceInfo> all = await _enumerateDevicesFn();
      _inputs = all.where((MediaDeviceInfo d) => d.kind == 'audioinput').toList();
      _outputs = all
          .where((MediaDeviceInfo d) => d.kind == 'audiooutput')
          .toList(growable: false);



      _t('inputs=${_inputs.map((MediaDeviceInfo d) => '${d.label}|${d.deviceId}').join(', ')}');
      _changed();
    } catch (_) {}
  }

  Future<void> switchAudioInput(String deviceId) async {
    _settings.inputDeviceId = deviceId;
    _resolvedInputId = deviceId;
    await _acquireMic(deviceId: deviceId);
    await _replacePeerCaptures(deviceId: deviceId);
    await _startLevelMeter();
    _changed();
  }

  Future<void> switchAudioOutput(String deviceId) async {
    try {
      await _selectAudioOutputFn(deviceId);
      _settings.outputDeviceId = deviceId;
      _changed();
    } catch (e) {
      debugPrint('[Voice] output switch unsupported: $e');
    }
  }



  void _onRoster(List<VoiceParticipant> peers, VoiceTree tree) {
    _tree = tree;
    final Set<String> ids = peers.map((VoiceParticipant p) => p.peerId).toSet();
    for (final VoiceParticipant p in peers) {
      final VoiceParticipant old = _participants[p.peerId] ??
          VoiceParticipant(peerId: p.peerId);
      _participants[p.peerId] = VoiceParticipant(
        peerId: p.peerId,
        userId: p.userId.isNotEmpty ? p.userId : old.userId,
        username: p.username != 'Wanderer' ? p.username : old.username,
        muted: old.muted,
        deafened: old.deafened,
        speaking: old.speaking,
      );
    }
    for (final String id in _participants.keys.toList(growable: false)) {
      if (!ids.contains(id)) _participants.remove(id);
    }

    final bool mesh = peers.length + 1 <= kVoiceMeshLimit;
    final Set<String> neighbors = mesh
        ? ids
        : tree.neighbors(_peerId ?? '');
    for (final String id in neighbors) {
      if (!_peers.containsKey(id) && _peerId != null) {
        unawaited(Future<_Peer?>.sync(() => _ensurePeer(id)).then((dynamic _) {},
            onError: (Object e) => _t('ensurePeer $id failed: $e')));
      }
    }
    for (final String id in _peers.keys.toList(growable: false)) {
      if (!neighbors.contains(id)) _disposePeer(id);
    }
    if (!mesh) {
      unawaited(Future<void>.sync(() => _reconcileForwarding(neighbors)).then((dynamic _) {},
          onError: (Object e) => _t('forward reconcile failed: $e')));
    }
    _changed();
  }



  Future<void> _peerSetupLock = Future<void>.value();

  Future<_Peer?> _ensurePeer(String id) async {
    final int epoch = _epoch;
    final _Peer? existing = _peers[id];
    if (existing != null && !existing.closed) {
      await existing.ready.future;
      if (epoch != _epoch || _disposed || existing.closed || _peers[id] != existing) return null;
      return existing;
    }

    final Future<_Peer?> result =
        _peerSetupLock.then((_) => _ensurePeerUnlocked(id));
    _peerSetupLock = result.then((dynamic _) {}, onError: (dynamic _) {});
    return result;
  }




  Future<void> _abortPeerSetup(_Peer peer, String id,
      {MediaStream? fresh, List<MediaStreamTrack>? tracks}) async {
    peer.closed = true;
    if (tracks != null) {
      for (final MediaStreamTrack t in tracks) {
        try { await t.stop(); } catch (_) {}
      }
    }
    if (fresh != null) {
      try { await fresh.dispose(); } catch (_) {}
    }
    try { await peer.pc.close(); } catch (_) {}
    if (_peers[id] == peer) _peers.remove(id);
  }

  Future<_Peer?> _ensurePeerUnlocked(String id) async {
    final _Peer? existing = _peers[id];
    if (existing != null && !existing.closed) {
      await existing.ready.future;
      if (_disposed || existing.closed || _peers[id] != existing) return null;
      return existing;
    }
    final int epoch = _epoch;
    final RTCPeerConnection pc = await _peerConnectionFactory(_peerConfig);
    if (epoch != _epoch || _disposed || _room == null) {
      try { await pc.close(); } catch (_) {}
      return null;
    }
    final bool polite = (_peerId ?? '').compareTo(id) > 0;
    final _Peer peer = _Peer(id: id, pc: pc, polite: polite);
    _peers[id] = peer;

    pc.onIceCandidate = (RTCIceCandidate c) {
      if (epoch != _epoch || peer.closed || _sig == null) return;
      unawaited((_sig ?? _noopApi()).send(
        type: 'candidate',
        to: id,
        payload: c.toMap(),
      ));
    };
    pc.onTrack = (RTCTrackEvent ev) {
      if (epoch != _epoch || peer.closed) return;
      unawaited(_onTrack(peer, ev).then((dynamic _) {},
          onError: (Object e) => _t('onTrack $id failed: $e')));
    };
    pc.onDataChannel = (RTCDataChannel dc) => _bindDataChannel(peer, dc);
    pc.onIceConnectionState = (RTCIceConnectionState state) {
      if (epoch != _epoch || _disposed || peer.closed || _room == null) return;
      if (state == RTCIceConnectionState.RTCIceConnectionStateFailed ||
          state == RTCIceConnectionState.RTCIceConnectionStateDisconnected) {
        _quality = 'reconnecting';
        _changed();

        if (!VoiceProtocol.shouldDial(_peerId ?? '', id)) return;
        if (state == RTCIceConnectionState.RTCIceConnectionStateFailed) {
          unawaited(_recoverPeer(peer));
        } else {
          _cancelTimer(peer.iceDisconnectTimer);
          late final Timer timer;
          timer = Timer(_disconnectRetryDelay, () {
            _recoveryTimers.remove(timer);
            if (identical(peer.iceDisconnectTimer, timer)) {
              peer.iceDisconnectTimer = null;
            }
            if (epoch == _epoch &&
                !_disposed &&
                !peer.closed &&
                _room != null &&
                (peer.pc.iceConnectionState ==
                        RTCIceConnectionState
                            .RTCIceConnectionStateDisconnected ||
                    peer.pc.iceConnectionState ==
                        RTCIceConnectionState.RTCIceConnectionStateFailed)) {
              unawaited(_recoverPeer(peer));
            }
          });
          peer.iceDisconnectTimer = timer;
          _recoveryTimers.add(timer);
        }
      } else if (state == RTCIceConnectionState.RTCIceConnectionStateConnected ||
          state == RTCIceConnectionState.RTCIceConnectionStateCompleted) {
        _cancelPeerRecoveryTimers(peer);
        _iceRestartBudget.remove(id);
        _quality = 'connected';
        _changed();
      }
    };

    _t('peer $id: pc created');
    if (_localTrack != null) {




      _t('peer $id: per-peer capture');


      await DiscordVoiceBridge.instance.setUplinkEnabled(false);
      final MediaStream fresh =
          await _openMic(deviceId: _settings.inputDeviceId);
      final List<MediaStreamTrack> tracks = fresh.getAudioTracks();



      if (epoch != _epoch || _disposed || _room == null || peer.closed ||
          _peers[id] != peer || tracks.isEmpty) {
        await _abortPeerSetup(peer, id, fresh: fresh, tracks: tracks);
        return null;
      }
      _peerStreams[id] = fresh;
      _localClones[id] = tracks.first;



      _applyGate();
      _t('peer $id: addTrack begin track=${tracks.first.id}');
      try {
        await pc.addTrack(tracks.first, fresh);
      } catch (_) {
        await _abortPeerSetup(peer, id, fresh: fresh, tracks: tracks);
        return null;
      }
      if (epoch != _epoch || _disposed || peer.closed || _peers[id] != peer) {
        await _abortPeerSetup(peer, id, fresh: fresh, tracks: tracks);
        return null;
      }
      _t('peer $id: track attached');
    }
    _t('peer $id: addTrack phase complete');


    try {
      final RTCDataChannel dc =
          await pc.createDataChannel('vc-ctrl', RTCDataChannelInit());
      if (epoch == _epoch && !_disposed && !peer.closed && _peers[id] == peer) {
        _bindDataChannel(peer, dc);
      }
    } catch (_) {}
    if (epoch != _epoch || _disposed || peer.closed || _peers[id] != peer) {
      await _abortPeerSetup(peer, id);
      return null;
    }
    _t('peer $id: data channel ready');

    if (VoiceProtocol.shouldDial(_peerId ?? '', id)) {
      await _negotiate(peer, () async {
        if (peer.closed || epoch != _epoch || _disposed) return;
        final RTCSessionDescription offer = await pc.createOffer();
        if (peer.closed || epoch != _epoch || _disposed) return;
        final RTCSessionDescription local = _munge(offer);
        _t('peer $id: offer ${(local.sdp ?? '').split('\n').where((String l) => l.startsWith('m=audio') || l.startsWith('a=send') || l.startsWith('a=recv')).join(' ')}');
        await pc.setLocalDescription(local);
        if (peer.closed || epoch != _epoch || _disposed) return;
        await _sendPc(peer, 'offer', local);
      });
    }
    if (!peer.ready.isCompleted) peer.ready.complete();
    return peer;
  }



  void _cancelTimer(Timer? timer) {
    if (timer == null) return;
    timer.cancel();
    _recoveryTimers.remove(timer);
  }

  void _cancelPeerRecoveryTimers(_Peer peer) {
    _cancelTimer(peer.iceDisconnectTimer);
    peer.iceDisconnectTimer = null;
    _cancelTimer(peer.recoveryRecheckTimer);
    peer.recoveryRecheckTimer = null;
  }

  void _cancelAllRecoveryTimers() {
    for (final _Peer peer in _peers.values) {
      _cancelPeerRecoveryTimers(peer);
    }
    for (final Timer t in _recoveryTimers.toList(growable: false)) {
      t.cancel();
    }
    _recoveryTimers.clear();
  }

  Future<void> _recoverPeer(_Peer peer) async {
    final int epoch = _epoch;
    if (peer.closed || epoch != _epoch || _disposed || _room == null) return;
    final int attempt = (_iceRestartBudget[peer.id] ?? 0) + 1;
    if (attempt > 2) {
      _t('ice recovery ${peer.id}: budget exhausted, rebuilding');
      _disposePeer(peer.id);

      _onRoster(_participants.values
          .where((VoiceParticipant p) => p.peerId != _peerId)
          .toList(growable: false), _tree);
      return;
    }
    _iceRestartBudget[peer.id] = attempt;
    _t('ice recovery ${peer.id}: restart $attempt/2');
    try {
      await _negotiate(peer, () async {
        if (peer.closed || epoch != _epoch || _disposed || _room == null) return;
        await peer.pc.restartIce();
        if (peer.closed || epoch != _epoch || _disposed || _room == null) return;
        final RTCSessionDescription offer = await peer.pc.createOffer();
        if (peer.closed || epoch != _epoch || _disposed || _room == null) return;
        final RTCSessionDescription local = _munge(offer);
        await peer.pc.setLocalDescription(local);
        if (peer.closed || epoch != _epoch || _disposed || _room == null) return;
        await _sendPc(peer, 'offer', local);
      });
    } catch (e) {
      _t('ice recovery ${peer.id} failed: $e');
    }
    if (epoch != _epoch || _disposed || peer.closed || _room == null) return;
    _cancelTimer(peer.recoveryRecheckTimer);
    late final Timer timer;
    timer = Timer(_recoveryRecheckDelay, () {
      _recoveryTimers.remove(timer);
      if (identical(peer.recoveryRecheckTimer, timer)) {
        peer.recoveryRecheckTimer = null;
      }
      if (epoch != _epoch || _disposed || peer.closed || _room == null) return;
      final RTCIceConnectionState? state = peer.pc.iceConnectionState;
      if (state == RTCIceConnectionState.RTCIceConnectionStateFailed ||
          state == RTCIceConnectionState.RTCIceConnectionStateDisconnected) {
        unawaited(_recoverPeer(peer));
      }
    });
    peer.recoveryRecheckTimer = timer;
    _recoveryTimers.add(timer);
  }

  VoiceSignalingClient _noopApi() =>
      _sig ??
      VoiceSignalingClient(
        api: _voiceApi ?? _customVoiceApi ?? VoiceApiClient(),
        room: _room ?? kVoiceRoom,
      );

  RTCSessionDescription _munge(RTCSessionDescription sd) =>
      RTCSessionDescription(
        VoiceProtocol.optimizeAudioSdp(sd.sdp ?? ''),
        sd.type,
      );

  Future<void> _sendPc(_Peer peer, String type, RTCSessionDescription? sd) async {
    if (sd == null || _disposed || peer.closed || _room == null) return;
    await (_sig ?? _noopApi()).send(
      type: type,
      to: peer.id,
      payload: <String, dynamic>{'sdp': sd.sdp, 'type': sd.type},
    );
  }



  Future<void> _negotiate(_Peer peer, Future<void> Function() body) async {
    final Future<void> prev = _negotiation[peer.id] ?? Future<void>.value();
    final Future<void> next =
        prev.then((dynamic _) {}, onError: (dynamic _) {}).then((_) async {
      if (peer.closed) return;
      try {
        await body();
      } catch (e) {
        debugPrint('[Voice] negotiate ${peer.id}: $e');
      }
    });
    _negotiation[peer.id] = next;
    await next;
  }

  void _bindDataChannel(_Peer peer, RTCDataChannel dc) {
    peer.dc = dc;
    dc.onMessage = (RTCDataChannelMessage msg) {
      final Map<String, dynamic>? data =
          VoiceProtocol.parseCtrlMessage(msg.isBinary ? msg.binary : msg.text);
      if (data == null) return;
      final String peerId = data['peer']?.toString() ?? peer.id;
      final String t = data['t']?.toString() ?? '';
      if (t == 'hello') {
        _sendCtrl(peer, <String, dynamic>{
          't': 'state',
          'peer': _peerId,
          'muted': _muted,
          'deafened': _deafened,
          'speaking': _localSpeaking,
        });
      } else if (t == 'state') {
        final VoiceParticipant? p = _participants[peerId];
        if (p != null) {
          _participants[peerId] = p.copyWith(
            muted: data['muted'] == true,
            deafened: data['deafened'] == true,
            speaking: data['speaking'] == true,
          );
          _changed();
        }
      } else if (t == 'bridge') {


        final String frame = data['data']?.toString() ?? '';
        if (frame.isNotEmpty && !_deafened) {
          try {
            unawaited(DiscordVoiceBridge.instance
                .playRelayedOpus(base64Decode(frame)));
          } catch (_) {}
        }
      } else if (t == 'speaking') {
        final VoiceParticipant? p = _participants[peerId];
        if (p != null) {
          _participants[peerId] = p.copyWith(speaking: data['speaking'] == true);
          _changed();
        }
      } else if (t == 'fwd') {
        final String origin = data['origin']?.toString() ?? '';
        final String trackId = data['trackId']?.toString() ?? '';
        if (origin.isNotEmpty) {
          if (trackId.isNotEmpty) peer.originByTrack[trackId] = origin;
          final String streamId = data['streamId']?.toString() ?? '';
          if (streamId.isNotEmpty) peer.streamByOrigin[origin] = streamId;
          peer.pendingForward.add(_FwdAnnounce(
            origin: origin,
            hop: (data['hop'] as num?)?.toInt() ?? 1,
          ));
        }
      }
    };
    dc.onDataChannelState = (RTCDataChannelState state) {
      if (state == RTCDataChannelState.RTCDataChannelOpen) {
        _sendCtrl(peer, <String, dynamic>{
          't': 'hello',
          'peer': _peerId,
        });
        _sendCtrl(peer, <String, dynamic>{
          't': 'state',
          'peer': _peerId,
          'muted': _muted,
          'deafened': _deafened,
          'speaking': _localSpeaking,
        });
      }
    };
  }

  void _sendCtrl(_Peer peer, Map<String, dynamic> fields) {
    final RTCDataChannel? dc = peer.dc;
    if (dc == null || dc.state != RTCDataChannelState.RTCDataChannelOpen) return;
    unawaited(dc.send(RTCDataChannelMessage(VoiceProtocol.ctrlMessage(fields))));
  }

  Future<void> _onTrack(_Peer peer, RTCTrackEvent ev) async {
    final MediaStreamTrack track = ev.track;
    if (track.kind != 'audio') return;


    if (peer.closed || _peers[peer.id] != peer || _room == null) return;
    final String streamId = ev.streams.isNotEmpty ? ev.streams.first.id : '';
    String origin = peer.originByTrack[track.id] ?? '';
    if (origin.isEmpty && streamId.isNotEmpty) {
      for (final MapEntry<String, String> e in peer.streamByOrigin.entries) {
        if (e.value == streamId) {
          origin = e.key;
          break;
        }
      }
    }

    if (origin.isEmpty) origin = peer.id;
    final _FwdAnnounce? announce = peer.pendingForward.isNotEmpty
        ? peer.pendingForward.removeAt(0)
        : null;
    final int hop = announce?.hop ?? 1;
    _originSource[origin] = peer.id;
    _originHop[origin] = hop;
    _trackIdOrigin[track.id ?? ''] = origin;
    if (origin == _peerId) return;
    final String key = '${peer.id}:${track.id}';
    if (_trackOrigin.containsKey(key)) return;
    _trackOrigin[key] = origin;
    _originTracks[origin] = track;






    MediaStream stream;
    if (ev.streams.isNotEmpty) {
      stream = ev.streams.first;
      if (!stream.getTracks().any((MediaStreamTrack t) => t.id == track.id)) {
        await stream.addTrack(track);
      }
    } else {
      stream = await createLocalMediaStream('vc-remote-$origin');
      await stream.addTrack(track);
    }

    if (peer.closed || _peers[peer.id] != peer || _room == null ||
        _originTracks[origin] != track) {
      if (ev.streams.isEmpty) _safeNative(stream.dispose(), 'origin stream');
      return;
    }
    _originStreams[origin] = stream;

    final RTCVideoRenderer renderer =
        _renderers.putIfAbsent(origin, () => RTCVideoRenderer());
    if (!_initializedRenderers.contains(origin)) {
      try {
        await renderer.initialize();
      } catch (e) {
        _t('renderer init failed for $origin: $e');
        return;
      }
      _initializedRenderers.add(origin);
    }
    if (!peer.closed && _originTracks[origin] == track && _room != null) {
      renderer.srcObject = _deafened ? null : stream;


      if (_deafened) {
        try {
          await Helper.setVolume(0, track);
        } catch (_) {}
      }
    }
    _participants.putIfAbsent(
        origin, () => VoiceParticipant(peerId: origin));
    _changed();
  }

  Future<void> _reconcileForwarding(Set<String> neighbors) async {
    for (final _Peer peer in _peers.values) {
      if (peer.closed) continue;
      final Set<String> desired = <String>{};
      final List<String> origins = _originTracks.keys.toList(growable: false);
      for (final String origin in origins) {
        final MediaStreamTrack? track = _originTracks[origin];
        if (track == null) continue;
        final int hop = _originHop[origin] ?? 1;
        final bool allowed = VoiceProtocol.mayForward(
          origin: origin,
          srcNeighbor: _originSource[origin] ?? '',
          target: peer.id,
          hop: hop,
        );
        final MediaStream? forwardStream = _originStreams[origin];
        if (!allowed || forwardStream == null) continue;
        desired.add(origin);
        if (peer.forwarded.contains(origin)) continue;
        _sendCtrl(peer, <String, dynamic>{
          't': 'fwd',
          'origin': origin,
          'hop': hop + 1,
          'trackId': track.id,
          'streamId': forwardStream.id,
        });


        await _negotiate(peer, () async {
          await peer.pc.addTrack(track, forwardStream);
          final RTCSessionDescription offer =
              _munge(await peer.pc.createOffer());
          await peer.pc.setLocalDescription(offer);
          await _sendPc(peer, 'offer', offer);
        });
        peer.forwarded.add(origin);
        peer.forwardedTrackIds[origin] = track.id ?? '';
      }


      for (final String origin in peer.forwarded.toList(growable: false)) {
        if (desired.contains(origin)) continue;
        await _negotiate(peer, () async {
          for (final RTCRtpSender sender in await peer.pc.getSenders()) {
            if (sender.track?.id != peer.forwardedTrackIds[origin]) continue;
            await peer.pc.removeTrack(sender);
            final RTCSessionDescription offer =
                _munge(await peer.pc.createOffer());
            await peer.pc.setLocalDescription(offer);
            await _sendPc(peer, 'offer', offer);
            break;
          }
        });
        peer.forwarded.remove(origin);
        peer.forwardedTrackIds.remove(origin);
      }
    }
  }



  Future<void> _handleSignal(VoiceSignal sig) async {
    final String type = sig.type;
    _t('handle signal ${sig.type} from=${sig.from} to=${sig.to} '
        'self=$_peerId epoch=$_epoch');
    if (type == 'bye') {
      _disposePeer(sig.from);
      _participants.remove(sig.from);
      _changed();
      return;
    }
    final _Peer? peer = await _ensurePeer(sig.from);
    if (peer == null) return;
    final Map<String, dynamic> payload = sig.payload ?? const <String, dynamic>{};
    if (type == 'candidate') {
      await _negotiate(peer, () async {
        bool hasRemote = false;
        try {
          hasRemote = await peer.pc.getRemoteDescription() != null;
        } catch (_) {
          hasRemote = false;
        }
        if (!hasRemote) {
          peer.pendingCandidates.add(payload);
          return;
        }
        try {
          await peer.pc.addCandidate(RTCIceCandidate(
            payload['candidate']?.toString() ?? '',
            payload['sdpMid']?.toString(),
            (payload['sdpMLineIndex'] as num?)?.toInt(),
          ));
        } catch (_) {}
      });
      return;
    }
    if (type != 'offer' && type != 'answer') return;
    final RTCSessionDescription remote = RTCSessionDescription(
      payload['sdp']?.toString() ?? '',
      type,
    );
    await _negotiate(peer, () async {



      if (type == 'offer' &&
          peer.pc.signalingState != RTCSignalingState.RTCSignalingStateStable) {
        if (!peer.polite) return;
        try {
          await peer.pc.setLocalDescription(
              RTCSessionDescription('', 'rollback'));
        } catch (_) {}
      }
      await peer.pc.setRemoteDescription(remote);

      for (final Map<String, dynamic> cand in peer.pendingCandidates) {
        try {
          await peer.pc.addCandidate(RTCIceCandidate(
            cand['candidate']?.toString() ?? '',
            cand['sdpMid']?.toString(),
            (cand['sdpMLineIndex'] as num?)?.toInt(),
          ));
        } catch (_) {}
      }
      peer.pendingCandidates.clear();
      if (type == 'offer') {
        final RTCSessionDescription answer = await peer.pc.createAnswer();
        final RTCSessionDescription local = _munge(answer);
        _t('peer ${peer.id}: answer ${(local.sdp ?? '').split('\n').where((String l) => l.startsWith('m=audio') || l.startsWith('a=send') || l.startsWith('a=recv')).join(' ')}');
        await peer.pc.setLocalDescription(local);
        await _sendPc(peer, 'answer', local);
      }
    });
  }

  void _disposePeer(String id) {
    final _Peer? peer = _peers.remove(id);
    if (peer == null) return;
    peer.closed = true;
    _cancelPeerRecoveryTimers(peer);
    _localClones.remove(id)?.stop();
    final MediaStream? peerStream = _peerStreams.remove(id);
    if (peerStream != null) _safeNative(peerStream.dispose(), 'peer stream');
    _safeNative(peer.pc.close(), 'peer pc');
    _negotiation.remove(id);
    for (final String key in _trackOrigin.keys.toList(growable: false)) {
      if (key.startsWith('$id:')) _trackOrigin.remove(key);
    }
    for (final String origin in _originTracks.keys.toList(growable: false)) {
      if (_trackOrigin.values.contains(origin)) continue;
      _originTracks.remove(origin);
      _originSource.remove(origin);
      _originHop.remove(origin);
      final MediaStream? stream = _originStreams.remove(origin);
      final RTCVideoRenderer? renderer = _renderers.remove(origin);
      if (renderer != null) {
        _safeNative(renderer.dispose(), 'renderer');
        _initializedRenderers.remove(origin);
      }
      _safeNative(stream?.dispose(), 'origin stream');
    }
    _participants.remove(id);
    _changed();
  }



  Future<void> _rejoin(String oldPeerId) async {




    final VoiceSessionScope? scope = _sessionScope;
    final bool wasMuted = _muted;
    final bool wasDeafened = _deafened;
    if (scope == null) return;

    final Future<void>? pending = _rejoinTask;
    if (pending != null) return pending;
    final Future<void> task = _doRejoin(
      scope: scope,
      oldPeerId: oldPeerId,
      wasMuted: wasMuted,
      wasDeafened: wasDeafened,
    );
    _rejoinTask = task;
    try {
      await task;
    } finally {
      if (identical(_rejoinTask, task)) _rejoinTask = null;
    }
  }

  Future<void> _doRejoin({
    required VoiceSessionScope scope,
    required String oldPeerId,
    required bool wasMuted,
    required bool wasDeafened,
  }) async {
    final int token = _rejoinAbort;
    for (int attempt = 1; attempt <= 5; attempt++) {


      if (token != _rejoinAbort) return;
      try {



        _inRejoin = true;
        await leave();
        _inRejoin = false;
        if (token != _rejoinAbort) return;
        await join(
          guildId: scope.guildId,
          channelId: scope.channelId,
          username: scope.username,
          userId: scope.userId,


          prevPeerId: attempt == 1 ? oldPeerId : null,
        );
        if (token != _rejoinAbort) return;
        await setMuted(wasMuted);
        await setDeafened(wasDeafened);
        _t('rejoin: ok room=${scope.room} peerId=$peerId');
        return;
      } catch (e) {
        _inRejoin = false;
        _t('rejoin $attempt failed: $e');
        await Future<void>.delayed(Duration(seconds: attempt));
      }
    }
    if (token != _rejoinAbort) return;
    _quality = 'offline';
    _changed();
  }




  Future<String> traceStatsSnapshot() async {
    final List<String> parts = <String>[
      'micLevel=${_inputLevelAvailable ? 'stats' : 'none'}',
    ];
    final MediaStreamTrack? local = _localTrack;
    parts.add('trackEnabled=${local?.enabled}');
    for (final _Peer peer in _peers.values) {
      try {
        await peer.ready.future;
        final List<StatsReport> reports = await peer.pc.getStats();
        double inLevel = 0;
        double outLevel = 0;
        int recv = 0;
        int sent = 0;
        for (final StatsReport r in reports) {
          if (r.type == 'inbound-rtp') {
            inLevel = ((r.values['audioLevel'] as num?) ?? inLevel).toDouble();
            recv = (r.values['bytesReceived'] as num?)?.toInt() ?? recv;
          } else if (r.type == 'outbound-rtp' || r.type == 'media-source') {
            outLevel = ((r.values['audioLevel'] as num?) ?? outLevel).toDouble();
            sent = (r.values['bytesSent'] as num?)?.toInt() ??
                (r.values['totalBytesSent'] as num?)?.toInt() ??
                sent;
          }
        }
        parts.add('${peer.id}:in=${inLevel.toStringAsFixed(3)}:recv=$recv'
            ':out=${outLevel.toStringAsFixed(3)}:sent=$sent');
      } catch (e) {
        parts.add('${peer.id}:stats-error=$e');
      }
    }
    return parts.join(',');
  }

  void traceStopPeriodic() {
    _statsTimer?.cancel();
    _statsTimer = null;
    _sig?.traceStopPeriodic();
  }


  void traceFocus(String state) {
    debugPrint('[Voice] focus: $state');
    _focusLost = state == 'loss' || state == 'duck';
    _applyGate();
    _t('focus: $state lost=$_focusLost');
    _changed();
  }

  Future<void> _startFocusMeter() async {
    if (defaultTargetPlatform != TargetPlatform.android) return;
    try {
      await _focusChannel.invokeMethod<bool>('acquire');
    } on MissingPluginException catch (_) {}
    _focusSub?.cancel();
    _focusSub = _focusEvents.receiveBroadcastStream().listen((dynamic e) {
      traceFocus(e.toString());
    }, onError: (Object _) {});
  }

  void _onSettingsChanged() {
    unawaited(_startLevelMeter());
    _applyGate();
  }

  Future<void> setOutputVolume(double volume) async {
    final double v = volume.clamp(0.0, 1.0).toDouble();
    try {
      await _audioChannel.invokeMethod<bool>('setOutputVolume', v);
    } on MissingPluginException catch (_) {

    }
  }



  Future<void> reapplyAudioConstraints() async {
    if (_peerId == null) return;




    await _acquireMic(deviceId: _settings.inputDeviceId);
    await _replacePeerCaptures(deviceId: _settings.inputDeviceId);
    await _startLevelMeter();
  }

  Future<void> _startLevelMeter() async {
    await _levelSub?.cancel();
    _levelSub = null;
    _localLevelTimer?.cancel();
    _localLevelTimer = null;
    if (disableLevelMeterForTest) return;
    if (!_settings.vadEnabled && !_settings.pttEnabled) return;
    if (defaultTargetPlatform == TargetPlatform.android) {
      _levelSub = _levelChannel.receiveBroadcastStream().listen(
        (dynamic event) {
          final double level = (event as num?)?.toDouble() ?? 0;
          _onLevel(level);
        },
        onError: (Object e) {
          debugPrint('[Voice] level meter unavailable: $e');
        },
      );
      return;
    }





    _localLevelTimer =
        Timer.periodic(const Duration(milliseconds: 500), (Timer _) async {
      if (_localTrack == null) return;






      if (_peers.isEmpty) {
        if (DateTime.now().difference(_lastLevelAt) >
            const Duration(seconds: 2)) {
          _onLevel(0);
        }
        return;
      }
      if (_levelPolling) return;
      _levelPolling = true;
      try {
        _Peer? peer;
        for (final _Peer candidate in _peers.values) {
          if (!candidate.closed) {
            peer = candidate;
            break;
          }
        }
        if (peer == null) return;
        final List<StatsReport> reports = await peer.pc.getStats();
        bool found = false;
        for (final StatsReport r in reports) {
          if (r.type != 'media-source' && r.type != 'outbound-rtp') continue;
          final dynamic raw = r.values['audioLevel'];
          if (raw is num) {
            _inputLevelAvailable = true;
            found = true;
            _onLevel(raw.toDouble().clamp(0.0, 1.0).toDouble());
            break;
          }
        }


        if (!found && DateTime.now().difference(_lastLevelAt) >
            const Duration(seconds: 2)) {
          _onLevel(0);
        }
      } catch (_) {

      } finally {
        _levelPolling = false;
      }
    });
  }

  void _onLevel(double level) {
    _lastLevel = level;
    _lastLevelAt = DateTime.now();
    final bool detected = level >= _settings.sensitivity;
    if (detected) {
      _quietTicks = 0;
    } else if (level < _settings.sensitivity * 0.6) {
      _quietTicks++;
    }
    bool speaking;
    if (_settings.pttEnabled) {
      speaking = _pttActive;
    } else if (_settings.vadEnabled) {
      if (detected) _speechGate = true;
      if (_quietTicks >= 10) _speechGate = false;
      speaking = _speechGate;
    } else {
      speaking = true;
    }
    if (speaking != _localSpeaking) {
      _localSpeaking = speaking;
      _publishSpeaking(speaking);
      _changed();
    }
    _applyGate();
  }

  void _applyGate() {





    final bool pttHeld = !_settings.pttEnabled || _pttActive;
    final bool open = !_muted && !_deafened && !_focusLost && pttHeld;
    final MediaStreamTrack? track = _localTrack;
    if (track != null && track.enabled != open) track.enabled = open;
    for (final MediaStreamTrack clone in _localClones.values) {
      if (clone.enabled != open) clone.enabled = open;
    }
  }

  void _publishSpeaking(bool speaking) {
    for (final _Peer peer in _peers.values) {
      _sendCtrl(peer, <String, dynamic>{
        't': 'speaking',
        'peer': _peerId,
        'speaking': speaking,
      });
    }
  }

  Future<void> setPushToTalk(bool active) async {
    if (testMode) {
      _pttActive = active;
      _localSpeaking = active;
      _changed();
      return;
    }
    _pttActive = active;
    _onLevel(_settings.vadEnabled ? _lastLevel : 1.0);
    _changed();
  }

  double _lastLevel = 0;
  DateTime _lastLevelAt = DateTime.fromMillisecondsSinceEpoch(0);

  Future<void> setMuted(bool muted) async {
    _muted = muted;
    DiscordVoiceBridge.instance
        .setCallState(muted: _muted, deafened: _deafened);
    _applyGate();


    if (muted && _localSpeaking) {
      _localSpeaking = false;
      _publishSpeaking(false);
    }
    _broadcastState();
    _changed();
  }

  Future<void> setDeafened(bool deafened) async {
    _deafened = deafened;
    DiscordVoiceBridge.instance
        .setCallState(muted: _muted, deafened: _deafened);
    for (final MapEntry<String, RTCVideoRenderer> e in _renderers.entries) {
      e.value.srcObject = deafened ? null : _originStreams[e.key];
    }


    for (final MediaStreamTrack track in _originTracks.values) {
      try {
        await Helper.setVolume(deafened ? 0 : 1, track);
      } catch (_) {}
    }

    if (deafened && _localSpeaking) {
      _localSpeaking = false;
      _publishSpeaking(false);
    }
    _applyGate();
    _broadcastState();
    _changed();
  }

  void _broadcastState() {
    for (final _Peer peer in _peers.values) {
      _sendCtrl(peer, <String, dynamic>{
        't': 'state',
        'peer': _peerId,
        'muted': _muted,
        'deafened': _deafened,
        'speaking': _localSpeaking,
      });
    }
  }



  void _startStats() {
    _statsTimer?.cancel();
    final int epoch = _epoch;
    int tick = 0;
    _statsTimer = Timer.periodic(const Duration(seconds: 2), (_) async {
      if (epoch != _epoch || _disposed || _statsTimer == null || _sig == null) return;
      _t('stats tick begin');
      double rtt = 0;
      int rttN = 0;
      for (final _Peer peer in _peers.values.toList(growable: false)) {
        if (peer.closed || epoch != _epoch || _disposed || _sig == null) break;
        try {

          await peer.ready.future;
          if (epoch != _epoch || _disposed || _sig == null || peer.closed || _peers[peer.id] != peer) break;
          final List<StatsReport> reports = await peer.pc.getStats();
          if (epoch != _epoch || _disposed || _sig == null || peer.closed || _peers[peer.id] != peer) break;
          for (final StatsReport r in reports) {
            if (r.type == 'inbound-rtp') {
              final double level =
                  ((r.values['audioLevel'] as num?) ?? 0).toDouble();
              if (level > 0.02) {
                final String trackId = (r.values['trackIdentifier'] ??
                        r.values['id'] ??
                        '')
                    .toString();
                final String? origin = VoiceProtocol.originForInboundTrack(
                    trackId, _trackIdOrigin);
                if (origin != null && origin != _peerId) {
                  _remoteSpeakingUntil[origin] = DateTime.now()
                      .add(VoiceProtocol.speakingHangover);
                }
              }
            } else if (r.type == 'candidate-pair' &&
                r.values['state'] == 'succeeded') {
              final double ms =
                  ((r.values['currentRoundTripTime'] as num?) ?? 0).toDouble() *
                      1000;
              if (ms > 0) {
                rtt += ms;
                rttN++;
              }
            }
          }
        } catch (_) {}
      }


      if (epoch != _epoch || _disposed || _statsTimer == null || _sig == null) return;

      final DateTime now = DateTime.now();
      for (final String origin in _originTracks.keys.toList(growable: false)) {
        final DateTime? until = _remoteSpeakingUntil[origin];
        final bool active = until != null && until.isAfter(now);
        final VoiceParticipant? p = _participants[origin];
        if (p != null && p.speaking != active) {
          _participants[origin] = p.copyWith(speaking: active);
        }
        if (!active) _remoteSpeakingUntil.remove(origin);
      }


      final bool degraded = _peers.values.any((_Peer p) =>
          !p.closed &&
          (p.pc.iceConnectionState ==
                  RTCIceConnectionState.RTCIceConnectionStateDisconnected ||
              p.pc.iceConnectionState ==
                  RTCIceConnectionState.RTCIceConnectionStateFailed));
      _quality = degraded
          ? 'reconnecting'
          : (rttN > 0
              ? 'connected · ${(rtt / rttN).round()}ms'
              : (_peers.isEmpty ? 'waiting' : 'connected'));
      if (++tick % 3 == 0 && epoch == _epoch && _sig != null) {
        unawaited(_sig!.reportMetrics(<String, dynamic>{
          'rttMs': rttN > 0 ? rtt / rttN : 0,
          'loss': 0,
          'jitterMs': 0,
          'upKbps': 0,
          'downKbps': 0,
          'children': _tree.children[_peerId]?.length ?? 0,
          'fwdStreams': _originTracks.length,
          'rejoins': 0,
          'isMobile': _isMobilePlatform,
        }));
      }
      _t('stats tick end');
      _changed();
    });
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    _t('lifecycle: $state');
    final VoiceSignalingClient? sig = _sig;
    if (sig == null) return;
    sig.inboxInterval = state == AppLifecycleState.resumed
        ? const Duration(seconds: 2)
        : const Duration(seconds: 5);
    _t('lifecycle: poll interval=${sig.inboxInterval.inSeconds}s');
    if (state == AppLifecycleState.resumed) {


      unawaited(sig.pollOnce().catchError((Object _) {}));


      for (final _Peer peer in _peers.values.toList(growable: false)) {
        if (peer.closed) continue;
        final RTCIceConnectionState? ice = peer.pc.iceConnectionState;
        if (ice == RTCIceConnectionState.RTCIceConnectionStateFailed ||
            ice == RTCIceConnectionState.RTCIceConnectionStateDisconnected) {
          unawaited(_recoverPeer(peer));
        }
      }
      if (_settings.discordBridgeEnabled) unawaited(_connectBridge());
    }
    if (state == AppLifecycleState.paused || state == AppLifecycleState.detached) {
      _pttActive = false;
      _applyGate();

      unawaited(DiscordVoiceBridge.instance.disconnect());
    }
  }






  Future<void> reconnectForNetworkChange() async {
    if (_peerId == null || testMode) return;
    _t('network change: re-establishing voice session');
    await _rejoin(_peerId!);
  }



  VoiceResourceSnapshot traceResources() => VoiceResourceSnapshot(
        peers: _peers.values.where((_Peer p) => !p.closed).length,
        renderers: _renderers.length,
        originStreams: _originStreams.length,
        localTrackCopies: _localClones.length,
        peerStreams: _peerStreams.length,
        micLive: _localTrack != null || _localStream != null,
        statsTimer: _statsTimer != null,
        levelTimer: _localLevelTimer != null,
        levelSubscription: _levelSub != null,
        focusSubscription: _focusSub != null,
        signaling: _sig != null,
        lifecycleObserver: _observingLifecycle,
      );



  Future<void> leave() async {
    leaveCalls++;
    if (!_inRejoin) _rejoinAbort++;



    _epoch++;
    final int epoch = _epoch;

    _cancelAllRecoveryTimers();
    _statsTimer?.cancel();
    _statsTimer = null;

    DiscordVoiceBridge.instance.onOpusFrame = null;
    await DiscordVoiceBridge.instance.disconnect();
    if (epoch != _epoch) return;
    if (testMode) {
      _peerId = null;
      _participants.clear();
      _localSpeaking = false;
      _pttActive = false;
      _muted = false;
      _deafened = false;
      _quality = 'idle';
      _changed();
      return;
    }
    final VoiceSignalingClient? sig = _sig;
    _sig = null;



    try {
      await sig?.leave();
    } catch (e) {
      _t('leave: signaling leave failed ($e); cleaning up locally');
    }
    if (epoch != _epoch) return;
    _statsTimer?.cancel();
    _statsTimer = null;
    _localLevelTimer?.cancel();
    _localLevelTimer = null;
    _levelPolling = false;
    _inputLevelAvailable = false;
    await _levelSub?.cancel();
    _levelSub = null;
    await _focusSub?.cancel();
    _focusSub = null;
    _focusLost = false;
    if (defaultTargetPlatform == TargetPlatform.android) {
      try {
        await _focusChannel.invokeMethod<bool>('release');
      } on MissingPluginException catch (_) {}
    }
    if (defaultTargetPlatform == TargetPlatform.android) {
      try {
        await _voiceChannel.invokeMethod<bool>('stopVoice');
      } on MissingPluginException catch (_) {}
    }

    for (final String id in _peers.keys.toList(growable: false)) {
      _disposePeer(id);
    }
    _cancelAllRecoveryTimers();
    _trackOrigin.clear();
    _trackIdOrigin.clear();
    _remoteSpeakingUntil.clear();
    _iceRestartBudget.clear();
    for (final RTCVideoRenderer r in _renderers.values) {
      _safeNative(r.dispose(), 'renderer');
    }
    _renderers.clear();
    _initializedRenderers.clear();
    for (final MediaStream s in _originStreams.values) {
      _safeNative(s.dispose(), 'origin stream');
    }
    _originStreams.clear();
    _originTracks.clear();
    _originSource.clear();
    _originHop.clear();
    for (final MediaStreamTrack clone in _localClones.values) {
      clone.stop();
    }
    _localClones.clear();
    for (final MediaStream stream in _peerStreams.values) {
      _safeNative(stream.dispose(), 'peer stream');
    }
    _peerStreams.clear();
    try { await _localStream?.dispose(); } catch (_) {  }
    _localStream = null;
    _localTrack = null;
    _resolvedInputId = null;
    if (_observingLifecycle) {
      WidgetsBinding.instance.removeObserver(this);
      _settings.removeListener(_onSettingsChanged);
      _observingLifecycle = false;
    }
    if (epoch != _epoch) return;


    _rejoinTask = null;
    _peerSetupLock = Future<void>.value();
    _peerId = null;
    _room = null;
    _sessionScope = null;
    _guildId = null;
    _channelId = null;
    _muted = false;
    _deafened = false;
    _pttActive = false;
    _localSpeaking = false;
    _speechGate = true;
    _quietTicks = 0;
    _quality = 'idle';
    _participants.clear();
    _changed();
  }


  Future<void> disposeService() async {
    if (_disposed) return;
    _disposed = true;
    _epoch++;
    _cancelAllRecoveryTimers();
    _statsTimer?.cancel();
    _statsTimer = null;
    _localLevelTimer?.cancel();
    _localLevelTimer = null;
    await _levelSub?.cancel();
    _levelSub = null;
    await _focusSub?.cancel();
    _focusSub = null;
    await leave();
  }
}
