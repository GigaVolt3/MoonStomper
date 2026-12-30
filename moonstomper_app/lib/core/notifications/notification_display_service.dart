import 'dart:convert';
import 'dart:io' show Platform;

import 'package:flutter/foundation.dart' show debugPrint, kIsWeb;
import 'package:flutter_local_notifications/flutter_local_notifications.dart';
import 'package:local_notifier/local_notifier.dart';

import 'notification_settings_cache.dart';
import 'push_payload.dart';

/// Unified OS-level notification display.
///
/// - Android/iOS: `flutter_local_notifications` (channel `messages`,
///   matching the server FCM payload and the Android manifest default).
/// - Windows desktop: `local_notifier` WinRT toasts (already proven in this
///   app; `flutter_local_notifications` on Windows needs a NanoID-style
///   AppUserModelId + COM activator GUID registered in the runner).
///
/// All sources (FCM foreground, SSE hub) funnel through [show], which
/// dedupes by notification id so the same notification arriving over both
/// transports is only displayed once.
class NotificationDisplayService {
  NotificationDisplayService._internal();
  static final NotificationDisplayService instance = NotificationDisplayService._internal();

  static const String channelId = 'messages';

  final FlutterLocalNotificationsPlugin _plugin = FlutterLocalNotificationsPlugin();
  bool _initialized = false;
  bool _windowsReady = false;

  void Function(Map<String, dynamic> tapPayload)? _onTap;
  Map<String, dynamic>? _pendingTap;

  /// Set by the app shell: returns the currently open private-chat
  /// conversation id, if any. DM/call alerts for that conversation are
  /// suppressed here because the user is already looking at it.
  String? Function()? activeConversationIdProvider;

  final List<String> _presentedQueue = <String>[];
  static const int _maxPresented = 250;

  bool get isDesktop => !kIsWeb && Platform.isWindows;

  bool get isSupported =>
      !kIsWeb && (Platform.isWindows || Platform.isAndroid || Platform.isIOS || Platform.isMacOS);

  Future<void> init() async {
    if (_initialized || kIsWeb) return;
    _initialized = true;
    try {
      if (Platform.isWindows) {
        await LocalNotifier.instance.setup(appName: 'MoonStomper');
        _windowsReady = true;
        return;
      }
      if (Platform.isAndroid || Platform.isIOS || Platform.isMacOS) {
        const AndroidInitializationSettings androidSettings =
            AndroidInitializationSettings('@drawable/ic_stat_moon');
        const DarwinInitializationSettings darwinSettings = DarwinInitializationSettings(
          requestAlertPermission: false,
          requestBadgePermission: false,
          requestSoundPermission: false,
        );
        await _plugin.initialize(
          settings: const InitializationSettings(
            android: androidSettings,
            iOS: darwinSettings,
            macOS: darwinSettings,
          ),
          onDidReceiveNotificationResponse: (NotificationResponse response) {
            final String? raw = response.payload;
            if (raw == null || raw.isEmpty) return;
            try {
              final dynamic decoded = jsonDecode(raw);
              if (decoded is Map<String, dynamic>) _deliverTap(decoded);
            } catch (_) {}
          },
        );
        // Create the channel up front: FCM tray delivery while the app is
        // killed targets channel 'messages' and is dropped on Android 8+
        // if the channel does not exist yet (fresh install, no foreground
        // notification shown so far).
        if (Platform.isAndroid) {
          await _plugin
              .resolvePlatformSpecificImplementation<
                  AndroidFlutterLocalNotificationsPlugin>()
              ?.createNotificationChannel(
                const AndroidNotificationChannel(
                  channelId,
                  'Chat Messages',
                  description: 'Mentions, replies, and community alerts',
                  importance: Importance.high,
                ),
              );
        }
      }
    } catch (e) {
      debugPrint('[NotificationDisplayService] init failed: $e');
    }
    // Cold start from a local-notification tap.
    try {
      final NotificationAppLaunchDetails? details = await _plugin.getNotificationAppLaunchDetails();
      if (details != null && details.didNotificationLaunchApp) {
        final String? raw = details.notificationResponse?.payload;
        if (raw != null && raw.isNotEmpty) {
          final dynamic decoded = jsonDecode(raw);
          if (decoded is Map<String, dynamic>) _pendingTap = decoded;
        }
      }
    } catch (_) {}
  }

  void setTapHandler(void Function(Map<String, dynamic> tapPayload)? handler) {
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
    if (id is String && id.isNotEmpty) markPresented(id);
    final void Function(Map<String, dynamic>)? handler = _onTap;
    if (handler != null) {
      handler(payload);
    } else {
      _pendingTap = payload;
    }
  }

  /// Records [notificationId] as presented; returns false if it already was.
  bool markPresented(String notificationId) {
    if (notificationId.isEmpty) return true;
    if (_presentedQueue.contains(notificationId)) return false;
    _presentedQueue.add(notificationId);
    if (_presentedQueue.length > _maxPresented) {
      _presentedQueue.removeRange(0, _presentedQueue.length - _maxPresented);
    }
    return true;
  }

  bool isPresented(String notificationId) => _presentedQueue.contains(notificationId);

  /// Shows an OS notification for [payload], subject to the settings cache
  /// gate and id dedupe. Returns true when a notification was displayed.
  Future<bool> show(PushPayload payload, {bool? deliveryAlert, bool force = false}) async {
    if (!isSupported) return false;
    await init();
    if (!force &&
        payload.conversationId != null &&
        payload.conversationId!.isNotEmpty &&
        activeConversationIdProvider?.call() == payload.conversationId) {
      return false;
    }
    final NotificationSettingsCache cache = NotificationSettingsCache.instance;

    if (!force &&
        !cache.shouldPresentOsNotification(
          payload,
          isDesktop: isDesktop,
          deliveryAlert: deliveryAlert,
        )) {
      return false;
    }
    if (!markPresented(payload.notificationId)) return false;

    final String title = payload.title;
    String body = payload.body.isNotEmpty ? payload.body : 'New notification';
    if (!force && !cache.previewEnabled) {
      body = 'You have a new notification from MoonStomper.';
    }

    try {
      if (Platform.isWindows) {
        if (!_windowsReady) return false;
        final LocalNotification notification = LocalNotification(
          identifier: payload.notificationId.isNotEmpty
              ? payload.notificationId
              : 'ms_${DateTime.now().millisecondsSinceEpoch}',
          title: title,
          body: body,
          silent: !cache.soundEnabled,
        );
        notification.onClick = () => _deliverTap(payload.toTapPayload());
        await notification.show();
        return true;
      }

      final int id = payload.notificationId.isNotEmpty
          ? (payload.notificationId.hashCode & 0x7fffffff)
          : (DateTime.now().millisecondsSinceEpoch & 0x7fffffff);
      final bool sound = cache.soundEnabled;
      await _plugin.show(
        id: id,
        title: title,
        body: body,
        notificationDetails: NotificationDetails(
          android: AndroidNotificationDetails(
            channelId,
            'Chat Messages',
            channelDescription: 'Mentions, replies, and community alerts',
            importance: Importance.high,
            priority: Priority.high,
            playSound: sound,
            // Since Android 8 the channel decides about sound, except for
            // notifications marked as silent.
            silent: !sound,
            enableVibration: true,
            styleInformation: BigTextStyleInformation(body),
          ),
          iOS: DarwinNotificationDetails(
            presentAlert: true,
            presentBadge: cache.badgeEnabled,
            presentSound: sound,
          ),
        ),
        payload: jsonEncode(payload.toTapPayload()),
      );
      return true;
    } catch (e) {
      debugPrint('[NotificationDisplayService] show failed: $e');
      return false;
    }
  }

  /// Clears every tray notification shown so far. Called when the user
  /// turns notifications off so already-shown alerts do not linger in the
  /// shade after the settings change.
  Future<void> cancelAll() async {
    _presentedQueue.clear();
    if (kIsWeb || Platform.isWindows) return;
    try {
      await init();
      await _plugin.cancelAll();
    } catch (e) {
      debugPrint('[NotificationDisplayService] cancelAll failed: $e');
    }
  }

  /// Direct local test that bypasses the settings gate (used by the
  /// "Local notification test" button to verify OS display itself).
  Future<bool> showLocalTest() {
    return show(
      PushPayload(
        notificationId: 'local_test_${DateTime.now().millisecondsSinceEpoch}',
        title: 'MoonStomper local notification',
        body: 'Local display path works on this device.',
        category: 'system',
        subType: 'system',
        priority: 'normal',
      ),
      force: true,
    );
  }
}
