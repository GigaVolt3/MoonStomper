import 'package:flutter/material.dart';
import '../../core/theme/app_colors.dart';
import '../../core/utils/formatters.dart';
import '../../state/auth_controller.dart';
import '../../widgets/app_badge.dart';
import '../../widgets/app_button.dart';
import '../../widgets/app_card.dart';
import '../../widgets/empty_state.dart';
import 'guild_admin_parsers.dart';

/// Joining & requests tab: joining policy radios and the pending request
/// queue with approve/reject actions.
///
/// PRJ-87 slice 6: widget tree moved verbatim from
/// _GuildAdminScreenState._buildJoiningRequestsTab. All mutations stay in the
/// owning State via callbacks.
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
  });

  final Map<String, dynamic> joiningPolicy;
  final bool isLoadingRequests;
  final List<dynamic> joinRequests;
  final ValueChanged<String> onUpdatePolicy;
  final VoidCallback onRefreshRequests;
  final ValueChanged<String> onApproveRequest;
  final ValueChanged<String> onRejectRequest;

  @override
  Widget build(BuildContext context) {
    final String currentPolicy =
        joiningPolicy['policy']?.toString() ?? 'request_to_join';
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
                          val != null ? onUpdatePolicy(val) : null,
                    ),
                    RadioListTile<String>(
                      title: const Text('Open Access (Allow Automatically)'),
                      subtitle: const Text(
                          'Any verified user can join the server instantly without admin approval.'),
                      value: 'allow_automatically',
                      groupValue: currentPolicy,
                      activeColor: AppColors.gold,
                      onChanged: (val) =>
                          val != null ? onUpdatePolicy(val) : null,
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
                          val != null ? onUpdatePolicy(val) : null,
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
                    onPressed: onRefreshRequests,
                  ),
                ],
              ),
              const SizedBox(height: 12),
              if (isLoadingRequests)
                const Center(
                    child: Padding(
                        padding: EdgeInsets.all(24),
                        child: CircularProgressIndicator()))
              else if (joinRequests.isEmpty)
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
                  itemCount: joinRequests.length,
                  separatorBuilder: (_, __) => const SizedBox(height: 10),
                  itemBuilder: (context, idx) {
                    final dynamic req = joinRequests[idx];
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
                                  onPressed: () => onApproveRequest(reqId),
                                ),
                                const SizedBox(height: 6),
                                AppButton(
                                  label: 'Reject',
                                  icon: Icons.close,
                                  variant: AppButtonVariant.outline,
                                  onPressed: () => onRejectRequest(reqId),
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
}

/// Notification policy tab: server-wide dispatch switches, enforcement mode
/// and save action.
///
/// PRJ-87 slice 6: widget tree moved verbatim from
/// _GuildAdminScreenState._buildNotificationPolicyTab. The policy map is
/// mutated by the owning State through the callbacks.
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
                      value: policy['eventsEnabled'] != false,
                      activeThumbColor: AppColors.gold,
                      onChanged: (v) => onTogglePolicy('eventsEnabled', v),
                    ),
                    SwitchListTile(
                      title: const Text('Tournament & Bracket Alerts'),
                      subtitle: const Text(
                          'Broadcast tournament round pairings, match progress, and results.'),
                      value: policy['tournamentsEnabled'] != false,
                      activeThumbColor: AppColors.gold,
                      onChanged: (v) => onTogglePolicy('tournamentsEnabled', v),
                    ),
                    SwitchListTile(
                      title: const Text('Admin Join Request Alerts'),
                      subtitle: const Text(
                          'Ping server administrators when a prospective member submits a join request.'),
                      value: policy['adminJoinRequestsEnabled'] != false,
                      activeThumbColor: AppColors.gold,
                      onChanged: (v) =>
                          onTogglePolicy('adminJoinRequestsEnabled', v),
                    ),
                    SwitchListTile(
                      title: const Text('System & Maintenance Broadcasts'),
                      subtitle: const Text(
                          'Deliver bot gateway status updates and maintenance notices.'),
                      value: policy['systemAnnouncementsEnabled'] != false,
                      activeThumbColor: AppColors.gold,
                      onChanged: (v) =>
                          onTogglePolicy('systemAnnouncementsEnabled', v),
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
                      groupValue: policy['policyMode']?.toString() ??
                          'recommended',
                      activeColor: AppColors.gold,
                      onChanged: (v) => onPolicyModeChanged(v),
                    ),
                    RadioListTile<String>(
                      title: const Text('Enforced (Server Mandate)'),
                      subtitle: const Text(
                          'Critical event and tournament pings are delivered regardless of individual user mutes.'),
                      value: 'forced',
                      groupValue: policy['policyMode']?.toString() ??
                          'recommended',
                      activeColor: AppColors.gold,
                      onChanged: (v) => onPolicyModeChanged(v),
                    ),
                    const SizedBox(height: 16),
                    Align(
                      alignment: Alignment.centerRight,
                      child: AppButton(
                        label: 'Save Notification Policy',
                        icon: Icons.save,
                        variant: AppButtonVariant.primary,
                        isLoading: isSavingPolicy,
                        onPressed: onSavePolicy,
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

/// Modules tab: feature toggles, server AI key management and module
/// request/resolve actions.
///
/// PRJ-87 slice 6: widget tree moved verbatim from
/// _GuildAdminScreenState._buildModulesTab. The owner-only "Resolve request"
/// button keeps the identical gate expression
/// `AuthController.instance.user?.isOwner == true` here, in the same build
/// position as before.
class GuildAdminModulesTab extends StatelessWidget {
  const GuildAdminModulesTab({
    super.key,
    required this.modules,
    required this.guildConfig,
    required this.groqKeyController,
    required this.onToggleModule,
    required this.onSaveKey,
    required this.onClearKey,
    required this.onRequestModule,
    required this.onResolveModule,
  });

  final Map<String, dynamic> modules;
  final Map<String, dynamic> guildConfig;
  final TextEditingController groqKeyController;
  final void Function(String key, bool value) onToggleModule;
  final VoidCallback onSaveKey;
  final VoidCallback onClearKey;
  final VoidCallback onRequestModule;
  final VoidCallback onResolveModule;

  @override
  Widget build(BuildContext context) {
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
                  value: modules['ai_chat'] == true,
                  activeThumbColor: AppColors.gold,
                  onChanged: (val) => onToggleModule('ai_chat', val),
                ),
                const Divider(),
                SwitchListTile(
                  title: const Text('Wanderer Nameplates & Profiles'),
                  subtitle: const Text(
                      'Enable /profile commands, weapon arsenals, and Inner Ways.'),
                  value: modules['nameplates'] == true,
                  activeThumbColor: AppColors.gold,
                  onChanged: (val) => onToggleModule('nameplates', val),
                ),
                const Divider(),
                SwitchListTile(
                  title: const Text('Guild Raid Events & Tournaments'),
                  subtitle: const Text(
                      'Enable scheduled raid signups, 3v3 brackets, and reminders.'),
                  value: modules['events'] == true,
                  activeThumbColor: AppColors.gold,
                  onChanged: (val) => onToggleModule('events', val),
                ),
                const Divider(),
                SwitchListTile(
                  title: const Text('Push Notifications & Mention Alerts'),
                  subtitle: const Text(
                      'Deliver real-time mobile push notifications for guild tags.'),
                  value: modules['notifications'] == true,
                  activeThumbColor: AppColors.gold,
                  onChanged: (val) => onToggleModule('notifications', val),
                ),
                const Divider(),
                const Text('Server AI Configuration',
                    style: TextStyle(fontWeight: FontWeight.w700, fontSize: 15)),
                const SizedBox(height: 8),
                if (guildConfig['groq_api_key_set'] == true)
                  Text(
                    'Stored key: ${GuildAdminParsers.storedKeyHint(guildConfig)}. Leave blank to keep it.',
                    style: const TextStyle(fontSize: 12),
                  ),
                TextField(
                  controller: groqKeyController,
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
                      onPressed: onSaveKey,
                    ),
                    if (guildConfig['groq_api_key_set'] == true)
                      AppButton(
                        label: 'Remove stored key',
                        icon: Icons.delete_outline,
                        variant: AppButtonVariant.danger,
                        onPressed: onClearKey,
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

/// Command logs tab: recent command executions.
///
/// PRJ-87 slice 6: widget tree moved verbatim from
/// _GuildAdminScreenState._buildCommandLogsTab.
class GuildAdminCommandLogsTab extends StatelessWidget {
  const GuildAdminCommandLogsTab({
    super.key,
    required this.commandLogs,
  });

  final List<dynamic> commandLogs;

  @override
  Widget build(BuildContext context) {
    return commandLogs.isEmpty
        ? const Center(
            child: Text('No recent command executions recorded.',
                style: TextStyle(color: AppColors.textSecondaryDark)),
          )
        : ListView.separated(
            padding: const EdgeInsets.all(24),
            itemCount: commandLogs.length,
            separatorBuilder: (_, __) => const SizedBox(height: 8),
            itemBuilder: (context, idx) {
              final dynamic log = commandLogs[idx];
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
