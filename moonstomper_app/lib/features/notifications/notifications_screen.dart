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
import '../../core/utils/formatters.dart';
import '../../models/notification_model.dart';
import '../../state/guild_controller.dart';
import '../../widgets/app_badge.dart';
import '../../widgets/app_button.dart';
import '../../widgets/app_card.dart';
import '../../widgets/empty_state.dart';
import 'notification_parsers.dart';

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
  final Map<String, bool> _categorySettings = <String, bool>{
    'events': true,
    'tournaments': true,
    'announcement': true,
    'wiki': true,
    'membership_requests': true,
    'join_request_decisions': true,
    'mention': true,
    'dm': true,
    'system': true,
    'app_updates': true,
  };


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
        final Map<String, dynamic> s =
            (res['settings'] as Map<String, dynamic>?) ?? res;
        setState(() {
          _masterEnabled = s['masterEnabled'] ?? s['enabled'] ?? true;
          _inAppEnabled = s['inAppEnabled'] ?? s['in_app_enabled'] ?? true;
          _pushEnabled = s['mobilePushEnabled'] ?? s['push_enabled'] ?? true;
          _soundEnabled = s['soundEnabled'] ?? s['sound_enabled'] ?? true;

          final dynamic sr = s['smartRules'];
          if (sr is Map) {
            _dnd = sr['dnd'] == true;
            if (sr['quietHours'] is Map) {
              _quietHoursEnabled = sr['quietHours']['enabled'] == true;
            }
          } else {
            _dnd = s['dnd_enabled'] == true;
          }

          final dynamic cats = s['categories'];
          if (cats is Map) {
            for (final String k in _categorySettings.keys) {
              if (cats[k] is Map) {
                _categorySettings[k] = cats[k]['enabled'] != false;
              } else if (cats[k] is bool) {
                _categorySettings[k] = cats[k];
              }
            }
          }
        });
      }
    } catch (_) {}
  }

  Future<void> _saveSettings() async {
    setState(() => _isSavingSettings = true);
    try {
      final Map<String, dynamic> body = <String, dynamic>{
        'masterEnabled': _masterEnabled,
        'inAppEnabled': _inAppEnabled,
        'mobilePushEnabled': _pushEnabled,
        'soundEnabled': _soundEnabled,
        'smartRules': <String, dynamic>{
          'dnd': _dnd,
          'quietHours': <String, dynamic>{'enabled': _quietHoursEnabled},
        },
        'categories': <String, dynamic>{
          for (final entry in _categorySettings.entries)
            entry.key: <String, dynamic>{'enabled': entry.value}
        }
      };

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
        setState(() {
          _serverMuted = p['isMuted'] == true;
          _serverEvents = p['eventsEnabled'] != false;
          _serverTournaments = p['tournamentsEnabled'] != false;
          _serverMentions = p['mentionsEnabled'] != false;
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
        body: <String, dynamic>{
          'isMuted': _serverMuted,
          'eventsEnabled': _serverEvents,
          'tournamentsEnabled': _serverTournaments,
          'mentionsEnabled': _serverMentions,
        },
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
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text(message),
        backgroundColor: isError ? AppColors.crimson : AppColors.jade,
      ),
    );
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
          padding: const EdgeInsets.fromLTRB(24, 16, 24, 0),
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
              _buildInboxTab(),
              _buildSettingsTab(),
              _buildAdvancedTab(),
            ],
          ),
        ),
      ],
    );
  }

  Widget _buildInboxTab() {
    return RefreshIndicator(
      onRefresh: _fetchNotifications,
      child: SingleChildScrollView(
        padding: const EdgeInsets.all(24.0),
        child: Center(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 820),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                if (_isLoading) ...[
                  const Center(child: CircularProgressIndicator()),
                ] else if (_notifications.isEmpty) ...[
                  const EmptyState(
                    icon: Icons.notifications_none,
                    title: 'No Notifications',
                    message:
                        'You are completely caught up! New guild mentions and announcements will appear here.',
                  ),
                ] else ...[
                  ListView.separated(
                    shrinkWrap: true,
                    physics: const NeverScrollableScrollPhysics(),
                    itemCount: _notifications.length,
                    separatorBuilder: (_, __) => const SizedBox(height: 10),
                    itemBuilder: (context, idx) {
                      final NotificationModel notif = _notifications[idx];
                      return InkWell(
                        onTap: () => _handleNotificationTap(notif),
                        borderRadius: BorderRadius.circular(8),
                        child: AppCard(
                          borderColor: notif.isRead ? null : AppColors.gold,
                          backgroundColor: notif.isRead
                              ? null
                              : AppColors.goldGlow.withValues(alpha: 0.08),
                          child: Row(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Container(
                                padding: const EdgeInsets.all(8),
                                decoration: BoxDecoration(
                                  color: notif.isRead
                                      ? AppColors.darkCardHover
                                      : AppColors.goldGlow,
                                  shape: BoxShape.circle,
                                ),
                                child: Icon(
                                  notif.type == 'mention'
                                      ? Icons.alternate_email
                                      : (notif.type == 'event'
                                          ? Icons.calendar_today
                                          : Icons.notifications),
                                  size: 18,
                                  color: notif.isRead
                                      ? AppColors.textMutedDark
                                      : AppColors.gold,
                                ),
                              ),
                              const SizedBox(width: 14),
                              Expanded(
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    Row(
                                      children: [
                                        Expanded(
                                          child: Text(
                                            notif.title,
                                            style: TextStyle(
                                              fontWeight: notif.isRead
                                                  ? FontWeight.w500
                                                  : FontWeight.w700,
                                              fontSize: 14,
                                            ),
                                          ),
                                        ),
                                        Text(
                                          Formatters.timeAgo(notif.createdAt),
                                          style: const TextStyle(
                                              fontSize: 11,
                                              color: AppColors.textMutedDark),
                                        ),
                                      ],
                                    ),
                                    const SizedBox(height: 4),
                                    Text(
                                      notif.message,
                                      style: const TextStyle(
                                          fontSize: 13,
                                          color: AppColors.textSecondaryDark,
                                          height: 1.35),
                                    ),
                                    if (notif.channelId != null) ...[
                                      const SizedBox(height: 6),
                                      const Row(
                                        children: [
                                          Icon(Icons.arrow_forward,
                                              size: 12, color: AppColors.gold),
                                          SizedBox(width: 4),
                                          Text('Tap to jump to conversation',
                                              style: TextStyle(
                                                  fontSize: 11,
                                                  color: AppColors.gold)),
                                        ],
                                      ),
                                    ],
                                  ],
                                ),
                              ),
                              if (!notif.isRead) ...[
                                IconButton(
                                  icon: const Icon(Icons.check,
                                      size: 16, color: AppColors.gold),
                                  tooltip: 'Mark read',
                                  onPressed: () => _markAsRead(notif.id),
                                ),
                              ],
                            ],
                          ),
                        ),
                      );
                    },
                  ),
                ],
              ],
            ),
          ),
        ),
      ),
    );
  }

  static const Map<String, Map<String, String>> _categoryMeta =
      <String, Map<String, String>>{
    'events': {
      'title': 'Event Announcements & Reminders',
      'desc':
          'Raid schedules, session start warnings, and event RSVP confirmations.',
    },
    'tournaments': {
      'title': 'Tournaments & Brackets',
      'desc':
          'Match pairings, bracket advancements, and tournament result announcements.',
    },
    'announcement': {
      'title': 'Server & Community Announcements',
      'desc': 'Broadcast news and important community announcements.',
    },
    'wiki': {
      'title': 'Wiki Articles & Updates',
      'desc': 'New wiki pages, major edits, and community knowledge updates.',
    },
    'membership_requests': {
      'title': 'Server Membership Requests',
      'desc':
          'Alerts for server leaders when a user requests to join their guild.',
    },
    'join_request_decisions': {
      'title': 'Join Request Approvals & Invites',
      'desc':
          'Notifications when your membership request is approved or rejected.',
    },
    'mention': {
      'title': 'Mentions & Direct Pings',
      'desc':
          'When someone @mentions you or your role directly in text channels.',
    },
    'dm': {
      'title': 'Direct Messages & Whispers',
      'desc': 'Private 1-on-1 communications and direct whispers.',
    },
    'system': {
      'title': 'System & Security Alerts',
      'desc':
          'Critical infrastructure notices, account security alerts, and error reports.',
    },
    'app_updates': {
      'title': 'Application & Client Updates',
      'desc': 'New MoonStomper releases, version rollouts, and patch notes.',
    },
  };

  Widget _buildSettingsTab() {
    return SingleChildScrollView(
      padding: const EdgeInsets.all(24.0),
      child: Center(
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 820),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              AppCard(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const Row(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      children: [
                        Text('Master Delivery Switches',
                            style: TextStyle(
                                fontWeight: FontWeight.w700, fontSize: 16)),
                        AppBadge(
                            label: 'ACTIVE', variant: AppBadgeVariant.gold),
                      ],
                    ),
                    const SizedBox(height: 14),
                    SwitchListTile(
                      title: const Text('Enable All Notifications'),
                      subtitle: const Text(
                          'Global master killswitch for all push, in-app, and audio alerts.'),
                      value: _masterEnabled,
                      activeThumbColor: AppColors.gold,
                      onChanged: (v) => setState(() => _masterEnabled = v),
                    ),
                    SwitchListTile(
                      title:
                          const Text('Push Notifications (Mobile / Desktop)'),
                      subtitle: const Text(
                          'Background push alerts via FCM and OS tray notifications.'),
                      value: _pushEnabled,
                      activeThumbColor: AppColors.gold,
                      onChanged: _masterEnabled
                          ? (v) => setState(() => _pushEnabled = v)
                          : null,
                    ),
                    SwitchListTile(
                      title: const Text('In-App Toasts & Banners'),
                      subtitle: const Text(
                          'Show visual toast alerts while using the application.'),
                      value: _inAppEnabled,
                      activeThumbColor: AppColors.gold,
                      onChanged: _masterEnabled
                          ? (v) => setState(() => _inAppEnabled = v)
                          : null,
                    ),
                    SwitchListTile(
                      title: const Text('Notification Sound'),
                      subtitle: const Text(
                          'Play sound chime when high-priority notifications arrive.'),
                      value: _soundEnabled,
                      activeThumbColor: AppColors.gold,
                      onChanged: _masterEnabled
                          ? (v) => setState(() => _soundEnabled = v)
                          : null,
                    ),
                  ],
                ),
              ),
              const SizedBox(height: 16),
              AppCard(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const Text('Server-Specific Notification Overrides',
                        style: TextStyle(
                            fontWeight: FontWeight.w700, fontSize: 16)),
                    const SizedBox(height: 6),
                    const Text(
                      'Customize alert behavior for individual Discord servers without affecting global settings.',
                      style: TextStyle(
                          fontSize: 13, color: AppColors.textSecondaryDark),
                    ),
                    const SizedBox(height: 14),
                    if (_guildCtrl.guilds.isEmpty) ...[
                      const Text('No connected servers found.',
                          style: TextStyle(color: AppColors.textMutedDark)),
                    ] else ...[
                      DropdownButtonFormField<String>(
                        initialValue: _selectedGuildId,
                        decoration: const InputDecoration(
                          labelText: 'Select Discord Server',
                          prefixIcon: Icon(Icons.dns, color: AppColors.gold),
                        ),
                        dropdownColor: AppColors.darkSurface,
                        items: _guildCtrl.guilds
                            .map((g) => DropdownMenuItem(
                                  value: g.id,
                                  child: Text(g.name),
                                ))
                            .toList(),
                        onChanged: (val) {
                          if (val != null) {
                            setState(() => _selectedGuildId = val);
                            _fetchServerPreferences(val);
                          }
                        },
                      ),
                      const SizedBox(height: 14),
                      if (_isLoadingServerPrefs) ...[
                        const Center(
                            child: Padding(
                                padding: EdgeInsets.all(12),
                                child: CircularProgressIndicator())),
                      ] else ...[
                        SwitchListTile(
                          title: const Text('Mute Entire Server'),
                          subtitle: const Text(
                              'Suppress all notifications, badges, and sounds from this server.'),
                          value: _serverMuted,
                          activeThumbColor: AppColors.crimson,
                          onChanged: (v) => setState(() => _serverMuted = v),
                        ),
                        SwitchListTile(
                          title: const Text('Event Alerts for this Server'),
                          subtitle: const Text(
                              'Receive event schedules and start alerts for this server.'),
                          value: _serverEvents,
                          activeThumbColor: AppColors.gold,
                          onChanged: _serverMuted
                              ? null
                              : (v) => setState(() => _serverEvents = v),
                        ),
                        SwitchListTile(
                          title:
                              const Text('Tournament Alerts for this Server'),
                          subtitle: const Text(
                              'Receive match pairing and bracket updates for this server.'),
                          value: _serverTournaments,
                          activeThumbColor: AppColors.gold,
                          onChanged: _serverMuted
                              ? null
                              : (v) => setState(() => _serverTournaments = v),
                        ),
                        SwitchListTile(
                          title: const Text('Mentions & Pings in this Server'),
                          subtitle: const Text(
                              'Receive direct @mentions in this server.'),
                          value: _serverMentions,
                          activeThumbColor: AppColors.gold,
                          onChanged: _serverMuted
                              ? null
                              : (v) => setState(() => _serverMentions = v),
                        ),
                        const SizedBox(height: 12),
                        Align(
                          alignment: Alignment.centerRight,
                          child: AppButton(
                            label: 'Save Server Overrides',
                            icon: Icons.bookmark_added,
                            variant: AppButtonVariant.secondary,
                            isLoading: _isSavingServerPrefs,
                            onPressed: _saveServerPreferences,
                          ),
                        ),
                      ],
                    ],
                  ],
                ),
              ),
              const SizedBox(height: 16),
              AppCard(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const Text('Category Subscriptions',
                        style: TextStyle(
                            fontWeight: FontWeight.w700, fontSize: 16)),
                    const SizedBox(height: 6),
                    const Text(
                      'Enable or disable notification categories across the entire application.',
                      style: TextStyle(
                          fontSize: 13, color: AppColors.textSecondaryDark),
                    ),
                    const SizedBox(height: 14),
                    for (final entry in _categorySettings.entries) ...[
                      CheckboxListTile(
                        title: Text(_categoryMeta[entry.key]?['title'] ??
                            entry.key.toUpperCase()),
                        subtitle: Text(_categoryMeta[entry.key]?['desc'] ??
                            'Receive alerts for ${entry.key}.'),
                        value: entry.value,
                        activeColor: AppColors.gold,
                        onChanged: (v) => setState(
                            () => _categorySettings[entry.key] = v ?? true),
                      ),
                    ],
                  ],
                ),
              ),
              const SizedBox(height: 16),
              AppCard(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const Text('Quiet Hours & Do Not Disturb',
                        style: TextStyle(
                            fontWeight: FontWeight.w700, fontSize: 16)),
                    const SizedBox(height: 14),
                    SwitchListTile(
                      title: const Text('Do Not Disturb (DND)'),
                      subtitle: const Text(
                          'Silence all non-urgent notifications immediately.'),
                      value: _dnd,
                      activeThumbColor: AppColors.gold,
                      onChanged: (v) => setState(() => _dnd = v),
                    ),
                    SwitchListTile(
                      title:
                          const Text('Scheduled Quiet Hours (22:00 – 08:00)'),
                      subtitle: const Text(
                          'Automatically suppress non-urgent alert chimes overnight.'),
                      value: _quietHoursEnabled,
                      activeThumbColor: AppColors.gold,
                      onChanged: (v) => setState(() => _quietHoursEnabled = v),
                    ),
                  ],
                ),
              ),
              const SizedBox(height: 24),
              Row(
                children: [
                  Expanded(
                    child: AppButton(
                      label: 'Save Preferences',
                      icon: Icons.save,
                      variant: AppButtonVariant.primary,
                      isLoading: _isSavingSettings,
                      onPressed: _saveSettings,
                    ),
                  ),
                  const SizedBox(width: 14),
                  AppButton(
                    label: 'Send Test Notification',
                    icon: Icons.send,
                    variant: AppButtonVariant.outline,
                    onPressed: _sendTestNotification,
                  ),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _buildAdvancedTab() {
    if (_isLoadingAdvanced) {
      return const Center(child: CircularProgressIndicator());
    }
    final List<dynamic> channels = (_guildCtrl.currentGuild?.channels ?? <dynamic>[])
        .where((dynamic c) => c.isVoice != true)
        .take(12)
        .toList();

    String levelFor(String channelId) {
      for (final Map<String, String> row in _levels) {
        if (row['guildId'] == _selectedGuildId && row['channelId'] == channelId) {
          return row['level'] ?? 'default';
        }
      }
      return 'default';
    }

    bool mutedFor(String channelId) => _mutes.any(
          (Map<String, String> row) =>
              row['guildId'] == _selectedGuildId &&
              row['channelId'] == channelId,
        );

    return RefreshIndicator(
      onRefresh: _fetchAdvanced,
      child: ListView(
        padding: const EdgeInsets.all(24),
        children: <Widget>[
          Center(
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 820),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: <Widget>[
                  AppCard(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: <Widget>[
                        Row(
                          children: <Widget>[
                            const Icon(Icons.mark_email_unread_outlined,
                                color: AppColors.gold),
                            const SizedBox(width: 10),
                            Text(
                              'Unread: $_unreadCount',
                              style: const TextStyle(
                                  fontSize: 16, fontWeight: FontWeight.w700),
                            ),
                            const Spacer(),
                            IconButton(
                              icon: const Icon(Icons.refresh),
                              tooltip: 'Refresh',
                              onPressed: _fetchUnread,
                            ),
                          ],
                        ),
                        const SizedBox(height: 8),
                        Align(
                          alignment: Alignment.centerLeft,
                          child: AppButton(
                            label: 'Clear notification history',
                            icon: Icons.delete_sweep,
                            variant: AppButtonVariant.danger,
                            onPressed: _deleteHistory,
                          ),
                        ),
                      ],
                    ),
                  ),
                  const SizedBox(height: 16),
                  AppCard(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: <Widget>[
                        const Text('Per-channel notification level',
                            style: TextStyle(
                                fontWeight: FontWeight.w700, fontSize: 16)),
                        const SizedBox(height: 4),
                        Text(
                          _selectedGuildId == null
                              ? 'No server selected.'
                              : 'Levels and mutes apply to the selected server.',
                          style: const TextStyle(fontSize: 12),
                        ),
                        const SizedBox(height: 12),
                        if (channels.isEmpty)
                          const Text('No text channels available.')
                        else
                          ...channels.map(
                            (dynamic channel) => Column(
                              children: <Widget>[
                                Row(
                                  children: <Widget>[
                                    Expanded(
                                      child: Text(
                                        '#${channel.name}',
                                        overflow: TextOverflow.ellipsis,
                                      ),
                                    ),
                                    DropdownButton<String>(
                                      value: levelFor(channel.id),
                                      items: const <DropdownMenuItem<String>>[
                                        DropdownMenuItem<String>(
                                            value: 'default',
                                            child: Text('Default')),
                                        DropdownMenuItem<String>(
                                            value: 'all', child: Text('All')),
                                        DropdownMenuItem<String>(
                                            value: 'mentions',
                                            child: Text('Mentions')),
                                        DropdownMenuItem<String>(
                                            value: 'none', child: Text('None')),
                                      ],
                                      onChanged: (String? value) {
                                        if (value != null) {
                                          _setLevel(channel.id, value);
                                        }
                                      },
                                    ),
                                  ],
                                ),
                                SwitchListTile(
                                  title: const Text('Mute this channel'),
                                  value: mutedFor(channel.id),
                                  activeThumbColor: AppColors.gold,
                                  onChanged: (bool value) =>
                                      _setMute(channel.id, value),
                                ),
                              ],
                            ),
                          ),
                      ],
                    ),
                  ),
                  const SizedBox(height: 16),
                  AppCard(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: <Widget>[
                        Row(
                          children: <Widget>[
                            const Icon(Icons.health_and_safety_outlined,
                                color: AppColors.jade),
                            const SizedBox(width: 10),
                            const Text('Push diagnostics',
                                style: TextStyle(
                                    fontWeight: FontWeight.w700, fontSize: 16)),
                            const Spacer(),
                            IconButton(
                              icon: const Icon(Icons.refresh),
                              tooltip: 'Refresh',
                              onPressed: _fetchDiagnostics,
                            ),
                          ],
                        ),
                        const SizedBox(height: 8),
                        Text('FCM configured: '
                            '${_diag['fcmConfigured'] == true ? 'Yes' : 'No'}'),
                        Text('Registered devices: ${_diag['tokenCount'] ?? 0}'),
                        const SizedBox(height: 12),
                        Align(
                          alignment: Alignment.centerLeft,
                          child: AppButton(
                            label: 'Reset notification settings',
                            icon: Icons.restore,
                            variant: AppButtonVariant.outline,
                            onPressed: _resetSettings,
                          ),
                        ),
                      ],
                    ),
                  ),
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }
}
