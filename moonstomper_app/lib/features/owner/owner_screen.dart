import 'package:flutter/material.dart';
import '../../core/api/api_client.dart';
import '../../core/api/api_endpoints.dart';
import '../../core/theme/app_colors.dart';
import '../../core/utils/formatters.dart';
import '../../widgets/app_badge.dart';
import '../../widgets/app_button.dart';
import '../../widgets/app_card.dart';
import '../../widgets/app_text_field.dart';
import '../../widgets/empty_state.dart';
import 'owner_parsers.dart';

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
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text(message),
        backgroundColor: isError ? AppColors.crimson : AppColors.jade,
      ),
    );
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
                  'Asset "$filename" successfully removed from GitHub storage.')),
        );
      }
      await _loadStorageData();
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Deletion failed: $e')),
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
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Reconciliation failed: $e')),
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
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Failed to dispatch action: $e')),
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
          padding: const EdgeInsets.fromLTRB(24, 16, 24, 0),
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
                          TextStyle(fontSize: 18, fontWeight: FontWeight.w700),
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
                    _buildClusterTab(),
                    _buildServersTab(),
                    _buildDatabaseTab(),
                    _buildStorageTab(),
                    _buildControlsTab(),
                    _buildInsightsTab(),
                  ],
                ),
        ),
      ],
    );
  }

  Widget _buildStorageTab() {
    final Map<String, dynamic>? quota =
        _storageOverview?['quota'] as Map<String, dynamic>?;
    final int usedBytes = (quota?['usedBytes'] as num?)?.toInt() ?? 0;
    final int limitBytes =
        (quota?['limitBytes'] as num?)?.toInt() ?? 8000000000;
    final double usagePercent = ((quota?['usagePercent'] as num?)?.toDouble() ??
            (usedBytes / limitBytes * 100))
        .clamp(0.0, 100.0);
    final String alertLevel = quota?['alertLevel']?.toString() ?? 'normal';
    final List<dynamic> providers =
        (_storageOverview?['providers'] as List<dynamic>?) ?? <dynamic>[];

    final List<String> folders = <String>[
      'All',
      'Images/User Uploads',
      'Images/Guild Images',
      'Images/Wiki Images',
      'Videos/User Videos',
      'Videos/Shared Videos',
      'Audio',
      'Documents',
      'Other'
    ];

    return SingleChildScrollView(
      padding: const EdgeInsets.all(24),
      child: Center(
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 960),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [

              AppCard(
                borderColor: alertLevel == 'full_100'
                    ? AppColors.crimson
                    : (alertLevel.startsWith('warn') ? AppColors.gold : null),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      children: [
                        const Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text('Global 8 GB Persistent Storage Cap',
                                style: TextStyle(
                                    fontWeight: FontWeight.w700, fontSize: 16)),
                            SizedBox(height: 4),
                            Text(
                                'Strict application-level limit enforced across all GitHub Release assets and managed binaries.',
                                style: TextStyle(
                                    fontSize: 12,
                                    color: AppColors.textSecondaryDark)),
                          ],
                        ),
                        AppBadge(
                          label: alertLevel == 'full_100'
                              ? 'QUOTA FULL'
                              : (alertLevel == 'normal'
                                  ? 'HEALTHY'
                                  : 'WARNING'),
                          variant: alertLevel == 'full_100'
                              ? AppBadgeVariant.crimson
                              : (alertLevel == 'normal'
                                  ? AppBadgeVariant.jade
                                  : AppBadgeVariant.gold),
                        ),
                      ],
                    ),
                    const SizedBox(height: 16),
                    LinearProgressIndicator(
                      value: usagePercent / 100.0,
                      backgroundColor: AppColors.darkCardHover,
                      color: alertLevel == 'full_100'
                          ? AppColors.crimson
                          : (alertLevel.startsWith('warn')
                              ? AppColors.gold
                              : AppColors.jade),
                      minHeight: 8,
                      borderRadius: BorderRadius.circular(4),
                    ),
                    const SizedBox(height: 10),
                    Row(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      children: [
                        Text(
                          '${Formatters.formatBytes(usedBytes)} used (${usagePercent.toStringAsFixed(1)}%)',
                          style: const TextStyle(
                              fontWeight: FontWeight.w600, fontSize: 13),
                        ),
                        Text(
                          '${Formatters.formatBytes(limitBytes - usedBytes)} available of 8.00 GB',
                          style: const TextStyle(
                              fontSize: 12, color: AppColors.textMutedDark),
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
                        const Text('Detected Storage Locations',
                            style: TextStyle(
                                fontWeight: FontWeight.w700, fontSize: 15)),
                        AppButton(
                          label: 'Reconcile GitHub Storage',
                          icon: Icons.sync,
                          variant: AppButtonVariant.outline,
                          isLoading: _isReconciling,
                          onPressed: _reconcileStorage,
                        ),
                        if (_selectedFileIds.isNotEmpty)
                          AppButton(
                            label: 'Delete ${_selectedFileIds.length} selected',
                            icon: Icons.delete_sweep,
                            variant: AppButtonVariant.danger,
                            onPressed: _bulkDeleteFiles,
                          ),
                      ],
                    ),
                    const SizedBox(height: 12),
                    Table(
                      columnWidths: const {
                        0: FlexColumnWidth(2.5),
                        1: FlexColumnWidth(2.5),
                        2: FlexColumnWidth(1.5),
                        3: FlexColumnWidth(1.2),
                      },
                      children: [
                        const TableRow(
                          decoration: BoxDecoration(
                              border: Border(
                                  bottom:
                                      BorderSide(color: AppColors.darkBorder))),
                          children: [
                            Padding(
                                padding: EdgeInsets.symmetric(vertical: 8),
                                child: Text('Provider',
                                    style: TextStyle(
                                        fontWeight: FontWeight.w600,
                                        fontSize: 12,
                                        color: AppColors.textMutedDark))),
                            Padding(
                                padding: EdgeInsets.symmetric(vertical: 8),
                                child: Text('Repository / Target',
                                    style: TextStyle(
                                        fontWeight: FontWeight.w600,
                                        fontSize: 12,
                                        color: AppColors.textMutedDark))),
                            Padding(
                                padding: EdgeInsets.symmetric(vertical: 8),
                                child: Text('Usage',
                                    style: TextStyle(
                                        fontWeight: FontWeight.w600,
                                        fontSize: 12,
                                        color: AppColors.textMutedDark))),
                            Padding(
                                padding: EdgeInsets.symmetric(vertical: 8),
                                child: Text('Status',
                                    style: TextStyle(
                                        fontWeight: FontWeight.w600,
                                        fontSize: 12,
                                        color: AppColors.textMutedDark))),
                          ],
                        ),
                        for (final p in providers) ...[
                          TableRow(
                            children: [
                              Padding(
                                  padding:
                                      const EdgeInsets.symmetric(vertical: 10),
                                  child: Text(p['name']?.toString() ?? '',
                                      style: const TextStyle(
                                          fontSize: 13,
                                          fontWeight: FontWeight.w500))),
                              Padding(
                                  padding:
                                      const EdgeInsets.symmetric(vertical: 10),
                                  child: Text(
                                      p['repository']?.toString() ??
                                          'Ephemeral',
                                      style: const TextStyle(
                                          fontSize: 12,
                                          color: AppColors.azure))),
                              Padding(
                                  padding:
                                      const EdgeInsets.symmetric(vertical: 10),
                                  child: Text(
                                      Formatters.formatBytes(
                                          (p['usedBytes'] as num?)?.toInt() ??
                                              0),
                                      style: const TextStyle(fontSize: 13))),
                              Padding(
                                padding:
                                    const EdgeInsets.symmetric(vertical: 10),
                                child: Text(p['status']?.toString() ?? 'Active',
                                    style: const TextStyle(
                                        fontSize: 12,
                                        color: AppColors.jade,
                                        fontWeight: FontWeight.w600)),
                              ),
                            ],
                          ),
                        ],
                      ],
                    ),
                  ],
                ),
              ),

              const SizedBox(height: 20),


              Row(
                children: [
                  Expanded(
                    child: AppTextField(
                      hint: 'Search by file name or uploader...',
                      prefixIcon: const Icon(Icons.search, size: 18),
                      onChanged: (v) {
                        _searchQuery = v;
                        _loadStorageData();
                      },
                    ),
                  ),
                  const SizedBox(width: 12),
                  IconButton(
                    icon: Icon(_isGridView ? Icons.view_list : Icons.grid_view,
                        color: AppColors.gold),
                    tooltip: _isGridView
                        ? 'Switch to List View'
                        : 'Switch to Grid View',
                    onPressed: () => setState(() => _isGridView = !_isGridView),
                  ),
                  const SizedBox(width: 8),
                  IconButton(
                    icon: const Icon(Icons.refresh,
                        color: AppColors.textSecondaryDark),
                    tooltip: 'Refresh Inventory',
                    onPressed: _loadStorageData,
                  ),
                ],
              ),

              const SizedBox(height: 12),


              SingleChildScrollView(
                scrollDirection: Axis.horizontal,
                child: Row(
                  children: [
                    for (final String f in folders) ...[
                      Padding(
                        padding: const EdgeInsets.only(right: 8),
                        child: ChoiceChip(
                          label: Text(f, style: const TextStyle(fontSize: 12)),
                          selected: (_selectedFolder == null && f == 'All') ||
                              _selectedFolder == f,
                          selectedColor: AppColors.goldGlow,
                          backgroundColor: AppColors.darkCard,
                          labelStyle: TextStyle(
                            color: ((_selectedFolder == null && f == 'All') ||
                                    _selectedFolder == f)
                                ? AppColors.gold
                                : AppColors.textSecondaryDark,
                            fontWeight: FontWeight.w600,
                          ),
                          onSelected: (selected) {
                            setState(() {
                              _selectedFolder = (f == 'All') ? null : f;
                            });
                            _loadStorageData();
                          },
                        ),
                      ),
                    ],
                  ],
                ),
              ),

              const SizedBox(height: 16),


              if (_isLoadingStorage) ...[
                const Center(
                    child: Padding(
                        padding: EdgeInsets.all(32),
                        child: CircularProgressIndicator())),
              ] else if (_mediaFiles.isEmpty) ...[
                const EmptyState(
                  icon: Icons.folder_open,
                  title: 'No Media Files Found',
                  message:
                      'No persistent media files match the selected folder and search filters.',
                ),
              ] else if (_isGridView) ...[
                GridView.builder(
                  shrinkWrap: true,
                  physics: const NeverScrollableScrollPhysics(),
                  gridDelegate: const SliverGridDelegateWithFixedCrossAxisCount(
                    crossAxisCount: 3,
                    crossAxisSpacing: 12,
                    mainAxisSpacing: 12,
                    childAspectRatio: 0.85,
                  ),
                  itemCount: _mediaFiles.length,
                  itemBuilder: (context, idx) {
                    final dynamic file = _mediaFiles[idx];
                    final String id = file['id']?.toString() ?? '';
                    final String filename =
                        file['original_filename']?.toString() ??
                            file['asset_filename']?.toString() ??
                            'Asset';
                    final int size = (file['file_size'] as num?)?.toInt() ?? 0;
                    final String mime = file['mime_type']?.toString() ?? '';
                    final String url = file['url']?.toString() ?? '';
                    final String folder =
                        file['logical_folder']?.toString() ?? 'Other';

                    return AppCard(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Expanded(
                            child: Container(
                              width: double.infinity,
                              decoration: BoxDecoration(
                                color: AppColors.darkCardHover,
                                borderRadius: BorderRadius.circular(6),
                              ),
                              child: mime.startsWith('image/') && url.isNotEmpty
                                  ? ClipRRect(
                                      borderRadius: BorderRadius.circular(6),
                                      child: Image.network(
                                        url,
                                        fit: BoxFit.cover,
                                        errorBuilder: (_, __, ___) =>
                                            const Icon(Icons.image,
                                                size: 36,
                                                color: AppColors.textMutedDark),
                                      ),
                                    )
                                  : Center(
                                      child: Icon(
                                        mime.startsWith('video/')
                                            ? Icons.videocam
                                            : (mime.startsWith('audio/')
                                                ? Icons.audiotrack
                                                : Icons.insert_drive_file),
                                        size: 36,
                                        color: AppColors.gold,
                                      ),
                                    ),
                            ),
                          ),
                          const SizedBox(height: 8),
                          Row(
                            children: <Widget>[
                              Checkbox(
                                value: _selectedFileIds.contains(id),
                                onChanged: (bool? value) => setState(() {
                                  if (value == true) {
                                    _selectedFileIds.add(id);
                                  } else {
                                    _selectedFileIds.remove(id);
                                  }
                                }),
                              ),
                              Expanded(
                                child: Text(
                                  filename,
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: const TextStyle(
                                      fontWeight: FontWeight.w600,
                                      fontSize: 13),
                                ),
                              ),
                            ],
                          ),
                          const SizedBox(height: 2),
                          Row(
                            mainAxisAlignment: MainAxisAlignment.spaceBetween,
                            children: [
                              Text(Formatters.formatBytes(size),
                                  style: const TextStyle(
                                      fontSize: 11,
                                      color: AppColors.textMutedDark)),
                              Text(folder.split('/').last,
                                  style: const TextStyle(
                                      fontSize: 11, color: AppColors.azure)),
                            ],
                          ),
                          const SizedBox(height: 6),
                          Row(
                            mainAxisAlignment: MainAxisAlignment.end,
                            children: [
                              IconButton(
                                icon: const Icon(Icons.delete_outline,
                                    size: 18, color: AppColors.crimson),
                                tooltip: 'Delete asset',
                                onPressed: () => _deleteMediaFile(id, filename),
                              ),
                            ],
                          ),
                        ],
                      ),
                    );
                  },
                ),
              ] else ...[
                ListView.separated(
                  shrinkWrap: true,
                  physics: const NeverScrollableScrollPhysics(),
                  itemCount: _mediaFiles.length,
                  separatorBuilder: (_, __) => const SizedBox(height: 8),
                  itemBuilder: (context, idx) {
                    final dynamic file = _mediaFiles[idx];
                    final String id = file['id']?.toString() ?? '';
                    final String filename =
                        file['original_filename']?.toString() ?? 'Asset';
                    final int size = (file['file_size'] as num?)?.toInt() ?? 0;
                    final String folder =
                        file['logical_folder']?.toString() ?? 'Other';

                    return AppCard(
                      child: ListTile(
                        leading: Checkbox(
                          value: _selectedFileIds.contains(id),
                          onChanged: (bool? value) => setState(() {
                            if (value == true) {
                              _selectedFileIds.add(id);
                            } else {
                              _selectedFileIds.remove(id);
                            }
                          }),
                        ),
                        title: Text(filename,
                            style: const TextStyle(
                                fontWeight: FontWeight.w600, fontSize: 14)),
                        subtitle: Text(
                            'Folder: $folder • Size: ${Formatters.formatBytes(size)} • ID: $id',
                            style: const TextStyle(
                                fontSize: 12, color: AppColors.textMutedDark)),
                        trailing: IconButton(
                          icon: const Icon(Icons.delete_outline,
                              color: AppColors.crimson),
                          tooltip: 'Delete asset from GitHub',
                          onPressed: () => _deleteMediaFile(id, filename),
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
    );
  }

  Widget _buildClusterTab() {
    final String priority = _health?['cluster']?['priority']?.toString() ?? '1';
    final String role = _health?['cluster']?['role']?.toString() ?? 'PRIMARY';
    final int uptimeSecs = (_health?['uptime'] as num?)?.toInt() ?? 0;

    return SingleChildScrollView(
      padding: const EdgeInsets.all(24),
      child: Center(
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 880),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Row(
                children: [
                  Expanded(
                    child: _OwnerMetric(
                      title: 'Instance Role',
                      value: role,
                      color:
                          role == 'PRIMARY' ? AppColors.gold : AppColors.azure,
                    ),
                  ),
                  const SizedBox(width: 14),
                  Expanded(
                    child: _OwnerMetric(
                      title: 'Priority Tier',
                      value: 'Node $priority',
                      color: AppColors.jade,
                    ),
                  ),
                  const SizedBox(width: 14),
                  Expanded(
                    child: _OwnerMetric(
                      title: 'Uptime',
                      value: Formatters.formatUptime(uptimeSecs),
                      color: AppColors.violet,
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 20),
              AppCard(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const Text('Render Failover Chain & Smart Routing',
                        style: TextStyle(
                            fontWeight: FontWeight.w600, fontSize: 16)),
                    const SizedBox(height: 12),
                    const Text(
                      '6 Render Web Services configured in descending priority. Heartbeat monitored via private Discord synchronization channel.',
                      style: TextStyle(
                          fontSize: 13,
                          color: AppColors.textSecondaryDark,
                          height: 1.4),
                    ),
                    const SizedBox(height: 16),
                    Wrap(
                      children: [
                        AppButton(
                          label: 'Trigger Failover Health Check',
                          icon: Icons.sync,
                          variant: AppButtonVariant.outline,
                          onPressed: () => _triggerBotControl('probe-cluster'),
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

  Widget _buildServersTab() {
    return SingleChildScrollView(
      padding: const EdgeInsets.all(24),
      child: Center(
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 880),
          child: AppCard(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: [
                    const Text('Authorized Guild Clusters',
                        style: TextStyle(
                            fontWeight: FontWeight.w700, fontSize: 16)),
                    AppBadge(
                        label: '${_servers.length} SERVERS',
                        variant: AppBadgeVariant.gold),
                  ],
                ),
                const SizedBox(height: 14),
                if (_servers.isEmpty) ...[
                  const EmptyState(
                      icon: Icons.dns,
                      title: 'No Servers',
                      message: 'No joined Discord servers discovered.'),
                ] else ...[
                  ListView.separated(
                    shrinkWrap: true,
                    physics: const NeverScrollableScrollPhysics(),
                    itemCount: _servers.length,
                    separatorBuilder: (_, __) =>
                        const Divider(color: AppColors.darkBorder),
                    itemBuilder: (context, idx) {
                      final dynamic s = _servers[idx];
                      final String id = s['id']?.toString() ?? '';
                      final String name = s['name']?.toString() ?? 'Server';
                      final bool isApproved = s['approved'] == true;

                      return ListTile(
                        leading: const CircleAvatar(
                          backgroundColor: AppColors.darkCardHover,
                          child:
                              Icon(Icons.dns, color: AppColors.gold, size: 20),
                        ),
                        title: Text(name,
                            style: const TextStyle(
                                fontWeight: FontWeight.w600, fontSize: 14)),
                        subtitle: Text('Guild ID: $id',
                            style: const TextStyle(
                                fontSize: 12, color: AppColors.textMutedDark)),
                        trailing: isApproved
                            ? AppButton(
                                label: 'Block',
                                variant: AppButtonVariant.danger,
                                onPressed: () => _blockServer(id),
                              )
                            : AppButton(
                                label: 'Approve',
                                variant: AppButtonVariant.primary,
                                onPressed: () => _approveServer(id),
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

  Widget _buildDatabaseTab() {
    final String mode =
        _dbStats?['mode']?.toString() ?? 'Memory + GitHub Cloud Sync';
    final int tables = (_dbStats?['tables'] as num?)?.toInt() ?? 0;

    return SingleChildScrollView(
      padding: const EdgeInsets.all(24),
      child: Center(
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 880),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Row(
                children: [
                  Expanded(
                    child: _OwnerMetric(
                      title: 'Sync Architecture',
                      value: mode,
                      color: AppColors.gold,
                    ),
                  ),
                  const SizedBox(width: 14),
                  Expanded(
                    child: _OwnerMetric(
                      title: 'Active Tables',
                      value: '$tables Tables',
                      color: AppColors.jade,
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 20),
              AppCard(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const Text('GitHub Database Cloud Persistence',
                        style: TextStyle(
                            fontWeight: FontWeight.w700, fontSize: 16)),
                    const SizedBox(height: 12),
                    const Text(
                      'Primary cloud persistence operates via atomic GitHub Tree API commits to the dedicated database repository. Automatic snapshot backups occur on a 4-hour schedule.',
                      style: TextStyle(
                          fontSize: 13,
                          color: AppColors.textSecondaryDark,
                          height: 1.4),
                    ),
                    const SizedBox(height: 16),
                    Row(
                      children: [
                        AppButton(
                          label: 'Trigger Immediate GitHub Sync',
                          icon: Icons.cloud_upload,
                          variant: AppButtonVariant.primary,
                          onPressed: () => _triggerBotControl('force-sync'),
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

  Widget _buildControlsTab() {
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
                    const Text('Cluster Process Controls',
                        style: TextStyle(
                            fontWeight: FontWeight.w700, fontSize: 16)),
                    const SizedBox(height: 14),
                    ListTile(
                      leading: const Icon(Icons.refresh, color: AppColors.gold),
                      title: const Text('Re-elect Bot Role'),
                      subtitle: const Text(
                          'Forces instant leadership election across active cluster nodes.'),
                      trailing: AppButton(
                        label: 'Re-elect',
                        variant: AppButtonVariant.outline,
                        onPressed: () => _triggerBotControl('re-elect'),
                      ),
                    ),
                    const Divider(),
                    ListTile(
                      leading: const Icon(Icons.restart_alt,
                          color: AppColors.crimson),
                      title: const Text('Trigger Clean Restart'),
                      subtitle: const Text(
                          'Gracefully backup dirty DB tables and exit process for Render restart.'),
                      trailing: AppButton(
                        label: 'Restart Bot',
                        variant: AppButtonVariant.danger,
                        onPressed: () => _triggerBotControl('restart'),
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
  Widget _statCard(String title, String value, Color color) {
    return AppCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: <Widget>[
          Text(
            title,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: const TextStyle(
                fontSize: 12, color: AppColors.textSecondaryDark),
          ),
          const SizedBox(height: 8),
          Text(
            value,
            maxLines: 2,
            overflow: TextOverflow.ellipsis,
            style: TextStyle(
                fontSize: 20, fontWeight: FontWeight.w700, color: color),
          ),
        ],
      ),
    );
  }

  Widget _buildInsightsTab() {
    final List<Map<String, String>> statusMetrics = _botStatus.entries
        .where(
          (MapEntry<String, dynamic> e) =>
              e.value is! Map && e.value is! List && e.value != null,
        )
        .take(8)
        .map(
          (MapEntry<String, dynamic> e) => <String, String>{
            'label': e.key.replaceAll(RegExp(r'([a-z])([A-Z])'), r'$1 $2'),
            'value': e.value.toString(),
          },
        )
        .toList();
    return RefreshIndicator(
      onRefresh: _loadInsights,
      child: ListView(
        padding: const EdgeInsets.all(24),
        children: <Widget>[
          Center(
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 960),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: <Widget>[
                  AppCard(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: <Widget>[
                        const Text('Bot & System Status',
                            style: TextStyle(
                                fontWeight: FontWeight.w700, fontSize: 16)),
                        const SizedBox(height: 12),
                        Wrap(
                          spacing: 10,
                          runSpacing: 10,
                          children: statusMetrics
                              .map(
                                (Map<String, String> m) => SizedBox(
                                  width: 180,
                                  child: _statCard(
                                    m['label'] ?? '',
                                    m['value'] ?? '',
                                    AppColors.gold,
                                  ),
                                ),
                              )
                              .toList(),
                        ),
                      ],
                    ),
                  ),
                  const SizedBox(height: 16),
                  AppCard(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: <Widget>[
                        const Text('Sync & Analytics',
                            style: TextStyle(
                                fontWeight: FontWeight.w700, fontSize: 16)),
                        const SizedBox(height: 8),
                        Text(
                          'Sync state: ${OwnerParsers.text(_syncStatus, 'status', 'unknown')}',
                        ),
                        Text(
                          'Last sync: ${OwnerParsers.text(_syncStatus, 'lastSync', '—')}',
                        ),
                        Text(
                          'Failures (7d): ${OwnerParsers.text(_botAnalytics, 'failures7d', '0')}',
                        ),
                        Text(
                          'Version: ${OwnerParsers.text(_systemStats, 'version', '—')}',
                        ),
                        const SizedBox(height: 12),
                        AppButton(
                          label: 'Bump web cache version',
                          icon: Icons.cached,
                          variant: AppButtonVariant.outline,
                          isLoading: _isBumpingCache,
                          onPressed: _bumpCacheVersion,
                        ),
                      ],
                    ),
                  ),
                  const SizedBox(height: 16),
                  AppCard(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: <Widget>[
                        const Text('Contributed API Keys',
                            style: TextStyle(
                                fontWeight: FontWeight.w700, fontSize: 16)),
                        const SizedBox(height: 8),
                        if (_ownerKeys.isEmpty)
                          const Text('No contributed keys yet.')
                        else
                          ..._ownerKeys.map(
                            (Map<String, dynamic> key) => ListTile(
                              title: Text(
                                OwnerParsers.text(key, 'key_id', 'unknown'),
                              ),
                              subtitle: Text(
                                '${OwnerParsers.text(key, 'provider', 'groq')} • '
                                '${OwnerParsers.text(key, 'status', 'unknown')}',
                              ),
                              trailing: Row(
                                mainAxisSize: MainAxisSize.min,
                                children: <Widget>[
                                  TextButton(
                                    onPressed: () => _ownerKeyAction(
                                      OwnerParsers.text(key, 'key_id', ''),
                                      true,
                                    ),
                                    child: const Text('Revoke'),
                                  ),
                                  TextButton(
                                    onPressed: () => _ownerKeyAction(
                                      OwnerParsers.text(key, 'key_id', ''),
                                      false,
                                    ),
                                    child: const Text('Restore'),
                                  ),
                                ],
                              ),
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

class _OwnerMetric extends StatelessWidget {
  final String title;
  final String value;
  final Color color;

  const _OwnerMetric({required this.title, required this.value, required this.color});

  @override
  Widget build(BuildContext context) {
    return AppCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(title, style: const TextStyle(fontSize: 12, color: AppColors.textSecondaryDark)),
          const SizedBox(height: 8),
          Text(value, style: TextStyle(fontSize: 20, fontWeight: FontWeight.w700, color: color)),
        ],
      ),
    );
  }
}
