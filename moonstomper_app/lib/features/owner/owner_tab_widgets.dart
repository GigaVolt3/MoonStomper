import 'package:flutter/material.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_spacing.dart';
import '../../core/utils/formatters.dart';
import '../../widgets/app_badge.dart';
import '../../widgets/app_button.dart';
import '../../widgets/app_card.dart';
import '../../widgets/empty_state.dart';
import 'owner_parsers.dart';

/// Metric card used by the cluster and database tabs.
///
/// PRJ-87 slice 4: moved verbatim from the private _OwnerMetric in
/// owner_screen.dart.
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
          Text(title, style: const TextStyle(fontSize: 12, color: AppColors.textSecondaryDark)),
          const SizedBox(height: 8),
          Text(value, style: TextStyle(fontSize: 20, fontWeight: FontWeight.w700, color: color)),
        ],
      ),
    );
  }
}

/// Cluster health tab: role/priority/uptime metrics and failover controls.
///
/// PRJ-87 slice 4: widget tree moved verbatim from
/// _OwnerScreenState._buildClusterTab. The probe action stays in the owning
/// State via the callback, keeping the owner-gated endpoint call path.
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
    final String priority = health?['cluster']?['priority']?.toString() ?? '1';
    final String role = health?['cluster']?['role']?.toString() ?? 'PRIMARY';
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
                      title: 'Instance Role',
                      value: role,
                      color:
                          role == 'PRIMARY' ? AppColors.gold : AppColors.azure,
                    ),
                  ),
                  const SizedBox(width: 14),
                  Expanded(
                    child: OwnerMetric(
                      title: 'Priority Tier',
                      value: 'Node $priority',
                      color: AppColors.jade,
                    ),
                  ),
                  const SizedBox(width: 14),
                  Expanded(
                    child: OwnerMetric(
                      title: 'Uptime',
                      value: Formatters.formatUptime(uptimeSecs),
                      color: AppColors.violet,
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 20),
              AppCard(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const Text('Render Failover Chain & Smart Routing',
                        style: TextStyle(
                            fontWeight: FontWeight.w600, fontSize: 16)),
                    const SizedBox(height: 12),
                    const Text(
                      '6 Render Web Services configured in descending priority. Heartbeat monitored via private Discord synchronization channel.',
                      style: TextStyle(
                          fontSize: 13,
                          color: AppColors.textSecondaryDark,
                          height: 1.4),
                    ),
                    const SizedBox(height: 16),
                    Wrap(
                      children: [
                        AppButton(
                          label: 'Trigger Failover Health Check',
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

/// All servers tab: approved/blocked guild clusters with moderation actions.
///
/// PRJ-87 slice 4: widget tree moved verbatim from
/// _OwnerScreenState._buildServersTab. Approve/block stay in the owning
/// State via callbacks.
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
                Row(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: [
                    const Text('Authorized Guild Clusters',
                        style: TextStyle(
                            fontWeight: FontWeight.w700, fontSize: 16)),
                    AppBadge(
                        label: '${servers.length} SERVERS',
                        variant: AppBadgeVariant.gold),
                  ],
                ),
                const SizedBox(height: 14),
                if (servers.isEmpty) ...[
                  const EmptyState(
                      icon: Icons.dns,
                      title: 'No Servers',
                      message: 'No joined Discord servers discovered.'),
                ] else ...[
                  ListView.separated(
                    shrinkWrap: true,
                    physics: const NeverScrollableScrollPhysics(),
                    itemCount: servers.length,
                    separatorBuilder: (_, __) =>
                        const Divider(color: AppColors.darkBorder),
                    itemBuilder: (context, idx) {
                      final dynamic s = servers[idx];
                      final String id = s['id']?.toString() ?? '';
                      final String name = s['name']?.toString() ?? 'Server';
                      final bool isApproved = s['approved'] == true;

                      return ListTile(
                        leading: const CircleAvatar(
                          backgroundColor: AppColors.darkCardHover,
                          child:
                              Icon(Icons.dns, color: AppColors.gold, size: 20),
                        ),
                        title: Text(name,
                            style: const TextStyle(
                                fontWeight: FontWeight.w600, fontSize: 14)),
                        subtitle: Text('Guild ID: $id',
                            style: const TextStyle(
                                fontSize: 12, color: AppColors.textMutedDark)),
                        trailing: isApproved
                            ? AppButton(
                                label: 'Block',
                                variant: AppButtonVariant.danger,
                                onPressed: () => onBlock(id),
                              )
                            : AppButton(
                                label: 'Approve',
                                variant: AppButtonVariant.primary,
                                onPressed: () => onApprove(id),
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
}

/// Database tab: sync architecture metrics and immediate sync trigger.
///
/// PRJ-87 slice 4: widget tree moved verbatim from
/// _OwnerScreenState._buildDatabaseTab. The force-sync action stays in the
/// owning State via the callback.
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
    final String mode =
        dbStats?['mode']?.toString() ?? 'Memory + GitHub Cloud Sync';
    final int tables = (dbStats?['tables'] as num?)?.toInt() ?? 0;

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
                      title: 'Sync Architecture',
                      value: mode,
                      color: AppColors.gold,
                    ),
                  ),
                  const SizedBox(width: 14),
                  Expanded(
                    child: OwnerMetric(
                      title: 'Active Tables',
                      value: '$tables Tables',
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
                    const Text('GitHub Database Cloud Persistence',
                        style: TextStyle(
                            fontWeight: FontWeight.w700, fontSize: 16)),
                    const SizedBox(height: 12),
                    const Text(
                      'Primary cloud persistence operates via atomic GitHub Tree API commits to the dedicated database repository. Automatic snapshot backups occur on a 4-hour schedule.',
                      style: TextStyle(
                          fontSize: 13,
                          color: AppColors.textSecondaryDark,
                          height: 1.4),
                    ),
                    const SizedBox(height: 16),
                    Row(
                      children: [
                        AppButton(
                          label: 'Trigger Immediate GitHub Sync',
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

/// Bot controls tab: role re-election and clean restart.
///
/// PRJ-87 slice 4: widget tree moved verbatim from
/// _OwnerScreenState._buildControlsTab. Both actions stay in the owning
/// State via the callback.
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
                    const Text('Cluster Process Controls',
                        style: TextStyle(
                            fontWeight: FontWeight.w700, fontSize: 16)),
                    const SizedBox(height: 14),
                    ListTile(
                      leading: const Icon(Icons.refresh, color: AppColors.gold),
                      title: const Text('Re-elect Bot Role'),
                      subtitle: const Text(
                          'Forces instant leadership election across active cluster nodes.'),
                      trailing: AppButton(
                        label: 'Re-elect',
                        variant: AppButtonVariant.outline,
                        onPressed: () => onBotControl('re-elect'),
                      ),
                    ),
                    const Divider(),
                    ListTile(
                      leading: const Icon(Icons.restart_alt,
                          color: AppColors.crimson),
                      title: const Text('Trigger Clean Restart'),
                      subtitle: const Text(
                          'Gracefully backup dirty DB tables and exit process for Render restart.'),
                      trailing: AppButton(
                        label: 'Restart Bot',
                        variant: AppButtonVariant.danger,
                        onPressed: () => onBotControl('restart'),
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
}

Widget _statCard(String title, String value, Color color) {
  return AppCard(
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: <Widget>[
        Text(
          title,
          maxLines: 1,
          overflow: TextOverflow.ellipsis,
          style: const TextStyle(
              fontSize: 12, color: AppColors.textSecondaryDark),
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

/// Insights tab: bot status metrics, sync/analytics facts, cache bump and
/// contributed API keys.
///
/// PRJ-87 slice 4: widget tree moved verbatim from
/// _OwnerScreenState._buildInsightsTab. Refresh, cache bump and key
/// revoke/restore all stay in the owning State via callbacks.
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
            'label': e.key.replaceAll(RegExp(r'([a-z])([A-Z])'), r'$1 $2'),
            'value': e.value.toString(),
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
                        const Text('Bot & System Status',
                            style: TextStyle(
                                fontWeight: FontWeight.w700, fontSize: 16)),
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
                                    AppColors.gold,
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
                        const Text('Sync & Analytics',
                            style: TextStyle(
                                fontWeight: FontWeight.w700, fontSize: 16)),
                        const SizedBox(height: 8),
                        Text(
                          'Sync state: ${OwnerParsers.text(syncStatus, 'status', 'unknown')}',
                        ),
                        Text(
                          'Last sync: ${OwnerParsers.text(syncStatus, 'lastSync', '—')}',
                        ),
                        Text(
                          'Failures (7d): ${OwnerParsers.text(botAnalytics, 'failures7d', '0')}',
                        ),
                        Text(
                          'Version: ${OwnerParsers.text(systemStats, 'version', '—')}',
                        ),
                        const SizedBox(height: 12),
                        AppButton(
                          label: 'Bump web cache version',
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
                        const Text('Contributed API Keys',
                            style: TextStyle(
                                fontWeight: FontWeight.w700, fontSize: 16)),
                        const SizedBox(height: 8),
                        if (ownerKeys.isEmpty)
                          const Text('No contributed keys yet.')
                        else
                          ...ownerKeys.map(
                            (Map<String, dynamic> key) => ListTile(
                              title: Text(
                                OwnerParsers.text(key, 'key_id', 'unknown'),
                              ),
                              subtitle: Text(
                                '${OwnerParsers.text(key, 'provider', 'groq')} • '
                                '${OwnerParsers.text(key, 'status', 'unknown')}',
                              ),
                              trailing: Row(
                                mainAxisSize: MainAxisSize.min,
                                children: <Widget>[
                                  TextButton(
                                    onPressed: () => onKeyAction(
                                      OwnerParsers.text(key, 'key_id', ''),
                                      true,
                                    ),
                                    child: const Text('Revoke'),
                                  ),
                                  TextButton(
                                    onPressed: () => onKeyAction(
                                      OwnerParsers.text(key, 'key_id', ''),
                                      false,
                                    ),
                                    child: const Text('Restore'),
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
