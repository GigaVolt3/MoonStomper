import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import '../../core/constants/app_version.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_spacing.dart';
import '../../core/utils/formatters.dart';
import '../../state/auth_controller.dart';
import '../../state/theme_controller.dart';
import '../../widgets/app_badge.dart';
import '../../widgets/app_button.dart';
import '../../widgets/app_card.dart';
import '../../widgets/app_text_field.dart';
import '../../core/theme/app_typography.dart';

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
              const _AccountPasswordCard(),
              const SizedBox(height: 16),
              AppCard(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const Text('Appearance & Display',
                        style: AppTypography.heading16Bold),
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
                        style: AppTypography.heading16Bold),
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

class _AccountPasswordCard extends StatefulWidget {
  const _AccountPasswordCard();

  @override
  State<_AccountPasswordCard> createState() => _AccountPasswordCardState();
}

class _AccountPasswordCardState extends State<_AccountPasswordCard> {
  final TextEditingController _pwCtrl = TextEditingController();
  final TextEditingController _pw2Ctrl = TextEditingController();
  bool _hasPassword = false;
  bool _saving = false;
  String? _discordUsername;

  @override
  void initState() {
    super.initState();
    _loadStatus();
  }

  @override
  void dispose() {
    _pwCtrl.dispose();
    _pw2Ctrl.dispose();
    super.dispose();
  }

  Future<void> _loadStatus() async {
    final Map<String, dynamic>? me =
        await AuthController.instance.fetchAccountMe();
    if (!mounted || me == null) return;
    setState(() {
      _hasPassword = me['hasPassword'] == true;
      _discordUsername = me['discordUsername']?.toString() ??
          me['username']?.toString();
    });
  }

  Future<void> _savePassword() async {
    final String pw = _pwCtrl.text;
    final String pw2 = _pw2Ctrl.text;
    if (pw.length < 8) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Password must be at least 8 characters.')),
      );
      return;
    }
    if (pw != pw2) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Passwords do not match.')),
      );
      return;
    }
    setState(() => _saving = true);
    final AccountAuthResult res =
        await AuthController.instance.setAccountPassword(password: pw);
    if (!mounted) return;
    setState(() {
      _saving = false;
      if (res.ok) {
        _hasPassword = true;
        _pwCtrl.clear();
        _pw2Ctrl.clear();
      }
    });
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text(
          res.ok
              ? 'Password saved! Sign in anytime with your Discord username.'
              : (res.error ?? 'Could not save password'),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final String displayUsername =
        _discordUsername ?? AuthController.instance.user?.username ?? 'Discord User';
    return AppCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          const Row(
            children: [
              Icon(Icons.key_rounded, size: 20, color: AppColors.gold),
              SizedBox(width: 8),
              Flexible(
                child: Text(
                  'Quick Password Login',
                  style: AppTypography.heading16Bold,
                  overflow: TextOverflow.ellipsis,
                ),
              ),
            ],
          ),
          const SizedBox(height: 6),
          Text(
            _hasPassword
                ? 'Password login active for Discord username @$displayUsername.'
                : 'Add a password to log in with your Discord username (@$displayUsername) without Discord OAuth every time.',
            style: AppTypography.body13Secondary,
          ),
          const SizedBox(height: 14),
          AppTextField(
            label: 'New Password (min 8 chars)',
            hint: 'Enter password',
            controller: _pwCtrl,
            obscureText: true,
          ),
          const SizedBox(height: 10),
          AppTextField(
            label: 'Confirm Password',
            hint: 'Repeat password',
            controller: _pw2Ctrl,
            obscureText: true,
          ),
          const SizedBox(height: 14),
          AppButton(
            label: _saving
                ? 'Saving...'
                : (_hasPassword ? 'Update Password' : 'Save Password'),
            variant: AppButtonVariant.primary,
            onPressed: _saving ? null : _savePassword,
          ),
        ],
      ),
    );
  }
}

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
                            style: AppTypography.heading16Bold),
                        AppBadge(
                            label: 'UNIFIED ENGINE',
                            variant: AppBadgeVariant.gold),
                      ],
                    ),
                    const SizedBox(height: 10),
                    const Text(
                      'Changes here synchronize instantly with your account across Flutter Desktop, Mobile, and Web.',
                      style: AppTypography.body13SecondaryHeight,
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
                            style: AppTypography.body13Secondary,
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
                        style: AppTypography.heading16Bold),
                    const SizedBox(height: 8),
                    const Text(
                      'The application retains messages, wiki pages, comments, and metadata in a persistent local database to eliminate redundant network fetches.',
                      style: AppTypography.body13SecondaryHeight,
                    ),
                    const SizedBox(height: 16),
                    Row(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      children: [
                        Text(
                            'Current Cache Footprint: ${Formatters.formatBytes(cacheSizeBytes)}',
                            style: AppTypography.label14SemiBold),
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
                        style: AppTypography.heading15Bold),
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
                        style: AppTypography.heading16Bold),
                    const SizedBox(height: 8),
                    const Text(
                      'All uploaded media assets are retained in dedicated GitHub Release storage. Media requests stream through Cloudflare Worker with Range support for video seeking.',
                      style: AppTypography.body13SecondaryHeight,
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
