import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../../core/api/api_client.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_spacing.dart';
import '../../core/theme/app_typography.dart';
import '../../core/updates/update_service.dart';
import '../../state/auth_controller.dart';
import '../../widgets/app_badge.dart';
import '../../widgets/app_button.dart';
import '../../widgets/app_card.dart';
import '../../widgets/app_error_state.dart';
import '../../widgets/skeleton_loader.dart';
import '../settings/updates_screen.dart';
import '../wwm/models/wwm_models.dart';
import '../wwm/wwm_controller.dart';
import '../wwm/widgets/wwm_formatters.dart';

/// Account hub: everything about the person, plus management for those who
/// may use it. Guild pages live in the Guild section.
class MeScreen extends StatefulWidget {
  const MeScreen({super.key});

  @override
  State<MeScreen> createState() => _MeScreenState();
}

class _MeScreenState extends State<MeScreen> {
  bool _loading = true;
  String? _error;
  String _ign = '';
  String _uid = '';
  String _avatar = '';
  String _guildName = '';
  int _unread = 0;
  int _inviteCount = 0;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final List<dynamic> results =
          await Future.wait<dynamic>(<Future<dynamic>>[
        ApiClient.instance.get('/api/user/profile', useCache: false),
        ApiClient.instance.get('/api/guild-rewards/my-guilds', useCache: false),
        ApiClient.instance.get('/api/notifications/unread', useCache: false),
        ApiClient.instance
            .get('/api/invitations', useCache: false)
            .catchError((_) => null),
      ]);
      final dynamic profileRes = results[0];
      final dynamic guildRes = results[1];
      final dynamic unreadRes = results[2];
      final dynamic inviteRes = results[3];
      final Map<String, dynamic> profile = profileRes is Map<String, dynamic>
          ? (profileRes['profile'] as Map<String, dynamic>? ??
              <String, dynamic>{})
          : <String, dynamic>{};
      String guildName = '';
      if (guildRes is Map<String, dynamic>) {
        final List<Map<String, dynamic>> guilds =
            (guildRes['guilds'] as List<dynamic>? ?? const <dynamic>[])
                .whereType<Map<String, dynamic>>()
                .toList();
        final List<Map<String, dynamic>> approved = guilds
            .where((Map<String, dynamic> g) => g['approved'] == true)
            .toList();
        if (approved.isNotEmpty) {
          final String resolved =
              guildRes['resolvedMainGuildId']?.toString() ?? '';
          guildName = approved
                  .firstWhere(
                    (Map<String, dynamic> g) => g['id']?.toString() == resolved,
                    orElse: () => approved.first,
                  )['name']
                  ?.toString() ??
              '';
        }
      }
      final dynamic unreadRaw = unreadRes is Map ? unreadRes['unread'] : null;
      final int unread = unreadRaw is Map
          ? (int.tryParse(unreadRaw['total']?.toString() ?? '') ?? 0)
          : (int.tryParse(unreadRaw?.toString() ?? '') ?? 0);
      final int inviteCount = inviteRes is Map
          ? (int.tryParse((inviteRes['counts'] is Map
                          ? (inviteRes['counts'] as Map)['total']
                          : null)
                      ?.toString() ??
                  '') ??
              0)
          : 0;
      if (!mounted) return;
      setState(() {
        _ign = profile['game_username']?.toString() ?? '';
        _uid = profile['game_uid']?.toString() ?? '';
        _avatar = profile['avatar']?.toString() ?? '';
        _guildName = guildName;
        _unread = unread;
        _inviteCount = inviteCount;
        _loading = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _loading = false;
        _error = e is ApiException ? e.message : 'No answer from the server.';
      });
    }
  }

  Widget _row({
    required IconData icon,
    required String title,
    String? subtitle,
    int count = 0,
    required VoidCallback onTap,
  }) {
    return ListTile(
      minTileHeight: 56,
      leading: Icon(icon),
      title: Text(title),
      subtitle: subtitle == null ? null : Text(subtitle),
      trailing: Row(
        mainAxisSize: MainAxisSize.min,
        children: <Widget>[
          if (count > 0) ...<Widget>[
            AppBadge(label: '$count', variant: AppBadgeVariant.danger),
            const SizedBox(width: 8),
          ],
          const Icon(Icons.chevron_right),
        ],
      ),
      onTap: onTap,
    );
  }

  Widget _group(String title, List<Widget> rows) => Padding(
        padding: const EdgeInsets.only(bottom: 16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: <Widget>[
            Padding(
              padding: const EdgeInsets.fromLTRB(4, 0, 4, 8),
              child: Text(title, style: AppTypography.label13SemiBold),
            ),
            Material(
              color: AppColors.card,
              clipBehavior: Clip.antiAlias,
              shape: RoundedRectangleBorder(
                borderRadius: BorderRadius.circular(12),
                side: BorderSide(color: AppColors.border),
              ),
              child: Column(
                children: <Widget>[
                  for (int i = 0; i < rows.length; i++) ...<Widget>[
                    if (i > 0) const Divider(indent: 56),
                    rows[i],
                  ],
                ],
              ),
            ),
          ],
        ),
      );

  @override
  Widget build(BuildContext context) {
    final AuthController auth = AuthController.instance;
    final String username = auth.user?.username ?? 'Wanderer';
    final bool isAdmin = auth.user?.isAdmin ?? false;
    final bool isOwner = auth.user?.isOwner ?? false;

    if (_loading) {
      return ListView(
        padding: AppSpacing.all16,
        children: const <Widget>[
          SkeletonLoader(width: 220, height: 24),
          SizedBox(height: 12),
          SkeletonLoader(width: double.infinity, height: 96),
          SizedBox(height: 12),
          SkeletonLoader(width: double.infinity, height: 56),
        ],
      );
    }

    return RefreshIndicator(
      onRefresh: _load,
      child: ListView(
        padding: AppSpacing.all16,
        children: <Widget>[
          if (_error != null) ...<Widget>[
            AppErrorState(
              title: 'Could not load your profile',
              message: _error!,
              onRetry: _load,
            ),
            const SizedBox(height: 16),
          ],
          AppCard(
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: <Widget>[
                CircleAvatar(
                  radius: 28,
                  backgroundColor: AppColors.goldGlow,
                  backgroundImage:
                      _avatar.isNotEmpty ? NetworkImage(_avatar) : null,
                  child: _avatar.isNotEmpty
                      ? null
                      : Text(
                          (_ign.isNotEmpty ? _ign : username)
                              .characters
                              .first
                              .toUpperCase(),
                          style: TextStyle(
                              color: AppColors.gold,
                              fontSize: 20,
                              fontWeight: FontWeight.w700),
                        ),
                ),
                const SizedBox(width: 14),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: <Widget>[
                      Text(_ign.isNotEmpty ? _ign : username,
                          style: AppTypography.heading18Bold,
                          overflow: TextOverflow.ellipsis),
                      const SizedBox(height: 2),
                      Text('Discord @$username',
                          style: AppTypography.caption12Muted,
                          overflow: TextOverflow.ellipsis),
                      if (_uid.isNotEmpty)
                        Text('UID ${_mask(_uid)}',
                            style: AppTypography.caption12Muted),
                      const SizedBox(height: 8),
                      Wrap(
                        spacing: 6,
                        runSpacing: 6,
                        children: <Widget>[
                          AppBadge(
                              label: _guildName.isNotEmpty
                                  ? _guildName
                                  : 'No guild',
                              variant: AppBadgeVariant.gold),
                          if (isOwner)
                            const AppBadge(
                                label: 'Owner',
                                variant: AppBadgeVariant.crimson)
                          else if (isAdmin)
                            const AppBadge(
                                label: 'Guild admin',
                                variant: AppBadgeVariant.azure),
                        ],
                      ),
                    ],
                  ),
                ),
                TextButton(
                  onPressed: () => context.go('/me/profile'),
                  child: const Text('Edit'),
                ),
              ],
            ),
          ),
          const SizedBox(height: 16),
          _group('You', <Widget>[
            _row(
              icon: Icons.person_outline,
              title: 'Profile',
              subtitle: 'In-game name, UID, weapons and nameplate',
              onTap: () => context.go('/me/profile'),
            ),
            _row(
              icon: Icons.notifications_outlined,
              title: 'Inbox',
              count: _unread,
              onTap: () => context.go('/me/notifications'),
            ),
            _row(
              icon: Icons.mail_outline,
              title: 'Invitations',
              subtitle: 'Partner, disciple and guild invites',
              count: _inviteCount,
              onTap: () => context.go('/me/invitations'),
            ),
            ListenableBuilder(
              listenable: WwmController.instance,
              builder: (BuildContext context, Widget? _) => _row(
                icon: Icons.auto_graph_outlined,
                title: 'My builds',
                subtitle: _buildsText(),
                onTap: () => context.push('/me/wwm'),
              ),
            ),
          ]),
          // Left out for people who cannot use them; the owner sees both.
          if (isAdmin || isOwner)
            _group('Management', <Widget>[
              if (isAdmin)
                _row(
                  icon: Icons.tune,
                  title: 'Manage',
                  subtitle: 'Events, members and rewards of your servers',
                  onTap: () => context.go('/me/guild-admin'),
                ),
              if (isOwner)
                _row(
                  icon: Icons.admin_panel_settings_outlined,
                  title: 'Admin',
                  subtitle: 'All servers, bot status, console and storage',
                  onTap: () => context.go('/me/owner'),
                ),
            ]),
          _group('App', <Widget>[
            _row(
              icon: Icons.settings_outlined,
              title: 'Settings',
              subtitle: 'Theme, alerts, translation and devices',
              onTap: () => context.go('/me/settings'),
            ),
            _row(
              icon: Icons.redeem_outlined,
              title: 'Redeem codes',
              onTap: () => context.go('/home/codes'),
            ),
            _row(
              icon: Icons.key_outlined,
              title: 'Advanced',
              subtitle: 'Assistant memory, command history and API keys',
              onTap: () => context.go('/me/personal'),
            ),
            ListenableBuilder(
              listenable: UpdateService.instance,
              builder: (BuildContext context, Widget? _) => _row(
                icon: Icons.system_update_alt,
                title: 'App updates',
                subtitle: appUpdateSummary(UpdateService.instance),
                count: hasAppUpdate(UpdateService.instance) ? 1 : 0,
                onTap: () => context.go('/me/updates'),
              ),
            ),
          ]),
          AppButton(
            label: 'Sign out',
            icon: Icons.logout,
            variant: AppButtonVariant.outline,
            onPressed: () async {
              await AuthController.instance.logout();
              if (context.mounted) context.go('/login');
            },
          ),
        ],
      ),
    );
  }

  String _buildsText() {
    final WwmLink? link = WwmController.instance.link;
    if (link == null) return 'Link your character to see your DPS';
    double? top;
    for (final WwmBuildCard b in WwmController.instance.builds) {
      final double? dps = b.dps;
      if (dps != null && (top == null || dps > top)) top = dps;
    }
    final String name =
        link.roleName.isNotEmpty ? link.roleName : 'Character linked';
    return top == null ? name : '$name · best DPS ${formatWwmDps(top)}';
  }

  String _mask(String uid) {
    if (uid.length <= 4) return uid;
    return '${uid.substring(0, 2)}****${uid.substring(uid.length - 2)}';
  }
}
