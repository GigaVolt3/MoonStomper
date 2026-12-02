import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import '../../core/constants/app_version.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_spacing.dart';
import '../../core/utils/formatters.dart';
import '../../state/theme_controller.dart';
import '../../widgets/app_badge.dart';
import '../../widgets/app_button.dart';
import '../../widgets/app_card.dart';

/// General tab: appearance and client info.
///
/// PRJ-87 slice 2: widget tree moved verbatim from
/// _SettingsScreenState._buildGeneralTab. The start-minimized toggle routes
/// through [onStartMinimizedChanged] so the owning State keeps its setState
/// and persistence.
class SettingsGeneralTab extends StatelessWidget {
  const SettingsGeneralTab({
    super.key,
    required this.startMinimized,
    required this.onStartMinimizedChanged,
  });

  final bool startMinimized;
  final ValueChanged<bool> onStartMinimizedChanged;

  @override
  Widget build(BuildContext context) {
    final ThemeController theme = ThemeController.instance;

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
                    const Text('Appearance & Display',
                        style: TextStyle(
                            fontWeight: FontWeight.w700, fontSize: 16)),
                    const SizedBox(height: 14),
                    SwitchListTile(
                      title: const Text('Dark Mode Theme'),
                      subtitle:
                          const Text('High-contrast dark gold martial theme.'),
                      value: theme.isDark,
                      activeThumbColor: AppColors.gold,
                      onChanged: (v) => theme
                          .setThemeMode(v ? ThemeMode.dark : ThemeMode.light),
                    ),
                    SwitchListTile(
                      title: const Text('Start Minimized to System Tray'),
                      subtitle: const Text(
                          'Keep MoonStomper running quietly on desktop startup.'),
                      value: startMinimized,
                      activeThumbColor: AppColors.gold,
                      onChanged: onStartMinimizedChanged,
                    ),
                  ],
                ),
              ),
              const SizedBox(height: 16),
              AppCard(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const Text('Application & Client Version',
                        style: TextStyle(
                            fontWeight: FontWeight.w700, fontSize: 16)),
                    const SizedBox(height: 14),
                    ListTile(
                      leading:
                          const Icon(Icons.info_outline, color: AppColors.gold),
                      title: const Text('MoonStomper Client'),
                      subtitle: Text(
                          'Version ${AppVersion.fullVersion} (Native Flutter Desktop/Mobile)'),
                    ),
                    const ListTile(
                      leading: Icon(Icons.language, color: AppColors.azure),
                      title: Text('Language'),
                      subtitle:
                          Text('English (US) / Simplified Chinese supported'),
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

/// Notifications tab: quick toggles plus a link to the notification center.
///
/// PRJ-87 slice 2: widget tree moved verbatim from
/// _SettingsScreenState._buildNotificationsSummaryTab. Toggle values and the
/// save callback are passed in; the callback receives the setting key.
class SettingsNotificationsTab extends StatelessWidget {
  const SettingsNotificationsTab({
    super.key,
    required this.master,
    required this.inApp,
    required this.sound,
    required this.dnd,
    required this.onSettingChanged,
  });

  final bool master;
  final bool inApp;
  final bool sound;
  final bool dnd;
  final void Function(String key, bool value) onSettingChanged;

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
                        Text('Quick Notification Controls',
                            style: TextStyle(
                                fontWeight: FontWeight.w700, fontSize: 16)),
                        AppBadge(
                            label: 'UNIFIED ENGINE',
                            variant: AppBadgeVariant.gold),
                      ],
                    ),
                    const SizedBox(height: 10),
                    const Text(
                      'Changes here synchronize instantly with your account across Flutter Desktop, Mobile, and Web.',
                      style: TextStyle(
                          fontSize: 13,
                          color: AppColors.textSecondaryDark,
                          height: 1.4),
                    ),
                    const SizedBox(height: 16),
                    SwitchListTile(
                      title: const Text('Enable All Notifications'),
                      subtitle: const Text(
                          'Master toggle for in-app toasts, sound, and push alerts.'),
                      value: master,
                      activeThumbColor: AppColors.gold,
                      onChanged: (v) => onSettingChanged('masterEnabled', v),
                    ),
                    SwitchListTile(
                      title: const Text('In-App Toasts & Banners'),
                      subtitle: const Text(
                          'Show visual popup banners for mentions and events.'),
                      value: inApp,
                      activeThumbColor: AppColors.gold,
                      onChanged: master
                          ? (v) => onSettingChanged('inAppEnabled', v)
                          : null,
                    ),
                    SwitchListTile(
                      title: const Text('Sound Effects & Chimes'),
                      subtitle: const Text(
                          'Play gentle chime for urgent notifications.'),
                      value: sound,
                      activeThumbColor: AppColors.gold,
                      onChanged: master
                          ? (v) => onSettingChanged('soundEnabled', v)
                          : null,
                    ),
                    SwitchListTile(
                      title: const Text('Do Not Disturb (DND)'),
                      subtitle: const Text(
                          'Silence all incoming sounds and toasts immediately.'),
                      value: dnd,
                      activeThumbColor: AppColors.gold,
                      onChanged: (v) => onSettingChanged('dnd', v),
                    ),
                    const SizedBox(height: 20),
                    const Divider(),
                    const SizedBox(height: 12),
                    Row(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      children: [
                        const Expanded(
                          child: Text(
                            'Need to configure quiet hours or server-specific notification policies?',
                            style: TextStyle(
                                fontSize: 13,
                                color: AppColors.textSecondaryDark),
                          ),
                        ),
                        AppButton(
                          label: 'Open Notification Center',
                          icon: Icons.tune,
                          variant: AppButtonVariant.primary,
                          onPressed: () => context.go('/notifications'),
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

/// Data & bandwidth tab: cache footprint, manual sync and selective purge.
///
/// PRJ-87 slice 2: widget tree moved verbatim from
/// _SettingsScreenState._buildDataBandwidthTab. Cache stats and actions are
/// passed in.
class SettingsDataBandwidthTab extends StatelessWidget {
  const SettingsDataBandwidthTab({
    super.key,
    required this.cacheSizeBytes,
    required this.isManualSyncing,
    required this.isClearingCache,
    required this.onManualSync,
    required this.onClearCache,
  });

  final int cacheSizeBytes;
  final bool isManualSyncing;
  final bool isClearingCache;
  final VoidCallback onManualSync;
  final void Function(String type) onClearCache;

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
                    const Text(
                        'Persistent Local Caching & Bandwidth Optimization',
                        style: TextStyle(
                            fontWeight: FontWeight.w700, fontSize: 16)),
                    const SizedBox(height: 8),
                    const Text(
                      'The application retains messages, wiki pages, comments, and metadata in a persistent local database to eliminate redundant network fetches.',
                      style: TextStyle(
                          fontSize: 13,
                          color: AppColors.textSecondaryDark,
                          height: 1.4),
                    ),
                    const SizedBox(height: 16),
                    Row(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      children: [
                        Text(
                            'Current Cache Footprint: ${Formatters.formatBytes(cacheSizeBytes)}',
                            style: const TextStyle(
                                fontWeight: FontWeight.w600, fontSize: 14)),
                        AppBadge(
                            label: 'PERSISTENT', variant: AppBadgeVariant.gold),
                      ],
                    ),
                    const SizedBox(height: 16),
                    Row(
                      children: [
                        AppButton(
                          label: 'Manual Sync Now',
                          icon: Icons.sync,
                          variant: AppButtonVariant.primary,
                          isLoading: isManualSyncing,
                          onPressed: onManualSync,
                        ),
                        const SizedBox(width: 12),
                        AppButton(
                          label: 'Clear All Cache',
                          icon: Icons.delete_sweep,
                          variant: AppButtonVariant.outline,
                          isLoading: isClearingCache,
                          onPressed: () => onClearCache('all'),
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
                    const Text('Selective Cache Purge',
                        style: TextStyle(
                            fontWeight: FontWeight.w700, fontSize: 15)),
                    const SizedBox(height: 12),
                    ListTile(
                      leading: const Icon(Icons.chat_bubble_outline,
                          color: AppColors.gold),
                      title: const Text('Message Cache'),
                      subtitle: const Text(
                          'Recent channel messages and conversation history.'),
                      trailing: AppButton(
                        label: 'Clear',
                        variant: AppButtonVariant.outline,
                        onPressed: () => onClearCache('messages'),
                      ),
                    ),
                    const Divider(),
                    ListTile(
                      leading:
                          const Icon(Icons.menu_book, color: AppColors.azure),
                      title: const Text('Game Wiki Cache'),
                      subtitle: const Text(
                          'Articles, categories, and reader comments.'),
                      trailing: AppButton(
                        label: 'Clear',
                        variant: AppButtonVariant.outline,
                        onPressed: () => onClearCache('wiki'),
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

/// Storage tab: static GitHub media storage facts (owner-only tab).
///
/// PRJ-87 slice 2: widget tree moved verbatim from
/// _SettingsScreenState._buildStorageInfoTab. No state dependencies.
class SettingsStorageInfoTab extends StatelessWidget {
  const SettingsStorageInfoTab({super.key});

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
                    const Text('GitHub Persistent Media Storage',
                        style: TextStyle(
                            fontWeight: FontWeight.w700, fontSize: 16)),
                    const SizedBox(height: 8),
                    const Text(
                      'All uploaded media assets are retained in dedicated GitHub Release storage. Media requests stream through Cloudflare Worker with Range support for video seeking.',
                      style: TextStyle(
                          fontSize: 13,
                          color: AppColors.textSecondaryDark,
                          height: 1.4),
                    ),
                    const SizedBox(height: 16),
                    const ListTile(
                      leading: Icon(Icons.cloud_done, color: AppColors.jade),
                      title: Text('Storage Provider: GitHub Release Assets'),
                      subtitle: Text(
                          'Cloudflare Worker Gateway delivery • Render server bypassed for downloads'),
                    ),
                    const ListTile(
                      leading: Icon(Icons.speed, color: AppColors.gold),
                      title:
                          Text('Global Quota Cap: 8,000,000,000 Bytes (8 GB)'),
                      subtitle: Text('Enforced atomically before all uploads'),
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
