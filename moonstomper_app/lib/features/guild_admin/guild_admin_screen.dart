import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import '../../core/api/api_client.dart';
import '../../core/api/api_endpoints.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_spacing.dart';
import '../../models/guild_model.dart';
import '../../state/guild_controller.dart';
import '../../widgets/app_button.dart';
import '../../widgets/app_overlay.dart';
import '../../widgets/skeleton_loader.dart';
import 'guild_admin_overview_tabs.dart';
import 'guild_admin_parsers.dart';
import 'guild_admin_sections.dart';
import 'guild_admin_settings_tabs.dart';
import '../../core/theme/app_typography.dart';

class GuildAdminScreen extends StatefulWidget {
  const GuildAdminScreen({super.key});

  @override
  State<GuildAdminScreen> createState() => _GuildAdminScreenState();
}

class _GuildAdminScreenState extends State<GuildAdminScreen>
    with SingleTickerProviderStateMixin {
  late TabController _tabController;
  final GuildController _guildCtrl = GuildController.instance;

  Map<String, dynamic>? _overview;
  Map<String, dynamic>? _analytics;
  List<dynamic> _awayMembers = <dynamic>[];
  List<dynamic> _commandLogs = <dynamic>[];
  Map<String, dynamic> _modules = <String, dynamic>{
    'ai_chat': true,
    'nameplates': true,
    'events': true,
    'notifications': true,
  };
  Map<String, dynamic> _guildConfig = <String, dynamic>{};
  final TextEditingController _groqKeyController = TextEditingController();
  final TextEditingController _prefixController = TextEditingController(text: '!');
  final TextEditingController _languageController = TextEditingController(text: 'en');
  final TextEditingController _welcomeController = TextEditingController();
  final TextEditingController _leaveChannelController = TextEditingController();
  final TextEditingController _logChannelController = TextEditingController();


  Map<String, dynamic> _joiningPolicy = <String, dynamic>{
    'policy': 'request_to_join',
    'requiresReason': true
  };
  List<dynamic> _joinRequests = <dynamic>[];
  bool _isLoadingRequests = false;


  Map<String, dynamic> _serverNotificationPolicy = <String, dynamic>{
    'eventsEnabled': true,
    'tournamentsEnabled': true,
    'adminJoinRequestsEnabled': true,
    'systemAnnouncementsEnabled': true,
    'policyMode': 'recommended',
    'announcementChannelId': null,
  };
  bool _isSavingPolicy = false;

  bool _isLoading = true;
  List<GuildModel> _managedGuilds = <GuildModel>[];

  @override
  void initState() {
    super.initState();
    _tabController = TabController(length: 9, vsync: this);
    _loadAdminData();
  }

  @override
  void dispose() {
    _tabController.dispose();
    _groqKeyController.dispose();
    _prefixController.dispose();
    _languageController.dispose();
    _welcomeController.dispose();
    _leaveChannelController.dispose();
    _logChannelController.dispose();
    super.dispose();
  }

  /// Servers this user can manage. Manage must never be pinned to whichever
  /// server the chat picked first, so the current server is switched to a
  /// managed one when needed and the header offers a switcher.
  Future<void> _loadManagedGuilds() async {
    try {
      final dynamic res =
          await ApiClient.instance.get(ApiEndpoints.myGuilds, useCache: false);
      if (res is List<dynamic>) {
        _managedGuilds = res
            .whereType<Map<String, dynamic>>()
            .map((Map<String, dynamic> g) => GuildModel.fromJson(g))
            .where((GuildModel g) => g.id.isNotEmpty)
            .toList();
      }
    } catch (_) {}
    if (_managedGuilds.isEmpty) return;
    final String currentId = _guildCtrl.currentGuild?.id ?? '';
    if (!_managedGuilds.any((GuildModel g) => g.id == currentId)) {
      final GuildModel first = _managedGuilds.first;
      GuildModel pick = first;
      for (final GuildModel g in _guildCtrl.guilds) {
        if (g.id == first.id) pick = g;
      }
      await _guildCtrl.selectGuild(pick);
    }
  }

  Future<void> _loadAdminData() async {
    final GuildModel? guild = _guildCtrl.currentGuild;
    if (guild == null) {
      if (_guildCtrl.guilds.isEmpty) await _guildCtrl.fetchGuilds();
    }
    await _loadManagedGuilds();
    final String guildId = _guildCtrl.currentGuild?.id ?? '';
    if (guildId.isEmpty) {
      if (mounted) setState(() => _isLoading = false);
      return;
    }

    setState(() => _isLoading = true);

    try {
      final dynamic overviewRes =
          await ApiClient.instance.get(ApiEndpoints.guildOverview(guildId));
      final dynamic membersRes =
          await ApiClient.instance.get(ApiEndpoints.guildMembers(guildId));
      final dynamic logsRes =
          await ApiClient.instance.get(ApiEndpoints.guildCommands(guildId));
      final dynamic settingsRes =
          await ApiClient.instance.get(ApiEndpoints.guildSettings(guildId));
      dynamic analyticsRes;
      try {
        analyticsRes =
            await ApiClient.instance.get(ApiEndpoints.guildAnalytics(guildId));
      } catch (_) {}

      try {
        final dynamic jpRes =
            await ApiClient.instance.get('/api/guild/$guildId/joining-policy');
        if (jpRes is Map<String, dynamic> && jpRes['policy'] is Map) {
          _joiningPolicy = Map<String, dynamic>.from(jpRes['policy'] as Map);
        }
      } catch (_) {}

      try {
        final dynamic reqRes =
            await ApiClient.instance.get('/api/guild/$guildId/join-requests');
        if (reqRes is Map<String, dynamic> && reqRes['requests'] is List) {
          _joinRequests = reqRes['requests'] as List<dynamic>;
        }
      } catch (_) {}

      try {
        final dynamic npRes = await ApiClient.instance
            .get('/api/guild/$guildId/notifications/policy');
        if (npRes is Map<String, dynamic> && npRes['policy'] is Map) {
          _serverNotificationPolicy =
              Map<String, dynamic>.from(npRes['policy'] as Map);
        }
      } catch (_) {}

      if (mounted) {
        setState(() {
          if (overviewRes is Map<String, dynamic>) _overview = overviewRes;
          if (membersRes is List<dynamic>) {
            _awayMembers = membersRes;
          } else if (membersRes is Map<String, dynamic> && membersRes['members'] is List<dynamic>) {
            _awayMembers = membersRes['members'] as List<dynamic>;
          }
          if (logsRes is List<dynamic>) {
            _commandLogs = logsRes;
          } else if (logsRes is Map<String, dynamic> && logsRes['history'] is List<dynamic>) {
            _commandLogs = logsRes['history'] as List<dynamic>;
          }
          if (analyticsRes is Map<String, dynamic>) _analytics = analyticsRes;
          if (settingsRes != null &&
              settingsRes['modules'] is Map<String, dynamic>) {
            _modules = Map<String, dynamic>.from(settingsRes['modules'] as Map);
          }
          if (settingsRes is Map<String, dynamic> &&
              settingsRes['config'] is Map<String, dynamic>) {
            _guildConfig =
                Map<String, dynamic>.from(settingsRes['config'] as Map);
            _syncConfigControllers();
          }
          _isLoading = false;
        });
      }
    } catch (_) {
      if (mounted) setState(() => _isLoading = false);
    }
  }

  void _syncConfigControllers() {
    _prefixController.text = '${_guildConfig['prefix'] ?? '!'}';
    _languageController.text = '${_guildConfig['language'] ?? 'en'}';
    _welcomeController.text = '${_guildConfig['welcomeMessage'] ?? ''}';
    _leaveChannelController.text = '${_guildConfig['leave_channel_id'] ?? ''}';
    _logChannelController.text = '${_guildConfig['logChannel'] ?? ''}';
  }

  Future<void> _loadJoinRequests(String guildId) async {
    setState(() => _isLoadingRequests = true);
    try {
      final dynamic reqRes = await ApiClient.instance
          .get('/api/guild/$guildId/join-requests', useCache: false);
      if (reqRes is Map<String, dynamic> &&
          reqRes['requests'] is List &&
          mounted) {
        setState(() {
          _joinRequests = reqRes['requests'] as List<dynamic>;
        });
      }
    } catch (_) {
    } finally {
      if (mounted) setState(() => _isLoadingRequests = false);
    }
  }

  Future<void> _updateJoiningPolicy(String newPolicy) async {
    final String guildId = _guildCtrl.currentGuild?.id ?? '';
    if (guildId.isEmpty) return;
    try {
      final dynamic res = await ApiClient.instance.put(
        '/api/guild/$guildId/joining-policy',
        body: <String, dynamic>{
          'policy': newPolicy,
          'requiresReason': newPolicy == 'request_to_join',
        },
      );
      if (res is Map<String, dynamic> && res['success'] == true && mounted) {
        setState(() {
          _joiningPolicy['policy'] = newPolicy;
        });
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Server joining policy saved.')),
        );
      }
    } catch (e) {
            debugPrint(e.toString());
      if (mounted)
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text('Error. Try again.')));
    }
  }

  Future<void> _approveJoinRequest(String requestId) async {
    final String guildId = _guildCtrl.currentGuild?.id ?? '';
    if (guildId.isEmpty) return;
    try {
      final dynamic res = await ApiClient.instance.post(
        '/api/guild/$guildId/join-requests/$requestId/approve',
        body: <String, dynamic>{},
      );
      if (res is Map<String, dynamic> && res['success'] == true && mounted) {
        final String? invite = res['inviteUrl']?.toString();
        if (invite != null) {
          Clipboard.setData(ClipboardData(text: invite));
        }
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(invite != null
                ? 'Request approved! Invite link copied to clipboard: $invite'
                : 'Membership request approved!'),
          ),
        );
        _loadJoinRequests(guildId);
      }
    } catch (e) {
            debugPrint(e.toString());
      if (mounted)
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text('Approve failed. Try again.')));
    }
  }

  Future<void> _rejectJoinRequest(String requestId) async {
    final String guildId = _guildCtrl.currentGuild?.id ?? '';
    if (guildId.isEmpty) return;
    final TextEditingController reasonCtrl = TextEditingController();
    final String? reason = await showAppSheet<String>(
      context,
      title: 'Reject membership request',
      child: Padding(
        padding: const EdgeInsets.fromLTRB(20, 4, 20, 24),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: <Widget>[
            TextField(
              controller: reasonCtrl,
              decoration: const InputDecoration(
                labelText: 'Reason for rejection',
                hintText: 'Optional, sent to the member',
              ),
              maxLines: 2,
            ),
            const SizedBox(height: 20),
            AppButton(
              label: 'Reject request',
              variant: AppButtonVariant.danger,
              onPressed: () => Navigator.of(context).pop(reasonCtrl.text.trim()),
            ),
            const SizedBox(height: 8),
            AppButton(
              label: 'Cancel',
              variant: AppButtonVariant.ghost,
              onPressed: () => Navigator.of(context).pop(null),
            ),
          ],
        ),
      ),
    );
    reasonCtrl.dispose();
    if (reason == null) return;
    try {
      final dynamic res = await ApiClient.instance.post(
        '/api/guild/$guildId/join-requests/$requestId/reject',
        body: <String, dynamic>{'reason': reason},
      );
      if (res is Map<String, dynamic> && res['success'] == true && mounted) {
        ScaffoldMessenger.of(context)
            .showSnackBar(const SnackBar(content: Text('Request rejected.')));
        _loadJoinRequests(guildId);
      }
    } catch (e) {
            debugPrint(e.toString());
      if (mounted)
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text('Reject failed. Try again.')));
    }
  }

  Future<void> _saveNotificationPolicy() async {
    final String guildId = _guildCtrl.currentGuild?.id ?? '';
    if (guildId.isEmpty) return;
    setState(() => _isSavingPolicy = true);
    try {
      final dynamic res = await ApiClient.instance.put(
        '/api/guild/$guildId/notifications/policy',
        body: _serverNotificationPolicy,
      );
      if (res is Map<String, dynamic> && res['success'] == true && mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
              content: Text('Server notification policy saved.')),
        );
      }
    } catch (e) {
            debugPrint(e.toString());
      if (mounted)
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text('Error saving policy. Try again.')));
    } finally {
      if (mounted) setState(() => _isSavingPolicy = false);
    }
  }

  Future<void> _toggleModule(String moduleKey, bool value) async {
    final String guildId = _guildCtrl.currentGuild?.id ?? '';
    if (guildId.isEmpty) return;

    setState(() => _modules[moduleKey] = value);

    try {
      await ApiClient.instance.post(
        ApiEndpoints.guildSettings(guildId),
        body: <String, dynamic>{'modules': _modules},
      );
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Module "$moduleKey" updated.')),
        );
      }
    } catch (e) {
          debugPrint(e.toString());
      setState(() => _modules[moduleKey] = !value);
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Failed to update module. Try again.')),
        );
      }
    }
  }

  void _notify(String message, {bool isError = false}) {
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text(message),
        backgroundColor: isError ? AppColors.crimson : null,
      ),
    );
  }

  Future<bool> _confirm(String title, String message) {
    return showNamedLossConfirm(
      context,
      title: title,
      message: message,
      confirmLabel: 'Confirm',
    );
  }

  Future<void> _clearAway(dynamic member) async {
    final String guildId = _guildCtrl.currentGuild?.id ?? '';
    final String userId = GuildAdminParsers.awayMemberId(member);
    if (guildId.isEmpty || userId.isEmpty) return;
    if (!await _confirm(
        'End leave?', 'End this member\'s leave now?')) {
      return;
    }
    try {
      await ApiClient.instance.post(
        ApiEndpoints.guildVacationClear(guildId),
        body: <String, dynamic>{'targetUserId': userId},
      );
      await _loadAdminData();
      _notify('Away status cleared.');
    } catch (e) {
      _notify('Failed to clear away status: $e', isError: true);
    }
  }

  Future<void> _requestModule(String key, String label) async {
    final String guildId = _guildCtrl.currentGuild?.id ?? '';
    if (guildId.isEmpty || key.trim().isEmpty) return;
    if (!await _confirm('Request module?',
        'Send a request to the bot owner to enable $label for this server?')) {
      return;
    }
    try {
      await ApiClient.instance.post(
        ApiEndpoints.guildRequestModule(guildId),
        body: <String, dynamic>{
          'moduleKey': key.trim(),
          'moduleLabel': label.trim().isEmpty ? key.trim() : label.trim(),
        },
      );
      _notify('Request for $label sent to the bot owner.');
    } catch (e) {
      _notify('Failed to send module request: $e', isError: true);
    }
  }

  Future<void> _resolveModuleRequest(String key, bool approve) async {
    final String guildId = _guildCtrl.currentGuild?.id ?? '';
    if (guildId.isEmpty || key.trim().isEmpty) return;
    try {
      await ApiClient.instance.post(
        ApiEndpoints.guildResolveModuleRequest(guildId),
        body: <String, dynamic>{
          'moduleKey': key.trim(),
          'approve': approve,
        },
      );
      await _loadAdminData();
      _notify('Module request ${approve ? 'approved' : 'rejected'}.');
    } catch (e) {
      _notify('Failed to resolve module request: $e', isError: true);
    }
  }

  Future<void> _saveGuildConfig() async {
    final String guildId = _guildCtrl.currentGuild?.id ?? '';
    final String key = _groqKeyController.text.trim();
    if (guildId.isEmpty) return;
    try {
      await ApiClient.instance.post(
        ApiEndpoints.guildSettings(guildId),
        body: <String, dynamic>{
          'config': <String, dynamic>{
            'prefix': _prefixController.text.trim(),
            'language': _languageController.text.trim(),
            'welcomeMessage': _welcomeController.text,
            'leave_channel_id': _leaveChannelController.text.trim(),
            'logChannel': _logChannelController.text.trim(),
            if (key.isNotEmpty) 'groq_api_key': key,
          },
        },
      );
      _groqKeyController.clear();
      await _loadAdminData();
      _notify(key.isEmpty ? 'Server settings saved.' : 'Server settings and Groq key saved.');
    } catch (e) {
      _notify('Failed to save server settings: $e', isError: true);
    }
  }

  Future<void> _clearGuildKey() async {
    final String guildId = _guildCtrl.currentGuild?.id ?? '';
    if (guildId.isEmpty) return;
    if (!await _confirm('Remove stored server key?',
        'The server-wide Groq key will be deleted from this guild.')) {
      return;
    }
    try {
      await ApiClient.instance.post(
        ApiEndpoints.guildSettings(guildId),
        body: <String, dynamic>{
          'config': <String, dynamic>{'groq_api_key_clear': true},
        },
      );
      await _loadAdminData();
      _notify('Stored server key removed.');
    } catch (e) {
      _notify('Failed to remove server key: $e', isError: true);
    }
  }

  Future<void> _showModuleRequestDialog({required bool resolve}) async {
    final TextEditingController keyController = TextEditingController();
    final TextEditingController labelController = TextEditingController();
    try {
      final bool? submitted = await showDialog<bool>(
        context: context,
        builder: (ctx) => AlertDialog(
          title: Text(resolve ? 'Resolve module request' : 'Request a module'),
          content: Column(
            mainAxisSize: MainAxisSize.min,
            children: <Widget>[
              TextField(
                controller: keyController,
                decoration: const InputDecoration(labelText: 'Module key'),
              ),
              if (!resolve)
                TextField(
                  controller: labelController,
                  decoration: const InputDecoration(labelText: 'Display label'),
                ),
            ],
          ),
          actions: <Widget>[
            TextButton(
              onPressed: () => Navigator.of(ctx).pop(false),
              child: const Text('Cancel'),
            ),
            TextButton(
              onPressed: () => Navigator.of(ctx).pop(true),
              child: Text(resolve ? 'Review' : 'Send'),
            ),
          ],
        ),
      );
      if (submitted != true || !mounted) return;
      final String key = keyController.text.trim();
      if (key.isEmpty) {
        _notify('Module key is required.', isError: true);
        return;
      }
      if (resolve) {
        final bool? approved = await showDialog<bool>(
          context: context,
          builder: (ctx) => AlertDialog(
            title: const Text('Approve module request?'),
            content: Text('Module: $key'),
            actions: <Widget>[
              TextButton(
                onPressed: () => Navigator.of(ctx).pop(false),
                child: const Text('Reject'),
              ),
              TextButton(
                onPressed: () => Navigator.of(ctx).pop(true),
                child: const Text('Approve'),
              ),
            ],
          ),
        );
        if (approved != null) await _resolveModuleRequest(key, approved);
      } else {
        await _requestModule(key, labelController.text);
      }
    } finally {
      keyController.dispose();
      labelController.dispose();
    }
  }

  @override
  Widget build(BuildContext context) {
    final GuildModel? guild = _guildCtrl.currentGuild;

    return Column(
      children: [

        Container(
          color: AppColors.darkSurface,
          padding: AppSpacing.pageHeader,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  CircleAvatar(
                    radius: 20,
                    backgroundColor: AppColors.goldGlow,
                    child: Text(
                      guild?.name.isNotEmpty == true
                          ? guild!.name[0].toUpperCase()
                          : 'G',
                      style: const TextStyle(
                          fontWeight: FontWeight.bold, color: AppColors.gold),
                    ),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          guild?.name ?? 'Server Administration',
                          style: AppTypography.heading18Bold,
                          overflow: TextOverflow.ellipsis,
                          maxLines: 1,
                        ),
                        const Text(
                          'Leader Panel: Away Members, Module Configuration & Logs',
                          style: AppTypography.caption12Secondary,
                          overflow: TextOverflow.ellipsis,
                          maxLines: 2,
                        ),
                      ],
                    ),
                  ),
                  if (_managedGuilds.length > 1)
                    DropdownButton<String>(
                      value: _managedGuilds
                              .any((GuildModel g) => g.id == guild?.id)
                          ? guild?.id
                          : null,
                      hint: const Text('Server'),
                      underline: const SizedBox.shrink(),
                      items: _managedGuilds
                          .map((GuildModel g) => DropdownMenuItem<String>(
                                value: g.id,
                                child: Text(g.name,
                                    overflow: TextOverflow.ellipsis),
                              ))
                          .toList(),
                      onChanged: (String? id) async {
                        if (id == null || id == guild?.id) return;
                        GuildModel? pick;
                        for (final GuildModel g in _guildCtrl.guilds) {
                          if (g.id == id) pick = g;
                        }
                        pick ??= _managedGuilds
                            .firstWhere((GuildModel g) => g.id == id);
                        await _guildCtrl.selectGuild(pick);
                        if (mounted) await _loadAdminData();
                      },
                    ),
                ],
              ),
              const SizedBox(height: 16),
              TabBar(
                controller: _tabController,
                isScrollable: true,
                indicatorColor: AppColors.gold,
                labelColor: AppColors.gold,
                unselectedLabelColor: AppColors.textMutedDark,
                tabs: const [
                  Tab(icon: Icon(Icons.dashboard, size: 18), text: 'Overview'),
                  Tab(icon: Icon(Icons.group, size: 18), text: 'Members'),
                  Tab(icon: Icon(Icons.event, size: 18), text: 'Events'),
                  Tab(icon: Icon(Icons.card_giftcard, size: 18), text: 'Rewards'),
                  Tab(icon: Icon(Icons.confirmation_number, size: 18), text: 'Codes'),
                  Tab(
                      icon: Icon(Icons.notifications_active, size: 18),
                      text: 'Notifications'),
                  Tab(icon: Icon(Icons.toggle_on, size: 18), text: 'Modules'),
                  Tab(icon: Icon(Icons.settings, size: 18), text: 'Settings'),
                  Tab(icon: Icon(Icons.insights, size: 18), text: 'Insights'),
                ],
              ),
            ],
          ),
        ),


        Expanded(
          child: _isLoading
              ? const Center(
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      SkeletonLoader(width: 320, height: 40),
                      SizedBox(height: 12),
                      SkeletonLoader(width: 480, height: 120),
                    ],
                  ),
                )
              : TabBarView(
                  controller: _tabController,
                  children: [
                    GuildAdminOverviewTab(
                      memberCount: _overview?['memberCount'] ??
                          _guildCtrl.currentGuild?.memberCount ??
                          0,
                      awayMembersCount: _awayMembers.length,
                      channelName:
                          _guildCtrl.currentChannel?.name ?? 'general',
                    ),
                    GuildAdminSegmentedTab(
                      labels: const <String>['Joining & requests', 'Away'],
                      children: <Widget>[
                        GuildAdminJoiningRequestsTab(
                          joiningPolicy: _joiningPolicy,
                          isLoadingRequests: _isLoadingRequests,
                          joinRequests: _joinRequests,
                          onUpdatePolicy: _updateJoiningPolicy,
                          onRefreshRequests: () {
                            final String gid =
                                _guildCtrl.currentGuild?.id ?? '';
                            if (gid.isNotEmpty) _loadJoinRequests(gid);
                          },
                          onApproveRequest: _approveJoinRequest,
                          onRejectRequest: _rejectJoinRequest,
                        ),
                        GuildAdminAwayMembersTab(
                          awayMembers: _awayMembers,
                          onClearAway: _clearAway,
                        ),
                      ],
                    ),
                    GuildAdminLinkTab(
                      title: 'Events',
                      description:
                          'Create and edit events, manage templates, and curate the emoji and sticker library. The full editor keeps every existing field.',
                      route: '/events/admin',
                      actionLabel: 'Open event management',
                      icon: Icons.event,
                    ),
                    GuildAdminLinkTab(
                      title: 'Rewards',
                      description:
                          'Add reward items, close the week, hand out rewards and review weekly players. Server permissions stay server-side.',
                      route: '/me/guild-rewards/manage',
                      actionLabel: 'Open rewards management',
                      icon: Icons.card_giftcard,
                    ),
                    const GuildAdminCodesTab(),
                    GuildAdminNotificationPolicyTab(
                      policy: _serverNotificationPolicy,
                      isSavingPolicy: _isSavingPolicy,
                      onTogglePolicy: (key, value) => setState(
                          () => _serverNotificationPolicy[key] = value),
                      onPolicyModeChanged: (mode) => setState(
                          () => _serverNotificationPolicy['policyMode'] = mode),
                      onSavePolicy: _saveNotificationPolicy,
                    ),
                    GuildAdminModulesTab(
                      modules: _modules,
                      onToggleModule: _toggleModule,
                      onRequestModule: () =>
                          _showModuleRequestDialog(resolve: false),
                      onResolveModule: () =>
                          _showModuleRequestDialog(resolve: true),
                    ),
                    GuildAdminSettingsTab(
                      guildConfig: _guildConfig,
                      prefixController: _prefixController,
                      languageController: _languageController,
                      welcomeController: _welcomeController,
                      leaveChannelController: _leaveChannelController,
                      logChannelController: _logChannelController,
                      groqKeyController: _groqKeyController,
                      onSave: _saveGuildConfig,
                      onClearKey: _clearGuildKey,
                    ),
                    GuildAdminSegmentedTab(
                      labels: const <String>['Analytics', 'Command log'],
                      children: <Widget>[
                        GuildAdminAnalyticsTab(
                          analytics: _analytics,
                          overview: _overview,
                          commandLogsCount: _commandLogs.length,
                        ),
                        GuildAdminCommandLogsTab(commandLogs: _commandLogs),
                      ],
                    ),
                  ],
                ),
        ),
      ],
    );
  }
}
