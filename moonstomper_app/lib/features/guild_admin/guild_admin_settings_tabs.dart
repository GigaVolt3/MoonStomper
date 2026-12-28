import 'package:flutter/material.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_spacing.dart';
import '../../core/utils/formatters.dart';
import '../../state/auth_controller.dart';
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
  final ValueChanged<String> onUpdatePolicy;
  final VoidCallback onRefreshRequests;
  final ValueChanged<String> onApproveRequest;
  final ValueChanged<String> onRejectRequest;
  final String? busyRequestId;
  final String? busyAction;

  @override
  Widget build(BuildContext context) {
    final String currentPolicy =
        joiningPolicy['policy']?.toString() ?? 'request_to_join';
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
                      'Choose how new members get into this server.',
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
                      onChanged: (val) =>
                          val != null ? onUpdatePolicy(val) : null,
                    ),
                    RadioListTile<String>(
                      title: const Text('Open to everyone'),
                      subtitle: const Text(
                          'Any verified user can join the server instantly without admin approval.'),
                      value: 'allow_automatically',
                      groupValue: currentPolicy,
                      onChanged: (val) =>
                          val != null ? onUpdatePolicy(val) : null,
                    ),
                    RadioListTile<String>(
                      title:
                          const Text('Closed'),
                      subtitle: const Text(
                          'Do not accept new members. The server is hidden or shown as closed in Discover.'),
                      value: 'disable_joining',
                      groupValue: currentPolicy,
                      onChanged: (val) =>
                          val != null ? onUpdatePolicy(val) : null,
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
                      'All membership requests have been reviewed or none are currently pending.',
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
                                      username,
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
                                    if (DateTime.tryParse(createdAt) != null)
                                      Text(
                                        Formatters.timeAgo(
                                            DateTime.tryParse(createdAt)),
                                        style: AppTypography.caption11Muted,
                                      ),
                                  ],
                                ),
                                const SizedBox(height: 6),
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
  final VoidCallback onSavePolicy;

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
                      'Configure server-wide default announcement rules and administrative pings. These policies govern automated bot broadcasts.',
                      style: AppTypography.body13Secondary,
                    ),
                    const SizedBox(height: 16),
                    SwitchListTile(
                      title: const Text('Server-wide event announcements'),
                      subtitle: const Text(
                          'Dispatch scheduled raid and guild event announcements to members.'),
                      value: policy['eventsEnabled'] != false,
                      onChanged: (v) => onTogglePolicy('eventsEnabled', v),
                    ),
                    SwitchListTile(
                      title: const Text('Tournament & bracket alerts'),
                      subtitle: const Text(
                          'Broadcast tournament round pairings, match progress, and results.'),
                      value: policy['tournamentsEnabled'] != false,
                      onChanged: (v) => onTogglePolicy('tournamentsEnabled', v),
                    ),
                    SwitchListTile(
                      title: const Text('Admin join request alerts'),
                      subtitle: const Text(
                          'Ping server administrators when a prospective member submits a join request.'),
                      value: policy['adminJoinRequestsEnabled'] != false,
                      onChanged: (v) =>
                          onTogglePolicy('adminJoinRequestsEnabled', v),
                    ),
                    SwitchListTile(
                      title: const Text('System & maintenance broadcasts'),
                      subtitle: const Text(
                          'Deliver bot gateway status updates and maintenance notices.'),
                      value: policy['systemAnnouncementsEnabled'] != false,
                      onChanged: (v) =>
                          onTogglePolicy('systemAnnouncementsEnabled', v),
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
                      onChanged: (v) => onPolicyModeChanged(v),
                    ),
                    RadioListTile<String>(
                      title: const Text('Enforced (server mandate)'),
                      subtitle: const Text(
                          'Critical event and tournament pings are delivered regardless of individual user mutes.'),
                      value: 'forced',
                      groupValue: policy['policyMode']?.toString() ??
                          'recommended',
                      onChanged: (v) => onPolicyModeChanged(v),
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

class GuildAdminModulesTab extends StatelessWidget {
  const GuildAdminModulesTab({
    super.key,
    required this.modules,
    required this.onToggleModule,
    required this.onRequestModule,
    required this.onResolveModule,
  });

  final Map<String, dynamic> modules;
  final void Function(String key, bool value) onToggleModule;
  final VoidCallback onRequestModule;
  final VoidCallback onResolveModule;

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
              children: [
                const Text('Guild feature modules',
                    style:
                        TextStyle(fontWeight: FontWeight.w700, fontSize: 18)),
                const SizedBox(height: 6),
                Text(
                  'Enable or disable MoonStomper capabilities specifically for this server.',
                  style: AppTypography.body13Secondary,
                ),
                const SizedBox(height: 20),
                SwitchListTile(
                  title: const Text('AI chatbot & knowledge engine'),
                  subtitle: const Text(
                      'Allow members to chat with Groq LLM in approved channels.'),
                  value: modules['ai_chat'] == true,
                  onChanged: (val) => onToggleModule('ai_chat', val),
                ),
                const Divider(),
                SwitchListTile(
                  title: const Text('Profiles'),
                  subtitle: const Text(
                      'Enable /profile commands, weapon arsenals, and inner ways.'),
                  value: modules['nameplates'] == true,
                  onChanged: (val) => onToggleModule('nameplates', val),
                ),
                const Divider(),
                SwitchListTile(
                  title: const Text('Guild raid events & tournaments'),
                  subtitle: const Text(
                      'Enable scheduled raid signups, 3v3 brackets, and reminders.'),
                  value: modules['events'] == true,
                  onChanged: (val) => onToggleModule('events', val),
                ),
                const Divider(),
                SwitchListTile(
                  title: const Text('Push notifications & mention alerts'),
                  subtitle: const Text(
                      'Deliver real-time mobile push notifications for guild tags.'),
                  value: modules['notifications'] == true,
                  onChanged: (val) => onToggleModule('notifications', val),
                ),
                const Divider(),
                const Text('Module access',
                    style: AppTypography.heading15Bold),
                const SizedBox(height: 8),
                Wrap(
                  spacing: 8,
                  children: <Widget>[
                    AppButton(
                      label: 'Request a module',
                      icon: Icons.outbound,
                      variant: AppButtonVariant.outline,
                      onPressed: onRequestModule,
                    ),
                    if (AuthController.instance.user?.isOwner == true)
                      AppButton(
                        label: 'Resolve request (owner)',
                        icon: Icons.fact_check,
                        variant: AppButtonVariant.outline,
                        onPressed: onResolveModule,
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
