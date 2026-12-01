import 'dart:io';

import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import '../../core/api/api_client.dart';
import '../../core/api/api_endpoints.dart';
import '../../core/cache/cache_database.dart';
import '../../core/cache/sync_service.dart';
import '../../core/constants/app_version.dart';
import '../../core/storage/local_storage.dart';
import '../../core/theme/app_colors.dart';
import '../../core/updates/update_service.dart';
import '../../core/utils/formatters.dart';
import '../../state/auth_controller.dart';
import '../../state/theme_controller.dart';
import '../../widgets/app_badge.dart';
import '../../widgets/app_button.dart';
import '../../widgets/app_card.dart';
import '../../widgets/markdown_viewer.dart';

class SettingsScreen extends StatefulWidget {
  const SettingsScreen({super.key});

  @override
  State<SettingsScreen> createState() => _SettingsScreenState();
}

class _SettingsScreenState extends State<SettingsScreen>
    with SingleTickerProviderStateMixin {
  late TabController _tabController;

  late final bool _canViewStorage;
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

  @override
  void initState() {
    super.initState();
    _canViewStorage = AuthController.instance.user?.isOwner ?? false;
    _tabController = TabController(length: _canViewStorage ? 5 : 4, vsync: this);
    _updateService.addListener(_onUpdateChanged);
    _loadCacheStats();
    _loadQuickNotificationSettings();
    _startMinimized = LocalStorage.instance.getBool('start_minimized') ?? false;
    if (_updateService.manifest == null) {
      _updateService.checkForUpdates(isManual: false);
    }
  }

  Future<void> _loadQuickNotificationSettings() async {
    try {
      final dynamic res = await ApiClient.instance
          .get(ApiEndpoints.notificationsSettings, useCache: false);
      if (res is Map<String, dynamic> && mounted) {
        final Map<String, dynamic> s =
            (res['settings'] as Map<String, dynamic>?) ?? res;
        setState(() {
          _quickMaster = s['masterEnabled'] ?? s['enabled'] ?? true;
          _quickInApp = s['inAppEnabled'] ?? s['in_app_enabled'] ?? true;
          _quickSound = s['soundEnabled'] ?? s['sound_enabled'] ?? true;
          final dynamic sr = s['smartRules'];
          if (sr is Map) {
            _quickDnd = sr['dnd'] == true;
          } else {
            _quickDnd = s['dnd_enabled'] == true;
          }
        });
      }
    } catch (_) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
              content: Text('Could not load notification settings.')),
        );
      }
    }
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
        body: <String, dynamic>{
          'masterEnabled': _quickMaster,
          'inAppEnabled': _quickInApp,
          'soundEnabled': _quickSound,
          'smartRules': <String, dynamic>{'dnd': _quickDnd},
        },
      );
      if (res is Map<String, dynamic> && res['error'] != null) {
        throw Exception(res['error'].toString());
      }
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _quickMaster = oldMaster;
        _quickInApp = oldInApp;
        _quickSound = oldSound;
        _quickDnd = oldDnd;
      });
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('Could not save notification setting: $e')),
      );
    }
  }

  @override
  void dispose() {
    _updateService.removeListener(_onUpdateChanged);
    _tabController.dispose();
    super.dispose();
  }

  void _onUpdateChanged() {
    if (mounted) setState(() {});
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
    setState(() => _isClearingCache = true);
    try {
      if (type == 'messages') {
        await _cacheDb.clearMessageCache();
      } else if (type == 'wiki') {
        await _cacheDb.clearWikiCache();
      } else {
        await _cacheDb.clearAllCache();
      }
      await _loadCacheStats();
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Cache ($type) cleared successfully.')),
        );
      }
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Cache clear failed: $e')),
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
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Synchronization failed: $e')),
        );
      }
    } finally {
      if (mounted) setState(() => _isManualSyncing = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Column(
      children: [
        Container(
          color: AppColors.darkSurface,
          padding: const EdgeInsets.fromLTRB(24, 16, 24, 0),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              const Text('Application Settings',
                  style: TextStyle(fontSize: 22, fontWeight: FontWeight.w700)),
              const SizedBox(height: 4),
              const Text(
                  'Configure notifications, updates, bandwidth caching, and preferences.',
                  style: TextStyle(
                      fontSize: 13, color: AppColors.textSecondaryDark)),
              const SizedBox(height: 16),
              TabBar(
                controller: _tabController,
                indicatorColor: AppColors.gold,
                labelColor: AppColors.gold,
                unselectedLabelColor: AppColors.textMutedDark,
                isScrollable: true,
                tabs: [
                  const Tab(icon: Icon(Icons.settings, size: 18), text: 'General'),
                  const Tab(
                      icon: Icon(Icons.notifications_active, size: 18),
                      text: 'Notifications'),
                  const Tab(
                      icon: Icon(Icons.system_update, size: 18),
                      text: 'Updates'),
                  const Tab(
                      icon: Icon(Icons.data_usage, size: 18),
                      text: 'Data & Bandwidth'),
                  if (_canViewStorage)
                    const Tab(icon: Icon(Icons.cloud_queue, size: 18), text: 'Storage'),
                ],
              ),
            ],
          ),
        ),
        Expanded(
          child: TabBarView(
            controller: _tabController,
            children: [
              _buildGeneralTab(),
              _buildNotificationsSummaryTab(),
              _buildUpdatesTab(),
              _buildDataBandwidthTab(),
              if (_canViewStorage) _buildStorageInfoTab(),
            ],
          ),
        ),
      ],
    );
  }

  Widget _buildGeneralTab() {
    final ThemeController theme = ThemeController.instance;

    return SingleChildScrollView(
      padding: const EdgeInsets.all(24),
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
                      value: _startMinimized,
                      activeThumbColor: AppColors.gold,
                      onChanged: (v) {
                        setState(() => _startMinimized = v);
                        LocalStorage.instance.setBool('start_minimized', v);
                      },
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

  Widget _buildNotificationsSummaryTab() {
    return SingleChildScrollView(
      padding: const EdgeInsets.all(24),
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
                      value: _quickMaster,
                      activeThumbColor: AppColors.gold,
                      onChanged: (v) =>
                          _updateQuickNotificationSetting('masterEnabled', v),
                    ),
                    SwitchListTile(
                      title: const Text('In-App Toasts & Banners'),
                      subtitle: const Text(
                          'Show visual popup banners for mentions and events.'),
                      value: _quickInApp,
                      activeThumbColor: AppColors.gold,
                      onChanged: _quickMaster
                          ? (v) =>
                              _updateQuickNotificationSetting('inAppEnabled', v)
                          : null,
                    ),
                    SwitchListTile(
                      title: const Text('Sound Effects & Chimes'),
                      subtitle: const Text(
                          'Play gentle chime for urgent notifications.'),
                      value: _quickSound,
                      activeThumbColor: AppColors.gold,
                      onChanged: _quickMaster
                          ? (v) =>
                              _updateQuickNotificationSetting('soundEnabled', v)
                          : null,
                    ),
                    SwitchListTile(
                      title: const Text('Do Not Disturb (DND)'),
                      subtitle: const Text(
                          'Silence all incoming sounds and toasts immediately.'),
                      value: _quickDnd,
                      activeThumbColor: AppColors.gold,
                      onChanged: (v) =>
                          _updateQuickNotificationSetting('dnd', v),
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

  Widget _buildUpdatesTab() {
    final UpdateStatus status = _updateService.status;
    final UpdateManifest? manifest = _updateService.manifest;
    final String installedVersion = AppVersion.version;
    final String latestVersion = manifest?.latestVersion ?? AppVersion.version;
    final bool isUpdateAvailable = status == UpdateStatus.updateAvailable ||
        status == UpdateStatus.readyToInstall ||
        UpdateService.compareVersions(latestVersion, installedVersion) > 0;

    String statusBadgeLabel = 'UP TO DATE';
    AppBadgeVariant statusBadgeVariant = AppBadgeVariant.jade;

    if (status == UpdateStatus.checking) {
      statusBadgeLabel = 'CHECKING...';
      statusBadgeVariant = AppBadgeVariant.azure;
    } else if (status == UpdateStatus.downloading) {
      statusBadgeLabel = 'DOWNLOADING';
      statusBadgeVariant = AppBadgeVariant.gold;
    } else if (status == UpdateStatus.readyToInstall) {
      statusBadgeLabel = 'READY TO INSTALL';
      statusBadgeVariant = AppBadgeVariant.gold;
    } else if (status == UpdateStatus.failed) {
      statusBadgeLabel = 'UPDATE ERROR';
      statusBadgeVariant = AppBadgeVariant.crimson;
    } else if (isUpdateAvailable) {
      statusBadgeLabel = 'UPDATE AVAILABLE';
      statusBadgeVariant = AppBadgeVariant.gold;
    }

    return SingleChildScrollView(
      padding: const EdgeInsets.all(24),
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
                    Row(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      children: [
                        const Text(
                          'Application Updates & Version Control',
                          style: TextStyle(
                              fontWeight: FontWeight.w700, fontSize: 16),
                        ),
                        AppBadge(
                          label: statusBadgeLabel,
                          variant: statusBadgeVariant,
                        ),
                      ],
                    ),
                    const SizedBox(height: 16),


                    Row(
                      children: [
                        Expanded(
                          child: Container(
                            padding: const EdgeInsets.all(14),
                            decoration: BoxDecoration(
                              color: AppColors.darkCardHover,
                              borderRadius: BorderRadius.circular(8),
                              border: Border.all(color: AppColors.darkBorder),
                            ),
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                const Row(
                                  children: [
                                    Icon(Icons.desktop_windows,
                                        size: 16, color: AppColors.azure),
                                    SizedBox(width: 6),
                                    Text(
                                      'Installed Version',
                                      style: TextStyle(
                                        fontSize: 12,
                                        fontWeight: FontWeight.w600,
                                        color: AppColors.textSecondaryDark,
                                      ),
                                    ),
                                  ],
                                ),
                                const SizedBox(height: 6),
                                Text(
                                  'v$installedVersion',
                                  style: const TextStyle(
                                    fontSize: 18,
                                    fontWeight: FontWeight.w800,
                                    color: AppColors.textPrimaryDark,
                                  ),
                                ),
                                const SizedBox(height: 2),
                                Text(
                                  'Build #${AppVersion.buildNumber} • Running',
                                  style: const TextStyle(
                                      fontSize: 11,
                                      color: AppColors.textMutedDark),
                                ),
                              ],
                            ),
                          ),
                        ),
                        const SizedBox(width: 14),
                        Expanded(
                          child: Container(
                            padding: const EdgeInsets.all(14),
                            decoration: BoxDecoration(
                              color: isUpdateAvailable
                                  ? AppColors.gold.withValues(alpha: 0.08)
                                  : AppColors.darkCardHover,
                              borderRadius: BorderRadius.circular(8),
                              border: Border.all(
                                color: isUpdateAvailable
                                    ? AppColors.gold.withValues(alpha: 0.4)
                                    : AppColors.darkBorder,
                              ),
                            ),
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Row(
                                  children: [
                                    Icon(
                                      isUpdateAvailable
                                          ? Icons.new_releases
                                          : Icons.cloud_done,
                                      size: 16,
                                      color: isUpdateAvailable
                                          ? AppColors.gold
                                          : AppColors.jade,
                                    ),
                                    const SizedBox(width: 6),
                                    const Text(
                                      'Latest Available',
                                      style: TextStyle(
                                        fontSize: 12,
                                        fontWeight: FontWeight.w600,
                                        color: AppColors.textSecondaryDark,
                                      ),
                                    ),
                                  ],
                                ),
                                const SizedBox(height: 6),
                                Text(
                                  'v$latestVersion',
                                  style: TextStyle(
                                    fontSize: 18,
                                    fontWeight: FontWeight.w800,
                                    color: isUpdateAvailable
                                        ? AppColors.gold
                                        : AppColors.textPrimaryDark,
                                  ),
                                ),
                                const SizedBox(height: 2),
                                Text(
                                  isUpdateAvailable
                                      ? 'Update ready to download'
                                      : 'Up to date with GitHub Releases',
                                  style: TextStyle(
                                    fontSize: 11,
                                    color: isUpdateAvailable
                                        ? AppColors.gold
                                        : AppColors.textMutedDark,
                                  ),
                                ),
                              ],
                            ),
                          ),
                        ),
                      ],
                    ),

                    const SizedBox(height: 16),


                    if (status == UpdateStatus.downloading) ...[
                      Container(
                        padding: const EdgeInsets.all(12),
                        decoration: BoxDecoration(
                          color: AppColors.darkCardHover,
                          borderRadius: BorderRadius.circular(8),
                          border: Border.all(
                              color: AppColors.gold.withValues(alpha: 0.3)),
                        ),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Row(
                              mainAxisAlignment: MainAxisAlignment.spaceBetween,
                              children: [
                                Text(
                                  'Downloading v$latestVersion...',
                                  style: const TextStyle(
                                      fontSize: 13,
                                      fontWeight: FontWeight.w600),
                                ),
                                Text(
                                  '${(_updateService.downloadProgress * 100).toStringAsFixed(0)}%',
                                  style: const TextStyle(
                                      fontSize: 13,
                                      fontWeight: FontWeight.w700,
                                      color: AppColors.gold),
                                ),
                              ],
                            ),
                            const SizedBox(height: 8),
                            LinearProgressIndicator(
                              value: _updateService.downloadProgress,
                              backgroundColor: AppColors.darkBackground,
                              color: AppColors.gold,
                              minHeight: 6,
                            ),
                            const SizedBox(height: 6),
                            Text(
                              '${Formatters.formatBytes(_updateService.downloadedBytes)} / ${Formatters.formatBytes(_updateService.totalBytes)}',
                              style: const TextStyle(
                                  fontSize: 11,
                                  color: AppColors.textSecondaryDark),
                            ),
                          ],
                        ),
                      ),
                      const SizedBox(height: 16),
                    ] else if (status == UpdateStatus.readyToInstall) ...[
                      Container(
                        padding: const EdgeInsets.all(14),
                        decoration: BoxDecoration(
                          color: AppColors.jade.withValues(alpha: 0.1),
                          borderRadius: BorderRadius.circular(8),
                          border: Border.all(
                              color: AppColors.jade.withValues(alpha: 0.4)),
                        ),
                        child: Row(
                          children: [
                            const Icon(Icons.check_circle,
                                color: AppColors.jade, size: 24),
                            const SizedBox(width: 12),
                            Expanded(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text(
                                    'Update v$latestVersion is Ready to Install',
                                    style: const TextStyle(
                                        fontSize: 13,
                                        fontWeight: FontWeight.w700,
                                        color: AppColors.jade),
                                  ),
                                  const SizedBox(height: 2),
                                  Text(
                                    Platform.isAndroid
                                        ? 'Tap "Install Update", then approve the Android prompt. Enable "Install unknown apps" if asked.'
                                        : 'Click "Install & Restart Now" to apply the update immediately.',
                                    style: const TextStyle(
                                        fontSize: 12,
                                        color: AppColors.textSecondaryDark),
                                  ),
                                ],
                              ),
                            ),
                          ],
                        ),
                      ),
                      const SizedBox(height: 16),
                    ] else if (status == UpdateStatus.failed) ...[
                      Container(
                        padding: const EdgeInsets.all(12),
                        decoration: BoxDecoration(
                          color: AppColors.crimson.withValues(alpha: 0.1),
                          borderRadius: BorderRadius.circular(8),
                          border: Border.all(
                              color: AppColors.crimson.withValues(alpha: 0.4)),
                        ),
                        child: Row(
                          children: [
                            const Icon(Icons.error_outline,
                                color: AppColors.crimson, size: 20),
                            const SizedBox(width: 10),
                            Expanded(
                              child: Text(
                                _updateService.errorMessage ??
                                    'Update process encountered an error.',
                                style: const TextStyle(
                                    fontSize: 12, color: AppColors.crimson),
                              ),
                            ),
                          ],
                        ),
                      ),
                      const SizedBox(height: 16),
                    ] else if (isUpdateAvailable) ...[
                      Container(
                        padding: const EdgeInsets.all(14),
                        decoration: BoxDecoration(
                          color: AppColors.gold.withValues(alpha: 0.08),
                          borderRadius: BorderRadius.circular(8),
                          border: Border.all(
                              color: AppColors.gold.withValues(alpha: 0.3)),
                        ),
                        child: Row(
                          children: [
                            const Icon(Icons.info_outline,
                                color: AppColors.gold, size: 22),
                            const SizedBox(width: 12),
                            Expanded(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text(
                                    'New Version v$latestVersion is Available!',
                                    style: const TextStyle(
                                        fontSize: 13,
                                        fontWeight: FontWeight.w700,
                                        color: AppColors.gold),
                                  ),
                                  const SizedBox(height: 2),
                                  const Text(
                                    'A new update is ready on GitHub. Click "Download Update" to retrieve the installer.',
                                    style: TextStyle(
                                        fontSize: 12,
                                        color: AppColors.textSecondaryDark),
                                  ),
                                ],
                              ),
                            ),
                          ],
                        ),
                      ),
                      const SizedBox(height: 16),
                    ],


                    Wrap(
                      spacing: 12,
                      runSpacing: 8,
                      crossAxisAlignment: WrapCrossAlignment.center,
                      children: [
                        AppButton(
                          label: 'Check for Updates Now',
                          icon: Icons.sync,
                          variant: (isUpdateAvailable ||
                                  status == UpdateStatus.readyToInstall)
                              ? AppButtonVariant.secondary
                              : AppButtonVariant.primary,
                          isLoading: status == UpdateStatus.checking,
                          onPressed: () =>
                              _updateService.checkForUpdates(isManual: true),
                        ),
                        if (status == UpdateStatus.readyToInstall) ...[
                          AppButton(
                            label: Platform.isAndroid
                                ? 'Install Update'
                                : 'Install & Restart Now',
                            icon: Icons.system_update_alt,
                            variant: AppButtonVariant.primary,
                            onPressed: () => _updateService.installUpdate(),
                          ),
                          if (!Platform.isAndroid)
                            AppButton(
                              label: 'Open Folder',
                              icon: Icons.folder_open,
                              variant: AppButtonVariant.secondary,
                              onPressed: () =>
                                  _updateService.openInstallerLocation(),
                            ),
                        ] else if (isUpdateAvailable &&
                            status != UpdateStatus.downloading) ...[
                          AppButton(
                            label: 'Download Update (v$latestVersion)',
                            icon: Icons.download,
                            variant: AppButtonVariant.primary,
                            onPressed: () => _updateService.downloadUpdate(),
                          ),
                        ],
                      ],
                    ),

                    const SizedBox(height: 16),
                    const Divider(),
                    SwitchListTile(
                      title: const Text('Automatically Check for Updates'),
                      subtitle: const Text(
                          'Runs silent background checks on startup without delaying launch.'),
                      value: _updateService.autoCheck,
                      activeThumbColor: AppColors.gold,
                      onChanged: (v) =>
                          setState(() => _updateService.autoCheck = v),
                    ),
                    SwitchListTile(
                      title: const Text('Automatically Download Updates'),
                      subtitle: const Text(
                          'Pre-downloads compatible installers when available.'),
                      value: _updateService.autoDownload,
                      activeThumbColor: AppColors.gold,
                      onChanged: (v) =>
                          setState(() => _updateService.autoDownload = v),
                    ),
                  ],
                ),
              ),
              if (manifest != null &&
                  (manifest.history.isNotEmpty ||
                      manifest.releaseNotes.isNotEmpty)) ...[
                const SizedBox(height: 16),
                AppCard(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      const Row(
                        mainAxisAlignment: MainAxisAlignment.spaceBetween,
                        children: [
                          Row(
                            children: [
                              Icon(Icons.history_edu,
                                  size: 18, color: AppColors.gold),
                              SizedBox(width: 8),
                              Text(
                                'Release Notes & Version History',
                                style: TextStyle(
                                    fontWeight: FontWeight.w700, fontSize: 16),
                              ),
                            ],
                          ),
                          AppBadge(
                              label: 'CHANGELOG',
                              variant: AppBadgeVariant.gold),
                        ],
                      ),
                      const SizedBox(height: 14),


                      if (manifest.history.isNotEmpty) ...[

                        Container(
                          padding: const EdgeInsets.all(14),
                          decoration: BoxDecoration(
                            color: AppColors.gold.withValues(alpha: 0.05),
                            borderRadius: BorderRadius.circular(8),
                            border: Border.all(
                                color: AppColors.gold.withValues(alpha: 0.3)),
                          ),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Row(
                                children: [
                                  const Icon(Icons.stars,
                                      color: AppColors.gold, size: 18),
                                  const SizedBox(width: 8),
                                  Text(
                                    'v${manifest.history.first.version} (Latest)',
                                    style: const TextStyle(
                                        fontWeight: FontWeight.w700,
                                        fontSize: 15,
                                        color: AppColors.gold),
                                  ),
                                  if (manifest
                                      .history.first.date.isNotEmpty) ...[
                                    const SizedBox(width: 8),
                                    Text(
                                      '• ${manifest.history.first.date}',
                                      style: const TextStyle(
                                          fontSize: 12,
                                          color: AppColors.textMutedDark),
                                    ),
                                  ],
                                ],
                              ),
                              const SizedBox(height: 12),
                              MarkdownViewer(
                                  markdown: manifest.history.first.notes),
                            ],
                          ),
                        ),


                        if (manifest.history.length > 1) ...[
                          const SizedBox(height: 16),
                          const Text(
                            'Previous Releases',
                            style: TextStyle(
                                fontWeight: FontWeight.w600,
                                fontSize: 13,
                                color: AppColors.textSecondaryDark),
                          ),
                          const SizedBox(height: 8),
                          for (final ReleaseNoteEntry past
                              in manifest.history.skip(1)) ...[
                            Container(
                              margin: const EdgeInsets.only(bottom: 8),
                              decoration: BoxDecoration(
                                color: AppColors.darkCardHover,
                                borderRadius: BorderRadius.circular(8),
                                border: Border.all(color: AppColors.darkBorder),
                              ),
                              child: Theme(
                                data: Theme.of(context)
                                    .copyWith(dividerColor: Colors.transparent),
                                child: ExpansionTile(
                                  initiallyExpanded: false,
                                  leading: const Icon(Icons.bookmark_outline,
                                      size: 18, color: AppColors.azure),
                                  title: Text(
                                    'v${past.version}${past.date.isNotEmpty ? ' • ${past.date}' : ''}',
                                    style: const TextStyle(
                                        fontWeight: FontWeight.w600,
                                        fontSize: 13),
                                  ),
                                  children: [
                                    Padding(
                                      padding: const EdgeInsets.fromLTRB(
                                          16, 0, 16, 16),
                                      child:
                                          MarkdownViewer(markdown: past.notes),
                                    ),
                                  ],
                                ),
                              ),
                            ),
                          ],
                        ],
                      ] else ...[

                        MarkdownViewer(markdown: manifest.releaseNotes),
                      ],
                    ],
                  ),
                ),
              ],
            ],
          ),
        ),
      ),
    );
  }

  Widget _buildDataBandwidthTab() {
    return SingleChildScrollView(
      padding: const EdgeInsets.all(24),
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
                            'Current Cache Footprint: ${Formatters.formatBytes(_cacheSize)}',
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
                          isLoading: _isManualSyncing,
                          onPressed: _manualSyncNow,
                        ),
                        const SizedBox(width: 12),
                        AppButton(
                          label: 'Clear All Cache',
                          icon: Icons.delete_sweep,
                          variant: AppButtonVariant.outline,
                          isLoading: _isClearingCache,
                          onPressed: () => _clearCache('all'),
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
                        onPressed: () => _clearCache('messages'),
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
                        onPressed: () => _clearCache('wiki'),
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

  Widget _buildStorageInfoTab() {
    return SingleChildScrollView(
      padding: const EdgeInsets.all(24),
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
