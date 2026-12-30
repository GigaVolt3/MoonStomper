import 'package:flutter/material.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_spacing.dart';
import '../../core/utils/formatters.dart';
import '../../widgets/app_badge.dart';
import '../../widgets/app_button.dart';
import '../../widgets/app_card.dart';
import '../../widgets/empty_state.dart';
import '../../core/theme/app_typography.dart';
import '../notifications/date_sort.dart';

class GuildAdminJoiningRequestsTab extends StatelessWidget {
  const GuildAdminJoiningRequestsTab({
    super.key,
    required this.joiningPolicy,
    required this.isLoadingRequests,
    required this.joinRequests,
    required this.onUpdatePolicy,
    required this.onRefreshRequests,
    required this.onApproveRequest,
    required this.onRejectRequest,
    this.busyRequestId,
    this.busyAction,
  });

  final Map<String, dynamic> joiningPolicy;
  final bool isLoadingRequests;
  final List<dynamic> joinRequests;
  /// Null while the current rule is unknown: nothing can be chosen then.
  final ValueChanged<String>? onUpdatePolicy;
  final VoidCallback onRefreshRequests;
  final ValueChanged<String> onApproveRequest;
  final ValueChanged<String> onRejectRequest;
  final String? busyRequestId;
  final String? busyAction;

  @override
  Widget build(BuildContext context) {
    final String currentPolicy =
        joiningPolicy['policy']?.toString() ?? '';
    final List<dynamic> sortedRequests = sortByDateDesc<dynamic>(
      joinRequests,
      date: (dynamic r) => r is Map
          ? listDateFromMap(r, const <String>[
              'created_at',
              'createdAt',
              'requested_at',
              'requestedAt',
              'timestamp',
            ])
          : null,
      id: (dynamic r) => r is Map ? (r['id'] ?? r['userId']) : null,
    );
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
                    const Text('Who can join',
                        style: AppTypography.heading16Bold),
                    const SizedBox(height: 6),
                    Text(
                      onUpdatePolicy == null
                          ? 'The current rule could not be loaded. Refresh to try again.'
                          : 'Choose how new members get into this server.',
                      style: AppTypography.body13Secondary,
                    ),
                    const SizedBox(height: 16),
                    RadioListTile<String>(
                      title: const Text(
                          'Ask to join'),
                      subtitle: const Text(
                          'New members send a request with their in-game name. An admin approves it.'),
                      value: 'request_to_join',
                      groupValue: currentPolicy,
                      onChanged: onUpdatePolicy == null
                          ? null
                          : (val) =>
                              val != null ? onUpdatePolicy!(val) : null,
                    ),
                    RadioListTile<String>(
                      title: const Text('Open to everyone'),
                      subtitle: const Text(
                          'Any verified user can join the server instantly without admin approval.'),
                      value: 'allow_automatically',
                      groupValue: currentPolicy,
                      onChanged: onUpdatePolicy == null
                          ? null
                          : (val) =>
                              val != null ? onUpdatePolicy!(val) : null,
                    ),
                    RadioListTile<String>(
                      title:
                          const Text('Closed'),
                      subtitle: const Text(
                          'Do not accept new members. The server is hidden or shown as closed in Discover.'),
                      value: 'disable_joining',
                      groupValue: currentPolicy,
                      onChanged: onUpdatePolicy == null
                          ? null
                          : (val) =>
                              val != null ? onUpdatePolicy!(val) : null,
                    ),
                  ],
                ),
              ),
              const SizedBox(height: 20),


              Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  const Expanded(
                    child: Text('Join requests',
                      style:
                          AppTypography.heading16Bold)),
                  AppButton(
                    label: 'Refresh',
                    icon: Icons.refresh,
                    variant: AppButtonVariant.outline,
                    onPressed: onRefreshRequests,
                  ),
                ],
              ),
              const SizedBox(height: 12),
              if (isLoadingRequests)
                const Center(
                    child: Padding(
                        padding: AppSpacing.all24,
                        child: CircularProgressIndicator()))
              else if (sortedRequests.isEmpty)
                const EmptyState(
                  icon: Icons.how_to_reg,
                  title: 'No pending requests',
                  message:
                      'New requests to join the server or the guild appear here.',
                )
              else
                ListView.separated(
                  shrinkWrap: true,
                  physics: const NeverScrollableScrollPhysics(),
                  itemCount: sortedRequests.length,
                  separatorBuilder: (_, __) => const SizedBox(height: 10),
                  itemBuilder: (context, idx) {
                    final dynamic req = sortedRequests[idx];
                    final String reqId = req['id']?.toString() ?? '';
                    final String name = req['name']?.toString() ?? '';
                    final String about = req['about']?.toString() ?? '';
                    final String reason = req['reason']?.toString() ?? '';
                    final String status =
                        req['status']?.toString() ?? 'pending';
                    final int? createdAt = parseListDateMs(req['createdAt']);

                    return AppCard(
                      child: Row(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          CircleAvatar(
                            backgroundColor: AppColors.goldGlow,
                            child: Icon(Icons.person,
                                color: AppColors.gold, size: 20),
                          ),
                          const SizedBox(width: 14),
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Wrap(
                                  spacing: 8,
                                  runSpacing: 4,
                                  crossAxisAlignment:
                                      WrapCrossAlignment.center,
                                  children: [
                                    Text(
                                      name,
                                      style: AppTypography.heading15Bold,
                                    ),
                                    AppBadge(
                                      label: Formatters.sentence(status),
                                      variant: status == 'approved'
                                          ? AppBadgeVariant.jade
                                          : (status == 'rejected'
                                              ? AppBadgeVariant.crimson
                                              : AppBadgeVariant.gold),
                                    ),
                                    if (createdAt != null)
                                      Text(
                                        Formatters.timeAgo(
                                            DateTime.fromMillisecondsSinceEpoch(
                                                createdAt)),
                                        style: AppTypography.caption11Muted,
                                      ),
                                  ],
                                ),
                                const SizedBox(height: 6),
                                if (about.isNotEmpty)
                                  Text(about,
                                      style: AppTypography.body13Secondary),
                                if (reason.trim().isNotEmpty) Text(
                                  'Note: $reason',
                                  style: AppTypography.body13Secondary,
                                ),
                                if (req['inviteUrl'] != null) ...[
                                  const SizedBox(height: 6),
                                  SelectableText(
                                    'Invite: ${req['inviteUrl']}',
                                    style: TextStyle(
                                        fontSize: 12, color: AppColors.azure),
                                  ),
                                ],
                                if (status == 'pending') ...[
                                  const SizedBox(height: 12),
                                  Wrap(
                                    spacing: 8,
                                    runSpacing: 8,
                                    children: [
                                      AppButton(
                                        label: 'Approve',
                                        icon: Icons.check,
                                        variant: AppButtonVariant.primary,
                                        isLoading: busyRequestId == reqId &&
                                            busyAction == 'approve',
                                        onPressed: busyRequestId != null
                                            ? null
                                            : () => onApproveRequest(reqId),
                                      ),
                                      AppButton(
                                        label: 'Reject',
                                        icon: Icons.close,
                                        variant: AppButtonVariant.outline,
                                        isLoading: busyRequestId == reqId &&
                                            busyAction == 'reject',
                                        onPressed: busyRequestId != null
                                            ? null
                                            : () => onRejectRequest(reqId),
                                      ),
                                    ],
                                  ),
                                ],
                              ],
                            ),
                          ),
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
}

class GuildAdminNotificationPolicyTab extends StatelessWidget {
  const GuildAdminNotificationPolicyTab({
    super.key,
    required this.policy,
    required this.isSavingPolicy,
    required this.onTogglePolicy,
    required this.onPolicyModeChanged,
    required this.onSavePolicy,
  });

  final Map<String, dynamic> policy;
  final bool isSavingPolicy;
  final void Function(String key, bool value) onTogglePolicy;
  final void Function(String? mode) onPolicyModeChanged;
  /// Null while the saved policy is unknown, so defaults never replace it.
  final VoidCallback? onSavePolicy;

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
                    const Row(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      children: [
                        Text('Server administrative notification policies',
                            style: AppTypography.heading16Bold),
                        AppBadge(
                            label: 'Server dispatch',
                            variant: AppBadgeVariant.gold),
                      ],
                    ),
                    const SizedBox(height: 6),
                    Text(
                      onSavePolicy == null
                          ? 'The saved policy could not be loaded. Open this page again to try once more.'
                          : 'What the bot announces in this server, and when it pings admins.',
                      style: AppTypography.body13Secondary,
                    ),
                    const SizedBox(height: 16),
                    SwitchListTile(
                      title: const Text('Server-wide event announcements'),
                      subtitle: const Text(
                          'Dispatch scheduled raid and guild event announcements to members.'),
                      value: policy['eventsEnabled'] != false,
                      onChanged: onSavePolicy == null
                          ? null
                          : (v) => onTogglePolicy('eventsEnabled', v),
                    ),
                    SwitchListTile(
                      title: const Text('Tournament & bracket alerts'),
                      subtitle: const Text(
                          'Broadcast tournament round pairings, match progress, and results.'),
                      value: policy['tournamentsEnabled'] != false,
                      onChanged: onSavePolicy == null
                          ? null
                          : (v) => onTogglePolicy('tournamentsEnabled', v),
                    ),
                    SwitchListTile(
                      title: const Text('Admin join request alerts'),
                      subtitle: const Text(
                          'Ping server administrators when a prospective member submits a join request.'),
                      value: policy['adminJoinRequestsEnabled'] != false,
                      onChanged: onSavePolicy == null
                          ? null
                          : (v) => onTogglePolicy('adminJoinRequestsEnabled', v),
                    ),
                    SwitchListTile(
                      title: const Text('System & maintenance broadcasts'),
                      subtitle: const Text(
                          'Deliver bot gateway status updates and maintenance notices.'),
                      value: policy['systemAnnouncementsEnabled'] != false,
                      onChanged: onSavePolicy == null
                          ? null
                          : (v) => onTogglePolicy('systemAnnouncementsEnabled', v),
                    ),
                    const SizedBox(height: 16),
                    const Divider(),
                    const SizedBox(height: 10),
                    const Text('Policy enforcement mode',
                        style: AppTypography.label14SemiBold),
                    const SizedBox(height: 6),
                    RadioListTile<String>(
                      title: const Text('Recommended (allow member overrides)'),
                      subtitle: const Text(
                          'Members may choose to mute specific categories in their personal preferences.'),
                      value: 'recommended',
                      groupValue: policy['policyMode']?.toString() ??
                          'recommended',
                      onChanged:
                          onSavePolicy == null ? null : onPolicyModeChanged,
                    ),
                    RadioListTile<String>(
                      title: const Text('Enforced (server mandate)'),
                      subtitle: const Text(
                          'Critical event and tournament pings are delivered regardless of individual user mutes.'),
                      value: 'forced',
                      groupValue: policy['policyMode']?.toString() ??
                          'recommended',
                      onChanged:
                          onSavePolicy == null ? null : onPolicyModeChanged,
                    ),
                    const SizedBox(height: 16),
                    Align(
                      alignment: Alignment.centerRight,
                      child: AppButton(
                        label: 'Save notification policy',
                        icon: Icons.save,
                        variant: AppButtonVariant.primary,
                        isLoading: isSavingPolicy,
                        onPressed: isSavingPolicy ? null : onSavePolicy,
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

/// The features of a server, with the same names as on the website.
const Map<String, (String, String)> kGuildModules = <String, (String, String)>{
  'nameplate': (
    'Profiles',
    'Player profiles, levels and weekly points.',
  ),
  'ai': (
    'AI chat',
    'Members can talk to the bot. Needs a Groq key in Settings.',
  ),
};

class GuildAdminModulesTab extends StatelessWidget {
  const GuildAdminModulesTab({
    super.key,
    required this.modules,
    required this.requests,
    required this.isOwner,
    required this.onToggleModule,
    required this.onRequestModule,
    required this.onResolveModule,
  });

  final Map<String, dynamic> modules;

  /// Features an admin asked for and the bot owner has not decided yet.
  final List<String> requests;
  final bool isOwner;
  final void Function(String key, bool value) onToggleModule;
  final void Function(String key, String label) onRequestModule;
  final void Function(String key, bool approve) onResolveModule;

  @override
  Widget build(BuildContext context) {
    return SingleChildScrollView(
      padding: AppSpacing.all24,
      child: Center(
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 800),
          child: AppCard(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: <Widget>[
                const Text('Server features',
                    style:
                        TextStyle(fontWeight: FontWeight.w700, fontSize: 18)),
                const SizedBox(height: 6),
                Text(
                  isOwner
                      ? 'Turn features on or off for this server.'
                      : 'You can switch profiles yourself. The bot owner decides about AI chat.',
                  style: AppTypography.body13Secondary,
                ),
                const SizedBox(height: 12),
                for (final MapEntry<String, (String, String)> module
                    in kGuildModules.entries)
                  _row(module.key, module.value.$1, module.value.$2),
              ],
            ),
          ),
        ),
      ),
    );
  }

  Widget _row(String key, String label, String description) {
    final bool enabled = modules[key] == true;
    final bool requested = !enabled && requests.contains(key);
    if (isOwner || key == 'nameplate') {
      return Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: <Widget>[
          SwitchListTile(
            contentPadding: EdgeInsets.zero,
            title: Text(label),
            subtitle: Text(description),
            value: enabled,
            onChanged: (bool value) => onToggleModule(key, value),
          ),
          if (isOwner && requested)
            Wrap(
              spacing: 8,
              runSpacing: 8,
              crossAxisAlignment: WrapCrossAlignment.center,
              children: <Widget>[
                const Text('A server admin asked for this.'),
                AppButton(
                  label: 'Approve',
                  onPressed: () => onResolveModule(key, true),
                ),
                AppButton(
                  label: 'Reject',
                  variant: AppButtonVariant.outline,
                  onPressed: () => onResolveModule(key, false),
                ),
              ],
            ),
        ],
      );
    }
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: <Widget>[
        ListTile(
          contentPadding: EdgeInsets.zero,
          title: Text(label),
          subtitle: Text(description),
          trailing: enabled
              ? const AppBadge(label: 'On', variant: AppBadgeVariant.jade)
              : requested
                  ? const AppBadge(
                      label: 'Requested', variant: AppBadgeVariant.warning)
                  : const AppBadge(
                      label: 'Off', variant: AppBadgeVariant.muted),
        ),
        if (!enabled && !requested)
          AppButton(
            label: 'Ask the bot owner',
            icon: Icons.outbound,
            variant: AppButtonVariant.outline,
            onPressed: () => onRequestModule(key, label),
          ),
      ],
    );
  }
}

class GuildAdminCommandLogsTab extends StatelessWidget {
  const GuildAdminCommandLogsTab({
    super.key,
    required this.commandLogs,
  });

  final List<dynamic> commandLogs;

  @override
  Widget build(BuildContext context) {
    final List<dynamic> sortedLogs = sortByDateDesc<dynamic>(
      commandLogs,
      date: (dynamic l) => l is Map
          ? listDateFromMap(l, const <String>[
              'timestamp',
              'created_at',
              'createdAt',
              'executed_at',
            ])
          : null,
      id: (dynamic l) => l is Map ? l['id'] : null,
    );
    return sortedLogs.isEmpty
        ? Center(
            child: Text('No recent command executions recorded.',
                style: AppTypography.secondaryText),
          )
        : ListView.separated(
            padding: AppSpacing.all24,
            itemCount: sortedLogs.length,
            separatorBuilder: (_, __) => const SizedBox(height: 8),
            itemBuilder: (context, idx) {
              final dynamic log = sortedLogs[idx];
              return AppCard(
                padding:
                    AppSpacing.h16v12,
                child: Row(
                  children: [
                    Icon(Icons.terminal, size: 18, color: AppColors.gold),
                    const SizedBox(width: 12),
                    Expanded(
                      child: Text(
                        '/${log['command'] ?? 'command'} executed by ${log['username'] ?? 'User'}',
                        style: const TextStyle(
                            fontWeight: FontWeight.w500, fontSize: 14),
                      ),
                    ),
                    Text(
                      log['timestamp']?.toString() ?? '',
                      style: AppTypography.caption11Muted,
                    ),
                  ],
                ),
              );
            },
          );
  }
}
