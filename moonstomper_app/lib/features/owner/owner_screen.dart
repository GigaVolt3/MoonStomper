import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import '../../core/api/api_client.dart';
import '../../core/api/api_endpoints.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_spacing.dart';
import '../../widgets/app_button.dart';
import '../../widgets/app_card.dart';
import '../../widgets/app_overlay.dart';
import '../../widgets/app_snackbar.dart';
import '../notifications/date_sort.dart';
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
  int _statusView = 0;
  int _dataView = 0;
  final TextEditingController _consoleController = TextEditingController();
  final List<String> _consoleOutput = <String>[];
  bool _consoleBusy = false;
  bool _isGridView = true;

  @override
  void initState() {
    super.initState();
    _tabController = TabController(length: 5, vsync: this);
    _loadOwnerData();
    _loadInsights();
  }

  @override
  void dispose() {
    _tabController.dispose();
    _consoleController.dispose();
    super.dispose();
  }

  Future<void> _loadOwnerData() async {
    setState(() => _isLoading = true);

    // One part that does not answer must not hide the others.
    Future<dynamic> load(String path) async {
      try {
        return await ApiClient.instance.get(path, useCache: false);
      } catch (e) {
        debugPrint('Owner page: $path failed: $e');
        return null;
      }
    }

    final List<dynamic> parts = await Future.wait<dynamic>(<Future<dynamic>>[
      load(ApiEndpoints.health),
      load(ApiEndpoints.databaseStats),
      load(ApiEndpoints.servers),
    ]);
    if (!mounted) return;
    setState(() {
      if (parts[0] is Map<String, dynamic>) {
        _health = parts[0] as Map<String, dynamic>;
      }
      if (parts[1] is Map<String, dynamic>) {
        _dbStats = parts[1] as Map<String, dynamic>;
      }
      if (parts[2] is List<dynamic>) _servers = parts[2] as List<dynamic>;
      _isLoading = false;
    });
    await _loadStorageData();
  }

  Future<void> _loadStorageData() async {
    if (!mounted) return;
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
          if (overviewRes is Map<String, dynamic>) {
            _storageOverview = overviewRes;
          }
          if (filesRes is Map<String, dynamic> && filesRes['items'] is List) {
            _mediaFiles = sortByDateDesc<dynamic>(
              filesRes['items'] as List<dynamic>,
              date: (dynamic file) => file is Map
                  ? listDateFromMap(file, const <String>[
                      'created_at',
                      'createdAt',
                      'uploaded_at',
                      'uploadedAt',
                    ])
                  : null,
              id: (dynamic file) => file is Map ? file['id'] : null,
            );
          }
          _isLoadingStorage = false;
        });
      }
    } catch (e) {
      if (!mounted) return;
      setState(() => _isLoadingStorage = false);
      _ownerToast('The files could not be loaded. $e', isError: true);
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
      _ownerKeys = sortMapRowsByDateDesc(
        OwnerParsers.rows(results[4], key: 'keys'),
        keys: const <String>[
          'added_at',
          'addedAt',
          'created_at',
          'createdAt',
          'updated_at',
          'updatedAt',
        ],
        idKeys: const <String>['key_id', 'id'],
      );
    });
  }

  Future<void> _bulkDeleteFiles() async {
    if (_selectedFileIds.isEmpty) return;
    final int count = _selectedFileIds.length;
    final bool confirm = await showNamedLossConfirm(
      context,
      title: 'Delete $count file${count == 1 ? '' : 's'}?',
      message:
          'The selected media assets are removed from GitHub storage for everyone, including any Wiki images among them.',
      losses: const <String>[
        'The selected files stop loading for members',
        'Database rows pointing at them are flagged by the next reconcile',
      ],
      confirmLabel: 'Delete files permanently',
    );
    if (!confirm || !mounted) return;
    try {
      final dynamic res = await ApiClient.instance.post(
        ApiEndpoints.ownerStorageBulkDelete,
        body: <String, dynamic>{'ids': _selectedFileIds.toList()},
      );
      if (!mounted) return;
      final List<String> skipped = OwnerParsers.keptFileIds(res);
      final int deleted =
          res is Map ? ((res['deletedCount'] as num?)?.toInt() ?? 0) : 0;
      setState(() {
        _selectedFileIds
          ..clear()
          ..addAll(skipped);
      });
      await _loadStorageData();
      _ownerToast(skipped.isEmpty
          ? 'Selected assets removed.'
          : '$deleted removed. ${skipped.length} ${skipped.length == 1 ? 'file is' : 'files are'} still in use and stayed.');
    } catch (e) {
      _ownerToast('Bulk delete failed: $e', isError: true);
    }
  }

  Future<void> _bumpCacheVersion() async {
    final bool confirm = await showNamedLossConfirm(
      context,
      title: 'Force web clients to refresh?',
      message:
          'Every open web client drops the cached copy and loads the latest version on its next visit. The bot and the Flutter app are not affected.',
      losses: const <String>[
        'Unsaved form input in open browser tabs',
        'The old cached web bundle',
      ],
      confirmLabel: 'Force refresh now',
    );
    if (!confirm || !mounted) return;
    setState(() => _isBumpingCache = true);
    try {
      await ApiClient.instance.post(ApiEndpoints.bumpCacheVersion);
      await _loadInsights();
      _ownerToast('Open web pages will refresh.');
    } catch (e) {
      _ownerToast('Cache bump failed: $e', isError: true);
    } finally {
      if (mounted) setState(() => _isBumpingCache = false);
    }
  }

  Future<void> _ownerKeyAction(String keyId, bool revoke) async {
    if (keyId.isEmpty) return;
    if (revoke) {
      final bool confirm = await showNamedLossConfirm(
        context,
        title: 'Revoke this API key?',
        message:
            'The contributor loses model selection access until the key is restored.',
        losses: const <String>[
          'This contributor\'s model selection access in AI Chat',
        ],
        confirmLabel: 'Revoke key',
      );
      if (!confirm || !mounted) return;
    }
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
    final bool confirm = await showNamedLossConfirm(
      context,
      title: 'Delete "$filename"?',
      message:
          'The file is removed from GitHub Release storage and the application database for everyone.',
      losses: <String>[
        'Anyone with the link loses the file',
        'The file cannot be restored from this screen',
      ],
      confirmLabel: 'Delete asset',
    );

    if (!confirm || !mounted) return;

    try {
      final dynamic res =
          await ApiClient.instance.delete(ApiEndpoints.ownerStorageFile(id));
      final bool kept = res is Map && res['referenced'] == true;
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
              content: Text(kept
                  ? '"$filename" is still used somewhere else, so the file stayed.'
                  : '"$filename" removed from GitHub storage.')),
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
    // Cluster probe is a refresh of the health read; the server has no action for it.
    if (action == 'probe-cluster') {
      await _loadOwnerData();
      return;
    }
    // The server names the manual GitHub sync 'github-sync'.
    final String serverAction = action == 'force-sync' ? 'github-sync' : action;
    try {
      final dynamic res =
          await ApiClient.instance.post(ApiEndpoints.botControl(serverAction));
      if (mounted) {
        // A restore can work for some tables only and still answer normally.
        final String? message = res is Map ? res['message']?.toString() : null;
        final bool failed = res is Map && res['success'] == false;
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(message ??
                (failed
                    ? 'The server could not finish "$action".'
                    : 'Action "$action" done.')),
          ),
        );
      }
      await _loadOwnerData();
    } catch (e) {
      debugPrint(e.toString());
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(e is ApiException
                ? e.message
                : 'Could not reach the server. Try again.'),
          ),
        );
      }
    }
  }

  Future<void> _runConsoleCommand() async {
    final String command = _consoleController.text.trim();
    if (command.isEmpty || _consoleBusy) return;
    final bool confirm = await showNamedLossConfirm(
      context,
      title: 'Run this command?',
      message:
          'The command below runs as the bot, with full permissions. Read it back before you confirm.',
      readback: command,
      losses: const <String>['Anything this command changes or deletes'],
      confirmLabel: 'Run command',
    );
    if (!confirm || !mounted) return;
    setState(() => _consoleBusy = true);
    try {
      final dynamic res = await ApiClient.instance.post(
        ApiEndpoints.ownerConsoleExec,
        body: <String, dynamic>{'command': command},
      );
      if (!mounted) return;
      setState(() {
        _consoleOutput.insert(0, res?.toString() ?? 'No output.');
        _consoleController.clear();
      });
    } catch (e) {
      _ownerToast('Command failed: $e', isError: true);
    } finally {
      if (mounted) setState(() => _consoleBusy = false);
    }
  }

  Widget _sectionSwitch(
      List<String> labels, int selected, ValueChanged<int> onSelect) {
    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 12, 16, 0),
      child: Wrap(
        spacing: 8,
        runSpacing: 8,
        children: <Widget>[
          for (int i = 0; i < labels.length; i++)
            AppButton(
              label: labels[i],
              variant: i == selected
                  ? AppButtonVariant.primary
                  : AppButtonVariant.secondary,
              onPressed: () => onSelect(i),
            ),
        ],
      ),
    );
  }

  Widget _statusSection() {
    return Column(
      children: <Widget>[
        _sectionSwitch(
          const <String>['Health & insights', 'Bot controls'],
          _statusView,
          (v) => setState(() => _statusView = v),
        ),
        Expanded(
          child: _statusView == 0
              ? OwnerInsightsTab(
                  botStatus: _botStatus,
                  botAnalytics: _botAnalytics,
                  systemStats: _systemStats,
                  syncStatus: _syncStatus,
                  ownerKeys: _ownerKeys,
                  isBumpingCache: _isBumpingCache,
                  onRefresh: _loadInsights,
                  onBumpCache: _bumpCacheVersion,
                  onKeyAction: _ownerKeyAction,
                )
              : OwnerControlsTab(onBotControl: _triggerBotControl),
        ),
      ],
    );
  }

  Widget _dataSection() {
    return Column(
      children: <Widget>[
        _sectionSwitch(
          const <String>['Database', 'Storage & media'],
          _dataView,
          (v) => setState(() => _dataView = v),
        ),
        Expanded(
          child: _dataView == 0
              ? OwnerDatabaseTab(
                  dbStats: _dbStats,
                  onForceSync: () => _triggerBotControl('force-sync'),
                )
              : OwnerStorageTab(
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
        ),
      ],
    );
  }

  Widget _consoleSection() {
    return ListView(
      padding: AppSpacing.all16,
      children: <Widget>[
        AppCard(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: <Widget>[
              const Text('Owner console', style: AppTypography.heading16Bold),
              const SizedBox(height: 6),
              Text(
                'Commands run as the bot with full permissions. Every command is read back in the confirm sheet before it runs.',
                style: AppTypography.body13Secondary,
              ),
              const SizedBox(height: 12),
              TextField(
                controller: _consoleController,
                decoration: const InputDecoration(
                  labelText: 'Command',
                  hintText: '/reload-events',
                ),
                onSubmitted: (_) => _runConsoleCommand(),
              ),
              const SizedBox(height: 12),
              AppButton(
                label: 'Run command',
                icon: Icons.play_arrow,
                isLoading: _consoleBusy,
                onPressed: _runConsoleCommand,
              ),
            ],
          ),
        ),
        const SizedBox(height: 16),
        AppCard(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: <Widget>[
              const Text('GitHub persistence',
                  style: AppTypography.heading16Bold),
              const SizedBox(height: 6),
              Text(
                'Sync pushes a fresh snapshot. Restore replaces the live database and asks first.',
                style: AppTypography.body13Secondary,
              ),
              const SizedBox(height: 12),
              Wrap(
                spacing: 8,
                runSpacing: 8,
                children: <Widget>[
                  AppButton(
                    label: 'Sync to GitHub',
                    variant: AppButtonVariant.secondary,
                    onPressed: () => _triggerBotControl('github-sync'),
                  ),
                  AppButton(
                    label: 'Restore from GitHub',
                    variant: AppButtonVariant.danger,
                    onPressed: () => _confirmGitHubRestore(),
                  ),
                ],
              ),
            ],
          ),
        ),
        if (_consoleOutput.isNotEmpty) ...<Widget>[
          const SizedBox(height: 16),
          AppCard(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: <Widget>[
                const Text('Output', style: AppTypography.heading16Bold),
                const SizedBox(height: 8),
                for (final line in _consoleOutput.take(10))
                  Padding(
                    padding: const EdgeInsets.only(bottom: 6),
                    child: SelectableText(
                      line,
                      style: const TextStyle(
                          fontFamily: 'monospace', fontSize: 12),
                    ),
                  ),
              ],
            ),
          ),
        ],
      ],
    );
  }

  Future<void> _confirmGitHubRestore() async {
    final bool confirm = await showNamedLossConfirm(
      context,
      title: 'Restore from GitHub?',
      message:
          'The live database is replaced with the latest GitHub snapshot. A snapshot of the current database is saved first.',
      losses: const <String>[
        'Every change made here since the last GitHub snapshot'
      ],
      confirmLabel: 'Restore snapshot',
    );
    if (!confirm || !mounted) return;
    await _triggerBotControl('github-restore');
  }

  Future<void> _approveServer(String id) async {
    final bool confirm = await showNamedLossConfirm(
      context,
      title: 'Approve this server?',
      message:
          'The server joins the whitelist and can use MoonStomper right away. Its members can sign up for events and upload screenshots.',
      confirmLabel: 'Approve server',
      danger: false,
    );
    if (!confirm || !mounted) return;
    try {
      await ApiClient.instance.post(
        ApiEndpoints.guildSettings(id),
        body: <String, dynamic>{'status': 'approved'},
      );
      await _loadOwnerData();
    } catch (_) {}
  }

  Future<void> _blockServer(String id) async {
    final bool confirm = await showNamedLossConfirm(
      context,
      title: 'Block this server?',
      message:
          'The server is removed from the whitelist at once. Its members lose access and see a short blocked notice.',
      losses: const <String>[
        'Bot replies, event sign-ups and reward uploads for every member of this server',
      ],
      confirmLabel: 'Block server',
    );
    if (!confirm || !mounted) return;
    try {
      await ApiClient.instance.post(
        ApiEndpoints.guildSettings(id),
        body: <String, dynamic>{'status': 'blocked'},
      );
      await _loadOwnerData();
    } catch (_) {}
  }

  @override
  Widget build(BuildContext context) {
    return Column(
      children: [
        Padding(
          padding: AppSpacing.pageHeader,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Align(
                alignment: Alignment.centerLeft,
                child: AppButton(
                  label: 'Admin tools',
                  variant: AppButtonVariant.secondary,
                  onPressed: () => context.push('/me/owner-tools'),
                ),
              ),
              const SizedBox(height: 16),
              TabBar(
                controller: _tabController,
                indicatorColor: AppColors.gold,
                labelColor: AppColors.gold,
                unselectedLabelColor: AppColors.textMuted,
                isScrollable: true,
                tabAlignment: TabAlignment.start,
                tabs: const [
                  Tab(icon: Icon(Icons.shield, size: 18), text: 'Status'),
                  Tab(icon: Icon(Icons.dns, size: 18), text: 'Servers'),
                  Tab(icon: Icon(Icons.terminal, size: 18), text: 'Console'),
                  Tab(icon: Icon(Icons.storage, size: 18), text: 'Data'),
                  Tab(icon: Icon(Icons.cloud_sync, size: 18), text: 'Bot'),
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
                    _statusSection(),
                    OwnerServersTab(
                      servers: _servers,
                      onApprove: _approveServer,
                      onBlock: _blockServer,
                    ),
                    _consoleSection(),
                    _dataSection(),
                    Column(
                      children: <Widget>[
                        Expanded(
                          child: OwnerClusterTab(
                            health: _health,
                            onProbeCluster: () =>
                                _triggerBotControl('probe-cluster'),
                          ),
                        ),
                        Padding(
                          padding: AppSpacing.all16,
                          child: SizedBox(
                            width: double.infinity,
                            child: AppButton(
                              label: 'Open admin tools (node actions)',
                              variant: AppButtonVariant.secondary,
                              onPressed: () => context.push('/me/owner-tools'),
                            ),
                          ),
                        ),
                      ],
                    ),
                  ],
                ),
        ),
      ],
    );
  }
}
