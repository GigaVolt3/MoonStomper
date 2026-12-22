import 'dart:io' show Platform;

import 'package:flutter/material.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_spacing.dart';
import '../../core/utils/formatters.dart';
import '../../models/guild_model.dart';
import '../../models/notification_model.dart';
import '../../widgets/app_badge.dart';
import '../../widgets/app_button.dart';
import '../../widgets/app_card.dart';
import '../../widgets/app_error_state.dart';
import '../../widgets/empty_state.dart';
import 'date_sort.dart';
import 'notification_settings_logic.dart';
import '../../core/theme/app_typography.dart';

final RegExp _notificationImageUrl = RegExp(
  r'https?://cdn\.discordapp\.com/\S+?\.(?:webp|png|jpg|jpeg|gif)(?:\?\S*)?',
  caseSensitive: false,
);

String notificationMessageText(String message) =>
    message.replaceAll(_notificationImageUrl, 'Sent an image');

class NotificationsInboxTab extends StatefulWidget {
  const NotificationsInboxTab({
    super.key,
    required this.isLoading,
    required this.notifications,
    required this.onRefresh,
    required this.onNotificationTap,
    required this.onMarkRead,
    this.loadError,
    this.onOpenSettings,
  });

  final bool isLoading;
  final String? loadError;
  final List<NotificationModel> notifications;
  final Future<void> Function() onRefresh;
  final ValueChanged<NotificationModel> onNotificationTap;
  final ValueChanged<String> onMarkRead;
  final VoidCallback? onOpenSettings;

  @override
  State<NotificationsInboxTab> createState() => _NotificationsInboxTabState();
}

class _NotificationsInboxTabState extends State<NotificationsInboxTab> {
  String _filter = 'all';

  bool _matches(NotificationModel notif) {
    final String type = notif.type.toLowerCase();
    switch (_filter) {
      case 'mentions':
        return const <String>['mention', 'reply', 'dm', 'message', 'reaction']
            .contains(type);
      case 'voice':
        return type.startsWith('vc_') || type == 'voice';
      case 'system':
        return !const <String>['mention', 'reply', 'dm', 'message', 'reaction']
            .contains(type) && !type.startsWith('vc_');
      default:
        return true;
    }
  }

  String get _emptyTitle {
    switch (_filter) {
      case 'mentions':
        return 'No mentions';
      case 'voice':
        return 'No voice notifications';
      case 'system':
        return 'No system notifications';
      default:
        return 'No Notifications';
    }
  }

  @override
  Widget build(BuildContext context) {
    final double sidePadding =
        MediaQuery.sizeOf(context).width < 600 ? 16 : 24;
    final List<NotificationModel> filtered = sortByDateDesc<NotificationModel>(
      widget.notifications.where(_matches),
      date: (NotificationModel n) => n.createdAt,
      id: (NotificationModel n) => n.id,
    );
    if (widget.isLoading) {
      return const Center(child: CircularProgressIndicator());
    }
    if (widget.loadError != null && widget.notifications.isEmpty) {
      return AppErrorState(
        title: 'Could not load notifications',
        message: widget.loadError!,
        onRetry: widget.onRefresh,
      );
    }
    return RefreshIndicator(
      onRefresh: widget.onRefresh,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: <Widget>[
          Padding(
            padding: EdgeInsets.fromLTRB(sidePadding, 24, sidePadding, 0),
            child: Center(
              child: ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 820),
                child: Align(
                  alignment: Alignment.centerLeft,
                  child: SingleChildScrollView(
                    scrollDirection: Axis.horizontal,
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: <Widget>[
                        for (final List<String> option in const <List<String>>[
                          <String>['all', 'All'],
                          <String>['mentions', 'Mentions'],
                          <String>['voice', 'Voice'],
                          <String>['system', 'System'],
                        ]) ...<Widget>[
                          ChoiceChip(
                            label: Text(option[1]),
                            selected: _filter == option[0],
                            selectedColor:
                                AppColors.gold.withValues(alpha: 0.15),
                            labelStyle: TextStyle(
                              color: _filter == option[0]
                                  ? AppColors.gold
                                  : AppColors.textSecondary,
                              fontWeight: FontWeight.w600,
                            ),
                            onSelected: (_) =>
                                setState(() => _filter = option[0]),
                          ),
                          const SizedBox(width: 8),
                        ],
                      ],
                    ),
                  ),
                ),
              ),
            ),
          ),
          const SizedBox(height: 16),
          Expanded(
            child: filtered.isEmpty
                ? ListView(
                    padding:
                        EdgeInsets.fromLTRB(sidePadding, 24, sidePadding, 24),
                    children: <Widget>[
                      Center(
                        child: ConstrainedBox(
                          constraints: const BoxConstraints(maxWidth: 820),
                          child: EmptyState(
                            icon: Icons.notifications_none,
                            title: _emptyTitle,
                            message: _filter == 'all'
                                ? 'You are all caught up. New mentions and announcements will appear here.'
                                : 'Nothing here yet. Check your notification settings.',
                            actionLabel: 'Notification settings',
                            onAction: widget.onOpenSettings,
                          ),
                        ),
                      ),
                    ],
                  )
                : ListView.builder(
                    padding:
                        EdgeInsets.fromLTRB(sidePadding, 24, sidePadding, 24),
                    itemCount: filtered.length,
                    itemBuilder: (context, idx) {
                      final NotificationModel notif = filtered[idx];
                      return Center(
                        child: ConstrainedBox(
                          constraints: const BoxConstraints(maxWidth: 820),
                          child: Padding(
                        padding: const EdgeInsets.only(bottom: 10),
                        child: InkWell(
                        onTap: () => widget.onNotificationTap(notif),
                        borderRadius: BorderRadius.circular(8),
                        child: AppCard(
                          borderColor: AppColors.border,
                          child: Row(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: <Widget>[
                              Container(
                                padding: AppSpacing.all8,
                                decoration: BoxDecoration(
                                  color: AppColors.cardHover,
                                  shape: BoxShape.circle,
                                ),
                                child: Icon(
                                  notif.type == 'mention'
                                      ? Icons.alternate_email
                                      : (notif.type == 'event'
                                          ? Icons.calendar_today
                                          : Icons.notifications),
                                  size: 18,
                                  color: AppColors.textMuted,
                                ),
                              ),
                              const SizedBox(width: 14),
                              Expanded(
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: <Widget>[
                                    Row(
                                      children: <Widget>[
                                        if (!notif.isRead) ...<Widget>[
                                          Semantics(
                                            label: 'Unread',
                                            child: Container(
                                              width: 8,
                                              height: 8,
                                              decoration: BoxDecoration(
                                                color: AppColors.gold,
                                                shape: BoxShape.circle,
                                              ),
                                            ),
                                          ),
                                          const SizedBox(width: 6),
                                        ],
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
                                          style: AppTypography.caption11Muted,
                                        ),
                                      ],
                                    ),
                                    const SizedBox(height: 4),
                                    Text(
                                      notificationMessageText(notif.message),
                                      style: TextStyle(
                                          fontSize: 14,
                                          color: AppColors.textSecondary,
                                          height: 1.35),
                                    ),
                                    if (notif.channelId != null) ...<Widget>[
                                      const SizedBox(height: 6),
                                      Row(
                                        children: <Widget>[
                                          Icon(Icons.arrow_forward,
                                              size: 12, color: AppColors.gold),
                                          SizedBox(width: 4),
                                          Text('Open conversation',
                                              style: TextStyle(
                                                  fontSize: 12,
                                                  color: AppColors.gold)),
                                        ],
                                      ),
                                    ],
                                  ],
                                ),
                              ),
                              if (!notif.isRead) ...<Widget>[
                                IconButton(
                                  icon: Icon(Icons.check,
                                      size: 16, color: AppColors.gold),
                                  tooltip: 'Mark read',
                                  onPressed: () => widget.onMarkRead(notif.id),
                                ),
                              ],
                            ],
                          ),
                        ),
                        ))));
                    },
                  ),
          ),
        ],
      ),
    );
  }
}

class NotificationsSettingsTab extends StatelessWidget {
  const NotificationsSettingsTab({
    super.key,
    required this.masterEnabled,
    required this.inAppEnabled,
    required this.pushEnabled,
    required this.soundEnabled,
    required this.desktopNativeEnabled,
    required this.badgeEnabled,
    required this.previewEnabled,
    required this.soundVolume,
    required this.durationSeconds,
    required this.dnd,
    required this.quietHoursEnabled,
    required this.quietHoursStart,
    required this.quietHoursEnd,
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
    required this.lastSavedLabel,
    required this.pushSupported,
    required this.pushPermissionLabel,
    required this.pushTokenPreview,
    required this.thisDeviceRegistered,
    required this.fcmServerConfigured,
    required this.registeredDeviceCount,
    required this.onMasterChanged,
    required this.onPushChanged,
    required this.onInAppChanged,
    required this.onSoundChanged,
    required this.onDesktopNativeChanged,
    required this.onBadgeChanged,
    required this.onPreviewChanged,
    required this.onSoundVolumeChanged,
    required this.onDurationChanged,
    required this.onDndChanged,
    required this.onQuietHoursChanged,
    required this.onQuietHoursStartChanged,
    required this.onQuietHoursEndChanged,
    required this.onCategoryChanged,
    required this.onGuildSelected,
    required this.onServerMutedChanged,
    required this.onServerEventsChanged,
    required this.onServerTournamentsChanged,
    required this.onServerMentionsChanged,
    required this.onSaveServerPreferences,
    required this.onSaveSettings,
    required this.onSendServerTest,
    required this.onSendLocalTest,
    required this.onRequestPushPermission,
    required this.onOpenSystemSettings,
    required this.onReregisterDevice,
  });

  final bool masterEnabled;
  final bool inAppEnabled;
  final bool pushEnabled;
  final bool soundEnabled;
  final bool desktopNativeEnabled;
  final bool badgeEnabled;
  final bool previewEnabled;
  final double soundVolume;
  final int durationSeconds;
  final bool dnd;
  final bool quietHoursEnabled;
  final String quietHoursStart;
  final String quietHoursEnd;
  final Map<String, bool> categorySettings;
  final String? lastSavedLabel;
  final bool pushSupported;
  final String pushPermissionLabel;
  final String? pushTokenPreview;
  final bool? thisDeviceRegistered;
  final bool fcmServerConfigured;
  final int registeredDeviceCount;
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
  final ValueChanged<bool> onDesktopNativeChanged;
  final ValueChanged<bool> onBadgeChanged;
  final ValueChanged<bool> onPreviewChanged;
  final ValueChanged<double> onSoundVolumeChanged;
  final ValueChanged<double> onDurationChanged;
  final ValueChanged<bool> onDndChanged;
  final ValueChanged<bool> onQuietHoursChanged;
  final ValueChanged<String> onQuietHoursStartChanged;
  final ValueChanged<String> onQuietHoursEndChanged;
  final void Function(String key, bool value) onCategoryChanged;
  final ValueChanged<String> onGuildSelected;
  final ValueChanged<bool> onServerMutedChanged;
  final ValueChanged<bool> onServerEventsChanged;
  final ValueChanged<bool> onServerTournamentsChanged;
  final ValueChanged<bool> onServerMentionsChanged;
  final VoidCallback onSaveServerPreferences;
  final VoidCallback onSaveSettings;
  final VoidCallback onSendServerTest;
  final VoidCallback onSendLocalTest;
  final VoidCallback onRequestPushPermission;
  final VoidCallback onOpenSystemSettings;
  final VoidCallback onReregisterDevice;

  String get _permissionDisplay {
    switch (pushPermissionLabel) {
      case 'authorized':
        return 'Granted';
      case 'denied':
        return 'Denied — enable in system settings';
      case 'notDetermined':
        return 'Not asked yet';
      case 'provisional':
        return 'Provisional';
      case 'unsupported':
        return 'Not applicable on desktop (OS toasts instead)';
      default:
        return pushPermissionLabel;
    }
  }

  Future<void> _pickTime(
    BuildContext context,
    String initial,
    ValueChanged<String> onChanged,
  ) async {
    final List<String> parts = initial.split(':');
    final TimeOfDay initialTime = TimeOfDay(
      hour: int.tryParse(parts.elementAtOrNull(0) ?? '') ?? 22,
      minute: int.tryParse(parts.elementAtOrNull(1) ?? '') ?? 0,
    );
    final TimeOfDay? picked = await showTimePicker(
      context: context,
      initialTime: initialTime,
    );
    if (picked == null) return;
    final String hh = picked.hour.toString().padLeft(2, '0');
    final String mm = picked.minute.toString().padLeft(2, '0');
    onChanged('$hh:$mm');
  }

  Widget _statusRow(IconData icon, String label, String value) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 3),
      child: Row(
        children: <Widget>[
          Icon(icon, size: 16, color: AppColors.gold),
          const SizedBox(width: 10),
          Expanded(child: Text(label, style: AppTypography.body13Primary)),
          Flexible(
            child: Text(
              value,
              textAlign: TextAlign.end,
              style: AppTypography.body13Secondary,
              overflow: TextOverflow.ellipsis,
            ),
          ),
        ],
      ),
    );
  }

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
                    const Text('This Device',
                        style: AppTypography.heading16Bold),
                    const SizedBox(height: 8),
                    _statusRow(
                      Icons.devices,
                      'Platform',
                      Platform.isWindows
                          ? 'Windows desktop — OS toasts via live connection'
                          : Platform.isAndroid
                              ? 'Android — FCM push + OS tray notifications'
                              : 'Mobile — FCM push',
                    ),
                    _statusRow(Icons.verified_user_outlined,
                        'OS notification permission', _permissionDisplay),
                    if (pushSupported) ...[
                      _statusRow(
                        Icons.key_outlined,
                        'FCM token (this device)',
                        pushTokenPreview ?? 'Not available yet',
                      ),
                      _statusRow(
                        Icons.cloud_done_outlined,
                        'Registered on server',
                        thisDeviceRegistered == true
                            ? 'Yes'
                            : thisDeviceRegistered == false
                                ? 'No — tap Re-register'
                                : 'Unknown',
                      ),
                    ],
                    _statusRow(
                      Icons.cloud_outlined,
                      'Server FCM configured',
                      fcmServerConfigured ? 'Yes' : 'No',
                    ),
                    _statusRow(
                      Icons.devices_other_outlined,
                      'Your registered devices',
                      '$registeredDeviceCount',
                    ),
                    const SizedBox(height: 10),
                    Wrap(
                      spacing: 10,
                      runSpacing: 10,
                      children: <Widget>[
                        if (pushSupported) ...[
                          AppButton(
                            label: 'Request Permission',
                            icon: Icons.notifications_active_outlined,
                            variant: AppButtonVariant.secondary,
                            onPressed: onRequestPushPermission,
                          ),
                          AppButton(
                            label: 'Open System Settings',
                            icon: Icons.settings_outlined,
                            variant: AppButtonVariant.outline,
                            onPressed: onOpenSystemSettings,
                          ),
                          AppButton(
                            label: 'Re-register Device',
                            icon: Icons.refresh,
                            variant: AppButtonVariant.outline,
                            onPressed: onReregisterDevice,
                          ),
                        ] else
                          AppButton(
                            label: 'Open System Settings',
                            icon: Icons.settings_outlined,
                            variant: AppButtonVariant.outline,
                            onPressed: onOpenSystemSettings,
                          ),
                      ],
                    ),
                  ],
                ),
              ),
              const SizedBox(height: 16),
              AppCard(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      children: [
                        const Text('Master Delivery Switches',
                            style: AppTypography.heading16Bold),
                        AppBadge(
                            label: masterEnabled ? 'ACTIVE' : 'MUTED',
                            variant: AppBadgeVariant.gold),
                      ],
                    ),
                    const SizedBox(height: 14),
                    SwitchListTile(
                      title: const Text('Enable All Notifications'),
                      subtitle: const Text(
                          'Turn all push, in-app and sound alerts on or off.'),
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
                    // Windows-only: on mobile this toggle consulted nothing
                    // (the push toggle and the server gate own tray delivery),
                    // so it only added a switch that appeared to do nothing.
                    if (Platform.isWindows)
                      SwitchListTile(
                        title: const Text('Desktop OS Toasts'),
                        subtitle: const Text(
                            'Show Windows toast notifications from the live connection.'),
                        value: desktopNativeEnabled,
                        activeThumbColor: AppColors.gold,
                        onChanged:
                            masterEnabled ? onDesktopNativeChanged : null,
                      ),
                    SwitchListTile(
                      title: const Text('Unread Badges'),
                      subtitle: const Text(
                          'Show unread counts on the app icon and notification center.'),
                      value: badgeEnabled,
                      activeThumbColor: AppColors.gold,
                      onChanged: masterEnabled ? onBadgeChanged : null,
                    ),
                    SwitchListTile(
                      title: const Text('Message Preview'),
                      subtitle: const Text(
                          'Show message text inside OS notifications. When off, only a generic line is shown.'),
                      value: previewEnabled,
                      activeThumbColor: AppColors.gold,
                      onChanged: masterEnabled ? onPreviewChanged : null,
                    ),
                    ListTile(
                      title: Text(
                          'Sound volume — ${(soundVolume * 100).round()}%'),
                      subtitle: Slider(
                        value: soundVolume,
                        min: 0,
                        max: 1,
                        divisions: 10,
                        activeColor: AppColors.gold,
                        onChanged: masterEnabled && soundEnabled
                            ? onSoundVolumeChanged
                            : null,
                      ),
                    ),
                    ListTile(
                      title: Text('In-app toast duration — ${durationSeconds}s'),
                      subtitle: Slider(
                        value: durationSeconds.toDouble(),
                        min: 1,
                        max: 30,
                        divisions: 29,
                        activeColor: AppColors.gold,
                        onChanged:
                            masterEnabled ? onDurationChanged : null,
                      ),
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
                        style: AppTypography.heading16Bold),
                    const SizedBox(height: 6),
                    Text(
                      'Customize alert behavior for individual Discord servers without affecting global settings.',
                      style: AppTypography.body13Secondary,
                    ),
                    const SizedBox(height: 14),
                    if (guilds.isEmpty) ...[
                      Text('No connected servers found.',
                          style: AppTypography.mutedText),
                    ] else ...[
                      DropdownButtonFormField<String>(
                        initialValue: selectedGuildId,
                        decoration: InputDecoration(
                          labelText: 'Select Discord Server',
                          prefixIcon: Icon(Icons.dns, color: AppColors.gold),
                        ),
                        dropdownColor: AppColors.surface,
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
                        style: AppTypography.heading16Bold),
                    const SizedBox(height: 6),
                    Text(
                      'Enable or disable notification categories across the entire application.',
                      style: AppTypography.body13Secondary,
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
                        onChanged: masterEnabled
                            ? (v) =>
                                onCategoryChanged(entry.key, v ?? true)
                            : null,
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
                        style: AppTypography.heading16Bold),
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
                      title: Text(
                          'Scheduled Quiet Hours ($quietHoursStart – $quietHoursEnd)'),
                      subtitle: const Text(
                          'Automatically suppress non-urgent alerts overnight. Urgent notifications still arrive.'),
                      value: quietHoursEnabled,
                      activeThumbColor: AppColors.gold,
                      onChanged: onQuietHoursChanged,
                    ),
                    ListTile(
                      leading: Icon(Icons.bedtime_outlined,
                          color: AppColors.gold),
                      title: const Text('Quiet hours start'),
                      trailing: TextButton(
                        onPressed: quietHoursEnabled
                            ? () => _pickTime(
                                context, quietHoursStart, onQuietHoursStartChanged)
                            : null,
                        child: Text(quietHoursStart),
                      ),
                    ),
                    ListTile(
                      leading: Icon(Icons.wb_sunny_outlined,
                          color: AppColors.gold),
                      title: const Text('Quiet hours end'),
                      trailing: TextButton(
                        onPressed: quietHoursEnabled
                            ? () => _pickTime(
                                context, quietHoursEnd, onQuietHoursEndChanged)
                            : null,
                        child: Text(quietHoursEnd),
                      ),
                    ),
                  ],
                ),
              ),
              const SizedBox(height: 24),
              Row(
                children: <Widget>[
                  Icon(Icons.cloud_done_outlined,
                      size: 16, color: AppColors.gold),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Text(
                      isSavingSettings
                          ? 'Saving…'
                          : (lastSavedLabel ??
                              'Changes save automatically.'),
                      style: AppTypography.caption12Secondary,
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 12),
              Wrap(
                spacing: 12,
                runSpacing: 12,
                children: <Widget>[
                  AppButton(
                    label: 'Save Preferences',
                    icon: Icons.save,
                    variant: AppButtonVariant.primary,
                    isLoading: isSavingSettings,
                    onPressed: onSaveSettings,
                  ),
                  AppButton(
                    label: 'Server Push Test',
                    icon: Icons.send,
                    variant: AppButtonVariant.outline,
                    onPressed: onSendServerTest,
                  ),
                  AppButton(
                    label: 'Local Notification Test',
                    icon: Icons.notifications_none,
                    variant: AppButtonVariant.outline,
                    onPressed: onSendLocalTest,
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
  final void Function(String guildId, String channelId, String level) onSetLevel;
  final void Function(String guildId, String channelId, bool muted) onSetMute;
  final VoidCallback onReset;

  @override
  Widget build(BuildContext context) {
    if (isLoadingAdvanced) {
      return const Center(child: CircularProgressIndicator());
    }
    final List<dynamic> channels = guildChannels
        .where((dynamic c) => c.isVoice != true)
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
                            Icon(Icons.mark_email_unread_outlined,
                                color: AppColors.gold),
                            const SizedBox(width: 10),
                            Text(
                              'Unread: $unreadCount',
                              style: AppTypography.heading16Bold,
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
                            style: AppTypography.heading16Bold),
                        const SizedBox(height: 4),
                        Text(
                          selectedGuildId == null
                              ? 'No server selected.'
                              : 'Levels and mutes apply to the selected server.',
                          style: AppTypography.caption12,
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
                                      onChanged: selectedGuildId == null
                                          ? null
                                          : (String? value) {
                                              if (value != null) {
                                                onSetLevel(
                                                    selectedGuildId!,
                                                    channel.id,
                                                    value);
                                              }
                                            },
                                    ),
                                  ],
                                ),
                                SwitchListTile(
                                  title: const Text('Mute this channel'),
                                  value: mutedFor(channel.id),
                                  activeThumbColor: AppColors.gold,
                                  onChanged: selectedGuildId == null
                                      ? null
                                      : (bool value) => onSetMute(
                                          selectedGuildId!, channel.id, value),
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
                            Icon(Icons.health_and_safety_outlined,
                                color: AppColors.jade),
                            const SizedBox(width: 10),
                            const Text('Push diagnostics',
                                style: AppTypography.heading16Bold),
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
