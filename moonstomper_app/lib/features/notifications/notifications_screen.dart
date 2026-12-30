import 'dart:async';
import 'dart:io' show Platform;

import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:permission_handler/permission_handler.dart' show openAppSettings;
import '../../core/api/api_client.dart';
import '../../core/api/api_endpoints.dart';
import '../../core/notifications/notification_display_service.dart';
import '../../core/notifications/notification_hub.dart';
import '../../core/notifications/notification_settings_cache.dart';
import '../../core/notifications/push_notification_service.dart';
import '../../core/theme/app_colors.dart';
import '../../models/notification_model.dart';
import '../../state/guild_controller.dart';
import '../../widgets/app_badge.dart';
import '../../widgets/app_button.dart';
import '../../widgets/app_error_state.dart';
import '../../widgets/app_overlay.dart';
import '../../widgets/app_snackbar.dart';
import 'notification_parsers.dart';
import 'notification_route.dart';
import 'notification_settings_logic.dart';
import 'notifications_tab_widgets.dart';

class NotificationsScreen extends StatefulWidget {
  const NotificationsScreen({super.key});

  @override
  State<NotificationsScreen> createState() => _NotificationsScreenState();
}

class _NotificationsScreenState extends State<NotificationsScreen>
    with SingleTickerProviderStateMixin {
  late TabController _tabController;
  List<NotificationModel> _notifications = <NotificationModel>[];
  bool _isLoading = true;
  String? _loadError;
  bool _isSavingSettings = false;


  bool _masterEnabled = true;
  bool _inAppEnabled = true;
  bool _pushEnabled = true;
  bool _soundEnabled = true;
  bool _desktopNativeEnabled = true;
  bool _badgeEnabled = true;
  bool _previewEnabled = true;
  double _soundVolume = 0.8;
  int _durationSeconds = 5;
  bool _dnd = false;
  bool _quietHoursEnabled = false;
  String _quietHoursStart = '22:00';
  String _quietHoursEnd = '08:00';
  String? _lastSavedLabel;
  bool _settingsEdited = false;

  /// The switches stay hidden until the saved settings are here: every change
  /// saves all of them, so guesses would replace what the user chose before.
  bool _settingsLoaded = false;
  bool _settingsFailed = false;

  // This-device push diagnostics (Settings tab card).
  String _pushPermissionLabel = 'unknown';
  String? _pushTokenPreview;
  bool? _thisDeviceRegistered;
  bool _pushSupported = false;
  final Map<String, bool> _categorySettings =
      Map<String, bool>.from(defaultNotificationCategories);


  final GuildController _guildCtrl = GuildController.instance;
  String? _selectedGuildId;
  bool _serverMuted = false;
  bool _serverEvents = true;
  bool _serverTournaments = true;
  bool _serverMentions = true;
  bool _isLoadingServerPrefs = false;
  bool _isSavingServerPrefs = false;


  int _unreadCount = 0;
  List<Map<String, String>> _levels = <Map<String, String>>[];
  List<Map<String, String>> _mutes = <Map<String, String>>[];
  Map<String, dynamic> _diag = <String, dynamic>{};
  bool _isLoadingAdvanced = false;


  StreamSubscription<Map<String, dynamic>>? _hubSub;
  Timer? _saveDebounceTimer;
  void Function()? _hubUnreadListener;

  @override
  void initState() {
    super.initState();
    _tabController = TabController(length: 3, vsync: this);
    _fetchNotifications();
    _fetchSettings();
    _initServerPreferences();
    _fetchAdvanced();
    _refreshDeviceStatus();
    unawaited(NotificationHub.instance.start());
    _hubSub = NotificationHub.instance.events.listen((Map<String, dynamic> row) {
      if (mounted) {
        _fetchNotifications();
        _fetchUnread();
      }
    });
    _hubUnreadListener = () {
      if (mounted) {
        setState(() => _unreadCount = NotificationHub.instance.unreadCount.value);
      }
    };
    NotificationHub.instance.unreadCount.addListener(_hubUnreadListener!);
    _unreadCount = NotificationHub.instance.unreadCount.value;
  }

  Future<void> _initServerPreferences() async {
    if (_guildCtrl.guilds.isEmpty) {
      await _guildCtrl.fetchGuilds();
    }
    if (_guildCtrl.guilds.isNotEmpty && mounted) {
      final String firstId =
          _guildCtrl.currentGuild?.id ?? _guildCtrl.guilds.first.id;
      setState(() => _selectedGuildId = firstId);
      await _fetchServerPreferences(firstId);
    }
  }

  @override
  void dispose() {
    // Flush a pending debounced save instead of dropping it: toggling a
    // switch and leaving the screen within 600ms previously lost the
    // change silently (the next notification still arrived).
    final bool pendingSave = _saveDebounceTimer?.isActive == true;
    _saveDebounceTimer?.cancel();
    if (pendingSave) {
      unawaited(_saveSettings(showFeedback: false));
    }
    _hubSub?.cancel();
    if (_hubUnreadListener != null) {
      NotificationHub.instance.unreadCount.removeListener(_hubUnreadListener!);
    }
    _tabController.dispose();
    super.dispose();
  }

  Future<void> _fetchNotifications() async {
    setState(() {
      _isLoading = true;
      _loadError = null;
    });

    try {
      final dynamic res = await ApiClient.instance
          .get(ApiEndpoints.notifications, useCache: false);
      if (res != null && res['notifications'] is List<dynamic> && mounted) {
        setState(() {
          _notifications = (res['notifications'] as List<dynamic>)
              .map((n) => NotificationModel.fromJson(n as Map<String, dynamic>))
              .toList();
          _isLoading = false;
        });
      } else if (mounted) {
        setState(() {
          _isLoading = false;
          _loadError = 'Check your connection and try again.';
        });
      }
    } catch (_) {
      if (mounted) {
        setState(() {
          _isLoading = false;
          _loadError = 'Check your connection and try again.';
        });
      }
    }
  }

  Future<void> _fetchSettings() async {
    if (_settingsFailed && mounted) setState(() => _settingsFailed = false);
    try {
      final dynamic res = await ApiClient.instance
          .get(ApiEndpoints.notificationsSettings, useCache: false);
      // A slow fetch must never overwrite a toggle the user already flipped.
      if (res is Map<String, dynamic> && mounted && !_settingsEdited) {
        final NotificationSettingsValues v = parseNotificationSettings(res);
        setState(() {
          _settingsLoaded = true;
          _masterEnabled = v.masterEnabled;
          _inAppEnabled = v.inAppEnabled;
          _pushEnabled = v.pushEnabled;
          _soundEnabled = v.soundEnabled;
          _desktopNativeEnabled = v.desktopNativeEnabled;
          _badgeEnabled = v.badgeEnabled;
          _previewEnabled = v.previewEnabled;
          _soundVolume = v.soundVolume;
          _durationSeconds = v.durationSeconds;
          _dnd = v.dnd;
          _quietHoursEnabled = v.quietHoursEnabled;
          _quietHoursStart = v.quietHoursStart;
          _quietHoursEnd = v.quietHoursEnd;
          for (final entry in v.categories.entries) {
            _categorySettings[entry.key] = entry.value;
          }
        });
      }
    } catch (_) {
      // Handled below: the page offers to try again.
    }
    if (mounted && !_settingsLoaded) setState(() => _settingsFailed = true);
  }

  NotificationSettingsValues _currentSettingsValues() {
    return NotificationSettingsValues(
      masterEnabled: _masterEnabled,
      inAppEnabled: _inAppEnabled,
      pushEnabled: _pushEnabled,
      soundEnabled: _soundEnabled,
      dnd: _dnd,
      quietHoursEnabled: _quietHoursEnabled,
      categories: Map<String, bool>.from(_categorySettings),
      desktopNativeEnabled: _desktopNativeEnabled,
      badgeEnabled: _badgeEnabled,
      previewEnabled: _previewEnabled,
      soundVolume: _soundVolume,
      durationSeconds: _durationSeconds,
      quietHoursStart: _quietHoursStart,
      quietHoursEnd: _quietHoursEnd,
    );
  }

  /// Auto-save: toggles save themselves (debounced) so navigating away can
  /// never silently drop changes — the old manual Save button was the main
  /// "settings don't stick" complaint.
  void _scheduleSettingsSave() {
    _settingsEdited = true;
    // Gate OS display on the new values immediately. Previously the cache
    // only updated after a successful POST, so a slow/failed save left
    // foreground notifications ungated despite the toggle being off.
    unawaited(NotificationSettingsCache.instance.update(_currentSettingsValues()));
    _saveDebounceTimer?.cancel();
    _saveDebounceTimer = Timer(const Duration(milliseconds: 600), () {
      unawaited(_saveSettings(showFeedback: false));
    });
  }

  Future<void> _saveSettings({bool showFeedback = true}) async {
    if (mounted) setState(() => _isSavingSettings = true);
    try {
      final NotificationSettingsValues values = _currentSettingsValues();
      final Map<String, dynamic> body = buildNotificationSettingsPayload(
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

      await ApiClient.instance
          .post(ApiEndpoints.notificationsSettings, body: body);
      await NotificationSettingsCache.instance.update(values);
      if (mounted) {
        final DateTime now = DateTime.now();
        final String hh = now.hour.toString().padLeft(2, '0');
        final String mm = now.minute.toString().padLeft(2, '0');
        setState(() => _lastSavedLabel = 'Saved $hh:$mm');
        if (showFeedback) {
          ScaffoldMessenger.of(context).showSnackBar(
            const SnackBar(
                content: Text('Notification settings saved.')),
          );
        }
      }
    } catch (e) {
      if (mounted) {
        setState(() => _lastSavedLabel = 'Save failed — will retry on next change');
        if (showFeedback) {
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(content: Text('Failed to save settings. Try again.')),
          );
        }
      }
    } finally {
      if (mounted) setState(() => _isSavingSettings = false);
    }
  }

  Future<void> _onPushToggled(bool value) async {
    setState(() => _pushEnabled = value);
    if (!value) {
      unawaited(NotificationDisplayService.instance.cancelAll());
    }
    if (value) {
      final String? permission =
          await PushNotificationService.instance.ensurePermission();
      await PushNotificationService.instance.registerTokenWithBackend();
      if (mounted) {
        setState(() => _pushPermissionLabel = permission ?? _pushPermissionLabel);
      }
      await _refreshDeviceStatus();
    }
    _scheduleSettingsSave();
  }

  Future<void> _refreshDeviceStatus() async {
    try {
      final PushDeviceStatus status =
          await PushNotificationService.instance.deviceStatus();
      if (!mounted) return;
      bool? thisDevice;
      final String? preview = status.tokenPreview;
      if (preview != null && _diag['tokens'] is List<dynamic>) {
        thisDevice = (_diag['tokens'] as List<dynamic>).any((dynamic t) =>
            t is Map<dynamic, dynamic> && t['tokenPreview']?.toString() == preview);
      } else if (status.registeredOnServer) {
        thisDevice = true;
      }
      setState(() {
        _pushSupported = status.supported;
        _pushPermissionLabel = status.permission;
        _pushTokenPreview = preview;
        _thisDeviceRegistered = thisDevice;
      });
    } catch (_) {}
  }

  Future<void> _requestPushPermission() async {
    final String? permission =
        await PushNotificationService.instance.ensurePermission();
    await PushNotificationService.instance.registerTokenWithBackend();
    if (mounted) {
      setState(() => _pushPermissionLabel = permission ?? _pushPermissionLabel);
    }
    await _refreshDeviceStatus();
    if (mounted) {
      _notify(permission == 'denied'
          ? 'Permission denied by the system. Enable notifications in system settings.'
          : 'Push permission updated: ${permission ?? 'unknown'}');
    }
  }

  Future<void> _openSystemSettings() async {
    try {
      await openAppSettings();
    } catch (e) {
      if (mounted) _notify('Could not open system settings: $e', isError: true);
    }
  }

  Future<void> _reregisterDevice() async {
    final bool ok = await PushNotificationService.instance.registerTokenWithBackend();
    await _fetchDiagnostics();
    await _refreshDeviceStatus();
    if (mounted) {
      _notify(ok
          ? 'Device push token re-registered with the server.'
          : 'Re-registration failed (not logged in, or push unsupported on this device).',
          isError: !ok);
    }
  }

  Future<void> _fetchServerPreferences(String guildId) async {
    setState(() => _isLoadingServerPrefs = true);
    try {
      final dynamic res = await ApiClient.instance.get(
          '/api/guild/$guildId/notifications/preferences',
          useCache: false);
      if (res is Map<String, dynamic> &&
          res['preferences'] is Map<String, dynamic> &&
          mounted) {
        final Map<String, dynamic> p =
            res['preferences'] as Map<String, dynamic>;
        final ServerNotificationPreferences v = parseServerPreferences(p);
        setState(() {
          _serverMuted = v.muted;
          _serverEvents = v.events;
          _serverTournaments = v.tournaments;
          _serverMentions = v.mentions;
        });
      }
    } catch (_) {
    } finally {
      if (mounted) setState(() => _isLoadingServerPrefs = false);
    }
  }

  Future<void> _saveServerPreferences() async {
    if (_selectedGuildId == null || _selectedGuildId!.isEmpty) return;
    setState(() => _isSavingServerPrefs = true);
    try {
      await ApiClient.instance.put(
        '/api/guild/$_selectedGuildId/notifications/preferences',
        body: buildServerPreferencesPayload(
          muted: _serverMuted,
          events: _serverEvents,
          tournaments: _serverTournaments,
          mentions: _serverMentions,
        ),
      );
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
              content: Text('Server notification preferences saved.')),
        );
      }
    } catch (e) {
          debugPrint(e.toString());
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Failed to save server preferences. Try again.')),
        );
      }
    } finally {
      if (mounted) setState(() => _isSavingServerPrefs = false);
    }
  }

  /// Server round-trip test: creates a real notification row, which the
  /// server fans out over SSE (desktop/foreground) and FCM (mobile,
  /// including with the app killed).
  Future<void> _sendServerTest() async {
    try {
      await ApiClient.instance.post(
        '/api/notifications/test',
        body: <String, dynamic>{
          'title': 'MoonStomper test push',
          'message': 'Server push pipeline check — this arrived through the live notification channel.',
          'category': 'system'
        },
      );
      if (mounted) {
        _notify(Platform.isWindows
            ? 'Server test sent — an OS toast should appear while the app is running.'
            : 'Server test sent via FCM — check the notification shade (works with the app closed).');
      }
      await _fetchNotifications();
    } catch (e) {
      if (mounted) _notify('Server test failed: $e', isError: true);
    }
  }

  /// Pure local display test: verifies OS notification rendering on this
  /// device without any server round-trip.
  Future<void> _sendLocalTest() async {
    final bool shown = await NotificationDisplayService.instance.showLocalTest();
    if (mounted) {
      _notify(shown
          ? 'Local notification displayed on this device.'
          : 'Local notification was not displayed (blocked or unsupported here).',
          isError: !shown);
    }
  }

  NotificationModel _withRead(NotificationModel n, bool read) {
    return NotificationModel(
      id: n.id,
      title: n.title,
      message: n.message,
      type: n.type,
      isRead: read,
      createdAt: n.createdAt,
      link: n.link,
      guildId: n.guildId,
      channelId: n.channelId,
      messageId: n.messageId,
      pageSlug: n.pageSlug,
      eventId: n.eventId,
      deepLink: n.deepLink,
    );
  }

  Future<void> _markAllRead() async {
    final List<NotificationModel> previous = List<NotificationModel>.from(_notifications);
    setState(() {
      _notifications = _notifications.map((n) => _withRead(n, true)).toList();
    });
    try {
      await ApiClient.instance.post(
        ApiEndpoints.notificationsReadAll,
        body: <String, dynamic>{'all': true},
      );
      await _fetchNotifications();
    } catch (_) {
      if (mounted) {
        setState(() => _notifications = previous);
        _notify('Could not mark all as read. Nothing was changed.', isError: true);
      }
    }
  }

  Future<void> _markAsRead(String id) async {
    final int index = _notifications.indexWhere((n) => n.id == id);
    NotificationModel? previous;
    if (index >= 0) {
      previous = _notifications[index];
      setState(() => _notifications[index] = _withRead(previous!, true));
    }
    try {
      await ApiClient.instance.post(
        ApiEndpoints.notificationRead(id),
        body: <String, dynamic>{'id': id},
      );
      await _fetchNotifications();
    } catch (_) {
      if (mounted) {
        if (index >= 0 && previous != null) {
          setState(() {
            final int i = _notifications.indexWhere((n) => n.id == id);
            if (i >= 0) _notifications[i] = previous!;
          });
        }
        _notify('Could not mark as read. Nothing was changed.', isError: true);
      }
    }
  }

  Future<void> _fetchAdvanced() async {
    if (!mounted) return;
    setState(() => _isLoadingAdvanced = true);
    await Future.wait<void>(<Future<void>>[
      _fetchUnread(),
      _fetchLevels(),
      _fetchMutes(),
      _fetchDiagnostics(),
    ]);
    if (mounted) setState(() => _isLoadingAdvanced = false);
  }

  Future<void> _fetchUnread() async {
    try {
      final dynamic res = await ApiClient.instance.get(
        ApiEndpoints.notificationsUnread,
        useCache: false,
      );
      if (mounted) setState(() => _unreadCount = NotificationParsers.unreadCount(res));
    } catch (_) {}
  }

  Future<void> _fetchLevels() async {
    try {
      final dynamic res = await ApiClient.instance.get(
        ApiEndpoints.notificationsLevels,
        useCache: false,
      );
      if (mounted) {
        setState(() => _levels =
            NotificationParsers.channelRows(res, 'levels', levelKey: 'level'));
      }
    } catch (_) {}
  }

  Future<void> _fetchMutes() async {
    try {
      final dynamic res = await ApiClient.instance.get(
        ApiEndpoints.notificationsMutes,
        useCache: false,
      );
      if (mounted) {
        setState(() => _mutes = NotificationParsers.channelRows(res, 'mutes'));
      }
    } catch (_) {}
  }

  Future<void> _fetchDiagnostics() async {
    try {
      final dynamic res = await ApiClient.instance.get(
        ApiEndpoints.notificationsDiag,
        useCache: false,
      );
      if (mounted) setState(() => _diag = NotificationParsers.diagnostics(res));
      await _refreshDeviceStatus();
    } catch (_) {}
  }

  Future<void> _deleteHistory() async {
    final bool confirm = await showDestructiveConfirm(
      context,
      title: 'Clear notification history?',
      message: 'This removes all notification history for your account.',
      confirmLabel: 'Clear',
    );
    if (!confirm || !mounted) return;
    try {
      await ApiClient.instance.delete(ApiEndpoints.notificationsDeleteHistory);
      if (!mounted) return;
      await _fetchNotifications();
      await _fetchUnread();
      if (mounted) _notify('Notification history cleared.');
    } catch (e) {
      if (mounted) _notify('Failed to clear history: $e', isError: true);
    }
  }

  Future<void> _setLevel(String guildId, String channelId, String level) async {
    if (guildId.isEmpty || channelId.isEmpty) return;
    try {
      await ApiClient.instance.post(
        ApiEndpoints.notificationsLevels,
        body: <String, dynamic>{
          'guildId': guildId,
          'channelId': channelId,
          'level': level,
        },
      );
      await _fetchLevels();
    } catch (e) {
      if (mounted) _notify('Failed to save level: $e', isError: true);
    }
  }

  Future<void> _setMute(String guildId, String channelId, bool muted) async {
    if (guildId.isEmpty || channelId.isEmpty) return;
    try {
      if (muted) {
        await ApiClient.instance.post(
          ApiEndpoints.notificationsMutes,
          body: <String, dynamic>{
            'guildId': guildId,
            'channelId': channelId,
            'muted': true,
          },
        );
      } else {
        await ApiClient.instance.delete(
          ApiEndpoints.notificationsMutes,
          body: <String, dynamic>{'guild': guildId, 'channel': channelId},
        );
      }
      await _fetchMutes();
    } catch (e) {
      if (mounted) _notify('Failed to update mute: $e', isError: true);
    }
  }

  Future<void> _resetSettings() async {
    final bool confirm = await showDestructiveConfirm(
      context,
      title: 'Reset notification settings?',
      message: 'All notification preferences return to defaults.',
      confirmLabel: 'Reset',
    );
    if (!confirm || !mounted) return;
    try {
      await ApiClient.instance.post(ApiEndpoints.notificationsReset);
      if (!mounted) return;
      await _fetchSettings();
      if (mounted) _notify('Notification settings reset.');
    } catch (e) {
      if (mounted) _notify('Failed to reset settings: $e', isError: true);
    }
  }

  void _notify(String message, {bool isError = false}) {
    if (!mounted) return;
    showAppSnackBar(context, message, isError: isError);
  }

  Future<void> _handleNotificationTap(NotificationModel notif) async {
    if (!notif.isRead) {


      await _markAsRead(notif.id);
    }
    if (!mounted) return;
    final String? route = notificationRoute(notif);
    if (route != null) context.go(route);
  }

  @override
  Widget build(BuildContext context) {
    final double sidePadding =
        MediaQuery.sizeOf(context).width < 600 ? 16 : 24;
    return Column(
      children: [
        Container(
          color: Theme.of(context).scaffoldBackgroundColor,
          padding: EdgeInsets.fromLTRB(sidePadding, 16, sidePadding, 0),
          child: Center(
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 820),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
              Wrap(
                spacing: 12,
                runSpacing: 12,
                crossAxisAlignment: WrapCrossAlignment.center,
                children: [
                  if (_unreadCount > 0)
                    AppBadge(
                      label: '$_unreadCount unread',
                      variant: AppBadgeVariant.gold,
                    ),
                  if (_notifications.isNotEmpty)
                    AppButton(
                      label: 'Mark all read',
                      icon: Icons.done_all,
                      variant: AppButtonVariant.outline,
                      onPressed: _markAllRead,
                    ),
                ],
              ),
              const SizedBox(height: 16),
              TabBar(
                controller: _tabController,
                indicatorColor: AppColors.gold,
                labelColor: AppColors.gold,
                unselectedLabelColor: AppColors.textMuted,
                tabs: const [
                  Tab(text: 'Inbox'),
                  Tab(text: 'Settings'),
                  Tab(text: 'Advanced'),
                  ],
                ),
              ],
            ),
          ),
        ),
        ),


        Expanded(
          child: TabBarView(
            controller: _tabController,
            children: [
              NotificationsInboxTab(
                isLoading: _isLoading,
                loadError: _loadError,
                notifications: _notifications,
                onRefresh: _fetchNotifications,
                onNotificationTap: _handleNotificationTap,
                onMarkRead: _markAsRead,
                onOpenSettings: () => _tabController.animateTo(1),
              ),
              if (!_settingsLoaded)
                Center(
                  child: _settingsFailed
                      ? AppErrorState(
                          title: 'Settings could not be loaded',
                          message: 'Check your connection and try again.',
                          retryLabel: 'Try again',
                          onRetry: _fetchSettings,
                        )
                      : const CircularProgressIndicator(),
                )
              else
                NotificationsSettingsTab(
                masterEnabled: _masterEnabled,
                inAppEnabled: _inAppEnabled,
                pushEnabled: _pushEnabled,
                soundEnabled: _soundEnabled,
                desktopNativeEnabled: _desktopNativeEnabled,
                badgeEnabled: _badgeEnabled,
                previewEnabled: _previewEnabled,
                soundVolume: _soundVolume,
                durationSeconds: _durationSeconds,
                dnd: _dnd,
                quietHoursEnabled: _quietHoursEnabled,
                quietHoursStart: _quietHoursStart,
                quietHoursEnd: _quietHoursEnd,
                categorySettings: _categorySettings,
                guilds: _guildCtrl.guilds,
                selectedGuildId: _selectedGuildId,
                serverMuted: _serverMuted,
                serverEvents: _serverEvents,
                serverTournaments: _serverTournaments,
                serverMentions: _serverMentions,
                isLoadingServerPrefs: _isLoadingServerPrefs,
                isSavingServerPrefs: _isSavingServerPrefs,
                isSavingSettings: _isSavingSettings,
                lastSavedLabel: _lastSavedLabel,
                pushSupported: _pushSupported,
                pushPermissionLabel: _pushPermissionLabel,
                pushTokenPreview: _pushTokenPreview,
                thisDeviceRegistered: _thisDeviceRegistered,
                fcmServerConfigured: _diag['fcmConfigured'] == true,
                registeredDeviceCount: _diag['tokenCount'] is int
                    ? _diag['tokenCount'] as int
                    : 0,
                onMasterChanged: (v) {
                  setState(() => _masterEnabled = v);
                  _scheduleSettingsSave();
                  if (!v) {
                    unawaited(NotificationDisplayService.instance.cancelAll());
                  }
                },
                onPushChanged: (v) => unawaited(_onPushToggled(v)),
                onInAppChanged: (v) {
                  setState(() => _inAppEnabled = v);
                  _scheduleSettingsSave();
                },
                onSoundChanged: (v) {
                  setState(() => _soundEnabled = v);
                  _scheduleSettingsSave();
                },
                onDesktopNativeChanged: (v) {
                  setState(() => _desktopNativeEnabled = v);
                  _scheduleSettingsSave();
                },
                onBadgeChanged: (v) {
                  setState(() => _badgeEnabled = v);
                  _scheduleSettingsSave();
                },
                onPreviewChanged: (v) {
                  setState(() => _previewEnabled = v);
                  _scheduleSettingsSave();
                },
                onSoundVolumeChanged: (v) {
                  setState(() => _soundVolume = v);
                  _scheduleSettingsSave();
                },
                onDurationChanged: (v) {
                  setState(() => _durationSeconds = v.round());
                  _scheduleSettingsSave();
                },
                onDndChanged: (v) {
                  setState(() => _dnd = v);
                  _scheduleSettingsSave();
                },
                onQuietHoursChanged: (v) {
                  setState(() => _quietHoursEnabled = v);
                  _scheduleSettingsSave();
                },
                onQuietHoursStartChanged: (v) {
                  setState(() => _quietHoursStart = v);
                  _scheduleSettingsSave();
                },
                onQuietHoursEndChanged: (v) {
                  setState(() => _quietHoursEnd = v);
                  _scheduleSettingsSave();
                },
                onCategoryChanged: (key, value) {
                  setState(() => _categorySettings[key] = value);
                  _scheduleSettingsSave();
                },
                onRequestPushPermission: () => unawaited(_requestPushPermission()),
                onOpenSystemSettings: () => unawaited(_openSystemSettings()),
                onReregisterDevice: () => unawaited(_reregisterDevice()),
                onGuildSelected: (val) {
                  setState(() => _selectedGuildId = val);
                  _fetchServerPreferences(val);
                },
                onServerMutedChanged: (v) => setState(() => _serverMuted = v),
                onServerEventsChanged: (v) =>
                    setState(() => _serverEvents = v),
                onServerTournamentsChanged: (v) =>
                    setState(() => _serverTournaments = v),
                onServerMentionsChanged: (v) =>
                    setState(() => _serverMentions = v),
                onSaveServerPreferences: _saveServerPreferences,
                onSaveSettings: () => unawaited(_saveSettings()),
                onSendServerTest: _sendServerTest,
                onSendLocalTest: _sendLocalTest,
              ),
              NotificationsAdvancedTab(
                isLoadingAdvanced: _isLoadingAdvanced,
                unreadCount: _unreadCount,
                guildChannels:
                    _guildCtrl.currentGuild?.channels ?? <dynamic>[],
                // The channel list comes from the current guild, so the
                // guild id handed to level/mute writes must be that same
                // guild — previously the (possibly different) settings-tab
                // selection was used and writes landed on the wrong guild.
                selectedGuildId: _guildCtrl.currentGuild?.id ?? _selectedGuildId,
                levels: _levels,
                mutes: _mutes,
                diag: _diag,
                onRefresh: _fetchAdvanced,
                onRefreshUnread: _fetchUnread,
                onRefreshDiagnostics: _fetchDiagnostics,
                onDeleteHistory: _deleteHistory,
                onSetLevel: _setLevel,
                onSetMute: _setMute,
                onReset: _resetSettings,
              ),
            ],
          ),
        ),
      ],
    );
  }
}
