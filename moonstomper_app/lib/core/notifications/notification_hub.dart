import 'dart:async';
import 'dart:convert';
import 'dart:io' show Platform;

import 'package:flutter/foundation.dart' show ValueNotifier, debugPrint, kIsWeb;
import 'package:flutter/widgets.dart' show AppLifecycleState, WidgetsBinding, WidgetsBindingObserver;
import 'package:http/http.dart' as http;

import '../api/api_client.dart';
import '../api/api_endpoints.dart';
import 'notification_display_service.dart';
import 'notification_settings_cache.dart';
import 'push_payload.dart';

/// App-level live notification connection (`GET /api/notifications/stream`).
///
/// Previously the SSE stream lived only inside the Notifications screen, so
/// no OS notification could appear anywhere else in the app (and never on
/// desktop). The hub keeps one stream alive for the whole session:
///
/// - `notif` events are displayed as OS notifications (subject to the
///   settings-cache gate, server `delivery.alert`, and id dedupe against
///   FCM foreground arrivals) and broadcast for the inbox screen to refetch.
/// - `state` events update [unreadCount].
/// - Android paused/backgrounded: SSE display is suppressed because FCM
///   covers that state (avoids double alerts); on resume the unread count
///   is re-fetched. Desktop (Windows) always displays — the toast is the
///   only push channel there.
class NotificationHub with WidgetsBindingObserver {
  NotificationHub._internal();
  static final NotificationHub instance = NotificationHub._internal();

  final ValueNotifier<int> unreadCount = ValueNotifier<int>(0);
  final StreamController<Map<String, dynamic>> _events =
      StreamController<Map<String, dynamic>>.broadcast();

  /// Broadcast of decoded notification rows (SSE `notif`/`quiet_notif`).
  Stream<Map<String, dynamic>> get events => _events.stream;

  http.Client? _client;
  StreamSubscription<String>? _subscription;
  Timer? _reconnectTimer;
  bool _running = false;
  bool _observerAttached = false;
  int _backoffSeconds = 2;

  bool get isRunning => _running;

  Future<void> start() async {
    if (_running) return;
    _running = true;
    _backoffSeconds = 2;
    if (!_observerAttached) {
      WidgetsBinding.instance.addObserver(this);
      _observerAttached = true;
    }
    unawaited(NotificationSettingsCache.instance.refreshFromServer());
    unawaited(_fetchUnread());
    _connect();
  }

  Future<void> stop() async {
    _running = false;
    _reconnectTimer?.cancel();
    _reconnectTimer = null;
    await _subscription?.cancel();
    _subscription = null;
    _client?.close();
    _client = null;
    unreadCount.value = 0;
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) {
      unawaited(_fetchUnread());
      final String? token = ApiClient.instance.authToken;
      if (token != null && token.isNotEmpty) {
        if (!_running) {
          unawaited(start());
        } else if (_subscription == null && _reconnectTimer != null) {
          _reconnectTimer?.cancel();
          _reconnectTimer = null;
          _backoffSeconds = 2;
          _connect();
        }
      }
    }
  }

  Future<void> _fetchUnread() async {
    try {
      final dynamic res =
          await ApiClient.instance.get(ApiEndpoints.notificationsUnread, useCache: false);
      if (res is Map<String, dynamic>) {
        final dynamic unread = res['unread'] ?? res['unreadCount'];
        final dynamic total = unread is Map ? unread['total'] : unread;
        final int? count = int.tryParse(total?.toString() ?? '');
        if (count != null) unreadCount.value = count;
      }
    } catch (_) {}
  }

  void _connect() {
    if (!_running) return;
    final String? token = ApiClient.instance.authToken;
    if (token == null || token.isEmpty) {
      // No session: nothing to connect to. Login hooks call start() again.
      // (Also avoids a permanently pending reconnect timer.)
      _running = false;
      return;
    }

    _subscription?.cancel();
    _subscription = null;
    _client?.close();
    final Uri uri = Uri.parse('${ApiClient.instance.baseUrl}${ApiEndpoints.notificationsStream}');
    final http.Client client = http.Client();
    _client = client;
    final http.Request request = http.Request('GET', uri)
      ..headers.addAll(<String, String>{
        'Accept': 'text/event-stream',
        'Cache-Control': 'no-cache',
        'Authorization': 'Bearer $token',
        'Cookie': 'jwt_token=$token',
      });

    client
        .send(request)
        .timeout(const Duration(seconds: 20))
        .then((http.StreamedResponse response) {
      if (!_running || !identical(_client, client)) {
        client.close();
        return;
      }
      if (response.statusCode == 401 || response.statusCode == 403) {
        // Rejected by the server (e.g. expired session): retrying with the
        // same token cannot succeed. Stop; login or app resume restarts.
        client.close();
        _client = null;
        _running = false;
        return;
      }
      if (response.statusCode != 200) {
        // Temporary rejection (502/503/429): reconnect with backoff.
        client.close();
        _client = null;
        _scheduleReconnect();
        return;
      }
      _backoffSeconds = 2;
      _reconnectTimer?.cancel();
      _reconnectTimer = null;
      _subscription = response.stream
          .transform(const Utf8Decoder(allowMalformed: true))
          .transform(const LineSplitter())
          .listen(
        (String line) {
          if (!line.startsWith('data: ') || !_running) return;
          final String payload = line.substring(6).trim();
          if (payload.isEmpty || payload == ': ping') return;
          try {
            final dynamic decoded = jsonDecode(payload);
            if (decoded is! Map<String, dynamic>) return;
            _handleEvent(decoded);
          } catch (_) {}
        },
        onError: (_) {
          if (identical(_client, client)) {
            client.close();
            _client = null;
          }
          _scheduleReconnect();
        },
        onDone: () {
          if (identical(_client, client)) {
            client.close();
            _client = null;
          }
          _scheduleReconnect();
        },
        cancelOnError: true,
      );
    }).catchError((dynamic _) {
      client.close();
      if (identical(_client, client)) _client = null;
      _scheduleReconnect();
    });
  }

  void _scheduleReconnect() {
    if (!_running || (_reconnectTimer?.isActive ?? false)) return;
    final int delay = _backoffSeconds;
    _reconnectTimer?.cancel();
    _backoffSeconds = (_backoffSeconds * 2).clamp(2, 30);
    _reconnectTimer = Timer(Duration(seconds: delay), () {
      _reconnectTimer = null;
      if (_running) _connect();
    });
  }

  void _handleEvent(Map<String, dynamic> decoded) {
    final String type = decoded['type']?.toString() ?? '';
    if (type == 'state') {
      final dynamic unread = decoded['unread'];
      if (unread is num) unreadCount.value = unread.toInt();
      return;
    }
    if (type == 'ready') {
      unawaited(_fetchUnread());
      return;
    }
    if (type == 'notif' || type == 'quiet_notif') {
      final dynamic row = decoded['notification'];
      if (row is! Map<String, dynamic>) return;
      if (!_events.isClosed) _events.add(row);
      unawaited(_fetchUnread());
      if (type == 'notif') {
        unawaited(_maybeDisplay(row));
      }
    }
  }

  Future<void> _maybeDisplay(Map<String, dynamic> row) async {
    // Android backgrounded: FCM owns the tray; showing here too doubles.
    if (!kIsWeb && Platform.isAndroid) {
      final AppLifecycleState? lifecycle = WidgetsBinding.instance.lifecycleState;
      if (lifecycle != null &&
          lifecycle != AppLifecycleState.resumed &&
          lifecycle != AppLifecycleState.inactive) {
        return;
      }
    }
    final ({PushPayload payload, bool? deliveryAlert}) parsed = parseServerRow(row);
    if (parsed.deliveryAlert == false) return;
    final NotificationDisplayService display = NotificationDisplayService.instance;
    await display.init();
    final bool shown = await display.show(parsed.payload, deliveryAlert: parsed.deliveryAlert);
    if (!shown) {
      debugPrint('[NotificationHub] suppressed OS notification '
          'id=${parsed.payload.notificationId} category=${parsed.payload.category}');
    }
  }
}
