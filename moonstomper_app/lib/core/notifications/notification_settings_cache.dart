import 'dart:convert';

import '../../features/notifications/notification_settings_logic.dart';
import '../api/api_client.dart';
import '../api/api_endpoints.dart';
import '../storage/local_storage.dart';
import 'push_payload.dart';

/// Locally cached copy of the server notification settings.
///
/// The server already gates delivery (`delivery.alert`), so this cache is a
/// second line of defence that works offline and on cold start: the display
/// layer asks [shouldPresentOsNotification] before showing an OS-level
/// notification. It is refreshed from `GET /api/notifications/settings` on
/// login/hub start and on every settings save, and persisted to local
/// storage so gating survives restarts before the first fetch completes.
class NotificationSettingsCache {
  NotificationSettingsCache._internal();
  static final NotificationSettingsCache instance = NotificationSettingsCache._internal();

  static const String _storageKey = 'notif_settings_cache_v1';

  NotificationSettingsValues? _values;
  bool _loaded = false;

  NotificationSettingsValues? get values => _values;
  bool get isLoaded => _loaded;

  bool get previewEnabled => _values?.previewEnabled ?? true;
  bool get soundEnabled => _values?.soundEnabled ?? true;
  bool get badgeEnabled => _values?.badgeEnabled ?? true;

  Future<void> loadFromLocalStorage() async {
    if (_loaded) return;
    _loaded = true;
    try {
      final String? raw = LocalStorage.instance.getString(_storageKey);
      if (raw != null && raw.isNotEmpty) {
        final dynamic decoded = jsonDecode(raw);
        if (decoded is Map<String, dynamic>) {
          _values = parseNotificationSettings(decoded);
        }
      }
    } catch (_) {}
  }

  /// Persists [values] (called after a successful server save and after a
  /// server fetch) so the next cold start gates correctly offline.
  Future<void> update(NotificationSettingsValues values) async {
    _values = values;
    _loaded = true;
    try {
      final Map<String, dynamic> payload = buildNotificationSettingsPayload(
        masterEnabled: values.masterEnabled,
        inAppEnabled: values.inAppEnabled,
        pushEnabled: values.pushEnabled,
        soundEnabled: values.soundEnabled,
        dnd: values.dnd,
        quietHoursEnabled: values.quietHoursEnabled,
        categorySettings: values.categories,
        desktopNativeEnabled: values.desktopNativeEnabled,
        badgeEnabled: values.badgeEnabled,
        previewEnabled: values.previewEnabled,
        soundVolume: values.soundVolume,
        durationSeconds: values.durationSeconds,
        quietHoursStart: values.quietHoursStart,
        quietHoursEnd: values.quietHoursEnd,
      );
      await LocalStorage.instance.setString(_storageKey, jsonEncode(payload));
    } catch (_) {}
  }

  /// Fetches fresh settings from the server (no-op when logged out).
  Future<void> refreshFromServer() async {
    try {
      await loadFromLocalStorage();
      final String? token = LocalStorage.instance.getSecureToken('auth_token');
      if (token == null || token.isEmpty) return;
      final dynamic res =
          await ApiClient.instance.get(ApiEndpoints.notificationsSettings, useCache: false);
      if (res is Map<String, dynamic>) {
        await update(parseNotificationSettings(res));
      }
    } catch (_) {}
  }

  Future<void> clear() async {
    _values = null;
    try {
      await LocalStorage.instance.remove(_storageKey);
    } catch (_) {}
  }

  bool _inQuietWindow(DateTime now) {
    final NotificationSettingsValues? v = _values;
    if (v == null || !v.quietHoursEnabled) return false;
    int toMinutes(String t) {
      final List<String> parts = t.split(':');
      if (parts.length != 2) return -1;
      final int? h = int.tryParse(parts[0]);
      final int? m = int.tryParse(parts[1]);
      if (h == null || m == null) return -1;
      return h * 60 + m;
    }

    final int start = toMinutes(v.quietHoursStart);
    final int end = toMinutes(v.quietHoursEnd);
    if (start < 0 || end < 0 || start == end) return false;
    final int cur = now.hour * 60 + now.minute;
    if (start < end) return cur >= start && cur < end;
    return cur >= start || cur < end;
  }

  /// Whether an OS-level notification may be shown for [payload].
  ///
  /// Server `delivery.alert == false` always wins. Urgent/critical bypass
  /// the master switch, category, DND and quiet-hours gates (mirrors the
  /// server `evaluateDelivery`). [isDesktop] selects the desktopNative
  /// toggle instead of the mobile push toggle.
  bool shouldPresentOsNotification(
    PushPayload payload, {
    required bool isDesktop,
    bool? deliveryAlert,
  }) {
    if (deliveryAlert == false) return false;
    final NotificationSettingsValues? v = _values;
    if (v == null) return true;
    if (payload.isUrgent) return true;

    if (!v.masterEnabled) return false;

    final String categoryKey = _categoryKeyFor(payload);
    final bool? categoryEnabled = v.categories[categoryKey];
    if (categoryEnabled == false) return false;

    // This check only runs while the app is open, so on a phone the switch for
    // alerts inside the app counts as well.
    if (isDesktop
        ? !v.desktopNativeEnabled
        : !v.pushEnabled || !v.inAppEnabled) {
      return false;
    }
    if (v.dnd) return false;
    if (_inQuietWindow(DateTime.now())) return false;
    return true;
  }

  String _categoryKeyFor(PushPayload payload) {
    if (payload.category.isNotEmpty && payload.category != 'system') {
      return payload.category;
    }
    final String sub = payload.subType;
    if (sub.isNotEmpty && sub != 'system') return sub;
    return payload.category.isNotEmpty ? payload.category : 'system';
  }
}
