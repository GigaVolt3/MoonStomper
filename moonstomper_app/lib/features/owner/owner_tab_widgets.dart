import 'package:flutter/material.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_spacing.dart';
import '../../core/utils/formatters.dart';
import '../../widgets/app_badge.dart';
import '../../widgets/app_button.dart';
import '../../widgets/app_overlay.dart';
import '../../widgets/app_card.dart';
import '../../widgets/empty_state.dart';
import 'owner_parsers.dart';
import '../../core/theme/app_typography.dart';

/// 'serverRole' -> 'Server role', 'uptime' -> 'Uptime'.
String ownerMetricLabel(String key) {
  final String spaced = key
      .replaceAllMapped(
          RegExp(r'([a-z0-9])([A-Z])'), (m) => '${m[1]} ${m[2]}')
      .replaceAll('_', ' ');
  return Formatters.sentence(spaced.toLowerCase());
}

/// Seconds -> '1 h 16 min', '16 min', '45 s', or '2 d 3 h'.
String formatUptimeSeconds(num secondsValue) {
  final int total = secondsValue.toInt();
  if (total <= 0) return '0 s';
  final int days = total ~/ 86400;
  final int hours = (total % 86400) ~/ 3600;
  final int minutes = (total % 3600) ~/ 60;
  final int secs = total % 60;
  if (days > 0) return hours > 0 ? '$days d $hours h' : '$days d';
  if (hours > 0) return '$hours h $minutes min';
  if (minutes > 0) return '$minutes min';
  return '$secs s';
}

/// '42' ms -> '42 ms'.
String formatPingMs(num msValue) => '${msValue.round()} ms';

/// Readable value for a raw bot-status key: units for uptime/ping,
/// sentence case for all-caps words like PENDING / PRIMARY.
String formatOwnerMetricValue(String key, Object? value) {
  if (value == null) return 'No data yet';
  final String k = key.toLowerCase().replaceAll('_', '');
  final num? numeric =
      value is num ? value : num.tryParse(value.toString());
  if (k.contains('uptime') && numeric != null) {
    return formatUptimeSeconds(numeric);
  }
  if ((k.contains('ping') || k.contains('latency')) && numeric != null) {
    return formatPingMs(numeric);
  }
  final String s = value.toString();
  if (s.length > 1 && s == s.toUpperCase()) return Formatters.sentence(s);
  return s;
}

/// Version may be a string or a map like {short, hash, date, branch}.
String formatVersionLabel(Object? value) {
  if (value is Map) {
    final parts = <String>[];
    final short = '${value['short'] ?? ''}'.trim();
    final hash = '${value['hash'] ?? ''}'.trim();
    final date = '${value['date'] ?? ''}'.trim();
    if (short.isNotEmpty) {
      parts.add(short);
    } else if (hash.isNotEmpty) {
      parts.add(hash.length > 7 ? hash.substring(0, 7) : hash);
    }
    if (date.isNotEmpty) parts.add(date);
    final branch = '${value['branch'] ?? ''}'.trim();
    if (branch.isNotEmpty && branch != 'unavailable') parts.add(branch);
    return parts.isEmpty ? 'No data yet' : parts.join(' · ');
  }
  final s = '${value ?? ''}'.trim();
  return s.isEmpty || s == 'null' ? 'No data yet' : s;
}

class OwnerMetric extends StatelessWidget {
  final String title;
  final String value;
  final Color color;

  const OwnerMetric(
      {super.key, required this.title, required this.value, required this.color});

  @override
  Widget build(BuildContext context) {
    return AppCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(title, style: AppTypography.caption12Secondary),
          const SizedBox(height: 8),
          Text(value, style: TextStyle(fontSize: 20, fontWeight: FontWeight.w700, color: color)),
        ],
      ),
    );
  }
}

class OwnerClusterTab extends StatelessWidget {
  const OwnerClusterTab({
    super.key,
    required this.health,
    required this.onProbeCluster,
  });

  final Map<String, dynamic>? health;
  final VoidCallback onProbeCluster;

  @override
  Widget build(BuildContext context) {
    final dynamic instance = health?['instance'];
    final String priority = instance is Map ? (instance['priority']?.toString() ?? '1') : '1';
    final String role = Formatters.sentence(instance is Map
        ? (instance['primary'] == true ? 'Primary' : 'Standby')
        : 'Primary');
    final int uptimeSecs = (health?['uptime'] as num?)?.toInt() ?? 0;

    return SingleChildScrollView(
      padding: AppSpacing.all24,
      child: Center(
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 880),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Row(
                children: [
                  Expanded(
                    child: OwnerMetric(
                      title: 'Server role',
                      value: role,
                      color: Theme.of(context).colorScheme.onSurface,
                    ),
                  ),
                  const SizedBox(width: 14),
                  Expanded(
                    child: OwnerMetric(
                      title: 'Priority tier',
                      value: 'Node $priority',
                      color: Theme.of(context).colorScheme.onSurface,
                    ),
                  ),
                  const SizedBox(width: 14),
                  Expanded(
                    child: OwnerMetric(
                      title: 'Uptime',
                      value: formatUptimeSeconds(uptimeSecs),
                      color: Theme.of(context).colorScheme.onSurface,
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 20),
              AppCard(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const Text('Render failover chain & smart routing',
                        style: TextStyle(
                            fontWeight: FontWeight.w600, fontSize: 16)),
                    const SizedBox(height: 12),
                    Text(
                      '6 Render Web Services configured in descending priority. Heartbeat monitored via private Discord synchronization channel.',
                      style: AppTypography.body13SecondaryHeight,
                    ),
                    const SizedBox(height: 16),
                    Wrap(
                      children: [
                        AppButton(
                          label: 'Trigger failover health check',
                          icon: Icons.sync,
                          variant: AppButtonVariant.outline,
                          onPressed: onProbeCluster,
                        ),
                      ],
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
}

class OwnerServersTab extends StatelessWidget {
  const OwnerServersTab({
    super.key,
    required this.servers,
    required this.onApprove,
    required this.onBlock,
  });

  final List<dynamic> servers;
  final ValueChanged<String> onApprove;
  final ValueChanged<String> onBlock;

  @override
  Widget build(BuildContext context) {
    return SingleChildScrollView(
      padding: AppSpacing.all24,
      child: Center(
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 880),
          child: AppCard(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Wrap(
                  spacing: 8,
                  runSpacing: 6,
                  crossAxisAlignment: WrapCrossAlignment.center,
                  children: [
                    const Text('Servers using the bot',
                        style: AppTypography.heading16Bold),
                    AppBadge(
                        label: '${servers.length} ${servers.length == 1 ? 'server' : 'servers'}',
                        variant: AppBadgeVariant.gold),
                  ],
                ),
                const SizedBox(height: 14),
                if (servers.isEmpty) ...[
                  const EmptyState(
                      icon: Icons.dns,
                      title: 'No servers',
                      message: 'No joined Discord servers discovered.'),
                ] else ...[
                  ListView.separated(
                    shrinkWrap: true,
                    physics: const NeverScrollableScrollPhysics(),
                    itemCount: servers.length,
                    separatorBuilder: (_, __) =>
                        Divider(color: AppColors.border),
                    itemBuilder: (context, idx) {
                      final dynamic s = servers[idx];
                      final String id = s['id']?.toString() ?? '';
                      final String name = s['name']?.toString() ?? 'Server';
                      final bool isApproved = s['approved'] == true || s['status']?.toString() == 'approved';

                      final Widget action = isApproved
                          ? AppButton(
                              label: 'Block',
                              variant: AppButtonVariant.outline,
                              onPressed: () => onBlock(id),
                            )
                          : AppButton(
                              label: 'Approve',
                              variant: AppButtonVariant.primary,
                              onPressed: () => onApprove(id),
                            );
                      final Widget guildId = Text('Guild ID: $id',
                          style: AppTypography.caption12Muted);
                      // Large text needs the whole line for the name.
                      final bool largeText =
                          MediaQuery.textScalerOf(context).scale(10) > 13;

                      return ListTile(
                        contentPadding: largeText ? EdgeInsets.zero : null,
                        leading: CircleAvatar(
                          backgroundColor: AppColors.cardHover,
                          child:
                              Icon(Icons.dns, color: AppColors.gold, size: 20),
                        ),
                        title: Text(name,
                            style: AppTypography.label14SemiBold),
                        subtitle: largeText
                            ? Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  guildId,
                                  const SizedBox(height: 8),
                                  action,
                                ],
                              )
                            : guildId,
                        trailing: largeText ? null : action,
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
}

class OwnerDatabaseTab extends StatelessWidget {
  const OwnerDatabaseTab({
    super.key,
    required this.dbStats,
    required this.onForceSync,
  });

  final Map<String, dynamic>? dbStats;
  final VoidCallback onForceSync;

  @override
  Widget build(BuildContext context) {
    final String mode = (dbStats?['dbType'] ?? dbStats?['mode'])?.toString() ??
        'Memory + GitHub Cloud Sync';
    final dynamic memTables = dbStats?['memory'] is Map ? (dbStats!['memory'] as Map)['tables'] : null;
    final int tables = memTables is List
        ? memTables.length
        : ((dbStats?['tables'] as num?)?.toInt() ?? 0);

    return SingleChildScrollView(
      padding: AppSpacing.all24,
      child: Center(
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 880),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Row(
                children: [
                  Expanded(
                    child: OwnerMetric(
                      title: 'Sync architecture',
                      value: mode,
                      color: Theme.of(context).colorScheme.onSurface,
                    ),
                  ),
                  const SizedBox(width: 14),
                  Expanded(
                    child: OwnerMetric(
                      title: 'Active tables',
                      value: '$tables Tables',
                      color: Theme.of(context).colorScheme.onSurface,
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 20),
              AppCard(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const Text('GitHub database cloud persistence',
                        style: AppTypography.heading16Bold),
                    const SizedBox(height: 12),
                    Text(
                      'Primary cloud persistence operates via atomic GitHub Tree API commits to the dedicated database repository. Automatic snapshot backups occur on a 4-hour schedule.',
                      style: AppTypography.body13SecondaryHeight,
                    ),
                    const SizedBox(height: 16),
                    Row(
                      children: [
                        AppButton(
                          label: 'Trigger immediate GitHub sync',
                          icon: Icons.cloud_upload,
                          variant: AppButtonVariant.primary,
                          onPressed: onForceSync,
                        ),
                      ],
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
}

class OwnerControlsTab extends StatelessWidget {
  const OwnerControlsTab({
    super.key,
    required this.onBotControl,
  });

  final ValueChanged<String> onBotControl;

  @override
  Widget build(BuildContext context) {
    return SingleChildScrollView(
      padding: AppSpacing.all24,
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
                    const Text('Bot controls',
                        style: AppTypography.heading16Bold),
                    const SizedBox(height: 14),
                    Row(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: <Widget>[
                        Icon(Icons.refresh, color: AppColors.gold),
                        const SizedBox(width: 12),
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: <Widget>[
                              const Text('Refresh status'),
                              const SizedBox(height: 2),
                              const Text(
                                  'Reloads the current bot status.'),
                              const SizedBox(height: 8),
                              AppButton(
                                label: 'Refresh',
                                variant: AppButtonVariant.outline,
                                onPressed: () => onBotControl('probe-cluster'),
                              ),
                            ],
                          ),
                        ),
                      ],
                    ),
                    const Divider(),
                    Row(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: <Widget>[
                        Icon(Icons.restart_alt, color: AppColors.crimson),
                        const SizedBox(width: 12),
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: <Widget>[
                              const Text('Restart the bot'),
                              const SizedBox(height: 2),
                              const Text(
                                  'Saves data, then restarts the bot.'),
                              const SizedBox(height: 8),
                              AppButton(
                                label: 'Restart bot',
                                variant: AppButtonVariant.danger,
                                onPressed: () async {
                                  final ok = await showDestructiveConfirm(
                                    context,
                                    title: 'Restart bot?',
                                    message:
                                        'The bot will restart. Members may not get replies for a short time.',
                                    confirmLabel: 'Restart bot',
                                  );
                                  if (ok) onBotControl('restart');
                                },
                              ),
                            ],
                          ),
                        ),
                      ],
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
}

DateTime? _fromMillis(dynamic value) => value is num && value > 0
    ? DateTime.fromMillisecondsSinceEpoch(value.toInt())
    : null;

Widget _statCard(String title, String value, Color color) {
  return AppCard(
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: <Widget>[
        Text(
          title,
          maxLines: 1,
          overflow: TextOverflow.ellipsis,
          style: AppTypography.caption12Secondary,
        ),
        const SizedBox(height: 8),
        Text(
          value,
          maxLines: 2,
          overflow: TextOverflow.ellipsis,
          style: TextStyle(
              fontSize: 20, fontWeight: FontWeight.w700, color: color),
        ),
      ],
    ),
  );
}

class OwnerInsightsTab extends StatelessWidget {
  const OwnerInsightsTab({
    super.key,
    required this.botStatus,
    required this.botAnalytics,
    required this.systemStats,
    required this.syncStatus,
    required this.ownerKeys,
    required this.isBumpingCache,
    required this.onRefresh,
    required this.onBumpCache,
    required this.onKeyAction,
  });

  final Map<String, dynamic> botStatus;
  final Map<String, dynamic> botAnalytics;
  final Map<String, dynamic> systemStats;
  final Map<String, dynamic> syncStatus;
  final List<Map<String, dynamic>> ownerKeys;
  final bool isBumpingCache;
  final Future<void> Function() onRefresh;
  final VoidCallback onBumpCache;
  final void Function(String keyId, bool revoke) onKeyAction;

  @override
  Widget build(BuildContext context) {
    final List<Map<String, String>> statusMetrics = botStatus.entries
        .where(
          (MapEntry<String, dynamic> e) =>
              e.value is! Map && e.value is! List && e.value != null,
        )
        .take(8)
        .map(
          (MapEntry<String, dynamic> e) => <String, String>{
            'label': ownerMetricLabel(e.key),
            'value': formatOwnerMetricValue(e.key, e.value),
          },
        )
        .toList();
    return RefreshIndicator(
      onRefresh: onRefresh,
      child: ListView(
        padding: AppSpacing.all24,
        children: <Widget>[
          Center(
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 960),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: <Widget>[
                  AppCard(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: <Widget>[
                        const Text('Bot & system status',
                            style: AppTypography.heading16Bold),
                        const SizedBox(height: 12),
                        Wrap(
                          spacing: 10,
                          runSpacing: 10,
                          children: statusMetrics
                              .map(
                                (Map<String, String> m) => SizedBox(
                                  width: 180,
                                  child: _statCard(
                                    m['label'] ?? '',
                                    m['value'] ?? '',
                                    Theme.of(context).colorScheme.onSurface,
                                  ),
                                ),
                              )
                              .toList(),
                        ),
                      ],
                    ),
                  ),
                  const SizedBox(height: 16),
                  AppCard(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: <Widget>[
                        const Text('Status and usage',
                            style: AppTypography.heading16Bold),
                        const SizedBox(height: 8),
                        Text(
                          'State: ${OwnerParsers.text(OwnerParsers.syncOf(syncStatus, 'memory'), 'status', 'unknown')}',
                        ),
                        Text(
                          'Last updated: ${Formatters.timeAgo(DateTime.tryParse(OwnerParsers.text(OwnerParsers.syncOf(syncStatus, 'memory'), 'lastSync', '')) ?? _fromMillis(OwnerParsers.syncOf(syncStatus, 'memory')['lastSync']))}',
                        ),
                        Text(
                          'Failed commands in 7 days: ${OwnerParsers.recentFailures(botAnalytics)}',
                        ),
                        Text(
                          'Version: ${formatVersionLabel(systemStats['version'])}',
                        ),
                        const SizedBox(height: 12),
                        Text(
                          'Open web pages reload the latest version. The bot and this app are not affected.',
                          style: AppTypography.body13SecondaryHeight,
                        ),
                        const SizedBox(height: 8),
                        AppButton(
                          label: 'Refresh web app for everyone',
                          icon: Icons.cached,
                          variant: AppButtonVariant.outline,
                          isLoading: isBumpingCache,
                          onPressed: onBumpCache,
                        ),
                      ],
                    ),
                  ),
                  const SizedBox(height: 16),
                  AppCard(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: <Widget>[
                        const Text('Contributed API keys',
                            style: AppTypography.heading16Bold),
                        const SizedBox(height: 8),
                        if (ownerKeys.isEmpty)
                          const Text('No contributed keys yet.')
                        else
                          ...ownerKeys.map(
                            (Map<String, dynamic> key) => ListTile(
                              title: Text(
                                OwnerParsers.text(key, 'id', OwnerParsers.text(key, 'key_id', 'unknown')),
                              ),
                              subtitle: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: <Widget>[
                                  Text(
                                '${OwnerParsers.text(key, 'provider', 'groq')} • '
                                '${OwnerParsers.text(key, 'status', 'unknown')}',
                              ),
                                  Wrap(
                                children: <Widget>[
                                  TextButton(
                                    onPressed: () => onKeyAction(
                                      OwnerParsers.text(key, 'id', OwnerParsers.text(key, 'key_id', '')),
                                      true,
                                    ),
                                    child: const Text('Revoke'),
                                  ),
                                  TextButton(
                                    onPressed: () => onKeyAction(
                                      OwnerParsers.text(key, 'id', OwnerParsers.text(key, 'key_id', '')),
                                      false,
                                    ),
                                    child: const Text('Restore'),
                                  ),
                                ],
                              ),
                                ],
                              ),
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
