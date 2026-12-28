import 'dart:async';
import 'dart:convert';

import 'voice_protocol.dart';

enum VoiceLinkStatus { idle, connecting, live, reconnecting, offline }


abstract class VoiceApi {
  Future<dynamic> get(String path);
  Future<dynamic> post(String path, {dynamic body});


  Stream<String> openEvents(String path);
}


class VoiceJoinResult {
  const VoiceJoinResult({
    required this.peerId,
    required this.peers,
    required this.tree,
  });

  final String peerId;
  final List<VoiceParticipant> peers;
  final VoiceTree tree;
}



class VoiceSignalingClient {
  VoiceSignalingClient({
    required this.api,
    required this.room,
    this.inboxInterval = const Duration(seconds: 2),
    this.sseRetryBase = const Duration(milliseconds: 800),
    this.onRoster,
    this.onSignal,
    this.onStatus,
    this.onSessionLost,
    this.onDebug,
  });

  final VoiceApi api;
  final String room;

  final void Function(List<VoiceParticipant> peers, VoiceTree tree)? onRoster;
  final void Function(VoiceSignal signal)? onSignal;
  final void Function(VoiceLinkStatus status)? onStatus;
  final void Function(String previousPeerId)? onSessionLost;
  final void Function(String message)? onDebug;


  void Function(String)? trace;
  void _t(String message) => trace?.call(message);

  Duration inboxInterval;
  Duration sseRetryBase;

  String? _peerId;
  int _since = 0;
  // Ids actually delivered. SSE and inbox polling race each other, so a
  // high-water mark alone drops lower ids that arrive second; dedupe by set
  // and poll with a lookback window instead of the max id seen.
  final Set<int> _seenSignalIds = <int>{};
  Timer? _inboxTimer;
  Timer? _sseRetryTimer;
  StreamSubscription<String>? _sseSub;
  bool _stopped = true;
  bool _inboxInFlight = false;
  int _retry = 0;
  VoiceLinkStatus _status = VoiceLinkStatus.idle;
  List<VoiceParticipant> _lastPeers = const <VoiceParticipant>[];
  VoiceTree _lastTree = const VoiceTree();

  String? get peerId => _peerId;
  VoiceLinkStatus get status => _status;
  List<VoiceParticipant> get peers => _lastPeers;
  VoiceTree get tree => _lastTree;

  void _setStatus(VoiceLinkStatus s) {
    if (_status == s) return;
    _status = s;
    onStatus?.call(s);
  }

  Future<VoiceJoinResult> join({
    required String username,
    String? prevPeerId,
    bool isMobile = false,
    String? deviceId,
    String? guildId,
    String? channelId,
  }) async {
    _stopped = false;
    _setStatus(VoiceLinkStatus.connecting);
    final dynamic res = await api.post(
      '/api/beta/voice/$room/join',
      body: <String, dynamic>{
        'username': username,
        if (prevPeerId != null) 'prevPeerId': prevPeerId,
        'isMobile': isMobile,
        if (deviceId != null) 'deviceId': deviceId,
        if (guildId != null && guildId.isNotEmpty) 'guildId': guildId,
        if (channelId != null && channelId.isNotEmpty) 'channelId': channelId,
      },
    );
    if (res is! Map || res['peerId'] == null) {
      _setStatus(VoiceLinkStatus.offline);
      throw StateError('Voice join rejected: ${res?['error'] ?? 'no peerId'}');
    }
    _peerId = res['peerId'].toString();
    _since = 0;
    _retry = 0;
    _sseRetryTimer?.cancel();
    _sseRetryTimer = null;
    _seenSignalIds.clear();
    _applyRoster(res['peers'], res['tree']);
    _setStatus(VoiceLinkStatus.live);
    _startSse();
    _startInbox();
    return VoiceJoinResult(
      peerId: _peerId!,
      peers: _lastPeers,
      tree: _lastTree,
    );
  }

  void _startInbox() {
    _inboxTimer?.cancel();
    _inboxTimer = Timer.periodic(inboxInterval, (_) => pollOnce());
  }

  void _startSse() {
    _sseRetryTimer?.cancel();
    _sseRetryTimer = null;
    unawaited(_sseSub?.cancel());
    _sseSub = null;
    final String id = _peerId ?? '';
    if (id.isEmpty || _stopped) return;
    late StreamSubscription<String> sub;
    sub = api
        .openEvents('/api/beta/voice/$room/events?peerId=${Uri.encodeComponent(id)}')
        .listen(
      (String data) {
        _retry = 0;
        _handleFrame(data);
      },
      onError: (Object e) {
        onDebug?.call('SSE error: $e');
        if (e is VoiceSessionGone) {
          _handleSessionLost();
          return;
        }
        if (identical(_sseSub, sub)) _sseSub = null;
        if (_stopped) return;
        _scheduleSseRetry();
      },
      onDone: () {
        if (identical(_sseSub, sub)) _sseSub = null;
        if (_stopped) return;
        _scheduleSseRetry();
      },
      cancelOnError: true,
    );
    _sseSub = sub;
  }

  void _scheduleSseRetry() {
    if (_stopped || _peerId == null) return;
    if (_sseRetryTimer?.isActive ?? false) return;
    _retry++;
    final int ms = (sseRetryBase.inMilliseconds * (1 << (_retry > 5 ? 5 : _retry)))
        .clamp(0, 15000)
        .toInt();
    _setStatus(VoiceLinkStatus.reconnecting);
    _sseRetryTimer = Timer(Duration(milliseconds: ms), () {
      _sseRetryTimer = null;
      if (!_stopped) _startSse();
    });
  }

  void _handleFrame(String data) {
    if (_stopped || data.isEmpty || data.startsWith(':')) return;
    dynamic decoded;
    try {
      decoded = jsonDecode(data);
    } catch (_) {
      return;
    }
    if (decoded is! Map) return;
    final String type = decoded['type']?.toString() ?? '';
    if (type == 'snapshot' || type == 'roster') {
      _applyRoster(decoded['peers'], decoded['tree']);
    } else if (type == 'signal') {
      _deliverSignal(decoded['signal']);
    }
  }

  Future<void> pollOnce() async {
    final String? id = _peerId;
    if (_stopped || id == null || _inboxInFlight) return;
    _t('inbox poll begin');
    _inboxInFlight = true;
    try {
      final dynamic res = await api.get(
        '/api/beta/voice/$room/inbox?peerId=${Uri.encodeComponent(id)}&since=${_pollSince()}',
      );


      if (_stopped || _peerId != id) return;
      if (res is! Map) return;
      _t('inbox peers=${(res['peers'] as List?)?.length} signals=${(res['signals'] as List?)?.length}');
      _applyRoster(res['peers'], res['tree']);
      for (final VoiceSignal s in VoiceProtocol.parseSignals(res['signals'])) {
        _deliverSignal(s);
      }
    } on VoiceSessionGone {
      _handleSessionLost();
    } catch (e) {
      onDebug?.call('inbox: $e');
    } finally {
      _inboxInFlight = false;
      _t('inbox poll end');
    }
  }

  void _applyRoster(dynamic peers, dynamic tree) {
    if (_stopped) return;
    final List<VoiceParticipant> parsed =
        VoiceProtocol.parsePeers(peers, selfId: _peerId);
    final VoiceTree parsedTree = VoiceProtocol.parseTree(tree);
    _lastPeers = parsed;
    _lastTree = parsedTree;
    onRoster?.call(parsed, parsedTree);
  }

  int _pollSince() => _since > 100 ? _since - 100 : 0;

  void _deliverSignal(dynamic raw) {
    final List<VoiceSignal> signals = raw is VoiceSignal
        ? <VoiceSignal>[raw]
        : (raw is List
            ? VoiceProtocol.parseSignals(raw)
            : VoiceProtocol.parseSignals(<dynamic>[raw]));
    for (final VoiceSignal s in signals) {
      onDebug?.call('signal intake #${s.id} ${s.type} since=$_since '
          'to=${s.to} self=$_peerId');
      if (s.id > 0 && _seenSignalIds.contains(s.id)) continue;
      if (s.id > 0) {
        _seenSignalIds.add(s.id);
        while (_seenSignalIds.length > 1000) {
          _seenSignalIds.remove(_seenSignalIds.first);
        }
        if (s.id > _since) _since = s.id;
      }
      onDebug?.call('signal #${s.id} ${s.type} from=${s.from} '
          'to=${s.to} self=$_peerId since=$_since');
      if (_peerId != null && s.from == _peerId) continue;
      if (!s.addressedTo(_peerId ?? '')) continue;
      onSignal?.call(s);
    }
  }

  Future<void> send({
    required String type,
    required String to,
    required Map<String, dynamic> payload,
  }) async {
    final String? id = _peerId;
    if (_stopped || id == null) return;
    try {
      await api.post(
        '/api/beta/voice/$room/signal',
        body: <String, dynamic>{
          'peerId': id,
          'to': to,
          'type': type,
          'payload': payload,
        },
      );
    } on VoiceSessionGone {
      _handleSessionLost();
    } catch (e) {
      onDebug?.call('signal $type: $e');
    }
  }

  Future<void> reportMetrics(Map<String, dynamic> stats) async {
    final String? id = _peerId;
    if (_stopped || id == null) return;
    try {
      await api.post(
        '/api/beta/voice/$room/metrics',
        body: <String, dynamic>{'peerId': id, 'stats': stats},
      );
    } catch (_) {}
  }

  Future<void> requestParent({required String peerId, String? parent}) async {
    final String? id = _peerId;
    if (_stopped || id == null) return;
    try {
      await api.post(
        '/api/beta/voice/$room/parent',
        body: <String, dynamic>{
          'peerId': id,
          'requestedParent': parent,
        },
      );
    } catch (_) {}
  }

  void _handleSessionLost() {
    final String? old = _peerId;
    _peerId = null;
    _sseRetryTimer?.cancel();
    _sseRetryTimer = null;
    _sseSub?.cancel();
    _sseSub = null;
    _inboxTimer?.cancel();
    _inboxTimer = null;
    _setStatus(VoiceLinkStatus.reconnecting);
    if (old != null) onSessionLost?.call(old);
  }


  void traceStopPeriodic() {
    _inboxTimer?.cancel();
    _inboxTimer = null;
    _sseRetryTimer?.cancel();
    _sseRetryTimer = null;
    _sseSub?.cancel();
    _sseSub = null;
  }

  Future<void> leave() async {
    _stopped = true;
    _inboxTimer?.cancel();
    _inboxTimer = null;
    _sseRetryTimer?.cancel();
    _sseRetryTimer = null;
    final StreamSubscription<String>? stream = _sseSub;
    _sseSub = null;




    if (stream != null) unawaited(stream.cancel());
    final String? id = _peerId;
    _peerId = null;
    _setStatus(VoiceLinkStatus.idle);
    if (id == null) return;
    try {
      await api.post(
        '/api/beta/voice/$room/leave',
        body: <String, dynamic>{'peerId': id},
      );
    } catch (_) {}
  }
}



class VoiceSessionGone implements Exception {
  const VoiceSessionGone([this.message = 'Not in room. Re-join.']);
  final String message;
  @override
  String toString() => 'VoiceSessionGone: $message';
}
