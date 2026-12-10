import 'dart:async';
import 'dart:io' show Platform;

import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/foundation.dart' show debugPrint, kIsWeb;

import '../api/api_client.dart';
import '../api/api_endpoints.dart';
import '../storage/local_storage.dart';
import 'firebase_options.dart';
import 'notification_background.dart';
import 'notification_display_service.dart';
import 'push_payload.dart';

/// Snapshot of this device's push state, shown in notification settings.
class PushDeviceStatus {
  const PushDeviceStatus({
    required this.supported,
    required this.permission,
    required this.tokenPreview,
    required this.registeredOnServer,
  });

  /// False on desktop (Windows uses local toasts via SSE, no FCM token).
  final bool supported;

  /// e.g. authorized / denied / notDetermined / provisional / unsupported.
  final String permission;

  final String? tokenPreview;

  /// True after a successful `POST /api/notifications/tokens` this session.
  final bool registeredOnServer;
}

/// Firebase Cloud Messaging integration for Android (and iOS once an iOS
/// target with APNs exists).
///
/// Design notes (replacing the previous hand-rolled native FCM):
/// - Official `firebase_messaging` plugin owns the Android service, token
///   refresh, permission prompts (Android 13+ `POST_NOTIFICATIONS`), and
///   tap delivery (`getInitialMessage` / `onMessageOpenedApp`), which the
///   old MethodChannel bridge lost on warm taps and cold-start races.
/// - Foreground messages are displayed via [NotificationDisplayService]
///   (flutter_local_notifications); background/killed messages are rendered
///   by the OS from the server's notification payload.
/// - The token is registered with the backend immediately after fetching,
///   on refresh, and after login (`AuthController` calls
///   [registerTokenWithBackend] again once a session exists).
class PushNotificationService {
  PushNotificationService._internal();
  static final PushNotificationService instance = PushNotificationService._internal();

  bool _initialized = false;
  bool _firebaseReady = false;
  String? _fcmToken;
  bool _registeredOnServer = false;
  String? _permissionLabel;
  void Function(Map<String, dynamic> payload)? _onTap;
  Map<String, dynamic>? _pendingTap;

  StreamSubscription<String>? _tokenSub;
  StreamSubscription<RemoteMessage>? _messageSub;
  StreamSubscription<RemoteMessage>? _openedSub;

  String? get fcmToken => _fcmToken;
  bool get isSupported => !kIsWeb && (Platform.isAndroid || Platform.isIOS);
  bool get isRegisteredOnServer => _registeredOnServer;

  String? get tokenPreview {
    final String? token = _fcmToken;
    if (token == null || token.length < 15) return null;
    return '${token.substring(0, 8)}…${token.substring(token.length - 6)}';
  }

  void setTapHandler(void Function(Map<String, dynamic> payload)? handler) {
    _onTap = handler;
    _drainPendingTap();
  }

  Map<String, dynamic>? consumePendingTap() {
    final Map<String, dynamic>? pending = _pendingTap;
    _pendingTap = null;
    return pending;
  }

  void _drainPendingTap() {
    final Map<String, dynamic>? pending = consumePendingTap();
    if (pending != null) _deliverTap(pending);
  }

  void _deliverTap(Map<String, dynamic> payload) {
    final dynamic id = payload['notificationId'];
    if (id is String && id.isNotEmpty) {
      NotificationDisplayService.instance.markPresented(id);
    }
    final void Function(Map<String, dynamic>)? handler = _onTap;
    if (handler != null) {
      handler(payload);
    } else {
      _pendingTap = payload;
    }
  }

  Future<bool> _ensureFirebase() async {
    if (_firebaseReady) return true;
    try {
      if (Firebase.apps.isEmpty) {
        await Firebase.initializeApp(options: DefaultFirebaseOptions.currentPlatform);
      }
      _firebaseReady = true;
      return true;
    } catch (e) {
      debugPrint('[PushNotificationService] Firebase init failed: $e');
      return false;
    }
  }

  /// Requests the OS notification permission when it has not been decided
  /// yet. Safe to call repeatedly: Android only re-prompts while the status
  /// is `notDetermined`; a denied user must change it in system settings.
  Future<String?> ensurePermission() async {
    if (!isSupported) return 'unsupported';
    if (!await _ensureFirebase()) return 'unavailable';
    try {
      final FirebaseMessaging messaging = FirebaseMessaging.instance;
      NotificationSettings settings = await messaging.getNotificationSettings();
      if (settings.authorizationStatus == AuthorizationStatus.notDetermined) {
        settings = await messaging.requestPermission(alert: true, badge: true, sound: true);
      }
      _permissionLabel = settings.authorizationStatus.name;
      return _permissionLabel;
    } catch (e) {
      debugPrint('[PushNotificationService] permission check failed: $e');
      return _permissionLabel;
    }
  }

  Future<void> initialize({
    void Function(Map<String, dynamic> payload)? onNotificationTap,
  }) async {
    if (onNotificationTap != null) _onTap = onNotificationTap;
    if (!isSupported) {
      debugPrint('[PushNotificationService] Push skipped (unsupported platform: desktop/web).');
      return;
    }
    if (_initialized) {
      _drainPendingTap();
      return;
    }
    if (!await _ensureFirebase()) return;

    try {
      final FirebaseMessaging messaging = FirebaseMessaging.instance;
      FirebaseMessaging.onBackgroundMessage(firebaseMessagingBackgroundHandler);
      await messaging.setForegroundNotificationPresentationOptions(
        alert: true,
        badge: true,
        sound: true,
      );
      await NotificationDisplayService.instance.init();

      await _tokenSub?.cancel();
      // Registration-token model: our server sends via FCM v1 `token`
      // fields, so getToken/onTokenRefresh stay (register()/onRegistered
      // emit Installation IDs, not registration tokens).
      // ignore: deprecated_member_use
      _tokenSub = messaging.onTokenRefresh.listen((String token) {
        _fcmToken = token;
        unawaited(registerTokenWithBackend());
      });
      await _messageSub?.cancel();
      _messageSub = FirebaseMessaging.onMessage.listen((RemoteMessage message) {
        final PushPayload payload = parsePushData(
          message.data,
          notificationTitle: message.notification?.title,
          notificationBody: message.notification?.body,
        );
        unawaited(NotificationDisplayService.instance.show(payload));
      });
      await _openedSub?.cancel();
      _openedSub = FirebaseMessaging.onMessageOpenedApp.listen((RemoteMessage message) {
        final PushPayload payload = parsePushData(
          message.data,
          notificationTitle: message.notification?.title,
          notificationBody: message.notification?.body,
        );
        _deliverTap(payload.toTapPayload());
      });

      // Ask for the permission once, at first launch with an active session
      // (or immediately on Android <13 semantics, where it is auto-granted).
      final String? token0 = LocalStorage.instance.getSecureToken('auth_token');
      if (token0 != null && token0.isNotEmpty) {
        await ensurePermission();
      }

      try {
        // ignore: deprecated_member_use
        _fcmToken = await messaging.getToken();
      } catch (e) {
        debugPrint('[PushNotificationService] getToken failed: $e');
      }
      _initialized = true;

      // Cold start from a tray tap.
      try {
        final RemoteMessage? initial = await messaging.getInitialMessage();
        if (initial != null) {
          final PushPayload payload = parsePushData(
            initial.data,
            notificationTitle: initial.notification?.title,
            notificationBody: initial.notification?.body,
          );
          _deliverTap(payload.toTapPayload());
        }
      } catch (_) {}

      if (_fcmToken != null && _fcmToken!.isNotEmpty) {
        await registerTokenWithBackend();
      }
    } catch (e) {
      debugPrint('[PushNotificationService] initialization error: $e');
    }
  }

  String _getOrGenerateDeviceId() {
    final String? stored = LocalStorage.instance.getString('fcm_device_id');
    if (stored != null && stored.isNotEmpty) return stored;
    final String newId =
        'device_${DateTime.now().millisecondsSinceEpoch}_${identityHashCode(this) & 0xffff}';
    unawaited(LocalStorage.instance.setString('fcm_device_id', newId));
    return newId;
  }

  Future<bool> registerTokenWithBackend() async {
    if (!isSupported) return false;
    if (!await _ensureFirebase()) return false;
    if (_fcmToken == null || _fcmToken!.isEmpty) {
      try {
        // ignore: deprecated_member_use
        _fcmToken = await FirebaseMessaging.instance.getToken();
      } catch (_) {}
    }
    if (_fcmToken == null || _fcmToken!.isEmpty) return false;

    // Defer until a session exists; AuthController re-calls after login.
    final String? authToken = LocalStorage.instance.getSecureToken('auth_token');
    if (authToken == null || authToken.isEmpty) return false;

    try {
      final dynamic res = await ApiClient.instance.post(
        ApiEndpoints.pushToken,
        body: <String, dynamic>{
          'token': _fcmToken,
          'platform': Platform.isIOS ? 'ios' : 'android',
          'deviceId': _getOrGenerateDeviceId(),
        },
      );
      _registeredOnServer = res != null && res['success'] == true;
      if (_registeredOnServer) {
        debugPrint('[PushNotificationService] Registered FCM token with backend.');
      }
      return _registeredOnServer;
    } catch (e) {
      debugPrint('[PushNotificationService] Failed to register token with backend: $e');
      return false;
    }
  }

  Future<void> unregisterTokenWithBackend() async {
    if (!isSupported) return;
    try {
      if (_fcmToken != null && _fcmToken!.isNotEmpty) {
        await ApiClient.instance.delete(
          ApiEndpoints.pushToken,
          body: <String, dynamic>{
            'token': _fcmToken,
            'deviceId': _getOrGenerateDeviceId(),
          },
        );
      }
    } catch (e) {
      debugPrint('[PushNotificationService] Failed to unregister token: $e');
    }
    _registeredOnServer = false;
    if (_firebaseReady) {
      try {
        // ignore: deprecated_member_use
        await FirebaseMessaging.instance.deleteToken();
      } catch (_) {}
    }
    _fcmToken = null;
  }

  /// Current device push state for the settings diagnostics card.
  Future<PushDeviceStatus> deviceStatus() async {
    if (!isSupported) {
      return const PushDeviceStatus(
        supported: false,
        permission: 'unsupported',
        tokenPreview: null,
        registeredOnServer: false,
      );
    }
    String permission = _permissionLabel ?? 'notDetermined';
    if (_firebaseReady) {
      try {
        final NotificationSettings settings =
            await FirebaseMessaging.instance.getNotificationSettings();
        permission = settings.authorizationStatus.name;
        _permissionLabel = permission;
      } catch (_) {}
    }
    return PushDeviceStatus(
      supported: true,
      permission: permission,
      tokenPreview: tokenPreview,
      registeredOnServer: _registeredOnServer,
    );
  }
}
