import 'package:flutter/material.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_spacing.dart';
import '../../widgets/app_badge.dart';
import '../../widgets/app_card.dart';
import '../../core/theme/app_typography.dart';

class _HomeCardData {
  const _HomeCardData({
    required this.id,
    required this.index,
    required this.title,
    required this.icon,
    required this.description,
  });

  final String id;
  final int index;
  final String title;
  final IconData icon;
  final String description;
}

/// Cards mirror the Manage [TabBarView] indices in guild_admin_screen.dart.
const List<_HomeCardData> _kHomeCards = <_HomeCardData>[
  _HomeCardData(
      id: 'members',
      index: 1,
      title: 'Members',
      icon: Icons.group,
      description: 'Joining requests and away members'),
  _HomeCardData(
      id: 'events',
      index: 2,
      title: 'Events',
      icon: Icons.event,
      description: 'Create events and tournaments'),
  _HomeCardData(
      id: 'rewards',
      index: 3,
      title: 'Rewards',
      icon: Icons.card_giftcard,
      description: 'Weekly rewards and handouts'),
  _HomeCardData(
      id: 'codes',
      index: 4,
      title: 'Codes',
      icon: Icons.confirmation_number,
      description: 'Redeem-code sync status'),
  _HomeCardData(
      id: 'notifications',
      index: 5,
      title: 'Notifications',
      icon: Icons.notifications_active,
      description: 'Server notification policy'),
  _HomeCardData(
      id: 'modules',
      index: 6,
      title: 'Modules',
      icon: Icons.toggle_on,
      description: 'Enable modules and requests'),
  _HomeCardData(
      id: 'settings',
      index: 7,
      title: 'Settings',
      icon: Icons.settings,
      description: 'Prefix, language and channels'),
  _HomeCardData(
      id: 'insights',
      index: 8,
      title: 'Insights',
      icon: Icons.insights,
      description: 'Analytics and command log'),
];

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
                  style: AppTypography.caption12Secondary,
                  overflow: TextOverflow.ellipsis,
                ),
              ),
            ],
          ),
          const SizedBox(height: 10),
          Text(value,
              style: TextStyle(
                  fontSize: 20, fontWeight: FontWeight.w700, color: color)),
        ],
      ),
    );
  }
}

class GuildAdminOverviewTab extends StatelessWidget {
  const GuildAdminOverviewTab({
    super.key,
    required this.memberCount,
    required this.awayMembersCount,
    required this.channelName,
    this.onSelectSection,
  });

  final dynamic memberCount;
  final int awayMembersCount;
  final String channelName;
  final ValueChanged<int>? onSelectSection;

  @override
  Widget build(BuildContext context) {
    final bool isDark = Theme.of(context).brightness == Brightness.dark;
    final Color accent = isDark ? AppColors.gold : AppColors.goldOnLight;
    return LayoutBuilder(
      builder: (BuildContext context, BoxConstraints viewport) {
        final int columns = viewport.maxWidth >= 1024
            ? 3
            : (viewport.maxWidth >= 600 ? 2 : 1);
        return SingleChildScrollView(
          padding: AppSpacing.all24,
          child: Center(
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 1180),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Row(
                    children: [
                      Expanded(
                        child: _StatCard(
                          label: 'Total Members',
                          value: '$memberCount',
                          icon: Icons.people,
                          color: AppColors.azure,
                        ),
                      ),
                      const SizedBox(width: 14),
                      Expanded(
                        child: _StatCard(
                          label: 'Away on Leave',
                          value: '$awayMembersCount',
                          icon: Icons.beach_access,
                          color: AppColors.crimson,
                        ),
                      ),
                      const SizedBox(width: 14),
                      Expanded(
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
                  LayoutBuilder(
                    builder:
                        (BuildContext context, BoxConstraints gridConstraints) {
                      const double gap = AppSpacing.card;
                      final double cardWidth = (gridConstraints.maxWidth -
                              gap * (columns - 1)) /
                          columns;
                      return Wrap(
                        spacing: gap,
                        runSpacing: gap,
                        children: <Widget>[
                          for (final _HomeCardData card in _kHomeCards)
                            SizedBox(
                              width: cardWidth,
                              child: AppCard(
                                key: ValueKey<String>(
                                    'manage-home-card-${card.id}'),
                                onTap: onSelectSection == null
                                    ? null
                                    : () => onSelectSection!(card.index),
                                child: Row(
                                  children: <Widget>[
                                    Icon(card.icon, size: 20, color: accent),
                                    const SizedBox(width: AppSpacing.md),
                                    Expanded(
                                      child: Column(
                                        crossAxisAlignment:
                                            CrossAxisAlignment.start,
                                        children: <Widget>[
                                          Text(
                                            card.title,
                                            style:
                                                AppTypography.label14SemiBold,
                                          ),
                                          const SizedBox(
                                              height: AppSpacing.xxs),
                                          Text(
                                            card.description,
                                            style: AppTypography
                                                .caption12Secondary,
                                            maxLines: 2,
                                            overflow: TextOverflow.ellipsis,
                                          ),
                                        ],
                                      ),
                                    ),
                                    const Icon(Icons.chevron_right, size: 18),
                                  ],
                                ),
                              ),
                            ),
                        ],
                      );
                    },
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
                        ListTile(
                          dense: true,
                          leading: Icon(Icons.lock_clock, color: AppColors.gold),
                          title: Text('4-Hour GitHub Database Sync Active'),
                          subtitle: Text(
                              'Guild profiles, roles, and event histories safely persisted.'),
                        ),
                        const Divider(),
                        ListTile(
                          dense: true,
                          leading: Icon(Icons.campaign,
                              color: AppColors.azure),
                          title: const Text('Event Announcement Dispatcher'),
                          subtitle: Text(
                              'Notifications dispatched to #$channelName.'),
                        ),
                      ],
                    ),
                  ),
                ],
              ),
            ),
          ),
        );
      },
    );
  }
}

class GuildAdminAwayMembersTab extends StatelessWidget {
  const GuildAdminAwayMembersTab({
    super.key,
    required this.awayMembers,
    required this.onClearAway,
  });

  final List<dynamic> awayMembers;
  final ValueChanged<dynamic> onClearAway;

  @override
  Widget build(BuildContext context) {
    return awayMembers.isEmpty
        ? Center(
            child: Text(
              'No guild members are currently on leave of absence.',
              style: AppTypography.secondaryText,
            ),
          )
        : ListView.separated(
            padding: AppSpacing.all24,
            itemCount: awayMembers.length,
            separatorBuilder: (_, __) => const SizedBox(height: 10),
            itemBuilder: (context, idx) {
              final dynamic member = awayMembers[idx];
              return AppCard(
                child: Row(
                  children: [
                    CircleAvatar(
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
                                fontWeight: FontWeight.w600, fontSize: 16),
                          ),
                          Text(
                            member['reason']?.toString() ??
                                'On Leave of Absence',
                            style: AppTypography.body13Secondary,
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
                          onPressed: () => onClearAway(member),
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
                  fontSize: 14, fontWeight: FontWeight.w600)),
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
          backgroundColor: AppColors.border,
          valueColor: AlwaysStoppedAnimation<Color>(color),
        ),
      ),
    ],
  );
}

class GuildAdminAnalyticsTab extends StatelessWidget {
  const GuildAdminAnalyticsTab({
    super.key,
    required this.analytics,
    required this.overview,
    required this.commandLogsCount,
  });

  final Map<String, dynamic>? analytics;
  final Map<String, dynamic>? overview;
  final int commandLogsCount;

  @override
  Widget build(BuildContext context) {
    final Map<String, dynamic> data =
        analytics ?? overview ?? <String, dynamic>{};
    int? asInt(dynamic v) => v is num ? v.toInt() : null;
    final int? totalCommands =
        asInt(data['totalCommands']) ?? (commandLogsCount > 0 ? commandLogsCount : null);
    final int? activeUsers =
        asInt(data['activeUsers']) ?? asInt(data['active_users']);
    final int? eventsOrganized =
        asInt(data['eventsCount']) ?? asInt(data['eventsOrganized']);
    final int? uptimeHours = asInt(data['uptimeHours']);
    String show(int? v, [String suffix = '']) =>
        v == null ? 'No data yet' : '$v$suffix';
    final List<Map<String, dynamic>> topCommands = <Map<String, dynamic>>[];
    final dynamic rawTop =
        data['topCommands'] ?? data['top_commands'] ?? data['commandUsage'];
    if (rawTop is List) {
      for (final e in rawTop.whereType<Map>()) {
        topCommands.add(Map<String, dynamic>.from(e));
      }
    }
    int topCount(Map<String, dynamic> e) {
      final v = e['count'] ?? e['value'] ?? e['runs'] ?? e['total'];
      return v is num ? v.toInt() : 0;
    }
    final int topMax = topCommands.fold<int>(0, (m, e) {
      final c = topCount(e);
      return c > m ? c : m;
    });

    return SingleChildScrollView(
      padding: AppSpacing.all24,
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
                      value: show(totalCommands),
                      icon: Icons.terminal,
                      color: AppColors.gold,
                    ),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: _StatCard(
                      label: 'Active members',
                      value: show(activeUsers),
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
                      label: 'Events organised',
                      value: show(eventsOrganized),
                      icon: Icons.event_available,
                      color: AppColors.jade,
                    ),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: _StatCard(
                      label: 'Uptime',
                      value: show(uptimeHours, ' hrs'),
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
                    const Text('Most used commands',
                        style: AppTypography.heading16Bold),
                    const SizedBox(height: 12),
                    if (topMax <= 0)
                      Text('No data yet.',
                          style: AppTypography.bodyMediumDark)
                    else
                      for (var i = 0; i < topCommands.length; i++) ...<Widget>[
                        _buildAnalyticsBar(
                          '${topCommands[i]['name'] ?? topCommands[i]['command'] ?? 'Command'}',
                          topMax == 0 ? 0 : topCount(topCommands[i]) / topMax,
                          i == 0
                              ? AppColors.gold
                              : i == 1
                                  ? AppColors.jade
                                  : i == 2
                                      ? AppColors.cyan
                                      : AppColors.azure,
                        ),
                        if (i < topCommands.length - 1)
                          const SizedBox(height: 10),
                      ],
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
