import 'package:flutter/material.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_spacing.dart';
import '../../core/utils/formatters.dart';
import '../../models/guild_model.dart';
import '../../models/notification_model.dart';
import '../../widgets/app_badge.dart';
import '../../widgets/app_button.dart';
import '../../widgets/app_card.dart';
import '../../widgets/empty_state.dart';
import 'notification_settings_logic.dart';

/// Inbox tab: notification list with refresh, tap-to-open and mark-read.
///
/// PRJ-87 slice 3: widget tree moved verbatim from
/// _NotificationsScreenState._buildInboxTab. Data and callbacks are passed
/// in so the owning State keeps all setState calls.
class NotificationsInboxTab extends StatelessWidget {
  const NotificationsInboxTab({
    super.key,
    required this.isLoading,
    required this.notifications,
    required this.onRefresh,
    required this.onNotificationTap,
    required this.onMarkRead,
  });

  final bool isLoading;
  final List<NotificationModel> notifications;
  final Future<void> Function() onRefresh;
  final ValueChanged<NotificationModel> onNotificationTap;
  final ValueChanged<String> onMarkRead;

  @override
  Widget build(BuildContext context) {
    return RefreshIndicator(
      onRefresh: onRefresh,
      child: SingleChildScrollView(
        padding: AppSpacing.all24,
        child: Center(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 820),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                if (isLoading) ...[
                  const Center(child: CircularProgressIndicator()),
                ] else if (notifications.isEmpty) ...[
                  const EmptyState(
                    icon: Icons.notifications_none,
                    title: 'No Notifications',
                    message:
                        'You are completely caught up! New guild mentions and announcements will appear here.',
                  ),
                ] else ...[
                  ListView.separated(
                    shrinkWrap: true,
                    physics: const NeverScrollableScrollPhysics(),
                    itemCount: notifications.length,
                    separatorBuilder: (_, __) => const SizedBox(height: 10),
                    itemBuilder: (context, idx) {
                      final NotificationModel notif = notifications[idx];
                      return InkWell(
                        onTap: () => onNotificationTap(notif),
                        borderRadius: BorderRadius.circular(8),
                        child: AppCard(
                          borderColor: notif.isRead ? null : AppColors.gold,
                          backgroundColor: notif.isRead
                              ? null
                              : AppColors.goldGlow.withValues(alpha: 0.08),
                          child: Row(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Container(
                                padding: AppSpacing.all8,
                                decoration: BoxDecoration(
                                  color: notif.isRead
                                      ? AppColors.darkCardHover
                                      : AppColors.goldGlow,
                                  shape: BoxShape.circle,
                                ),
                                child: Icon(
                                  notif.type == 'mention'
                                      ? Icons.alternate_email
                                      : (notif.type == 'event'
                                          ? Icons.calendar_today
                                          : Icons.notifications),
                                  size: 18,
                                  color: notif.isRead
                                      ? AppColors.textMutedDark
                                      : AppColors.gold,
                                ),
                              ),
                              const SizedBox(width: 14),
                              Expanded(
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    Row(
                                      children: [
                                        Expanded(
                                          child: Text(
                                            notif.title,
                                            style: TextStyle(
                                              fontWeight: notif.isRead
                                                  ? FontWeight.w500
                                                  : FontWeight.w700,
                                              fontSize: 14,
                                            ),
                                          ),
                                        ),
                                        Text(
                                          Formatters.timeAgo(notif.createdAt),
                                          style: const TextStyle(
                                              fontSize: 11,
                                              color: AppColors.textMutedDark),
                                        ),
                                      ],
                                    ),
                                    const SizedBox(height: 4),
                                    Text(
                                      notif.message,
                                      style: const TextStyle(
                                          fontSize: 13,
                                          color: AppColors.textSecondaryDark,
                                          height: 1.35),
                                    ),
                                    if (notif.channelId != null) ...[
                                      const SizedBox(height: 6),
                                      const Row(
                                        children: [
                                          Icon(Icons.arrow_forward,
                                              size: 12, color: AppColors.gold),
                                          SizedBox(width: 4),
                                          Text('Tap to jump to conversation',
                                              style: TextStyle(
                                                  fontSize: 11,
                                                  color: AppColors.gold)),
                                        ],
                                      ),
                                    ],
                                  ],
                                ),
                              ),
                              if (!notif.isRead) ...[
                                IconButton(
                                  icon: const Icon(Icons.check,
                                      size: 16, color: AppColors.gold),
                                  tooltip: 'Mark read',
                                  onPressed: () => onMarkRead(notif.id),
                                ),
                              ],
                            ],
                          ),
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

/// Settings tab: master switches, per-server overrides, categories and quiet
/// hours.
///
/// PRJ-87 slice 3: widget tree moved verbatim from
/// _NotificationsScreenState._buildSettingsTab. Every value and callback is
/// passed in so the owning State keeps its setState calls.
class NotificationsSettingsTab extends StatelessWidget {
  const NotificationsSettingsTab({
    super.key,
    required this.masterEnabled,
    required this.inAppEnabled,
    required this.pushEnabled,
    required this.soundEnabled,
    required this.dnd,
    required this.quietHoursEnabled,
    required this.categorySettings,
    required this.guilds,
    required this.selectedGuildId,
    required this.serverMuted,
    required this.serverEvents,
    required this.serverTournaments,
    required this.serverMentions,
    required this.isLoadingServerPrefs,
    required this.isSavingServerPrefs,
    required this.isSavingSettings,
    required this.onMasterChanged,
    required this.onPushChanged,
    required this.onInAppChanged,
    required this.onSoundChanged,
    required this.onDndChanged,
    required this.onQuietHoursChanged,
    required this.onCategoryChanged,
    required this.onGuildSelected,
    required this.onServerMutedChanged,
    required this.onServerEventsChanged,
    required this.onServerTournamentsChanged,
    required this.onServerMentionsChanged,
    required this.onSaveServerPreferences,
    required this.onSaveSettings,
    required this.onSendTestNotification,
  });

  final bool masterEnabled;
  final bool inAppEnabled;
  final bool pushEnabled;
  final bool soundEnabled;
  final bool dnd;
  final bool quietHoursEnabled;
  final Map<String, bool> categorySettings;
  final List<GuildModel> guilds;
  final String? selectedGuildId;
  final bool serverMuted;
  final bool serverEvents;
  final bool serverTournaments;
  final bool serverMentions;
  final bool isLoadingServerPrefs;
  final bool isSavingServerPrefs;
  final bool isSavingSettings;
  final ValueChanged<bool> onMasterChanged;
  final ValueChanged<bool> onPushChanged;
  final ValueChanged<bool> onInAppChanged;
  final ValueChanged<bool> onSoundChanged;
  final ValueChanged<bool> onDndChanged;
  final ValueChanged<bool> onQuietHoursChanged;
  final void Function(String key, bool value) onCategoryChanged;
  final ValueChanged<String> onGuildSelected;
  final ValueChanged<bool> onServerMutedChanged;
  final ValueChanged<bool> onServerEventsChanged;
  final ValueChanged<bool> onServerTournamentsChanged;
  final ValueChanged<bool> onServerMentionsChanged;
  final VoidCallback onSaveServerPreferences;
  final VoidCallback onSaveSettings;
  final VoidCallback onSendTestNotification;

  @override
  Widget build(BuildContext context) {
    return SingleChildScrollView(
      padding: AppSpacing.all24,
      child: Center(
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 820),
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
                        Text('Master Delivery Switches',
                            style: TextStyle(
                                fontWeight: FontWeight.w700, fontSize: 16)),
                        AppBadge(
                            label: 'ACTIVE', variant: AppBadgeVariant.gold),
                      ],
                    ),
                    const SizedBox(height: 14),
                    SwitchListTile(
                      title: const Text('Enable All Notifications'),
                      subtitle: const Text(
                          'Global master killswitch for all push, in-app, and audio alerts.'),
                      value: masterEnabled,
                      activeThumbColor: AppColors.gold,
                      onChanged: onMasterChanged,
                    ),
                    SwitchListTile(
                      title:
                          const Text('Push Notifications (Mobile / Desktop)'),
                      subtitle: const Text(
                          'Background push alerts via FCM and OS tray notifications.'),
                      value: pushEnabled,
                      activeThumbColor: AppColors.gold,
                      onChanged: masterEnabled ? onPushChanged : null,
                    ),
                    SwitchListTile(
                      title: const Text('In-App Toasts & Banners'),
                      subtitle: const Text(
                          'Show visual toast alerts while using the application.'),
                      value: inAppEnabled,
                      activeThumbColor: AppColors.gold,
                      onChanged: masterEnabled ? onInAppChanged : null,
                    ),
                    SwitchListTile(
                      title: const Text('Notification Sound'),
                      subtitle: const Text(
                          'Play sound chime when high-priority notifications arrive.'),
                      value: soundEnabled,
                      activeThumbColor: AppColors.gold,
                      onChanged: masterEnabled ? onSoundChanged : null,
                    ),
                  ],
                ),
              ),
              const SizedBox(height: 16),
              AppCard(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const Text('Server-Specific Notification Overrides',
                        style: TextStyle(
                            fontWeight: FontWeight.w700, fontSize: 16)),
                    const SizedBox(height: 6),
                    const Text(
                      'Customize alert behavior for individual Discord servers without affecting global settings.',
                      style: TextStyle(
                          fontSize: 13, color: AppColors.textSecondaryDark),
                    ),
                    const SizedBox(height: 14),
                    if (guilds.isEmpty) ...[
                      const Text('No connected servers found.',
                          style: TextStyle(color: AppColors.textMutedDark)),
                    ] else ...[
                      DropdownButtonFormField<String>(
                        initialValue: selectedGuildId,
                        decoration: const InputDecoration(
                          labelText: 'Select Discord Server',
                          prefixIcon: Icon(Icons.dns, color: AppColors.gold),
                        ),
                        dropdownColor: AppColors.darkSurface,
                        items: guilds
                            .map((g) => DropdownMenuItem(
                                  value: g.id,
                                  child: Text(g.name),
                                ))
                            .toList(),
                        onChanged: (val) {
                          if (val != null) {
                            onGuildSelected(val);
                          }
                        },
                      ),
                      const SizedBox(height: 14),
                      if (isLoadingServerPrefs) ...[
                        const Center(
                            child: Padding(
                                padding: AppSpacing.all12,
                                child: CircularProgressIndicator())),
                      ] else ...[
                        SwitchListTile(
                          title: const Text('Mute Entire Server'),
                          subtitle: const Text(
                              'Suppress all notifications, badges, and sounds from this server.'),
                          value: serverMuted,
                          activeThumbColor: AppColors.crimson,
                          onChanged: onServerMutedChanged,
                        ),
                        SwitchListTile(
                          title: const Text('Event Alerts for this Server'),
                          subtitle: const Text(
                              'Receive event schedules and start alerts for this server.'),
                          value: serverEvents,
                          activeThumbColor: AppColors.gold,
                          onChanged:
                              serverMuted ? null : onServerEventsChanged,
                        ),
                        SwitchListTile(
                          title:
                              const Text('Tournament Alerts for this Server'),
                          subtitle: const Text(
                              'Receive match pairing and bracket updates for this server.'),
                          value: serverTournaments,
                          activeThumbColor: AppColors.gold,
                          onChanged:
                              serverMuted ? null : onServerTournamentsChanged,
                        ),
                        SwitchListTile(
                          title: const Text('Mentions & Pings in this Server'),
                          subtitle: const Text(
                              'Receive direct @mentions in this server.'),
                          value: serverMentions,
                          activeThumbColor: AppColors.gold,
                          onChanged:
                              serverMuted ? null : onServerMentionsChanged,
                        ),
                        const SizedBox(height: 12),
                        Align(
                          alignment: Alignment.centerRight,
                          child: AppButton(
                            label: 'Save Server Overrides',
                            icon: Icons.bookmark_added,
                            variant: AppButtonVariant.secondary,
                            isLoading: isSavingServerPrefs,
                            onPressed: onSaveServerPreferences,
                          ),
                        ),
                      ],
                    ],
                  ],
                ),
              ),
              const SizedBox(height: 16),
              AppCard(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const Text('Category Subscriptions',
                        style: TextStyle(
                            fontWeight: FontWeight.w700, fontSize: 16)),
                    const SizedBox(height: 6),
                    const Text(
                      'Enable or disable notification categories across the entire application.',
                      style: TextStyle(
                          fontSize: 13, color: AppColors.textSecondaryDark),
                    ),
                    const SizedBox(height: 14),
                    for (final entry in categorySettings.entries) ...[
                      CheckboxListTile(
                        title: Text(notificationCategoryMeta[entry.key]
                                ?['title'] ??
                            entry.key.toUpperCase()),
                        subtitle: Text(notificationCategoryMeta[entry.key]
                                ?['desc'] ??
                            'Receive alerts for ${entry.key}.'),
                        value: entry.value,
                        activeColor: AppColors.gold,
                        onChanged: (v) =>
                            onCategoryChanged(entry.key, v ?? true),
                      ),
                    ],
                  ],
                ),
              ),
              const SizedBox(height: 16),
              AppCard(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const Text('Quiet Hours & Do Not Disturb',
                        style: TextStyle(
                            fontWeight: FontWeight.w700, fontSize: 16)),
                    const SizedBox(height: 14),
                    SwitchListTile(
                      title: const Text('Do Not Disturb (DND)'),
                      subtitle: const Text(
                          'Silence all non-urgent notifications immediately.'),
                      value: dnd,
                      activeThumbColor: AppColors.gold,
                      onChanged: onDndChanged,
                    ),
                    SwitchListTile(
                      title:
                          const Text('Scheduled Quiet Hours (22:00 – 08:00)'),
                      subtitle: const Text(
                          'Automatically suppress non-urgent alert chimes overnight.'),
                      value: quietHoursEnabled,
                      activeThumbColor: AppColors.gold,
                      onChanged: onQuietHoursChanged,
                    ),
                  ],
                ),
              ),
              const SizedBox(height: 24),
              Row(
                children: [
                  Expanded(
                    child: AppButton(
                      label: 'Save Preferences',
                      icon: Icons.save,
                      variant: AppButtonVariant.primary,
                      isLoading: isSavingSettings,
                      onPressed: onSaveSettings,
                    ),
                  ),
                  const SizedBox(width: 14),
                  AppButton(
                    label: 'Send Test Notification',
                    icon: Icons.send,
                    variant: AppButtonVariant.outline,
                    onPressed: onSendTestNotification,
                  ),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// Advanced tab: unread count, per-channel levels and mutes, diagnostics and
/// reset.
///
/// PRJ-87 slice 3: widget tree moved verbatim from
/// _NotificationsScreenState._buildAdvancedTab. Data and callbacks are
/// passed in so the owning State keeps all API and setState logic.
class NotificationsAdvancedTab extends StatelessWidget {
  const NotificationsAdvancedTab({
    super.key,
    required this.isLoadingAdvanced,
    required this.unreadCount,
    required this.guildChannels,
    required this.selectedGuildId,
    required this.levels,
    required this.mutes,
    required this.diag,
    required this.onRefresh,
    required this.onRefreshUnread,
    required this.onRefreshDiagnostics,
    required this.onDeleteHistory,
    required this.onSetLevel,
    required this.onSetMute,
    required this.onReset,
  });

  final bool isLoadingAdvanced;
  final int unreadCount;
  final List<dynamic> guildChannels;
  final String? selectedGuildId;
  final List<Map<String, String>> levels;
  final List<Map<String, String>> mutes;
  final Map<String, dynamic> diag;
  final Future<void> Function() onRefresh;
  final VoidCallback onRefreshUnread;
  final VoidCallback onRefreshDiagnostics;
  final VoidCallback onDeleteHistory;
  final void Function(String channelId, String level) onSetLevel;
  final void Function(String channelId, bool muted) onSetMute;
  final VoidCallback onReset;

  @override
  Widget build(BuildContext context) {
    if (isLoadingAdvanced) {
      return const Center(child: CircularProgressIndicator());
    }
    final List<dynamic> channels = guildChannels
        .where((dynamic c) => c.isVoice != true)
        .take(12)
        .toList();

    String levelFor(String channelId) {
      for (final Map<String, String> row in levels) {
        if (row['guildId'] == selectedGuildId && row['channelId'] == channelId) {
          return row['level'] ?? 'default';
        }
      }
      return 'default';
    }

    bool mutedFor(String channelId) => mutes.any(
          (Map<String, String> row) =>
              row['guildId'] == selectedGuildId &&
              row['channelId'] == channelId,
        );

    return RefreshIndicator(
      onRefresh: onRefresh,
      child: ListView(
        padding: AppSpacing.all24,
        children: <Widget>[
          Center(
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 820),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: <Widget>[
                  AppCard(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: <Widget>[
                        Row(
                          children: <Widget>[
                            const Icon(Icons.mark_email_unread_outlined,
                                color: AppColors.gold),
                            const SizedBox(width: 10),
                            Text(
                              'Unread: $unreadCount',
                              style: const TextStyle(
                                  fontSize: 16, fontWeight: FontWeight.w700),
                            ),
                            const Spacer(),
                            IconButton(
                              icon: const Icon(Icons.refresh),
                              tooltip: 'Refresh',
                              onPressed: onRefreshUnread,
                            ),
                          ],
                        ),
                        const SizedBox(height: 8),
                        Align(
                          alignment: Alignment.centerLeft,
                          child: AppButton(
                            label: 'Clear notification history',
                            icon: Icons.delete_sweep,
                            variant: AppButtonVariant.danger,
                            onPressed: onDeleteHistory,
                          ),
                        ),
                      ],
                    ),
                  ),
                  const SizedBox(height: 16),
                  AppCard(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: <Widget>[
                        const Text('Per-channel notification level',
                            style: TextStyle(
                                fontWeight: FontWeight.w700, fontSize: 16)),
                        const SizedBox(height: 4),
                        Text(
                          selectedGuildId == null
                              ? 'No server selected.'
                              : 'Levels and mutes apply to the selected server.',
                          style: const TextStyle(fontSize: 12),
                        ),
                        const SizedBox(height: 12),
                        if (channels.isEmpty)
                          const Text('No text channels available.')
                        else
                          ...channels.map(
                            (dynamic channel) => Column(
                              children: <Widget>[
                                Row(
                                  children: <Widget>[
                                    Expanded(
                                      child: Text(
                                        '#${channel.name}',
                                        overflow: TextOverflow.ellipsis,
                                      ),
                                    ),
                                    DropdownButton<String>(
                                      value: levelFor(channel.id),
                                      items: const <DropdownMenuItem<String>>[
                                        DropdownMenuItem<String>(
                                            value: 'default',
                                            child: Text('Default')),
                                        DropdownMenuItem<String>(
                                            value: 'all', child: Text('All')),
                                        DropdownMenuItem<String>(
                                            value: 'mentions',
                                            child: Text('Mentions')),
                                        DropdownMenuItem<String>(
                                            value: 'none', child: Text('None')),
                                      ],
                                      onChanged: (String? value) {
                                        if (value != null) {
                                          onSetLevel(channel.id, value);
                                        }
                                      },
                                    ),
                                  ],
                                ),
                                SwitchListTile(
                                  title: const Text('Mute this channel'),
                                  value: mutedFor(channel.id),
                                  activeThumbColor: AppColors.gold,
                                  onChanged: (bool value) =>
                                      onSetMute(channel.id, value),
                                ),
                              ],
                            ),
                          ),
                      ],
                    ),
                  ),
                  const SizedBox(height: 16),
                  AppCard(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: <Widget>[
                        Row(
                          children: <Widget>[
                            const Icon(Icons.health_and_safety_outlined,
                                color: AppColors.jade),
                            const SizedBox(width: 10),
                            const Text('Push diagnostics',
                                style: TextStyle(
                                    fontWeight: FontWeight.w700, fontSize: 16)),
                            const Spacer(),
                            IconButton(
                              icon: const Icon(Icons.refresh),
                              tooltip: 'Refresh',
                              onPressed: onRefreshDiagnostics,
                            ),
                          ],
                        ),
                        const SizedBox(height: 8),
                        Text('FCM configured: '
                            '${diag['fcmConfigured'] == true ? 'Yes' : 'No'}'),
                        Text('Registered devices: ${diag['tokenCount'] ?? 0}'),
                        const SizedBox(height: 12),
                        Align(
                          alignment: Alignment.centerLeft,
                          child: AppButton(
                            label: 'Reset notification settings',
                            icon: Icons.restore,
                            variant: AppButtonVariant.outline,
                            onPressed: onReset,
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
