import 'dart:async';
import 'dart:convert';
import 'dart:io' show Platform;
import 'dart:typed_data';

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:opus_dart/opus_dart.dart';
import 'package:opus_flutter/opus_flutter.dart' as opus_flutter;
import 'package:web_socket_channel/io.dart';

import '../../core/api/api_client.dart';
import '../../core/storage/local_storage.dart';
import '../constants/app_version.dart';






class DiscordVoiceBridge {
  DiscordVoiceBridge._();
  static final DiscordVoiceBridge instance = DiscordVoiceBridge._();

  static const MethodChannel _pcmOut =
      MethodChannel('com.moonstomper.chat/pcm_out');
  static const EventChannel _pcmIn =
      EventChannel('com.moonstomper.chat/pcm_in');
  static const MethodChannel _pcmRead =
      MethodChannel('com.moonstomper.chat/pcm_out');

  static const int sampleRate = 48000;
  static const int channels = 1;
  static const int frameSamples = 960;
  static const int frameBytes = frameSamples * 2;

  IOWebSocketChannel? _channel;
  StreamSubscription<dynamic>? _bridgeSub;
  StreamSubscription<Uint8List>? _micSub;
  Timer? _pcmTimer;
  SimpleOpusEncoder? _encoder;
  SimpleOpusDecoder? _decoder;
  bool _connected = false;
  bool _connecting = false;
  bool _muted = false;
  bool _deafened = false;
  bool _isAnchor = true;
  StreamSubscription<dynamic>? _captureStartSub;



  bool _uplinkEnabled = true;
  bool _wantConnected = false;
  String? _guildId;
  String? _userId;
  Timer? _retryTimer;
  bool _retryPending = false;
  int _retries = 0;
  static Future<void>? _opusInit;
  final ValueNotifier<bool> state = ValueNotifier<bool>(false);

  bool get isConnected => _connected;
  bool get isAnchor => _isAnchor;



  void Function(Uint8List frame)? onOpusFrame;



  void setCallState({required bool muted, required bool deafened}) {
    _muted = muted;
    _deafened = deafened;
  }



  Future<void> _ensureCodecs() async {
    debugPrint('[Bridge] loading opus');
    _opusInit ??= () async {
      final dynamic lib = await opus_flutter.load();
      initOpus(lib as dynamic);
    }();
    await _opusInit!;
    debugPrint('[Bridge] opus ready');
    _encoder ??= SimpleOpusEncoder(
      sampleRate: sampleRate,
      channels: channels,
      application: Application.voip,
    );
    _decoder ??= SimpleOpusDecoder(sampleRate: sampleRate, channels: channels);
  }

  Future<void> connect({required String guildId, required String userId}) async {
    if (_connected || _connecting) return;
    _connecting = true;
    _wantConnected = true;
    _guildId = guildId;
    _userId = userId;
    _retryTimer?.cancel();
    _retryTimer = null;

    try {
      await _ensureCodecs();
    } catch (_) {
      _connecting = false;
      if (_wantConnected) unawaited(_scheduleRetry());
      return;
    }


    if (!_wantConnected) {
      _connecting = false;
      return;
    }



    final String? token = ApiClient.instance.authToken ??
        LocalStorage.instance.getSecureToken('auth_token');
    final Map<String, String> headers = <String, String>{
      'User-Agent': 'MoonStomper/${AppVersion.version}',
      if (token != null && token.isNotEmpty) 'Cookie': 'jwt_token=$token; token=$token',
    };
    final Uri uri = Uri.parse(
      '${ApiClient.instance.baseUrl.replaceFirst(RegExp(r'^https'), 'wss').replaceFirst(RegExp(r'^http'), 'ws')}'
      '/beta/voice/bridge?guildId=${Uri.encodeComponent(guildId)}'
      '&userId=${Uri.encodeComponent(userId)}',
    );



    IOWebSocketChannel? opening;
    try {
      opening = IOWebSocketChannel.connect(
        uri,
        headers: <String, String>{
          ...headers,
          if (token != null && token.isNotEmpty)
            'Authorization': 'Bearer $token',
        },
      );
      await opening.ready.timeout(const Duration(seconds: 10));
      debugPrint('[Bridge] channel ready');
    } catch (_) {
      _connecting = false;
      try {
        await opening?.sink.close();
      } catch (_) {}
      if (_wantConnected) unawaited(_scheduleRetry());
      return;
    }

    final IOWebSocketChannel channel = opening;
    if (!_wantConnected) {
      _connecting = false;
      try {
        await channel.sink.close();
      } catch (_) {}
      return;
    }
    _channel = channel;

    _bridgeSub = channel.stream.listen(
      (dynamic message) async {
        if (message is Uint8List) {
          _playOpus(message);
          if (_isAnchor) onOpusFrame?.call(message);
        } else if (message is List<int>) {
          final Uint8List frame = Uint8List.fromList(message);
          _playOpus(frame);
          if (_isAnchor) onOpusFrame?.call(frame);
        } else if (message is String) {
          try {
            final dynamic m = jsonDecode(message);
            if (m is Map && m['t'] == 'role') {

              _isAnchor = m['anchor'] != false;
            } else if (m is Map && m['t'] == 'bye') {
              debugPrint('[Bridge] bye: ${m['reason'] ?? 'unknown'}; retrying');
              if (_wantConnected) unawaited(_scheduleRetry());
            }
          } catch (_) {}
        }
      },
      onError: (_) {
        if (identical(_channel, channel)) unawaited(_scheduleRetry());
      },
      onDone: () {
        if (identical(_channel, channel)) unawaited(_scheduleRetry());
      },
    );
    debugPrint('[Bridge] listener attached');

    try {
      channel.sink.add(jsonEncode(<String, dynamic>{
        't': 'hello',
        'canAnchor': true,
      }));
    } catch (_) {}

    if (_uplinkEnabled) _startNativeCapture();

    debugPrint('[Bridge] connected');
    _connecting = false;
    _connected = true;
    _retries = 0;
    state.value = true;
  }

  void _sendPcm(Uint8List pcm) {
    if (!_connected || _channel == null || _muted || _deafened || !_isAnchor) {
      return;
    }
    int offset = 0;
    while (offset + frameBytes <= pcm.length) {
      final Uint8List frame = Uint8List.sublistView(pcm, offset, offset + frameBytes);
      offset += frameBytes;
      try {
        final Uint8List opus = _encoder!.encode(
          input: Int16List.view(frame.buffer, frame.offsetInBytes, frameSamples),
        );
        _channel!.sink.add(opus);
      } catch (_) {}
    }
  }

  void _playOpus(Uint8List opus) {
    if (!_connected || _deafened) return;
    _decodeAndPlay(opus);
  }



  Future<void> playRelayedOpus(Uint8List opus) async {
    if (_deafened) return;
    try {
      await _ensureCodecs();
      _decodeAndPlay(opus);
    } catch (e) {
      debugPrint('[Bridge] relay decode failed: $e');
    }
  }

  void _decodeAndPlay(Uint8List opus) {
    if (_deafened) return;
    try {
      final Int16List pcm = _decoder!.decode(input: opus);


      _pcmOut.invokeMethod<void>(
        'play',
        Uint8List.view(pcm.buffer, pcm.offsetInBytes, pcm.lengthInBytes),
      );
    } catch (_) {}
  }



  Future<void> setUplinkEnabled(bool enabled) async {
    if (_uplinkEnabled == enabled) return;
    _uplinkEnabled = enabled;
    if (!enabled) {
      await _stopNativeCapture();
      debugPrint('[Bridge] uplink suspended (P2P capture active)');
    } else if (_connected || _connecting) {
      _startNativeCapture();
      debugPrint('[Bridge] uplink resumed');
    }
  }

  void _startNativeCapture() {
    if (Platform.isWindows) {

      _captureStartSub ??= _pcmIn
          .receiveBroadcastStream()
          .listen((dynamic _) {}, onError: (dynamic _) {});


      _pcmTimer ??= Timer.periodic(const Duration(milliseconds: 20), (_) async {
        try {
          final dynamic chunk = await _pcmRead.invokeMethod<List<dynamic>>('read');
          if (chunk is List && chunk.isNotEmpty) {
            _sendPcm(Uint8List.fromList(chunk.cast<int>()));
          }
        } catch (_) {}
      });
    } else {
      _micSub ??= _pcmIn
          .receiveBroadcastStream()
          .map((dynamic e) => e is Uint8List ? e : Uint8List.fromList(e as List<int>))
          .listen(_sendPcm, onError: (_) {});
    }
  }

  Future<void> _stopNativeCapture() async {
    await _micSub?.cancel();
    _micSub = null;
    await _captureStartSub?.cancel();
    _captureStartSub = null;
    _pcmTimer?.cancel();
    _pcmTimer = null;
  }




  Future<void> _dropConnection({bool sendBye = false}) async {
    _connecting = false;
    _connected = false;
    _isAnchor = true;
    state.value = false;
    await _stopNativeCapture();
    final StreamSubscription<dynamic>? sub = _bridgeSub;
    _bridgeSub = null;
    await sub?.cancel();
    try {
      if (sendBye) _channel?.sink.add(jsonEncode(<String, dynamic>{'t': 'bye'}));
      await _channel?.sink.close();
    } catch (_) {}
    _channel = null;
  }

  Future<void> _scheduleRetry() async {
    if (!_wantConnected || _retryTimer != null || _retryPending) return;
    _retryPending = true;
    try {
      await _dropConnection();
    } finally {
      _retryPending = false;
    }
    if (!_wantConnected) return;
    _retries += 1;
    final int exponent = _retries > 6 ? 5 : _retries - 1;
    final Duration delay = Duration(seconds: 1 << (exponent < 0 ? 0 : exponent));
    _retryTimer = Timer(delay, () {
      _retryTimer = null;
      final String? g = _guildId;
      final String? u = _userId;
      if (_wantConnected && g != null && u != null) {
        unawaited(connect(guildId: g, userId: u));
      }
    });
  }

  Future<void> disconnect() async {
    _wantConnected = false;
    _retryTimer?.cancel();
    _retryTimer = null;
    _retries = 0;
    await _dropConnection(sendBye: true);
  }
}
