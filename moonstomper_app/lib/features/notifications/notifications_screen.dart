import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:http/http.dart' as http;
import 'package:local_notifier/local_notifier.dart';
import 'package:go_router/go_router.dart';
import '../../core/api/api_client.dart';
import '../../core/api/api_endpoints.dart';
import '../../core/storage/local_storage.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_spacing.dart';
import '../../models/notification_model.dart';
import '../../state/guild_controller.dart';
import '../../widgets/app_badge.dart';
import '../../widgets/app_button.dart';
import '../../widgets/app_snackbar.dart';
import 'notification_parsers.dart';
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
  bool _isSavingSettings = false;


  bool _masterEnabled = true;
  bool _inAppEnabled = true;
  bool _pushEnabled = true;
  bool _soundEnabled = true;
  bool _dnd = false;
  bool _quietHoursEnabled = false;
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


  http.Client? _notificationStreamClient;
  StreamSubscription<String>? _notificationStreamSub;
  Timer? _notificationReconnectTimer;

  @override
  void initState() {
    super.initState();
    _tabController = TabController(length: 3, vsync: this);
    _fetchNotifications();
    _fetchSettings();
    _initServerPreferences();
    _fetchAdvanced();
    _startNotificationStream();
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
    _notificationReconnectTimer?.cancel();
    _notificationStreamSub?.cancel();
    _notificationStreamClient?.close();
    _tabController.dispose();
    super.dispose();
  }

  Future<void> _fetchNotifications() async {
    setState(() => _isLoading = true);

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
      } else {
        if (mounted) setState(() => _isLoading = false);
      }
    } catch (_) {
      if (mounted) setState(() => _isLoading = false);
    }
  }

  Future<void> _fetchSettings() async {
    try {
      final dynamic res = await ApiClient.instance
          .get(ApiEndpoints.notificationsSettings, useCache: false);
      if (res is Map<String, dynamic> && mounted) {
        final NotificationSettingsValues v = parseNotificationSettings(res);
        setState(() {
          _masterEnabled = v.masterEnabled;
          _inAppEnabled = v.inAppEnabled;
          _pushEnabled = v.pushEnabled;
          _soundEnabled = v.soundEnabled;
          _dnd = v.dnd;
          _quietHoursEnabled = v.quietHoursEnabled;
          for (final entry in v.categories.entries) {
            _categorySettings[entry.key] = entry.value;
          }
        });
      }
    } catch (_) {}
  }

  Future<void> _saveSettings() async {
    setState(() => _isSavingSettings = true);
    try {
      final Map<String, dynamic> body = buildNotificationSettingsPayload(
        masterEnabled: _masterEnabled,
        inAppEnabled: _inAppEnabled,
        pushEnabled: _pushEnabled,
        soundEnabled: _soundEnabled,
        dnd: _dnd,
        quietHoursEnabled: _quietHoursEnabled,
        categorySettings: _categorySettings,
      );

      await ApiClient.instance
          .post(ApiEndpoints.notificationsSettings, body: body);
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
              content: Text('Notification settings updated successfully.')),
        );
      }
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Failed to save settings: $e')),
        );
      }
    } finally {
      if (mounted) setState(() => _isSavingSettings = false);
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
              content: Text('Server notification preferences saved!')),
        );
      }
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Failed to save server preferences: $e')),
        );
      }
    } finally {
      if (mounted) setState(() => _isSavingServerPrefs = false);
    }
  }

  Future<void> _sendTestNotification() async {
    try {
      await ApiClient.instance.post(
        '/api/notifications/test',
        body: <String, dynamic>{
          'title': 'Test Push Notification',
          'message': 'Real-time notification pipeline verified end to end.',
          'category': 'system'
        },
      );
      if (Platform.isWindows) {


        await LocalNotifier.instance.setup(appName: 'MoonStomper');
        await LocalNotification(
          title: 'Test Push Notification',
          body: 'Real-time notification pipeline verified end to end.',
        ).show();
      }
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
              content: Text(
                  'Dispatched test notification to active device listeners.')),
        );
      }
      await _fetchNotifications();
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Test notification failed: $e')),
        );
      }
    }
  }

  Future<void> _markAllRead() async {
    try {
      await ApiClient.instance.post(
        ApiEndpoints.notificationsReadAll,
        body: <String, dynamic>{'all': true},
      );
      await _fetchNotifications();
    } catch (_) {}
  }

  Future<void> _markAsRead(String id) async {
    try {
      await ApiClient.instance.post(
        ApiEndpoints.notificationRead(id),
        body: <String, dynamic>{'id': id},
      );
      await _fetchNotifications();
    } catch (_) {}
  }

  void _startNotificationStream() {
    _notificationStreamSub?.cancel();
    _notificationStreamClient?.close();
    final String? token =
        LocalStorage.instance.getSecureToken('auth_token');
    if (token == null || token.isEmpty) return;

    final Uri uri = Uri.parse(
      '${ApiClient.instance.baseUrl}${ApiEndpoints.notificationsStream}',
    );
    final http.Client client = http.Client();
    _notificationStreamClient = client;
    final http.Request request = http.Request('GET', uri)
      ..headers.addAll(<String, String>{
        'Accept': 'text/event-stream',
        'Cache-Control': 'no-cache',
        'Authorization': 'Bearer $token',
        'Cookie': 'jwt_token=$token',
      });

    client.send(request).then((http.StreamedResponse response) {
      if (response.statusCode != 200) {
        client.close();
        _scheduleNotificationReconnect();
        return;
      }
      _notificationStreamSub = response.stream
          .transform(const Utf8Decoder(allowMalformed: true))
          .transform(const LineSplitter())
          .listen(
        (String line) {
          if (!line.startsWith('data: ') || !mounted) return;
          final String payload = line.substring(6).trim();
          if (payload.isEmpty || payload == ': ping') return;
          try {
            final dynamic decoded = jsonDecode(payload);
            if (decoded is! Map<String, dynamic>) return;
            final String type = decoded['type']?.toString() ?? '';
            if (type == 'state') {
              final dynamic unread = decoded['unread'];
              if (unread is num) {
                setState(() => _unreadCount = unread.toInt());
              }
            } else if (type == 'notif') {
              _fetchNotifications();
              _fetchUnread();
            }
          } catch (_) {}
        },
        onError: (_) => _scheduleNotificationReconnect(),
        onDone: () => _scheduleNotificationReconnect(),
        cancelOnError: true,
      );
    }).catchError((dynamic _) {
      client.close();
      _scheduleNotificationReconnect();
    });
  }

  void _scheduleNotificationReconnect() {
    if (!mounted) return;
    _notificationReconnectTimer?.cancel();
    _notificationReconnectTimer = Timer(const Duration(seconds: 5), () {
      if (mounted) _startNotificationStream();
    });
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
    } catch (_) {}
  }

  Future<void> _deleteHistory() async {
    final bool? confirm = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Clear notification history?'),
        content: const Text('This removes all notification history for your account.'),
        actions: <Widget>[
          TextButton(
            onPressed: () => Navigator.of(ctx).pop(false),
            child: const Text('Cancel'),
          ),
          TextButton(
            onPressed: () => Navigator.of(ctx).pop(true),
            style: TextButton.styleFrom(foregroundColor: AppColors.crimson),
            child: const Text('Clear'),
          ),
        ],
      ),
    );
    if (confirm != true || !mounted) return;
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

  Future<void> _setLevel(String channelId, String level) async {
    final String? guildId = _selectedGuildId;
    if (guildId == null || channelId.isEmpty) return;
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

  Future<void> _setMute(String channelId, bool muted) async {
    final String? guildId = _selectedGuildId;
    if (guildId == null || channelId.isEmpty) return;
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
    final bool? confirm = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Reset notification settings?'),
        content: const Text('All notification preferences return to defaults.'),
        actions: <Widget>[
          TextButton(
            onPressed: () => Navigator.of(ctx).pop(false),
            child: const Text('Cancel'),
          ),
          TextButton(
            onPressed: () => Navigator.of(ctx).pop(true),
            child: const Text('Reset'),
          ),
        ],
      ),
    );
    if (confirm != true || !mounted) return;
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


    if (notif.channelId != null && notif.channelId!.isNotEmpty) {
      context.go('/community-chat');
    } else if (notif.pageSlug != null && notif.pageSlug!.isNotEmpty) {
      context.go('/wiki');
    } else if (notif.eventId != null && notif.eventId!.isNotEmpty) {
      context.go('/tournaments?eventId=${notif.eventId}');
    } else if (notif.type == 'event') {
      context.go('/events');
    } else if (notif.type == 'vacation') {
      context.go('/profile');
    }
  }

  @override
  Widget build(BuildContext context) {
    return Column(
      children: [

        Container(
          color: AppColors.darkSurface,
          padding: AppSpacing.pageHeader,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  const Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text('Notification Center',
                            style: TextStyle(
                                fontSize: 22, fontWeight: FontWeight.w700)),
                        SizedBox(height: 4),
                        Text(
                            'Guild mentions, event reminders, and vacation alerts.',
                            style: TextStyle(
                                fontSize: 13,
                                color: AppColors.textSecondaryDark)),
                      ],
                    ),
                  ),
                  if (_unreadCount > 0)
                    AppBadge(
                      label: '$_unreadCount unread',
                      variant: AppBadgeVariant.gold,
                    ),
                  if (_notifications.isNotEmpty) ...[
                    const SizedBox(width: 12),
                    AppButton(
                      label: 'Mark All Read',
                      icon: Icons.done_all,
                      variant: AppButtonVariant.outline,
                      onPressed: _markAllRead,
                    ),
                  ],
                ],
              ),
              const SizedBox(height: 16),
              TabBar(
                controller: _tabController,
                indicatorColor: AppColors.gold,
                labelColor: AppColors.gold,
                unselectedLabelColor: AppColors.textMutedDark,
                tabs: const [
                  Tab(
                      icon: Icon(Icons.notifications_active, size: 18),
                      text: 'Inbox & Activity'),
                  Tab(
                      icon: Icon(Icons.tune, size: 18),
                      text: 'Notification Settings'),
                  Tab(
                      icon: Icon(Icons.settings_input_component, size: 18),
                      text: 'Advanced'),
                ],
              ),
            ],
          ),
        ),


        Expanded(
          child: TabBarView(
            controller: _tabController,
            children: [
              NotificationsInboxTab(
                isLoading: _isLoading,
                notifications: _notifications,
                onRefresh: _fetchNotifications,
                onNotificationTap: _handleNotificationTap,
                onMarkRead: _markAsRead,
              ),
              NotificationsSettingsTab(
                masterEnabled: _masterEnabled,
                inAppEnabled: _inAppEnabled,
                pushEnabled: _pushEnabled,
                soundEnabled: _soundEnabled,
                dnd: _dnd,
                quietHoursEnabled: _quietHoursEnabled,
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
                onMasterChanged: (v) =>
                    setState(() => _masterEnabled = v),
                onPushChanged: (v) => setState(() => _pushEnabled = v),
                onInAppChanged: (v) => setState(() => _inAppEnabled = v),
                onSoundChanged: (v) => setState(() => _soundEnabled = v),
                onDndChanged: (v) => setState(() => _dnd = v),
                onQuietHoursChanged: (v) =>
                    setState(() => _quietHoursEnabled = v),
                onCategoryChanged: (key, value) =>
                    setState(() => _categorySettings[key] = value),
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
                onSaveSettings: _saveSettings,
                onSendTestNotification: _sendTestNotification,
              ),
              NotificationsAdvancedTab(
                isLoadingAdvanced: _isLoadingAdvanced,
                unreadCount: _unreadCount,
                guildChannels:
                    _guildCtrl.currentGuild?.channels ?? <dynamic>[],
                selectedGuildId: _selectedGuildId,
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
