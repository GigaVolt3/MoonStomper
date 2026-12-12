import 'package:flutter/material.dart';
import '../../core/api/api_client.dart';
import '../../core/api/api_endpoints.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_spacing.dart';
import '../../widgets/app_badge.dart';
import '../../widgets/app_button.dart';
import '../../widgets/app_snackbar.dart';
import 'owner_parsers.dart';
import 'owner_storage_tab.dart';
import 'owner_tab_widgets.dart';
import '../../core/theme/app_typography.dart';

class OwnerScreen extends StatefulWidget {
  const OwnerScreen({super.key});

  @override
  State<OwnerScreen> createState() => _OwnerScreenState();
}

class _OwnerScreenState extends State<OwnerScreen>
    with SingleTickerProviderStateMixin {
  late TabController _tabController;

  Map<String, dynamic>? _health;
  Map<String, dynamic>? _dbStats;
  List<dynamic> _servers = <dynamic>[];
  Map<String, dynamic>? _storageOverview;
  List<dynamic> _mediaFiles = <dynamic>[];
  final Set<String> _selectedFileIds = <String>{};


  Map<String, dynamic> _botStatus = <String, dynamic>{};
  Map<String, dynamic> _botAnalytics = <String, dynamic>{};
  Map<String, dynamic> _systemStats = <String, dynamic>{};
  Map<String, dynamic> _syncStatus = <String, dynamic>{};
  List<Map<String, dynamic>> _ownerKeys = <Map<String, dynamic>>[];
  bool _isBumpingCache = false;
  bool _isLoading = true;
  bool _isLoadingStorage = false;
  bool _isReconciling = false;


  String? _selectedFolder;
  String _searchQuery = '';
  bool _isGridView = true;

  @override
  void initState() {
    super.initState();
    _tabController = TabController(length: 6, vsync: this);
    _loadOwnerData();
    _loadInsights();
  }

  @override
  void dispose() {
    _tabController.dispose();
    super.dispose();
  }

  Future<void> _loadOwnerData() async {
    setState(() => _isLoading = true);

    try {
      final dynamic healthRes =
          await ApiClient.instance.get(ApiEndpoints.health, useCache: false);
      final dynamic dbRes = await ApiClient.instance
          .get(ApiEndpoints.databaseStats, useCache: false);
      final dynamic serversRes =
          await ApiClient.instance.get(ApiEndpoints.servers, useCache: false);

      if (mounted) {
        setState(() {
          if (healthRes is Map<String, dynamic>) _health = healthRes;
          if (dbRes is Map<String, dynamic>) _dbStats = dbRes;
          if (serversRes is List<dynamic>) _servers = serversRes;
          _isLoading = false;
        });
      }
      await _loadStorageData();
    } catch (_) {
      if (mounted) setState(() => _isLoading = false);
    }
  }

  Future<void> _loadStorageData() async {
    setState(() => _isLoadingStorage = true);
    try {
      final dynamic overviewRes = await ApiClient.instance
          .get(ApiEndpoints.ownerStorageOverview, useCache: false);
      String filesUrl = ApiEndpoints.ownerStorageFiles;
      final List<String> qParams = <String>[];
      if (_selectedFolder != null && _selectedFolder!.isNotEmpty) {
        qParams.add('folder=${Uri.encodeComponent(_selectedFolder!)}');
      }
      if (_searchQuery.isNotEmpty) {
        qParams.add('search=${Uri.encodeComponent(_searchQuery)}');
      }
      if (qParams.isNotEmpty) {
        filesUrl += '?${qParams.join('&')}';
      }

      final dynamic filesRes =
          await ApiClient.instance.get(filesUrl, useCache: false);

      if (mounted) {
        setState(() {
          if (overviewRes is Map<String, dynamic>)
            _storageOverview = overviewRes;
          if (filesRes is Map<String, dynamic> && filesRes['items'] is List) {
            _mediaFiles = filesRes['items'] as List<dynamic>;
          }
          _isLoadingStorage = false;
        });
      }
    } catch (_) {
      if (mounted) setState(() => _isLoadingStorage = false);
    }
  }

  Future<void> _loadInsights() async {
    final List<Future<dynamic>> requests = <Future<dynamic>>[
      ApiClient.instance.get(ApiEndpoints.botStatus, useCache: false),
      ApiClient.instance.get(ApiEndpoints.botAnalytics, useCache: false),
      ApiClient.instance.get(ApiEndpoints.systemStats, useCache: false),
      ApiClient.instance.get(ApiEndpoints.systemSyncStatus, useCache: false),
      ApiClient.instance.get(ApiEndpoints.ownerKeys, useCache: false),
    ];
    final List<dynamic> results = await Future.wait<dynamic>(
      requests
          .map((Future<dynamic> f) => f.catchError((dynamic _) => null))
          .toList(),
    );
    if (!mounted) return;
    setState(() {
      _botStatus = OwnerParsers.map(results[0]);
      _botAnalytics = OwnerParsers.map(results[1]);
      _systemStats = OwnerParsers.map(results[2]);
      _syncStatus = OwnerParsers.map(results[3]);
      _ownerKeys = OwnerParsers.rows(results[4], key: 'keys');
    });
  }

  Future<void> _bulkDeleteFiles() async {
    if (_selectedFileIds.isEmpty) return;
    final bool? confirm = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Delete selected assets?'),
        content: Text(
          'Permanently remove ${_selectedFileIds.length} selected asset(s)? Referenced assets are skipped.',
        ),
        actions: <Widget>[
          TextButton(
            onPressed: () => Navigator.of(ctx).pop(false),
            child: const Text('Cancel'),
          ),
          TextButton(
            onPressed: () => Navigator.of(ctx).pop(true),
            style: TextButton.styleFrom(foregroundColor: AppColors.crimson),
            child: const Text('Delete'),
          ),
        ],
      ),
    );
    if (confirm != true || !mounted) return;
    try {
      await ApiClient.instance.post(
        ApiEndpoints.ownerStorageBulkDelete,
        body: <String, dynamic>{'ids': _selectedFileIds.toList()},
      );
      if (!mounted) return;
      setState(() => _selectedFileIds.clear());
      await _loadStorageData();
      _ownerToast('Selected assets removed.');
    } catch (e) {
      _ownerToast('Bulk delete failed: $e', isError: true);
    }
  }

  Future<void> _bumpCacheVersion() async {
    final bool? confirm = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Bump web cache version?'),
        content: const Text(
            'All connected clients will be asked to refresh their cached assets.'),
        actions: <Widget>[
          TextButton(
            onPressed: () => Navigator.of(ctx).pop(false),
            child: const Text('Cancel'),
          ),
          TextButton(
            onPressed: () => Navigator.of(ctx).pop(true),
            child: const Text('Bump'),
          ),
        ],
      ),
    );
    if (confirm != true || !mounted) return;
    setState(() => _isBumpingCache = true);
    try {
      await ApiClient.instance.post(ApiEndpoints.bumpCacheVersion);
      await _loadInsights();
      _ownerToast('Cache version bumped.');
    } catch (e) {
      _ownerToast('Cache bump failed: $e', isError: true);
    } finally {
      if (mounted) setState(() => _isBumpingCache = false);
    }
  }

  Future<void> _ownerKeyAction(String keyId, bool revoke) async {
    if (keyId.isEmpty) return;
    try {
      await ApiClient.instance.post(
        revoke
            ? ApiEndpoints.ownerKeyRevoke(keyId)
            : ApiEndpoints.ownerKeyRestore(keyId),
      );
      await _loadInsights();
      _ownerToast(revoke ? 'Key revoked.' : 'Key restored.');
    } catch (e) {
      _ownerToast('Key action failed: $e', isError: true);
    }
  }

  void _ownerToast(String message, {bool isError = false}) {
    if (!mounted) return;
    showAppSnackBar(context, message, isError: isError);
  }

  Future<void> _deleteMediaFile(String id, String filename) async {
    final bool? confirm = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        backgroundColor: AppColors.darkSurface,
        title: const Text('Confirm Asset Deletion'),
        content: Text(
            'Permanently delete "$filename" from GitHub Release storage and application database? This cannot be undone.'),
        actions: [
          TextButton(
              onPressed: () => Navigator.pop(ctx, false),
              child: const Text('Cancel')),
          AppButton(
            label: 'Delete Asset',
            variant: AppButtonVariant.danger,
            onPressed: () => Navigator.pop(ctx, true),
          ),
        ],
      ),
    );

    if (confirm != true) return;

    try {
      await ApiClient.instance.delete(ApiEndpoints.ownerStorageFile(id));
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
              content: Text(
                  '"$filename" removed from GitHub storage.')),
        );
      }
      await _loadStorageData();
    } catch (e) {
          debugPrint(e.toString());
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Deletion failed. Try again.')),
        );
      }
    }
  }

  Future<void> _reconcileStorage() async {
    setState(() => _isReconciling = true);
    try {
      final dynamic res =
          await ApiClient.instance.post(ApiEndpoints.ownerStorageReconcile);
      if (mounted) {
        final int matched = (res is Map && res['matchedDbRecords'] is num)
            ? res['matchedDbRecords']
            : 0;
        final int orphans = (res is Map && res['orphanedAssets'] is num)
            ? res['orphanedAssets']
            : 0;
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
              content: Text(
                  'Reconciliation complete. Matched: $matched, Orphans detected: $orphans.')),
        );
      }
      await _loadStorageData();
    } catch (e) {
          debugPrint(e.toString());
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Reconciliation failed. Try again.')),
        );
      }
    } finally {
      if (mounted) setState(() => _isReconciling = false);
    }
  }

  Future<void> _triggerBotControl(String action) async {
    try {
      await ApiClient.instance.post(ApiEndpoints.botControl(action));
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Action "$action" dispatched.')),
        );
      }
      await _loadOwnerData();
    } catch (e) {
          debugPrint(e.toString());
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Failed to dispatch action. Try again.')),
        );
      }
    }
  }

  Future<void> _approveServer(String id) async {
    try {
      await ApiClient.instance.post(ApiEndpoints.serverApprove(id));
      await _loadOwnerData();
    } catch (_) {}
  }

  Future<void> _blockServer(String id) async {
    try {
      await ApiClient.instance.post(ApiEndpoints.serverBlock(id));
      await _loadOwnerData();
    } catch (_) {}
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
              Wrap(
                spacing: 10,
                runSpacing: 8,
                crossAxisAlignment: WrapCrossAlignment.center,
                children: [
                  const Icon(Icons.security, color: AppColors.gold, size: 24),
                  ConstrainedBox(
                    constraints: const BoxConstraints(maxWidth: 320),
                    child: const Text(
                      'Bot Owner Administration Portal',
                      style:
                          AppTypography.heading18Bold,
                      overflow: TextOverflow.ellipsis,
                    ),
                  ),
                  const AppBadge(
                      label: 'CLUSTER SUPERUSER',
                      variant: AppBadgeVariant.gold),
                ],
              ),
              const SizedBox(height: 16),
              TabBar(
                controller: _tabController,
                indicatorColor: AppColors.gold,
                labelColor: AppColors.gold,
                unselectedLabelColor: AppColors.textMutedDark,
                isScrollable: true,
                tabs: const [
                  Tab(
                      icon: Icon(Icons.cloud_sync, size: 18),
                      text: 'Cluster Health'),
                  Tab(icon: Icon(Icons.dns, size: 18), text: 'All Servers'),
                  Tab(icon: Icon(Icons.storage, size: 18), text: 'Database'),
                  Tab(
                      icon: Icon(Icons.folder_special, size: 18),
                      text: 'Storage & Media'),
                  Tab(icon: Icon(Icons.tune, size: 18), text: 'Bot Controls'),
                  Tab(
                      icon: Icon(Icons.insights, size: 18), text: 'Insights'),
                ],
              ),
            ],
          ),
        ),


        Expanded(
          child: _isLoading
              ? const Center(child: CircularProgressIndicator())
              : TabBarView(
                  controller: _tabController,
                  children: [
                    OwnerClusterTab(
                      health: _health,
                      onProbeCluster: () =>
                          _triggerBotControl('probe-cluster'),
                    ),
                    OwnerServersTab(
                      servers: _servers,
                      onApprove: _approveServer,
                      onBlock: _blockServer,
                    ),
                    OwnerDatabaseTab(
                      dbStats: _dbStats,
                      onForceSync: () => _triggerBotControl('force-sync'),
                    ),
                    OwnerStorageTab(
                      storageOverview: _storageOverview,
                      mediaFiles: _mediaFiles,
                      selectedFileIds: _selectedFileIds,
                      isLoadingStorage: _isLoadingStorage,
                      isReconciling: _isReconciling,
                      selectedFolder: _selectedFolder,
                      isGridView: _isGridView,
                      onReconcile: _reconcileStorage,
                      onBulkDelete: _bulkDeleteFiles,
                      onDeleteFile: _deleteMediaFile,
                      onSearchChanged: (v) {
                        _searchQuery = v;
                        _loadStorageData();
                      },
                      onToggleView: () =>
                          setState(() => _isGridView = !_isGridView),
                      onRefresh: _loadStorageData,
                      onFolderSelected: (folder) {
                        setState(() => _selectedFolder = folder);
                        _loadStorageData();
                      },
                      onSelectionChanged: (id, selected) => setState(() {
                        if (selected) {
                          _selectedFileIds.add(id);
                        } else {
                          _selectedFileIds.remove(id);
                        }
                      }),
                    ),
                    OwnerControlsTab(onBotControl: _triggerBotControl),
                    OwnerInsightsTab(
                      botStatus: _botStatus,
                      botAnalytics: _botAnalytics,
                      systemStats: _systemStats,
                      syncStatus: _syncStatus,
                      ownerKeys: _ownerKeys,
                      isBumpingCache: _isBumpingCache,
                      onRefresh: _loadInsights,
                      onBumpCache: _bumpCacheVersion,
                      onKeyAction: _ownerKeyAction,
                    ),
                  ],
                ),
        ),
      ],
    );
  }
}
