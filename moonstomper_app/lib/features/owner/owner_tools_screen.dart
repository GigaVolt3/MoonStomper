import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../core/api/api_client.dart';
import '../../core/api/api_endpoints.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_spacing.dart';
import '../../widgets/app_button.dart';
import '../../widgets/app_card.dart';
import '../../widgets/app_overlay.dart';
import '../../widgets/app_snackbar.dart';
import 'owner_tools_parsers.dart';
import '../../core/theme/app_typography.dart';



class OwnerToolsScreen extends StatefulWidget {
  const OwnerToolsScreen({super.key});

  @override
  State<OwnerToolsScreen> createState() => _OwnerToolsScreenState();
}

class _OwnerToolsScreenState extends State<OwnerToolsScreen> {
  final TextEditingController _commandController = TextEditingController();
  final TextEditingController _tableController = TextEditingController();
  final TextEditingController _searchController = TextEditingController();

  List<String> _columns = <String>[];
  List<Map<String, dynamic>> _rows = <Map<String, dynamic>>[];
  int _page = 1;
  int _totalPages = 1;
  List<String> _nodes = <String>[];
  bool _loadingTable = false;
  bool _loadingCluster = false;
  bool _runningCommand = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    _loadCluster();
    _loadTable();
  }

  @override
  void dispose() {
    _commandController.dispose();
    _tableController.dispose();
    _searchController.dispose();
    super.dispose();
  }

  void _toast(String message, {bool isError = false}) {
    if (!mounted) return;
    showAppSnackBar(context, message, isError: isError);
  }

  Future<void> _loadTable({String? table, int? page}) async {
    final String name = (table ?? _tableController.text).trim();
    if (name.isEmpty) return;
    if (!mounted) return;
    setState(() {
      _loadingTable = true;
      _error = null;
    });
    try {
      String path = ApiEndpoints.databaseTable('memory', name);
      final String search = _searchController.text.trim();
      final int targetPage = page ?? 1;
      final List<String> query = <String>[
        'page=$targetPage',
        'limit=15',
        if (search.isNotEmpty) 'search=${Uri.encodeComponent(search)}',
      ];
      path += '?${query.join('&')}';
      final dynamic res =
          await ApiClient.instance.get(path, useCache: false);
      if (!mounted) return;
      setState(() {
        _columns = OwnerToolsParsers.columns(res);
        _rows = OwnerToolsParsers.rows(res);
        _page = OwnerToolsParsers.page(res);
        _totalPages = OwnerToolsParsers.totalPages(res);
        _tableController.text = name;
        _loadingTable = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _error = e.toString().replaceFirst('Exception: ', '');
        _loadingTable = false;
      });
    }
  }

  Future<void> _loadCluster() async {
    if (!mounted) return;
    setState(() => _loadingCluster = true);
    try {
      final dynamic res = await ApiClient.instance.get(
        ApiEndpoints.clusterTelemetry,
        useCache: false,
      );
      if (!mounted) return;
      setState(() {
        _nodes = OwnerToolsParsers.nodeIds(res);
        _loadingCluster = false;
      });
    } catch (e) {
      debugPrint(e.toString());
      if (!mounted) return;
      setState(() => _loadingCluster = false);
      _toast('Cluster telemetry unavailable. Try again.', isError: true);
    }
  }

  Future<void> _runCommand() async {
    final String command = _commandController.text.trim();
    if (command.isEmpty) return;
    if (!mounted) return;
    final bool confirm = await showNamedLossConfirm(
      context,
      title: 'Run this command?',
      message:
          'The command below runs as the bot, with full permissions. Read it back before you confirm.',
      readback: command,
      losses: <String>[
        'Anything this command changes or deletes',
      ],
      confirmLabel: 'Run command',
    );
    if (!confirm || !mounted) return;
    setState(() => _runningCommand = true);
    try {
      final dynamic res = await ApiClient.instance.post(
        ApiEndpoints.ownerConsoleExec,
        body: <String, dynamic>{'command': command},
      );
      if (!mounted) return;
      await _showResultDialog('Command output', res);
    } catch (e) {
      debugPrint(e.toString());
      _toast('Command failed. Try again.', isError: true);
    } finally {
      if (mounted) setState(() => _runningCommand = false);
    }
  }

  Future<void> _export(String format) async {
    final String table = _tableController.text.trim();
    if (table.isEmpty) return;
    try {
      final dynamic res = await ApiClient.instance.get(
        ApiEndpoints.databaseExport('memory', table, format),
        useCache: false,
      );
      if (!mounted) return;
      await _showResultDialog('$table export ($format)', res);
    } catch (e) {
      debugPrint(e.toString());
      _toast('Export failed. Try again.', isError: true);
    }
  }

  Future<void> _showResultDialog(String title, dynamic res) async {
    if (!mounted) return;
    await showDialog<void>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(title),
        content: SizedBox(
          width: 460,
          height: 380,
          child: SingleChildScrollView(
            child: SelectableText(
              res?.toString() ?? 'No output.',
              style: const TextStyle(fontFamily: 'monospace', fontSize: 12),
            ),
          ),
        ),
        actions: <Widget>[
          TextButton(
            onPressed: () {
              Clipboard.setData(ClipboardData(text: res?.toString() ?? ''));
              Navigator.of(ctx).pop();
            },
            child: const Text('Copy & close'),
          ),
          TextButton(
            onPressed: () => Navigator.of(ctx).pop(),
            child: const Text('Close'),
          ),
        ],
      ),
    );
  }

  Future<void> _powerAction(String nodeId, String action) async {
    final Map<String, ({String title, String message, List<String> losses})> copy =
        <String, ({String title, String message, List<String> losses})>{
      'wake': (
        title: 'Wake $nodeId?',
        message: 'The node starts and catches up with the database. This takes about a minute and restarts hosting charges for this node.',
        losses: const <String>[],
      ),
      'resume': (
        title: 'Resume $nodeId?',
        message: 'The node starts taking jobs again and works through the queued uploads.',
        losses: const <String>[],
      ),
      'suspend': (
        title: 'Suspend $nodeId?',
        message: 'The node stops taking jobs. Queued uploads wait. Chat keeps running on the primary node.',
        losses: const <String>['Jobs this node was running', 'Uploads waiting in this node\'s queue'],
      ),
      'restart': (
        title: 'Restart $nodeId?',
        message: 'Jobs on this node pause for under a minute while it redeploys its current commit.',
        losses: const <String>['In-flight jobs on this node during the restart'],
      ),
    };
    final entry = copy[action];
    if (entry == null) return;
    final bool confirm = await showNamedLossConfirm(
      context,
      title: entry.title,
      message: entry.message,
      losses: entry.losses,
      confirmLabel: '${action[0].toUpperCase()}${action.substring(1)} node',
      danger: action == 'suspend' || action == 'restart',
    );
    if (!confirm || !mounted) return;
    try {
      await ApiClient.instance.post(ApiEndpoints.clusterPower(action, nodeId));
      _toast('$action requested for $nodeId.');
      await _loadCluster();
    } catch (e) {
      debugPrint(e.toString());
      _toast('Failed to $action node. Try again.', isError: true);
    }
  }

  Future<void> _nodeDetails(String nodeId) async {
    try {
      final List<dynamic> results = await Future.wait<dynamic>(<Future<dynamic>>[
        ApiClient.instance.get(ApiEndpoints.clusterNodeDetails(nodeId)),
        ApiClient.instance.get(ApiEndpoints.clusterNodeLogs(nodeId)),
      ]);
      if (!mounted) return;
      final List<String> logs = OwnerToolsParsers.logLines(results[1]);
      await showDialog<void>(
        context: context,
        builder: (ctx) => AlertDialog(
          title: Text('Node $nodeId'),
          content: SizedBox(
            width: 520,
            height: 420,
            child: SingleChildScrollView(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: <Widget>[
                  SelectableText(
                    results[0]?.toString() ?? 'No details.',
                    style: const TextStyle(
                        fontFamily: 'monospace', fontSize: 12),
                  ),
                  const SizedBox(height: 16),
                  const Text('Recent logs',
                      style: AppTypography.bold),
                  const SizedBox(height: 8),
                  SelectableText(
                    logs.isEmpty ? 'No log lines in range.' : logs.join('\n'),
                    style: const TextStyle(
                        fontFamily: 'monospace', fontSize: 12),
                  ),
                ],
              ),
            ),
          ),
          actions: <Widget>[
            TextButton(
              onPressed: () => Navigator.of(ctx).pop(),
              child: const Text('Close'),
            ),
          ],
        ),
      );
    } catch (e) {
      debugPrint(e.toString());
      _toast('Failed to load node details. Try again.', isError: true);
    }
  }

  Future<void> _gitHubAction(bool restore) async {
    final bool confirm = await showNamedLossConfirm(
      context,
      title: restore ? 'Restore from GitHub?' : 'Sync to GitHub?',
      message: restore
          ? 'The live database is replaced with the latest snapshot from the configured GitHub store.'
          : 'A fresh snapshot of the current database is pushed to the configured GitHub store.',
      losses: restore
          ? const <String>[
              'Every change made here since the last GitHub snapshot',
              'Local tables that are not in the snapshot',
            ]
          : const <String>[],
      confirmLabel: restore ? 'Restore snapshot' : 'Sync now',
      danger: restore,
    );
    if (!confirm || !mounted) return;
    try {
      final dynamic res = await ApiClient.instance.post(
        ApiEndpoints.botControl(restore ? 'github-restore' : 'github-sync'),
      );
      final bool failed = res is Map && (res['error'] != null || res['success'] == false);
      final String detail = res is Map ? '${res['error'] ?? res['message'] ?? ''}' : '';
      _toast(
        failed
            ? (detail.isNotEmpty ? detail : 'GitHub action did not finish.')
            : (restore ? 'Restore dispatched.' : 'Sync dispatched.'),
        isError: failed,
      );
    } catch (e) {
      debugPrint(e.toString());
      _toast('GitHub action failed. Try again.', isError: true);
    }
  }

  @override
  Widget build(BuildContext context) {
    return DefaultTabController(
      length: 3,
      child: SafeArea(
        child: Column(
          children: <Widget>[
            const TabBar(
              isScrollable: true,
              tabAlignment: TabAlignment.start,
              tabs: <Widget>[
                Tab(text: 'Console', icon: Icon(Icons.terminal, size: 18)),
                Tab(text: 'Database', icon: Icon(Icons.table_chart, size: 18)),
                Tab(text: 'Bot servers', icon: Icon(Icons.cloud, size: 18)),
              ],
            ),
            Expanded(
              child: TabBarView(
                children: <Widget>[
                  _consoleTab(),
                  _databaseTab(),
                  _clusterTab(),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _consoleTab() {
    return ListView(
      padding: AppSpacing.all16,
      children: <Widget>[
        AppCard(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: <Widget>[
              const Text('Console',
                  style: AppTypography.heading16Bold),
              const SizedBox(height: 6),
              const Text(
                'Backend allowlist: git, ls, ps, cat, echo, whoami. Destructive shell commands are rejected by the server.',
                style: AppTypography.caption12,
              ),
              const SizedBox(height: 12),
              TextField(
                controller: _commandController,
                decoration: const InputDecoration(
                  labelText: 'Command',
                  hintText: 'git status',
                ),
                onSubmitted: (_) => _runCommand(),
              ),
              const SizedBox(height: 12),
              AppButton(
                label: 'Execute',
                icon: Icons.play_arrow,
                isLoading: _runningCommand,
                onPressed: _runCommand,
              ),
            ],
          ),
        ),
        const SizedBox(height: 16),
        AppCard(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: <Widget>[
              const Text('GitHub backup',
                  style: AppTypography.heading16Bold),
              const SizedBox(height: 12),
              Wrap(
                spacing: 8,
                children: <Widget>[
                  AppButton(
                    label: 'Sync to GitHub',
                    icon: Icons.cloud_upload,
                    variant: AppButtonVariant.secondary,
                    onPressed: () => _gitHubAction(false),
                  ),
                  AppButton(
                    label: 'Restore from GitHub',
                    icon: Icons.cloud_download,
                    variant: AppButtonVariant.danger,
                    onPressed: () => _gitHubAction(true),
                  ),
                ],
              ),
            ],
          ),
        ),
      ],
    );
  }

  Widget _databaseTab() {
    return Column(
      children: <Widget>[
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 16, 16, 8),
          child: Row(
            children: <Widget>[
              Expanded(
                child: TextField(
                  controller: _tableController,
                  decoration: const InputDecoration(
                    labelText: 'Table name',
                    hintText: 'events',
                  ),
                  onSubmitted: (String value) => _loadTable(table: value),
                ),
              ),
              const SizedBox(width: 8),
              IconButton(
                icon: const Icon(Icons.search),
                onPressed: () => _loadTable(table: _tableController.text),
              ),
            ],
          ),
        ),
        Padding(
          padding: AppSpacing.h16,
          child: LayoutBuilder(
            builder: (BuildContext context, BoxConstraints box) {
              final Widget search = TextField(
                controller: _searchController,
                decoration: const InputDecoration(
                  labelText: 'Search rows',
                ),
                onSubmitted: (_) => _loadTable(),
              );
              final Widget exports = Wrap(
                spacing: 8,
                runSpacing: 8,
                children: <Widget>[
                  AppButton(
                    label: 'JSON',
                    icon: Icons.download,
                    variant: AppButtonVariant.outline,
                    onPressed: () => _export('json'),
                  ),
                  AppButton(
                    label: 'CSV',
                    icon: Icons.download,
                    variant: AppButtonVariant.outline,
                    onPressed: () => _export('csv'),
                  ),
                ],
              );
              // Phones: the search field gets its own line.
              if (box.maxWidth < 480) {
                return Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: <Widget>[
                    search,
                    const SizedBox(height: 8),
                    exports,
                  ],
                );
              }
              return Row(
                children: <Widget>[
                  Expanded(child: search),
                  const SizedBox(width: 8),
                  exports,
                ],
              );
            },
          ),
        ),
        if (_error != null)
          Padding(
            padding: AppSpacing.all16,
            child: Text(_error!, style: TextStyle(color: AppColors.crimson)),
          ),
        if (_loadingTable)
          const Expanded(child: Center(child: CircularProgressIndicator()))
        else
          Expanded(
            child: _columns.isEmpty
                ? const Center(child: Text('Enter a table name to browse rows.'))
                : ListView(
                    padding: AppSpacing.all16,
                    children: <Widget>[
                      SingleChildScrollView(
                        scrollDirection: Axis.horizontal,
                        child: DataTable(
                          columns: _columns
                              .map((String c) => DataColumn(label: Text(c)))
                              .toList(),
                          rows: _rows
                              .map(
                                (Map<String, dynamic> row) => DataRow(
                                  cells: _columns
                                      .map(
                                        (String col) => DataCell(
                                          SizedBox(
                                            width: 180,
                                            child: Text(
                                              row[col]?.toString() ?? '—',
                                              maxLines: 2,
                                              overflow: TextOverflow.ellipsis,
                                            ),
                                          ),
                                        ),
                                      )
                                      .toList(),
                                ),
                              )
                              .toList(),
                        ),
                      ),
                      const SizedBox(height: 12),
                      Row(
                        mainAxisAlignment: MainAxisAlignment.center,
                        children: <Widget>[
                          IconButton(
                            icon: const Icon(Icons.chevron_left),
                            onPressed: _page > 1
                                ? () => _loadTable(page: _page - 1)
                                : null,
                          ),
                          Text('Page $_page / $_totalPages'),
                          IconButton(
                            icon: const Icon(Icons.chevron_right),
                            onPressed: _page < _totalPages
                                ? () => _loadTable(page: _page + 1)
                                : null,
                          ),
                        ],
                      ),
                    ],
                  ),
          ),
      ],
    );
  }

  Widget _clusterTab() {
    if (_loadingCluster) {
      return const Center(child: CircularProgressIndicator());
    }
    if (_nodes.isEmpty) {
      return RefreshIndicator(
        onRefresh: _loadCluster,
        child: ListView(
          children: const <Widget>[
            Padding(
              padding: AppSpacing.all24,
              child: Text('No cluster nodes reported.'),
            ),
          ],
        ),
      );
    }
    return RefreshIndicator(
      onRefresh: _loadCluster,
      child: ListView.builder(
        padding: AppSpacing.all16,
        itemCount: _nodes.length,
        itemBuilder: (BuildContext context, int index) {
          final String nodeId = _nodes[index];
          return Padding(
            padding: AppSpacing.bottom10,
            child: AppCard(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: <Widget>[
                  Text(nodeId,
                      style: AppTypography.bold),
                  const SizedBox(height: 8),
                  Wrap(
                    spacing: 6,
                    children: <Widget>[
                      AppButton(
                        label: 'Details',
                        icon: Icons.info_outline,
                        variant: AppButtonVariant.outline,
                        onPressed: () => _nodeDetails(nodeId),
                      ),
                      for (final String action in <String>[
                        'wake',
                        'resume',
                        'suspend',
                        'restart'
                      ])
                        AppButton(
                          label: action,
                          icon: Icons.power_settings_new,
                          variant: action == 'suspend' || action == 'restart'
                              ? AppButtonVariant.danger
                              : AppButtonVariant.secondary,
                          onPressed: () => _powerAction(nodeId, action),
                        ),
                    ],
                  ),
                ],
              ),
            ),
          );
        },
      ),
    );
  }
}
