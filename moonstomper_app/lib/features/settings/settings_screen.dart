import 'dart:io';

import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../core/api/api_client.dart';
import '../../core/api/api_endpoints.dart';
import '../../core/cache/cache_database.dart';
import '../../core/cache/sync_service.dart';
import '../../core/constants/app_version.dart';
import '../../core/storage/local_storage.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_typography.dart';
import '../../core/updates/update_service.dart';
import '../../core/utils/formatters.dart';
import '../../core/utils/responsive.dart';
import '../../state/auth_controller.dart';
import '../wiki/wiki_offline_cache.dart';
import '../../state/theme_controller.dart';
import '../../widgets/app_badge.dart';
import '../../widgets/app_button.dart';
import '../../widgets/app_card.dart';
import 'settings_logic.dart';
import 'settings_updates_tab.dart';
import 'settings_widgets.dart';
import '../me/me_section_tabs.dart';

/// M5: one Settings list. Appearance, a Notifications link, Chat
/// translation, Data and offline, Updates, Account and devices. Owner
/// storage stays in Admin but remains reachable for owners.
class SettingsScreen extends StatefulWidget {
  const SettingsScreen({super.key});

  @override
  State<SettingsScreen> createState() => _SettingsScreenState();
}

class _SettingsScreenState extends State<SettingsScreen> {
  final UpdateService _updateService = UpdateService.instance;
  final CacheDatabase _cacheDb = CacheDatabase.instance;

  int _cacheSize = 0;
  bool _isClearingCache = false;
  bool _isManualSyncing = false;
  bool _startMinimized = false;

  bool _quickMaster = true;
  bool _quickInApp = true;
  bool _quickSound = true;
  bool _quickDnd = false;

  Map<String, String> _translateLangs = <String, String>{
    'en': 'English',
    'zh': 'Chinese (Simplified)',
  };
  String _translateTo = 'en';
  String _translateOut = '';
  bool _autoTranslate = false;

  @override
  void initState() {
    super.initState();
    _updateService.addListener(_onUpdateChanged);
    _loadCacheStats();
    _loadQuickNotificationSettings();
    _loadTranslateLangs();
    _startMinimized = LocalStorage.instance.getBool('start_minimized') ?? false;
    _translateTo = LocalStorage.instance.getString('chat_translate_to') ?? 'en';
    _translateOut = LocalStorage.instance.getString('chat_translate_out') ?? '';
    _autoTranslate = LocalStorage.instance.getBool('chat_translate_auto') ?? false;
    if (_updateService.manifest == null) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted) {
          _updateService.checkForUpdates(isManual: false);
        }
      });
    }
  }

  @override
  void dispose() {
    _updateService.removeListener(_onUpdateChanged);
    super.dispose();
  }

  void _onUpdateChanged() {
    if (mounted) setState(() {});
  }

  Future<void> _loadTranslateLangs() async {
    try {
      final dynamic res =
          await ApiClient.instance.get('/api/beta/translate/langs', useCache: false);
      if (res is Map && res['langs'] is Map && mounted) {
        final Map<String, String> langs = (res['langs'] as Map)
            .map((Object? key, Object? value) =>
                MapEntry(key.toString(), value.toString()));
        langs.remove('iw');
        if (langs.isNotEmpty) {
          setState(() {
            _translateLangs = langs;
            if (_translateTo.isNotEmpty &&
                !_translateLangs.containsKey(_translateTo)) {
              _translateTo = _translateLangs.keys.first;
            }
            if (_translateOut.isNotEmpty &&
                !_translateLangs.containsKey(_translateOut)) {
              _translateOut = '';
            }
          });
        }
      }
    } catch (_) {}
  }

  Future<void> _loadQuickNotificationSettings() async {
    try {
      final dynamic res = await ApiClient.instance
          .get(ApiEndpoints.notificationsSettings, useCache: false);
      if (res is Map<String, dynamic> && mounted) {
        final QuickNotificationSettings q = parseQuickNotificationSettings(res);
        setState(() {
          _quickMaster = q.master;
          _quickInApp = q.inApp;
          _quickSound = q.sound;
          _quickDnd = q.dnd;
        });
      }
    } catch (_) {}
  }

  Future<void> _updateQuickNotificationSetting(String key, bool value) async {
    final bool oldMaster = _quickMaster;
    final bool oldInApp = _quickInApp;
    final bool oldSound = _quickSound;
    final bool oldDnd = _quickDnd;
    setState(() {
      if (key == 'masterEnabled') _quickMaster = value;
      if (key == 'inAppEnabled') _quickInApp = value;
      if (key == 'soundEnabled') _quickSound = value;
      if (key == 'dnd') _quickDnd = value;
    });
    try {
      final dynamic res = await ApiClient.instance.post(
        ApiEndpoints.notificationsSettings,
        body: buildQuickNotificationPayload(
          master: _quickMaster,
          inApp: _quickInApp,
          sound: _quickSound,
          dnd: _quickDnd,
        ),
      );
      if (res is Map<String, dynamic> && res['error'] != null) {
        throw Exception(res['error'].toString());
      }
    } catch (_) {
      if (!mounted) return;
      setState(() {
        _quickMaster = oldMaster;
        _quickInApp = oldInApp;
        _quickSound = oldSound;
        _quickDnd = oldDnd;
      });
      ScaffoldMessenger.of(context).showSnackBar(const SnackBar(
          content: Text('Could not save notification setting. Try again.')));
    }
  }

  Future<void> _loadCacheStats() async {
    await _cacheDb.init();
    if (mounted) {
      setState(() {
        _cacheSize = _cacheDb.getCacheSizeBytes();
      });
    }
  }

  Future<void> _clearCache(String type) async {
    if (type == 'all') {
      final bool? ok = await showDialog<bool>(
        context: context,
        builder: (BuildContext ctx) => AlertDialog(
          title: const Text('Clear all cached data?'),
          content: const Text(
              'Messages, guides, drafts and images stored on this device are removed. Drafts that were not published cannot be restored.'),
          actions: <Widget>[
            TextButton(
                onPressed: () => Navigator.pop(ctx, false),
                child: const Text('Cancel')),
            TextButton(
                onPressed: () => Navigator.pop(ctx, true),
                child: const Text('Clear all cache')),
          ],
        ),
      );
      if (ok != true) return;
    }
    setState(() => _isClearingCache = true);
    try {
      if (type == 'messages') {
        await _cacheDb.clearMessageCache();
      } else if (type == 'wiki') {
        await _cacheDb.clearWikiCache();
        await WikiOfflineCache.clear();
      } else {
        await _cacheDb.clearAllCache();
        await WikiOfflineCache.clear();
      }
      await _loadCacheStats();
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Cache ($type) cleared.')),
        );
      }
    } catch (_) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Cache clear failed. Try again.')),
        );
      }
    } finally {
      if (mounted) setState(() => _isClearingCache = false);
    }
  }

  Future<void> _manualSyncNow() async {
    setState(() => _isManualSyncing = true);
    try {
      await SyncService.instance.syncWikiPages();
      await SyncService.instance.processOutbox();
      await _loadCacheStats();
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Data synchronization completed.')),
        );
      }
    } catch (_) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Synchronization failed. Try again.')),
        );
      }
    } finally {
      if (mounted) setState(() => _isManualSyncing = false);
    }
  }

  String _sizeLabel() {
    if (_cacheSize <= 0) return 'Empty';
    if (_cacheSize < 1024 * 1024) return '${(_cacheSize / 1024).toStringAsFixed(1)} KB';
    return '${(_cacheSize / (1024 * 1024)).toStringAsFixed(1)} MB';
  }

  Widget _sectionCard(String title, List<Widget> children, {String? trailing}) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 16),
      child: AppCard(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: <Widget>[
            Row(
              children: <Widget>[
                Expanded(
                  child: Text(title, style: AppTypography.heading16Bold),
                ),
                if (trailing != null)
                  Text(trailing, style: AppTypography.caption12Muted),
              ],
            ),
            const SizedBox(height: 10),
            ...children,
          ],
        ),
      ),
    );
  }

  Widget _linkRow({
    required IconData icon,
    required String title,
    required String subtitle,
    required VoidCallback onTap,
    String? badge,
    bool danger = false,
  }) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 6),
      child: AppCard(
        onTap: onTap,
        semanticLabel: title,
        child: Row(
          children: <Widget>[
            Icon(icon,
                size: 20,
                color: danger ? AppColors.crimson : AppColors.gold),
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: <Widget>[
                  Text(title,
                      style: const TextStyle(
                          fontSize: 14, fontWeight: FontWeight.w600)),
                  const SizedBox(height: 2),
                  Text(subtitle,
                      style: AppTypography.caption12Muted,
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis),
                ],
              ),
            ),
            if (badge != null)
              AppBadge(label: badge, variant: AppBadgeVariant.info),
            const Icon(Icons.chevron_right,
                size: 18, color: AppColors.textMutedDark),
          ],
        ),
      ),
    );
  }

  void _showUpdateSettings() {
    showDialog<void>(
      context: context,
      builder: (BuildContext ctx) => Dialog(
        insetPadding: const EdgeInsets.all(16),
        child: SizedBox(
          width: 760,
          height: MediaQuery.sizeOf(ctx).height * 0.78,
          child: Column(
            children: <Widget>[
              Padding(
                padding: const EdgeInsets.fromLTRB(20, 12, 8, 8),
                child: Row(
                  children: <Widget>[
                    const Expanded(
                      child: Text(
                        'Update Settings',
                        style: AppTypography.heading16Bold,
                      ),
                    ),
                    IconButton(
                      icon: const Icon(Icons.close),
                      tooltip: 'Close',
                      onPressed: () => Navigator.of(ctx).pop(),
                    ),
                  ],
                ),
              ),
              const Divider(height: 1),
              Expanded(
                child: SettingsUpdatesTab(
                  updateService: _updateService,
                  onAutoCheckChanged: (bool v) => _updateService.autoCheck = v,
                  onAutoDownloadChanged: (bool v) =>
                      _updateService.autoDownload = v,
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _buildUpdatesSectionCard() {
    final UpdateStatus status = _updateService.status;
    final UpdateManifest? manifest = _updateService.manifest;
    final bool hasNewerVersion = manifest != null &&
        (manifest.updateAvailable ||
            UpdateService.compareVersions(
                    manifest.latestVersion, AppVersion.version) >
                0);
    final bool isBusy = status == UpdateStatus.checking ||
        status == UpdateStatus.downloading ||
        status == UpdateStatus.reconstructing ||
        status == UpdateStatus.verifying ||
        status == UpdateStatus.installing;

    String trailing = 'Up to date';
    if (status == UpdateStatus.checking) {
      trailing = 'Checking...';
    } else if (status == UpdateStatus.downloading) {
      trailing = 'Downloading ${(_updateService.downloadProgress * 100).round()}%';
    } else if (status == UpdateStatus.reconstructing) {
      trailing =
          'Preparing ${(_updateService.reconstructionProgress * 100).round()}%';
    } else if (status == UpdateStatus.verifying) {
      trailing = 'Verifying...';
    } else if (status == UpdateStatus.readyToInstall) {
      trailing = 'Ready to install';
    } else if (status == UpdateStatus.installing) {
      trailing = 'Installing...';
    } else if (status == UpdateStatus.failed) {
      trailing = 'Update failed';
    } else if (hasNewerVersion) {
      trailing = '${manifest.latestVersion} available';
    }

    final int dlTotal = _updateService.totalBytes > 0
        ? _updateService.totalBytes
        : _updateService.plannedDownloadBytes;

    return _sectionCard(
      'Updates',
      <Widget>[
        Text(
          manifest != null
              ? 'Current version ${AppVersion.version} - latest ${manifest.latestVersion}'
              : 'Current version ${AppVersion.version}',
          style: AppTypography.body13Primary,
        ),
        if (status == UpdateStatus.downloading) ...<Widget>[
          const SizedBox(height: 10),
          LinearProgressIndicator(
            value: _updateService.downloadProgress,
            backgroundColor: AppColors.darkBackground,
            color: AppColors.gold,
            minHeight: 6,
          ),
          const SizedBox(height: 4),
          Text(
            dlTotal > 0
                ? 'Downloading ${Formatters.formatBytes(_updateService.downloadedBytes)} / ${Formatters.formatBytes(dlTotal)}'
                : 'Downloading ${Formatters.formatBytes(_updateService.downloadedBytes)}...',
            style: AppTypography.caption12Muted,
          ),
        ] else if (status == UpdateStatus.reconstructing ||
            status == UpdateStatus.verifying) ...<Widget>[
          const SizedBox(height: 10),
          LinearProgressIndicator(
            value: status == UpdateStatus.verifying
                ? null
                : _updateService.reconstructionProgress,
            backgroundColor: AppColors.darkBackground,
            color: AppColors.cyan,
            minHeight: 6,
          ),
          const SizedBox(height: 4),
          Text(
            status == UpdateStatus.verifying
                ? 'Verifying package signature and integrity...'
                : 'Preparing update package...',
            style: AppTypography.caption12Muted,
          ),
        ] else if (status == UpdateStatus.failed &&
            _updateService.errorMessage != null) ...<Widget>[
          const SizedBox(height: 8),
          Text(
            _updateService.errorMessage!,
            style: AppTypography.caption12Crimson,
          ),
        ],
        const SizedBox(height: 10),
        Wrap(
          spacing: 8,
          runSpacing: 8,
          children: <Widget>[
            AppButton(
              label: 'Check for updates',
              icon: Icons.refresh,
              variant: AppButtonVariant.secondary,
              isLoading: status == UpdateStatus.checking,
              onPressed: isBusy
                  ? null
                  : () => _updateService.checkForUpdates(isManual: true),
            ),
            if (_updateService.canCancel)
              AppButton(
                label: 'Cancel',
                icon: Icons.close,
                variant: AppButtonVariant.danger,
                onPressed: _updateService.cancelUpdate,
              )
            else if (status == UpdateStatus.readyToInstall) ...<Widget>[
              if (_updateService.needsInstallPermission)
                AppButton(
                  label: 'Allow Unknown Apps',
                  icon: Icons.admin_panel_settings,
                  variant: AppButtonVariant.secondary,
                  onPressed: _updateService.openInstallPermissionSettings,
                ),
              AppButton(
                label: Platform.isAndroid
                    ? 'Install Update'
                    : (_updateService.installOnRestart
                        ? 'Stage Update'
                        : 'Install & Restart Now'),
                icon: Icons.system_update_alt,
                variant: AppButtonVariant.primary,
                onPressed: () => _updateService.installUpdate(
                  forceDuringCriticalOperation: false,
                ),
              ),
            ] else if (hasNewerVersion && !isBusy)
              AppButton(
                label: dlTotal > 0
                    ? 'Download Update (${Formatters.formatBytes(dlTotal)})'
                    : 'Download Update',
                icon: Icons.download,
                variant: AppButtonVariant.primary,
                onPressed: _updateService.downloadUpdate,
              ),
            AppButton(
              label: 'Open update settings',
              icon: Icons.system_update,
              variant: AppButtonVariant.ghost,
              onPressed: _showUpdateSettings,
            ),
          ],
        ),
      ],
      trailing: trailing,
    );
  }

  Future<void> _launchPairing() async {
    final Uri uri = Uri.parse('${ApiClient.instance.baseUrl}/auth/app-login');
    if (!await launchUrl(uri, mode: LaunchMode.externalApplication)) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
            const SnackBar(content: Text('Could not open the pairing page.')));
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final ThemeController theme = ThemeController.instance;

    return ListView(
      padding: EdgeInsets.symmetric(
          horizontal: Responsive.isCompact(context) ? 16 : 24, vertical: 20),
      children: <Widget>[
        const MeSectionTabs(
          current: MeSection.settings,
          padding: EdgeInsets.zero,
        ),
        const SizedBox(height: 8),
        const Text('Settings',
            style: TextStyle(fontSize: 24, fontWeight: FontWeight.w700)),
        const SizedBox(height: 4),
        const Text('Appearance, offline data, updates and your devices.',
            style: AppTypography.body13Secondary),
        const SizedBox(height: 16),

        _sectionCard('Appearance', <Widget>[
          SegmentedButton<ThemeMode>(
            segments: const <ButtonSegment<ThemeMode>>[
              ButtonSegment<ThemeMode>(
                  value: ThemeMode.light,
                  label: Text('Light'),
                  icon: Icon(Icons.light_mode, size: 16)),
              ButtonSegment<ThemeMode>(
                  value: ThemeMode.dark,
                  label: Text('Dark'),
                  icon: Icon(Icons.dark_mode, size: 16)),
              ButtonSegment<ThemeMode>(
                  value: ThemeMode.system,
                  label: Text('System'),
                  icon: Icon(Icons.brightness_auto, size: 16)),
            ],
            selected: <ThemeMode>{theme.themeMode},
            onSelectionChanged: (Set<ThemeMode> value) =>
                theme.setThemeMode(value.first),
          ),
          const SizedBox(height: 6),
          const Text('System follows your phone or computer setting.',
              style: AppTypography.caption12Muted),
        ]),

        _sectionCard('Notifications', <Widget>[
          SwitchListTile(
            contentPadding: EdgeInsets.zero,
            title: const Text('Enable all notifications'),
            subtitle: const Text('Master switch for in-app and push alerts.'),
            value: _quickMaster,
            activeThumbColor: AppColors.gold,
            onChanged: (bool v) =>
                _updateQuickNotificationSetting('masterEnabled', v),
          ),
          SwitchListTile(
            contentPadding: EdgeInsets.zero,
            title: const Text('In-app banners'),
            value: _quickInApp,
            activeThumbColor: AppColors.gold,
            onChanged: _quickMaster
                ? (bool v) => _updateQuickNotificationSetting('inAppEnabled', v)
                : null,
          ),
          SwitchListTile(
            contentPadding: EdgeInsets.zero,
            title: const Text('Sound'),
            value: _quickSound,
            activeThumbColor: AppColors.gold,
            onChanged: _quickMaster
                ? (bool v) => _updateQuickNotificationSetting('soundEnabled', v)
                : null,
          ),
          SwitchListTile(
            contentPadding: EdgeInsets.zero,
            title: const Text('Do not disturb'),
            value: _quickDnd,
            activeThumbColor: AppColors.gold,
            onChanged: (bool v) => _updateQuickNotificationSetting('dnd', v),
          ),
          _linkRow(
            icon: Icons.tune,
            title: 'Notification settings',
            subtitle: 'Quiet hours, categories, channels and voice overlay',
            onTap: () => context.go('/me/notifications'),
            badge: 'Open',
          ),
        ]),

        _sectionCard('Chat translation', <Widget>[
          DropdownButtonFormField<String>(
            initialValue: _translateLangs.containsKey(_translateTo) ||
                    _translateTo.isEmpty
                ? _translateTo
                : _translateLangs.keys.first,
            isExpanded: true,
            decoration: const InputDecoration(
              labelText: 'Translate incoming messages to',
              border: OutlineInputBorder(),
            ),
            items: <DropdownMenuItem<String>>[
              const DropdownMenuItem<String>(value: '', child: Text('Off')),
              ..._translateLangs.entries
                  .map((MapEntry<String, String> entry) => DropdownMenuItem<String>(
                        value: entry.key,
                        child: Text(entry.value),
                      )),
            ],
            onChanged: (String? value) {
              if (value == null) return;
              setState(() => _translateTo = value);
              LocalStorage.instance.setString('chat_translate_to', value);
              ScaffoldMessenger.of(context).showSnackBar(
                  const SnackBar(content: Text('Chat translation language saved.')));
            },
          ),
          const SizedBox(height: 10),
          DropdownButtonFormField<String>(
            initialValue: _translateLangs.containsKey(_translateOut) ||
                    _translateOut.isEmpty
                ? _translateOut
                : '',
            isExpanded: true,
            decoration: const InputDecoration(
              labelText: 'Send my messages translated to',
              border: OutlineInputBorder(),
            ),
            items: <DropdownMenuItem<String>>[
              const DropdownMenuItem<String>(value: '', child: Text('Off')),
              ..._translateLangs.entries
                  .map((MapEntry<String, String> entry) => DropdownMenuItem<String>(
                        value: entry.key,
                        child: Text(entry.value),
                      )),
            ],
            onChanged: (String? value) {
              if (value == null) return;
              setState(() => _translateOut = value);
              LocalStorage.instance.setString('chat_translate_out', value);
              ScaffoldMessenger.of(context).showSnackBar(
                  const SnackBar(content: Text('Outgoing translation language saved.')));
            },
          ),
          CheckboxListTile(
            contentPadding: EdgeInsets.zero,
            title: const Text('Auto-translate incoming messages'),
            subtitle: const Text(
                'New messages translate on their own — no translate button taps.'),
            value: _autoTranslate,
            onChanged: (bool? value) {
              if (value == null) return;
              setState(() => _autoTranslate = value);
              LocalStorage.instance.setBool('chat_translate_auto', value);
            },
          ),
          const SizedBox(height: 6),
          const Text('Incoming and outgoing languages can also be changed from the chat text bar. Original text stays one tap away.',
              style: AppTypography.caption12Muted),
        ]),

        _sectionCard('Data and offline', <Widget>[
          Text('$_sizeLabel() cached on this device',
              style: AppTypography.body13Primary),
          const SizedBox(height: 8),
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: <Widget>[
              AppButton(
                label: 'Sync now',
                icon: Icons.sync,
                variant: AppButtonVariant.secondary,
                isLoading: _isManualSyncing,
                onPressed: _isManualSyncing ? null : _manualSyncNow,
              ),
              AppButton(
                label: 'Clear messages',
                icon: Icons.message_outlined,
                variant: AppButtonVariant.outline,
                isLoading: _isClearingCache,
                onPressed: _isClearingCache ? null : () => _clearCache('messages'),
              ),
              AppButton(
                label: 'Clear wiki',
                icon: Icons.menu_book_outlined,
                variant: AppButtonVariant.outline,
                isLoading: _isClearingCache,
                onPressed: _isClearingCache ? null : () => _clearCache('wiki'),
              ),
              AppButton(
                label: 'Clear all',
                icon: Icons.delete_outline,
                variant: AppButtonVariant.danger,
                isLoading: _isClearingCache,
                onPressed: _isClearingCache ? null : () => _clearCache('all'),
              ),
            ],
          ),
        ]),

        _buildUpdatesSectionCard(),

        _sectionCard('Account and devices', <Widget>[
          const AccountPasswordCard(),
          const SizedBox(height: 8),
          SwitchListTile(
            contentPadding: EdgeInsets.zero,
            title: const Text('Start minimized to system tray'),
            subtitle: const Text(
                'Keep MoonStomper running quietly on desktop startup.'),
            value: _startMinimized,
            activeThumbColor: AppColors.gold,
            onChanged: (bool v) {
              setState(() => _startMinimized = v);
              LocalStorage.instance.setBool('start_minimized', v);
            },
          ),
          _linkRow(
            icon: Icons.devices,
            title: 'Link a device',
            subtitle: 'Open the pairing page and paste the 12-digit code in the app',
            onTap: _launchPairing,
          ),
          _linkRow(
            icon: Icons.logout,
            title: 'Sign out',
            subtitle: 'Sign out on this device only',
            danger: true,
            onTap: () async {
              await AuthController.instance.logout();
              if (context.mounted) context.go('/login');
            },
          ),
        ]),

        const SizedBox(height: 24),
      ],
    );
  }
}
