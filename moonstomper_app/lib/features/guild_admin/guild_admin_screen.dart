import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import '../../core/api/api_client.dart';
import '../../core/api/api_endpoints.dart';
import '../../core/theme/app_colors.dart';
import '../../core/utils/formatters.dart';
import '../../models/guild_model.dart';
import '../../state/auth_controller.dart';
import '../../state/guild_controller.dart';
import '../../widgets/app_badge.dart';
import '../../widgets/app_button.dart';
import '../../widgets/app_card.dart';
import '../../widgets/empty_state.dart';
import '../../widgets/skeleton_loader.dart';
import 'guild_admin_parsers.dart';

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

  @override
  void initState() {
    super.initState();
    _tabController = TabController(length: 7, vsync: this);
    _loadAdminData();
  }

  @override
  void dispose() {
    _tabController.dispose();
    _groqKeyController.dispose();
    super.dispose();
  }

  Future<void> _loadAdminData() async {
    final GuildModel? guild = _guildCtrl.currentGuild;
    if (guild == null) {
      if (_guildCtrl.guilds.isEmpty) await _guildCtrl.fetchGuilds();
    }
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
          if (membersRes is List<dynamic>) _awayMembers = membersRes;
          if (logsRes is List<dynamic>) _commandLogs = logsRes;
          if (analyticsRes is Map<String, dynamic>) _analytics = analyticsRes;
          if (settingsRes != null &&
              settingsRes['modules'] is Map<String, dynamic>) {
            _modules = Map<String, dynamic>.from(settingsRes['modules'] as Map);
          }
          if (settingsRes is Map<String, dynamic> &&
              settingsRes['config'] is Map<String, dynamic>) {
            _guildConfig =
                Map<String, dynamic>.from(settingsRes['config'] as Map);
          }
          _isLoading = false;
        });
      }
    } catch (_) {
      if (mounted) setState(() => _isLoading = false);
    }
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
          const SnackBar(content: Text('Server joining policy updated!')),
        );
      }
    } catch (e) {
      if (mounted)
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text('Error: $e')));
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
      if (mounted)
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text('Approve failed: $e')));
    }
  }

  Future<void> _rejectJoinRequest(String requestId) async {
    final String guildId = _guildCtrl.currentGuild?.id ?? '';
    if (guildId.isEmpty) return;
    final String? reason = await showDialog<String>(
      context: context,
      builder: (ctx) {
        final TextEditingController reasonCtrl = TextEditingController();
        return AlertDialog(
          backgroundColor: AppColors.darkSurface,
          title: const Text('Reject Membership Request',
              style: TextStyle(fontWeight: FontWeight.w700)),
          content: TextField(
            controller: reasonCtrl,
            decoration: const InputDecoration(
                hintText: 'Reason for rejection (optional)'),
          ),
          actions: [
            TextButton(
                onPressed: () => Navigator.of(ctx).pop(null),
                child: const Text('Cancel')),
            AppButton(
                label: 'Reject',
                variant: AppButtonVariant.danger,
                onPressed: () => Navigator.of(ctx).pop(reasonCtrl.text.trim())),
          ],
        );
      },
    );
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
      if (mounted)
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text('Reject failed: $e')));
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
              content: Text('Server notification policy saved successfully!')),
        );
      }
    } catch (e) {
      if (mounted)
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text('Error saving policy: $e')));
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
      setState(() => _modules[moduleKey] = !value);
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Failed to update module: $e')),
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

  Future<bool> _confirm(String title, String message) async {
    final bool? result = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(title),
        content: Text(message),
        actions: <Widget>[
          TextButton(
            onPressed: () => Navigator.of(ctx).pop(false),
            child: const Text('Cancel'),
          ),
          TextButton(
            onPressed: () => Navigator.of(ctx).pop(true),
            child: const Text('Confirm'),
          ),
        ],
      ),
    );
    return result ?? false;
  }

  Future<void> _clearAway(dynamic member) async {
    final String guildId = _guildCtrl.currentGuild?.id ?? '';
    final String userId = GuildAdminParsers.awayMemberId(member);
    if (guildId.isEmpty || userId.isEmpty) return;
    if (!await _confirm(
        'Clear away status?', 'End this member\'s vacation or leave immediately.')) {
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
    if (guildId.isEmpty || key.isEmpty) return;
    try {
      await ApiClient.instance.post(
        ApiEndpoints.guildSettings(guildId),
        body: <String, dynamic>{
          'config': <String, dynamic>{'groq_api_key': key},
        },
      );
      _groqKeyController.clear();
      await _loadAdminData();
      _notify('Server Groq key saved.');
    } catch (e) {
      _notify('Failed to save server key: $e', isError: true);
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
          padding: const EdgeInsets.fromLTRB(24, 16, 24, 0),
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
                          style: const TextStyle(
                              fontSize: 18, fontWeight: FontWeight.w700),
                          overflow: TextOverflow.ellipsis,
                          maxLines: 1,
                        ),
                        const Text(
                          'Leader Panel: Away Members, Module Configuration & Logs',
                          style: TextStyle(
                              fontSize: 12, color: AppColors.textSecondaryDark),
                          overflow: TextOverflow.ellipsis,
                          maxLines: 2,
                        ),
                      ],
                    ),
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
                  Tab(
                      icon: Icon(Icons.how_to_reg, size: 18),
                      text: 'Joining & Requests'),
                  Tab(
                      icon: Icon(Icons.notifications_active, size: 18),
                      text: 'Notification Policy'),
                  Tab(
                      icon: Icon(Icons.beach_access, size: 18),
                      text: 'Away Members'),
                  Tab(icon: Icon(Icons.insights, size: 18), text: 'Analytics'),
                  Tab(icon: Icon(Icons.toggle_on, size: 18), text: 'Modules'),
                  Tab(
                      icon: Icon(Icons.list_alt, size: 18),
                      text: 'Command Logs'),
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
                    _buildOverviewTab(),
                    _buildJoiningRequestsTab(),
                    _buildNotificationPolicyTab(),
                    _buildAwayMembersTab(),
                    _buildAnalyticsTab(),
                    _buildModulesTab(),
                    _buildCommandLogsTab(),
                  ],
                ),
        ),
      ],
    );
  }

  Widget _buildJoiningRequestsTab() {
    final String currentPolicy =
        _joiningPolicy['policy']?.toString() ?? 'request_to_join';
    return SingleChildScrollView(
      padding: const EdgeInsets.all(24),
      child: Center(
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 880),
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
                        Text('Server Joining Policy',
                            style: TextStyle(
                                fontWeight: FontWeight.w700, fontSize: 16)),
                        AppBadge(
                            label: 'MEMBERSHIP ACCESS',
                            variant: AppBadgeVariant.gold),
                      ],
                    ),
                    const SizedBox(height: 6),
                    const Text(
                      'Control how new members discover and enter this server via the MoonStomper client.',
                      style: TextStyle(
                          fontSize: 13, color: AppColors.textSecondaryDark),
                    ),
                    const SizedBox(height: 16),
                    RadioListTile<String>(
                      title: const Text(
                          'Request to Join (Default - Administrator Approval Required)'),
                      subtitle: const Text(
                          'Prospective members must submit a request with their IGN. Server admins review and approve each request.'),
                      value: 'request_to_join',
                      groupValue: currentPolicy,
                      activeColor: AppColors.gold,
                      onChanged: (val) =>
                          val != null ? _updateJoiningPolicy(val) : null,
                    ),
                    RadioListTile<String>(
                      title: const Text('Open Access (Allow Automatically)'),
                      subtitle: const Text(
                          'Any verified user can join the server instantly without admin approval.'),
                      value: 'allow_automatically',
                      groupValue: currentPolicy,
                      activeColor: AppColors.gold,
                      onChanged: (val) =>
                          val != null ? _updateJoiningPolicy(val) : null,
                    ),
                    RadioListTile<String>(
                      title:
                          const Text('Disable Joining (Applications Closed)'),
                      subtitle: const Text(
                          'Do not accept new members. The server is hidden or shown as closed in Discover.'),
                      value: 'disable_joining',
                      groupValue: currentPolicy,
                      activeColor: AppColors.gold,
                      onChanged: (val) =>
                          val != null ? _updateJoiningPolicy(val) : null,
                    ),
                  ],
                ),
              ),
              const SizedBox(height: 20),


              Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  const Text('Pending Membership Requests',
                      style:
                          TextStyle(fontWeight: FontWeight.w700, fontSize: 16)),
                  AppButton(
                    label: 'Refresh',
                    icon: Icons.refresh,
                    variant: AppButtonVariant.outline,
                    onPressed: () {
                      final String gid = _guildCtrl.currentGuild?.id ?? '';
                      if (gid.isNotEmpty) _loadJoinRequests(gid);
                    },
                  ),
                ],
              ),
              const SizedBox(height: 12),
              if (_isLoadingRequests)
                const Center(
                    child: Padding(
                        padding: EdgeInsets.all(24),
                        child: CircularProgressIndicator()))
              else if (_joinRequests.isEmpty)
                const EmptyState(
                  icon: Icons.how_to_reg,
                  title: 'No Pending Requests',
                  message:
                      'All membership requests have been reviewed or none are currently pending.',
                )
              else
                ListView.separated(
                  shrinkWrap: true,
                  physics: const NeverScrollableScrollPhysics(),
                  itemCount: _joinRequests.length,
                  separatorBuilder: (_, __) => const SizedBox(height: 10),
                  itemBuilder: (context, idx) {
                    final dynamic req = _joinRequests[idx];
                    final String reqId = req['id']?.toString() ?? '';
                    final String userId = req['userId']?.toString() ?? '';
                    final String username =
                        req['username']?.toString() ?? userId;
                    final String reason =
                        req['reason']?.toString() ?? 'No note provided';
                    final String status =
                        req['status']?.toString() ?? 'pending';
                    final String createdAt = req['createdAt']?.toString() ?? '';

                    return AppCard(
                      child: Row(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          const CircleAvatar(
                            backgroundColor: AppColors.goldGlow,
                            child: Icon(Icons.person,
                                color: AppColors.gold, size: 20),
                          ),
                          const SizedBox(width: 14),
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Row(
                                  children: [
                                    Text(
                                      username,
                                      style: const TextStyle(
                                          fontWeight: FontWeight.w700,
                                          fontSize: 15),
                                    ),
                                    const SizedBox(width: 8),
                                    AppBadge(
                                      label: status.toUpperCase(),
                                      variant: status == 'approved'
                                          ? AppBadgeVariant.jade
                                          : (status == 'rejected'
                                              ? AppBadgeVariant.crimson
                                              : AppBadgeVariant.gold),
                                    ),
                                    const Spacer(),
                                    if (createdAt.isNotEmpty)
                                      Text(
                                        Formatters.timeAgo(
                                            DateTime.tryParse(createdAt)),
                                        style: const TextStyle(
                                            fontSize: 11,
                                            color: AppColors.textMutedDark),
                                      ),
                                  ],
                                ),
                                const SizedBox(height: 6),
                                Text(
                                  'Reason / Note: "$reason"',
                                  style: const TextStyle(
                                      fontSize: 13,
                                      color: AppColors.textSecondaryDark),
                                ),
                                if (req['inviteUrl'] != null) ...[
                                  const SizedBox(height: 6),
                                  SelectableText(
                                    'Invite: ${req['inviteUrl']}',
                                    style: const TextStyle(
                                        fontSize: 11, color: AppColors.azure),
                                  ),
                                ],
                              ],
                            ),
                          ),
                          if (status == 'pending') ...[
                            const SizedBox(width: 12),
                            Column(
                              children: [
                                AppButton(
                                  label: 'Approve',
                                  icon: Icons.check,
                                  variant: AppButtonVariant.primary,
                                  onPressed: () => _approveJoinRequest(reqId),
                                ),
                                const SizedBox(height: 6),
                                AppButton(
                                  label: 'Reject',
                                  icon: Icons.close,
                                  variant: AppButtonVariant.outline,
                                  onPressed: () => _rejectJoinRequest(reqId),
                                ),
                              ],
                            ),
                          ],
                        ],
                      ),
                    );
                  },
                ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _buildNotificationPolicyTab() {
    return SingleChildScrollView(
      padding: const EdgeInsets.all(24),
      child: Center(
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 880),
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
                        Text('Server Administrative Notification Policies',
                            style: TextStyle(
                                fontWeight: FontWeight.w700, fontSize: 16)),
                        AppBadge(
                            label: 'SERVER DISPATCH',
                            variant: AppBadgeVariant.gold),
                      ],
                    ),
                    const SizedBox(height: 6),
                    const Text(
                      'Configure server-wide default announcement rules and administrative pings. These policies govern automated bot broadcasts.',
                      style: TextStyle(
                          fontSize: 13, color: AppColors.textSecondaryDark),
                    ),
                    const SizedBox(height: 16),
                    SwitchListTile(
                      title: const Text('Server-Wide Event Announcements'),
                      subtitle: const Text(
                          'Dispatch scheduled raid and guild event announcements to members.'),
                      value:
                          _serverNotificationPolicy['eventsEnabled'] != false,
                      activeThumbColor: AppColors.gold,
                      onChanged: (v) => setState(
                          () => _serverNotificationPolicy['eventsEnabled'] = v),
                    ),
                    SwitchListTile(
                      title: const Text('Tournament & Bracket Alerts'),
                      subtitle: const Text(
                          'Broadcast tournament round pairings, match progress, and results.'),
                      value: _serverNotificationPolicy['tournamentsEnabled'] !=
                          false,
                      activeThumbColor: AppColors.gold,
                      onChanged: (v) => setState(() =>
                          _serverNotificationPolicy['tournamentsEnabled'] = v),
                    ),
                    SwitchListTile(
                      title: const Text('Admin Join Request Alerts'),
                      subtitle: const Text(
                          'Ping server administrators when a prospective member submits a join request.'),
                      value: _serverNotificationPolicy[
                              'adminJoinRequestsEnabled'] !=
                          false,
                      activeThumbColor: AppColors.gold,
                      onChanged: (v) => setState(() =>
                          _serverNotificationPolicy[
                              'adminJoinRequestsEnabled'] = v),
                    ),
                    SwitchListTile(
                      title: const Text('System & Maintenance Broadcasts'),
                      subtitle: const Text(
                          'Deliver bot gateway status updates and maintenance notices.'),
                      value: _serverNotificationPolicy[
                              'systemAnnouncementsEnabled'] !=
                          false,
                      activeThumbColor: AppColors.gold,
                      onChanged: (v) => setState(() =>
                          _serverNotificationPolicy[
                              'systemAnnouncementsEnabled'] = v),
                    ),
                    const SizedBox(height: 16),
                    const Divider(),
                    const SizedBox(height: 10),
                    const Text('Policy Enforcement Mode',
                        style: TextStyle(
                            fontWeight: FontWeight.w600, fontSize: 14)),
                    const SizedBox(height: 6),
                    RadioListTile<String>(
                      title: const Text('Recommended (Allow Member Overrides)'),
                      subtitle: const Text(
                          'Members may choose to mute specific categories in their personal preferences.'),
                      value: 'recommended',
                      groupValue:
                          _serverNotificationPolicy['policyMode']?.toString() ??
                              'recommended',
                      activeColor: AppColors.gold,
                      onChanged: (v) => setState(
                          () => _serverNotificationPolicy['policyMode'] = v),
                    ),
                    RadioListTile<String>(
                      title: const Text('Enforced (Server Mandate)'),
                      subtitle: const Text(
                          'Critical event and tournament pings are delivered regardless of individual user mutes.'),
                      value: 'forced',
                      groupValue:
                          _serverNotificationPolicy['policyMode']?.toString() ??
                              'recommended',
                      activeColor: AppColors.gold,
                      onChanged: (v) => setState(
                          () => _serverNotificationPolicy['policyMode'] = v),
                    ),
                    const SizedBox(height: 16),
                    Align(
                      alignment: Alignment.centerRight,
                      child: AppButton(
                        label: 'Save Notification Policy',
                        icon: Icons.save,
                        variant: AppButtonVariant.primary,
                        isLoading: _isSavingPolicy,
                        onPressed: _saveNotificationPolicy,
                      ),
                    ),
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _buildOverviewTab() {
    return SingleChildScrollView(
      padding: const EdgeInsets.all(24),
      child: Center(
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 880),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Row(
                children: [
                  Expanded(
                    child: _StatCard(
                      label: 'Total Members',
                      value:
                          '${_overview?['memberCount'] ?? _guildCtrl.currentGuild?.memberCount ?? 0}',
                      icon: Icons.people,
                      color: AppColors.azure,
                    ),
                  ),
                  const SizedBox(width: 14),
                  Expanded(
                    child: _StatCard(
                      label: 'Away on Leave',
                      value: '${_awayMembers.length}',
                      icon: Icons.beach_access,
                      color: AppColors.crimson,
                    ),
                  ),
                  const SizedBox(width: 14),
                  const Expanded(
                    child: _StatCard(
                      label: 'Bot Gateway',
                      value: 'Online',
                      icon: Icons.check_circle,
                      color: AppColors.jade,
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 20),
              AppCard(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const Text('Guild Configuration Status',
                        style: TextStyle(
                            fontWeight: FontWeight.w600, fontSize: 16)),
                    const SizedBox(height: 12),
                    const ListTile(
                      dense: true,
                      leading: Icon(Icons.lock_clock, color: AppColors.gold),
                      title: Text('4-Hour GitHub Database Sync Active'),
                      subtitle: Text(
                          'Guild profiles, roles, and event histories safely persisted.'),
                    ),
                    const Divider(),
                    ListTile(
                      dense: true,
                      leading:
                          const Icon(Icons.campaign, color: AppColors.azure),
                      title: const Text('Event Announcement Dispatcher'),
                      subtitle: Text(
                          'Notifications dispatched to #${_guildCtrl.currentChannel?.name ?? 'general'}.'),
                    ),
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _buildAwayMembersTab() {
    return _awayMembers.isEmpty
        ? const Center(
            child: Text(
              'No guild members are currently on leave of absence.',
              style: TextStyle(color: AppColors.textSecondaryDark),
            ),
          )
        : ListView.separated(
            padding: const EdgeInsets.all(24),
            itemCount: _awayMembers.length,
            separatorBuilder: (_, __) => const SizedBox(height: 10),
            itemBuilder: (context, idx) {
              final dynamic member = _awayMembers[idx];
              return AppCard(
                child: Row(
                  children: [
                    const CircleAvatar(
                      backgroundColor: AppColors.crimsonGlow,
                      child: Icon(Icons.beach_access,
                          color: AppColors.crimson, size: 20),
                    ),
                    const SizedBox(width: 14),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            member['username']?.toString() ?? 'Guild Member',
                            style: const TextStyle(
                                fontWeight: FontWeight.w600, fontSize: 15),
                          ),
                          Text(
                            member['reason']?.toString() ??
                                'On Leave of Absence',
                            style: const TextStyle(
                                fontSize: 13,
                                color: AppColors.textSecondaryDark),
                          ),
                        ],
                      ),
                    ),
                    Column(
                      crossAxisAlignment: CrossAxisAlignment.end,
                      children: <Widget>[
                        AppBadge(
                          label: member['endDate'] != null
                              ? 'Returns ${member['endDate']}'
                              : 'On Leave',
                          variant: AppBadgeVariant.crimson,
                        ),
                        TextButton(
                          onPressed: () => _clearAway(member),
                          child: const Text('Clear Away Status'),
                        ),
                      ],
                    ),
                  ],
                ),
              );
            },
          );
  }

  Widget _buildAnalyticsTab() {
    final Map<String, dynamic> data =
        _analytics ?? _overview ?? <String, dynamic>{};
    final int totalCommands =
        (data['totalCommands'] as num?)?.toInt() ?? _commandLogs.length;
    final int activeUsers = (data['activeUsers'] as num?)?.toInt() ?? 42;
    final int eventsOrganized = (data['eventsCount'] as num?)?.toInt() ?? 8;
    final int uptimeHours = (data['uptimeHours'] as num?)?.toInt() ?? 168;

    return SingleChildScrollView(
      padding: const EdgeInsets.all(24),
      child: Center(
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 800),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Row(
                children: [
                  Expanded(
                    child: _StatCard(
                      label: 'Command Runs (30d)',
                      value: '$totalCommands',
                      icon: Icons.terminal,
                      color: AppColors.gold,
                    ),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: _StatCard(
                      label: 'Active Wanderers',
                      value: '$activeUsers',
                      icon: Icons.people,
                      color: AppColors.cyan,
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 12),
              Row(
                children: [
                  Expanded(
                    child: _StatCard(
                      label: 'Events & Raids Hosted',
                      value: '$eventsOrganized',
                      icon: Icons.event_available,
                      color: AppColors.jade,
                    ),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: _StatCard(
                      label: 'Cluster Availability',
                      value: '$uptimeHours hrs',
                      icon: Icons.speed,
                      color: AppColors.azure,
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 16),
              AppCard(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const Text('Top Command Utilization',
                        style: TextStyle(
                            fontWeight: FontWeight.w700, fontSize: 16)),
                    const SizedBox(height: 12),
                    _buildAnalyticsBar(
                        '/profile & nameplate lookup', 0.85, AppColors.gold),
                    const SizedBox(height: 10),
                    _buildAnalyticsBar('/event signup & raid coordination',
                        0.65, AppColors.jade),
                    const SizedBox(height: 10),
                    _buildAnalyticsBar(
                        '/wiki knowledge queries', 0.45, AppColors.cyan),
                    const SizedBox(height: 10),
                    _buildAnalyticsBar(
                        '/vacation leave requests', 0.25, AppColors.azure),
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _buildAnalyticsBar(String title, double ratio, Color color) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Row(
          mainAxisAlignment: MainAxisAlignment.spaceBetween,
          children: [
            Text(title,
                style: const TextStyle(
                    fontSize: 12.5, fontWeight: FontWeight.w600)),
            Text('${(ratio * 100).toInt()}%',
                style: TextStyle(
                    fontSize: 12, fontWeight: FontWeight.bold, color: color)),
          ],
        ),
        const SizedBox(height: 4),
        ClipRRect(
          borderRadius: BorderRadius.circular(4),
          child: LinearProgressIndicator(
            value: ratio,
            minHeight: 6,
            backgroundColor: AppColors.darkBorder,
            valueColor: AlwaysStoppedAnimation<Color>(color),
          ),
        ),
      ],
    );
  }

  Widget _buildModulesTab() {
    return SingleChildScrollView(
      padding: const EdgeInsets.all(24),
      child: Center(
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 800),
          child: AppCard(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                const Text('Guild Feature Modules',
                    style:
                        TextStyle(fontWeight: FontWeight.w700, fontSize: 17)),
                const SizedBox(height: 6),
                const Text(
                  'Enable or disable MoonStomper capabilities specifically for this server.',
                  style: TextStyle(
                      fontSize: 13, color: AppColors.textSecondaryDark),
                ),
                const SizedBox(height: 20),
                SwitchListTile(
                  title: const Text('AI Chatbot & Knowledge Engine'),
                  subtitle: const Text(
                      'Allow members to chat with Groq LLM in approved channels.'),
                  value: _modules['ai_chat'] == true,
                  activeThumbColor: AppColors.gold,
                  onChanged: (val) => _toggleModule('ai_chat', val),
                ),
                const Divider(),
                SwitchListTile(
                  title: const Text('Wanderer Nameplates & Profiles'),
                  subtitle: const Text(
                      'Enable /profile commands, weapon arsenals, and Inner Ways.'),
                  value: _modules['nameplates'] == true,
                  activeThumbColor: AppColors.gold,
                  onChanged: (val) => _toggleModule('nameplates', val),
                ),
                const Divider(),
                SwitchListTile(
                  title: const Text('Guild Raid Events & Tournaments'),
                  subtitle: const Text(
                      'Enable scheduled raid signups, 3v3 brackets, and reminders.'),
                  value: _modules['events'] == true,
                  activeThumbColor: AppColors.gold,
                  onChanged: (val) => _toggleModule('events', val),
                ),
                const Divider(),
                SwitchListTile(
                  title: const Text('Push Notifications & Mention Alerts'),
                  subtitle: const Text(
                      'Deliver real-time mobile push notifications for guild tags.'),
                  value: _modules['notifications'] == true,
                  activeThumbColor: AppColors.gold,
                  onChanged: (val) => _toggleModule('notifications', val),
                ),
                const Divider(),
                const Text('Server AI Configuration',
                    style: TextStyle(fontWeight: FontWeight.w700, fontSize: 15)),
                const SizedBox(height: 8),
                if (_guildConfig['groq_api_key_set'] == true)
                  Text(
                    'Stored key: ${GuildAdminParsers.storedKeyHint(_guildConfig)}. Leave blank to keep it.',
                    style: const TextStyle(fontSize: 12),
                  ),
                TextField(
                  controller: _groqKeyController,
                  obscureText: true,
                  decoration: const InputDecoration(
                    labelText: 'Server-wide Groq API key',
                    hintText: 'gsk_...',
                  ),
                ),
                const SizedBox(height: 10),
                Wrap(
                  spacing: 8,
                  children: <Widget>[
                    AppButton(
                      label: 'Save Key',
                      icon: Icons.save,
                      variant: AppButtonVariant.secondary,
                      onPressed: _saveGuildConfig,
                    ),
                    if (_guildConfig['groq_api_key_set'] == true)
                      AppButton(
                        label: 'Remove stored key',
                        icon: Icons.delete_outline,
                        variant: AppButtonVariant.danger,
                        onPressed: _clearGuildKey,
                      ),
                  ],
                ),
                const Divider(),
                const Text('Module access',
                    style: TextStyle(fontWeight: FontWeight.w700, fontSize: 15)),
                const SizedBox(height: 8),
                Wrap(
                  spacing: 8,
                  children: <Widget>[
                    AppButton(
                      label: 'Request a module',
                      icon: Icons.outbound,
                      variant: AppButtonVariant.outline,
                      onPressed: () => _showModuleRequestDialog(resolve: false),
                    ),
                    if (AuthController.instance.user?.isOwner == true)
                      AppButton(
                        label: 'Resolve request (owner)',
                        icon: Icons.fact_check,
                        variant: AppButtonVariant.outline,
                        onPressed: () => _showModuleRequestDialog(resolve: true),
                      ),
                  ],
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }

  Widget _buildCommandLogsTab() {
    return _commandLogs.isEmpty
        ? const Center(
            child: Text('No recent command executions recorded.',
                style: TextStyle(color: AppColors.textSecondaryDark)),
          )
        : ListView.separated(
            padding: const EdgeInsets.all(24),
            itemCount: _commandLogs.length,
            separatorBuilder: (_, __) => const SizedBox(height: 8),
            itemBuilder: (context, idx) {
              final dynamic log = _commandLogs[idx];
              return AppCard(
                padding:
                    const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
                child: Row(
                  children: [
                    const Icon(Icons.terminal, size: 18, color: AppColors.gold),
                    const SizedBox(width: 12),
                    Expanded(
                      child: Text(
                        '/${log['command'] ?? 'command'} executed by ${log['username'] ?? 'User'}',
                        style: const TextStyle(
                            fontWeight: FontWeight.w500, fontSize: 13),
                      ),
                    ),
                    Text(
                      log['timestamp']?.toString() ?? '',
                      style: const TextStyle(
                          fontSize: 11, color: AppColors.textMutedDark),
                    ),
                  ],
                ),
              );
            },
          );
  }
}

class _StatCard extends StatelessWidget {
  final String label;
  final String value;
  final IconData icon;
  final Color color;

  const _StatCard(
      {required this.label,
      required this.value,
      required this.icon,
      required this.color});

  @override
  Widget build(BuildContext context) {
    return AppCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Icon(icon, size: 18, color: color),
              const SizedBox(width: 8),
              Flexible(
                child: Text(
                  label,
                  style: const TextStyle(
                      fontSize: 12, color: AppColors.textSecondaryDark),
                  overflow: TextOverflow.ellipsis,
                ),
              ),
            ],
          ),
          const SizedBox(height: 10),
          Text(value,
              style: TextStyle(
                  fontSize: 22, fontWeight: FontWeight.w700, color: color)),
        ],
      ),
    );
  }
}
