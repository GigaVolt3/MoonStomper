import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../../core/api/api_client.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_spacing.dart';
import '../../core/theme/app_typography.dart';
import '../../state/auth_controller.dart';
import '../../widgets/app_badge.dart';
import '../../widgets/app_card.dart';
import '../../widgets/skeleton_loader.dart';
import '../wwm/models/wwm_models.dart';
import '../wwm/wwm_controller.dart';
import '../wwm/widgets/wwm_formatters.dart';
import 'me_section_tabs.dart';

/// M1: Me is a list hub. Profile, My guild, Notifications, Settings,
/// Advanced and Get the app are separate routes reached from here.
class MeScreen extends StatefulWidget {
  const MeScreen({super.key});

  @override
  State<MeScreen> createState() => _MeScreenState();
}

class _MeScreenState extends State<MeScreen> {
  bool _loading = true;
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
    setState(() => _loading = true);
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
    } catch (_) {
      if (mounted) setState(() => _loading = false);
    }
  }

  Widget _row({
    required IconData icon,
    required String title,
    String? subtitle,
    String? badge,
    VoidCallback? onTap,
    bool danger = false,
  }) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: AppCard(
        onTap: onTap,
        semanticLabel: title,
        child: Row(
          children: <Widget>[
            Container(
              width: 36,
              height: 36,
              decoration: BoxDecoration(
                color: danger ? AppColors.crimsonGlow : AppColors.darkCardHover,
                shape: BoxShape.circle,
              ),
              child: Icon(icon,
                  size: 18, color: danger ? AppColors.crimson : AppColors.gold),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: <Widget>[
                  Text(title,
                      style: const TextStyle(
                          fontSize: 14, fontWeight: FontWeight.w600)),
                  if (subtitle != null) ...<Widget>[
                    const SizedBox(height: 2),
                    Text(subtitle,
                        style: AppTypography.caption12Muted,
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis),
                  ],
                ],
              ),
            ),
            if (badge != null && badge.isNotEmpty)
              AppBadge(label: badge, variant: AppBadgeVariant.danger),
            const SizedBox(width: 8),
            const Icon(Icons.chevron_right,
                size: 18, color: AppColors.textMutedDark),
          ],
        ),
      ),
    );
  }

  Widget _wwmRow(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: ListenableBuilder(
        listenable: WwmController.instance,
        builder: (BuildContext context, Widget? _) {
          final WwmController controller = WwmController.instance;
          final WwmLink? link = controller.link;
          final List<WwmBuildCard> builds = controller.builds;
          final bool linked = link != null;
          final String name = linked
              ? (link.roleName.isNotEmpty ? link.roleName : 'Wanderer')
              : '';
          double? topDps;
          num? topGear;
          for (final WwmBuildCard b in builds) {
            final double? dps = b.dps;
            if (dps != null && (topDps == null || dps > topDps)) {
              topDps = dps;
            }
            final num? gs = b.gearScore;
            if (dps == null &&
                gs != null &&
                topDps == null &&
                (topGear == null || gs > topGear)) {
              topGear = gs;
            }
          }
          final DateTime? updated = controller.lastFetchAt ?? link?.lastFetchAt;
          final String title = linked ? name : 'Where Winds Meet DPS';
          final String subtitle;
          if (linked) {
            final List<String> parts = <String>[];
            if (topDps != null) {
              parts.add('Top DPS ${formatWwmDps(topDps)}');
            } else if (topGear != null) {
              parts.add('Gear score ${formatWwmGearScore(topGear)}');
            } else {
              parts.add('No builds yet');
            }
            if (updated != null) {
              parts.add('Updated ${formatWwmRelative(updated)}');
            }
            subtitle = parts.join(' · ');
          } else {
            subtitle = 'Linked character, ranked builds and estimated DPS';
          }
          return AppCard(
            onTap: () => context.push('/me/wwm'),
            semanticLabel: 'Where Winds Meet DPS',
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: <Widget>[
                Row(
                  children: <Widget>[
                    Container(
                      width: 36,
                      height: 36,
                      decoration: const BoxDecoration(
                        color: AppColors.darkCardHover,
                        shape: BoxShape.circle,
                      ),
                      child: const Icon(
                        Icons.auto_graph_outlined,
                        size: 18,
                        color: AppColors.gold,
                      ),
                    ),
                    const SizedBox(width: 12),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: <Widget>[
                          Text(
                            title,
                            style: const TextStyle(
                              fontSize: 14,
                              fontWeight: FontWeight.w600,
                            ),
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                          ),
                          if (linked) ...<Widget>[
                            const SizedBox(height: 1),
                            Text(
                              'Where Winds Meet DPS',
                              style: AppTypography.caption12Muted,
                            ),
                          ],
                          const SizedBox(height: 2),
                          Text(
                            subtitle,
                            style: AppTypography.caption12Muted,
                            maxLines: 2,
                            overflow: TextOverflow.ellipsis,
                          ),
                        ],
                      ),
                    ),
                    const SizedBox(width: 8),
                    const Icon(
                      Icons.chevron_right,
                      size: 18,
                      color: AppColors.textMutedDark,
                    ),
                  ],
                ),
              ],
            ),
          );
        },
      ),
    );
  }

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
          MeSectionTabs(
            current: MeSection.overview,
            padding: EdgeInsets.zero,
          ),
          SizedBox(height: 8),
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
          MeSectionTabs(
            current: MeSection.overview,
            invitationCount: _inviteCount,
            padding: EdgeInsets.zero,
          ),
          const SizedBox(height: 8),
          const Text('Me',
              style: TextStyle(fontSize: 24, fontWeight: FontWeight.w700)),
          const SizedBox(height: 4),
          const Text('Your profile, guild, notifications and account settings.',
              style: AppTypography.body13Secondary),
          const SizedBox(height: 16),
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
                          style: const TextStyle(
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
          _row(
            icon: Icons.person_outline,
            title: 'Profile',
            subtitle: 'Name, UID, weapons, Inner Ways and nameplate',
            onTap: () => context.go('/me/profile'),
          ),
          _wwmRow(context),
          _row(
            icon: Icons.groups_outlined,
            title: 'My guild and rewards',
            subtitle: _guildName.isNotEmpty
                ? '$_guildName - points, roster and rewards'
                : 'Current guild, points and join requests',
            onTap: () => context.go('/me/guild'),
          ),
          _row(
            icon: Icons.notifications_outlined,
            title: 'Notifications',
            subtitle: 'Mentions, voice invites and system updates',
            badge: _unread > 0 ? '$_unread' : null,
            onTap: () => context.go('/me/notifications'),
          ),
          _row(
            icon: Icons.card_giftcard_outlined,
            title: 'Invitations',
            subtitle: 'Partner, disciple and guild invites',
            badge: _inviteCount > 0 ? '$_inviteCount' : null,
            onTap: () => context.go('/me/invitations'),
          ),
          _row(
            icon: Icons.settings_outlined,
            title: 'Settings',
            subtitle: 'Appearance, offline data, updates and devices',
            onTap: () => context.go('/me/settings'),
          ),
          _row(
            icon: Icons.auto_awesome_outlined,
            title: 'Advanced',
            subtitle: 'AI memories, command activity and API keys',
            onTap: () => context.go('/me/personal'),
          ),
          _row(
            icon: Icons.download_outlined,
            title: 'Get the app',
            subtitle: 'PC, Android and web app for this account',
            onTap: () => context.go('/me/downloads'),
          ),
          if (isAdmin)
            _row(
              icon: Icons.shield_outlined,
              title: 'Manage',
              subtitle: 'Guild admins only - events, members and rewards',
              onTap: () => context.go('/me/guild-admin'),
            ),
          if (isOwner)
            _row(
              icon: Icons.admin_panel_settings_outlined,
              title: 'Admin',
              subtitle: 'Owner only - servers, console and storage',
              onTap: () => context.go('/me/owner'),
            ),
          _row(
            icon: Icons.logout,
            title: 'Sign out',
            subtitle: 'Sign out on this device only',
            danger: true,
            onTap: () async {
              await AuthController.instance.logout();
              if (context.mounted) context.go('/login');
            },
          ),
        ],
      ),
    );
  }

  String _mask(String uid) {
    if (uid.length <= 4) return uid;
    return '${uid.substring(0, 2)}****${uid.substring(uid.length - 2)}';
  }
}
