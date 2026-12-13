import 'package:flutter/material.dart';
import '../../core/api/api_client.dart';
import '../../core/api/api_endpoints.dart';
import '../../core/cache/cache_database.dart';
import '../../core/cache/sync_service.dart';
import '../../core/storage/local_storage.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_spacing.dart';
import '../../core/updates/update_service.dart';
import '../../state/auth_controller.dart';
import '../wiki/wiki_offline_cache.dart';
import 'settings_logic.dart';
import 'settings_updates_tab.dart';
import 'settings_widgets.dart';
import '../../core/theme/app_typography.dart';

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
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted) {
          _updateService.checkForUpdates(isManual: false);
        }
      });
    }
  }

  Future<void> _loadQuickNotificationSettings() async {
    try {
      final dynamic res = await ApiClient.instance
          .get(ApiEndpoints.notificationsSettings, useCache: false);
      if (res is Map<String, dynamic> && mounted) {
        final QuickNotificationSettings q =
            parseQuickNotificationSettings(res);
        setState(() {
          _quickMaster = q.master;
          _quickInApp = q.inApp;
          _quickSound = q.sound;
          _quickDnd = q.dnd;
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
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _quickMaster = oldMaster;
        _quickInApp = oldInApp;
        _quickSound = oldSound;
        _quickDnd = oldDnd;
      });
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('Could not save notification setting. Try again.')),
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
    } catch (e) {
          debugPrint(e.toString());
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Cache clear failed. Try again.')),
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
          debugPrint(e.toString());
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Synchronization failed. Try again.')),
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
          padding: AppSpacing.pageHeader,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              const Text('Application Settings',
                  style: TextStyle(fontSize: 22, fontWeight: FontWeight.w700)),
              const SizedBox(height: 4),
              const Text(
                  'Configure notifications, updates, bandwidth caching, and preferences.',
                  style: AppTypography.body13Secondary),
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
              SettingsGeneralTab(
                startMinimized: _startMinimized,
                onStartMinimizedChanged: (v) {
                  setState(() => _startMinimized = v);
                  LocalStorage.instance.setBool('start_minimized', v);
                },
              ),
              SettingsNotificationsTab(
                master: _quickMaster,
                inApp: _quickInApp,
                sound: _quickSound,
                dnd: _quickDnd,
                onSettingChanged: _updateQuickNotificationSetting,
              ),
              SettingsUpdatesTab(
                updateService: _updateService,
                onAutoCheckChanged: (v) =>
                    setState(() => _updateService.autoCheck = v),
                onAutoDownloadChanged: (v) =>
                    setState(() => _updateService.autoDownload = v),
              ),
              SettingsDataBandwidthTab(
                cacheSizeBytes: _cacheSize,
                isManualSyncing: _isManualSyncing,
                isClearingCache: _isClearingCache,
                onManualSync: _manualSyncNow,
                onClearCache: _clearCache,
              ),
              if (_canViewStorage) const SettingsStorageInfoTab(),
            ],
          ),
        ),
      ],
    );
  }
}
