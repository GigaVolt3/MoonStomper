import 'package:flutter/material.dart';

import '../../core/api/api_client.dart';
import '../../core/api/api_endpoints.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_spacing.dart';
import '../../widgets/app_button.dart';
import '../../widgets/app_card.dart';
import '../../widgets/app_snackbar.dart';
import '../../models/wiki_model.dart';
import '../notifications/date_sort.dart';
import 'wiki_admin_parsers.dart';
import '../../core/theme/app_typography.dart';




class WikiAdminScreen extends StatefulWidget {
  const WikiAdminScreen({super.key});

  @override
  State<WikiAdminScreen> createState() => _WikiAdminScreenState();
}

class _WikiAdminScreenState extends State<WikiAdminScreen> {
  Map<String, dynamic> _stats = <String, dynamic>{};
  Map<String, dynamic> _aiStats = <String, dynamic>{};
  List<Map<String, dynamic>> _changes = <Map<String, dynamic>>[];
  List<Map<String, dynamic>> _proposals = <Map<String, dynamic>>[];
  List<WikiPageModel> _pages = <WikiPageModel>[];
  List<WikiCategoryModel> _categories = <WikiCategoryModel>[];
  final TextEditingController _versionController = TextEditingController();
  bool _loading = true;
  String? _error;

  @override
  void initState() {
    super.initState();
    _loadAll();
  }

  @override
  void dispose() {
    _versionController.dispose();
    super.dispose();
  }

  Future<void> _loadAll() async {
    if (!mounted) return;
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final List<dynamic> results = await Future.wait<dynamic>(<Future<dynamic>>[
        ApiClient.instance.get(ApiEndpoints.wikiAdminStats, useCache: false),
        ApiClient.instance.get(ApiEndpoints.wikiAiStats, useCache: false),
        ApiClient.instance.get(ApiEndpoints.wikiAiProposals, useCache: false),
        ApiClient.instance.get(ApiEndpoints.wikiChanges, useCache: false),
        ApiClient.instance.get(ApiEndpoints.wikiPages, useCache: false),
        ApiClient.instance.get(ApiEndpoints.wikiCategories, useCache: false),
      ]);
      if (!mounted) return;
      final dynamic pagesRes = results[4];
      final dynamic catsRes = results[5];
      final List<dynamic> rawPages = pagesRes is List<dynamic>
          ? pagesRes
          : (pagesRes is Map<String, dynamic>
              ? (pagesRes['pages'] as List<dynamic>? ?? <dynamic>[])
              : <dynamic>[]);
      final List<dynamic> rawCats = catsRes is List<dynamic>
          ? catsRes
          : (catsRes is Map<String, dynamic>
              ? (catsRes['categories'] as List<dynamic>? ?? <dynamic>[])
              : <dynamic>[]);
      setState(() {
        _stats = WikiAdminParsers.stats(results[0]);
        _aiStats = WikiAdminParsers.stats(results[1]);
        const List<String> dateKeys = <String>[
          'created_at',
          'createdAt',
          'updated_at',
          'updatedAt',
        ];
        _proposals = sortMapRowsByDateDesc(
          WikiAdminParsers.rows(results[2], key: 'proposals'),
          keys: dateKeys,
        );
        _changes = sortMapRowsByDateDesc(
          WikiAdminParsers.rows(results[3]),
          keys: dateKeys,
        );
        _pages = rawPages
            .whereType<Map<String, dynamic>>()
            .map((Map<String, dynamic> p) => WikiPageModel.fromJson(p))
            .toList();
        _categories = rawCats
            .whereType<Map<String, dynamic>>()
            .map((Map<String, dynamic> c) => WikiCategoryModel.fromJson(c))
            .toList();
        _loading = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _error = e.toString().replaceFirst('Exception: ', '');
        _loading = false;
      });
    }
  }

  void _toast(String message, {bool isError = false}) {
    if (!mounted) return;
    showAppSnackBar(context, message, isError: isError);
  }

  Future<void> _approveChange(String id) async {
    try {
      await ApiClient.instance.post(ApiEndpoints.wikiChangeApprove(id));
      _toast('Change approved.');
      await _loadAll();
    } catch (e) {
      debugPrint(e.toString());
      _toast('Failed to approve. Try again.', isError: true);
    }
  }

  Future<void> _rejectChange(String id) async {
    final String? notes = await _prompt('Reject change', 'Optional reason');
    if (notes == null) return;
    try {
      await ApiClient.instance.post(
        ApiEndpoints.wikiChangeReject(id),
        body: <String, dynamic>{'notes': notes},
      );
      _toast('Change rejected.');
      await _loadAll();
    } catch (e) {
      debugPrint(e.toString());
      _toast('Failed to reject. Try again.', isError: true);
    }
  }

  Future<void> _proposalAction(String id, bool approve) async {
    String? notes;
    if (!approve) {
      notes = await _prompt('Reject proposal', 'Optional reason');
      if (notes == null) return;
    }
    try {
      await ApiClient.instance.post(
        approve
            ? ApiEndpoints.wikiAiApprove(id)
            : ApiEndpoints.wikiAiReject(id),
        body: approve
            ? <String, dynamic>{}
            : <String, dynamic>{'notes': notes ?? ''},
      );
      _toast(approve ? 'Proposal approved and published.' : 'Proposal rejected.');
      await _loadAll();
    } catch (e) {
      debugPrint(e.toString());
      _toast('Proposal action failed. Try again.', isError: true);
    }
  }

  Future<void> _reindex() async {
    try {
      await ApiClient.instance.post(ApiEndpoints.wikiAiReindex);
      _toast('Knowledge base reindexed.');
      await _loadAll();
    } catch (e) {
      debugPrint(e.toString());
      _toast('Reindex failed. Try again.', isError: true);
    }
  }

  Future<String?> _prompt(String title, String label) async {
    final TextEditingController controller = TextEditingController();
    try {
      return await showDialog<String>(
        context: context,
        builder: (ctx) => AlertDialog(
          title: Text(title),
          content: TextField(
            controller: controller,
            decoration: InputDecoration(labelText: label),
          ),
          actions: <Widget>[
            TextButton(
              onPressed: () => Navigator.of(ctx).pop(),
              child: const Text('Cancel'),
            ),
            TextButton(
              onPressed: () => Navigator.of(ctx).pop(controller.text),
              child: const Text('Continue'),
            ),
          ],
        ),
      );
    } finally {
      controller.dispose();
    }
  }

  Future<void> _showVersionDetail() async {
    final String? id = await _prompt('Version detail', 'Version row ID');
    if (id == null || id.trim().isEmpty) return;
    try {
      final dynamic res = await ApiClient.instance.get(
        ApiEndpoints.wikiVersionDetail(id.trim()),
        useCache: false,
      );
      if (!mounted) return;
      await showDialog<void>(
        context: context,
        builder: (ctx) => AlertDialog(
          title: Text('Version $id'),
          content: SizedBox(
            width: 420,
            height: 360,
            child: SingleChildScrollView(
              child: Text(
                res.toString(),
                style: const TextStyle(fontFamily: 'monospace', fontSize: 12),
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
      _toast('Failed to load version. Try again.', isError: true);
    }
  }

  Future<void> _saveOrder({required bool pages}) async {
    try {
      if (pages) {
        final List<Map<String, dynamic>> updates = <Map<String, dynamic>>[];
        for (int i = 0; i < _pages.length; i++) {
          updates.add(<String, dynamic>{
            'id': _pages[i].id.isNotEmpty ? _pages[i].id : _pages[i].slug,
            'sort_order': i + 1,
            'category': _pages[i].category,
          });
        }
        await ApiClient.instance.put(
          ApiEndpoints.wikiPagesBulkReorder,
          body: <String, dynamic>{'updates': updates},
        );
      } else {
        final List<Map<String, dynamic>> updates = <Map<String, dynamic>>[];
        for (int i = 0; i < _categories.length; i++) {
          updates.add(<String, dynamic>{
            'id': _categories[i].id,
            'sort_order': i + 1,
          });
        }
        await ApiClient.instance.put(
          ApiEndpoints.wikiCategoriesBulkReorder,
          body: <String, dynamic>{'updates': updates},
        );
      }
      _toast('Order saved.');
      await _loadAll();
    } catch (e) {
      debugPrint(e.toString());
      _toast('Failed to save order. Try again.', isError: true);
    }
  }

  void _move<T>(List<T> list, int index, bool up) {
    final int target = up ? index - 1 : index + 1;
    if (target < 0 || target >= list.length) return;
    setState(() {
      final T item = list.removeAt(index);
      list.insert(target, item);
    });
  }

  @override
  Widget build(BuildContext context) {
    if (_loading) {
      return const Center(child: CircularProgressIndicator());
    }
    if (_error != null) {
      return Center(
        child: Padding(
          padding: AppSpacing.all24,
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: <Widget>[
              const Icon(Icons.error_outline, size: 44, color: AppColors.crimson),
              const SizedBox(height: 12),
              Text('Could not load wiki admin: $_error',
                  textAlign: TextAlign.center),
              const SizedBox(height: 16),
              AppButton(label: 'Retry', icon: Icons.refresh, onPressed: _loadAll),
            ],
          ),
        ),
      );
    }

    return DefaultTabController(
      length: 5,
      child: SafeArea(
        child: Column(
          children: <Widget>[
            Padding(
              padding: AppSpacing.sectionHeader,
              child: Text(
                'Wiki Moderation',
                style: Theme.of(context).textTheme.headlineSmall?.copyWith(
                      fontWeight: FontWeight.bold,
                    ),
              ),
            ),
            const TabBar(
              isScrollable: true,
              tabs: <Widget>[
                Tab(text: 'Overview'),
                Tab(text: 'Pending Edits'),
                Tab(text: 'AI Knowledge'),
                Tab(text: 'Reorder'),
                Tab(text: 'Version'),
              ],
            ),
            Expanded(
              child: TabBarView(
                children: <Widget>[
                  _overviewTab(),
                  _changesTab(),
                  _aiTab(),
                  _reorderTab(),
                  _versionTab(),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _overviewTab() {
    final List<MapEntry<String, int>> stats = <String>[
      'totalPages',
      'pendingEdits',
      'outdatedPages',
      'activeContributors',
      'totalContributors',
      'totalEdits',
      'lockedPages',
      'categories',
    ].map((String key) => MapEntry<String, int>(
          key.replaceAll(RegExp(r'([a-z])([A-Z])'), r'$1 $2'),
          WikiAdminParsers.stat(_stats, key),
        )).toList();
    return GridView.builder(
      padding: AppSpacing.all16,
      gridDelegate: const SliverGridDelegateWithMaxCrossAxisExtent(
        maxCrossAxisExtent: 220,
        mainAxisExtent: 110,
        crossAxisSpacing: 12,
        mainAxisSpacing: 12,
      ),
      itemCount: stats.length,
      itemBuilder: (BuildContext context, int index) => AppCard(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: <Widget>[
            Text(stats[index].key, style: Theme.of(context).textTheme.bodySmall),
            const SizedBox(height: 8),
            Text(
              '${stats[index].value}',
              style: Theme.of(context).textTheme.headlineMedium?.copyWith(
                    color: AppColors.gold,
                    fontWeight: FontWeight.bold,
                  ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _changesTab() {
    if (_changes.isEmpty) {
      return const Center(child: Text('All caught up. No pending edits.'));
    }
    return ListView.builder(
      padding: AppSpacing.all16,
      itemCount: _changes.length,
      itemBuilder: (BuildContext context, int index) {
        final Map<String, dynamic> change = _changes[index];
        final String id = WikiAdminParsers.text(change, 'id');
        return Padding(
          padding: AppSpacing.bottom10,
          child: AppCard(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: <Widget>[
                Text(
                  WikiAdminParsers.text(change, 'guide_title', 'Untitled guide'),
                  style: AppTypography.bold,
                ),
                const SizedBox(height: 4),
                Text('by ${WikiAdminParsers.text(change, 'username', 'unknown')}'),
                const SizedBox(height: 8),
                Text('Reason: ${WikiAdminParsers.text(change, 'change_reason', 'none')}'),
                const SizedBox(height: 12),
                Row(
                  children: <Widget>[
                    TextButton(
                      onPressed: () => _rejectChange(id),
                      child: const Text('Reject'),
                    ),
                    AppButton(
                      label: 'Approve',
                      icon: Icons.check,
                      onPressed: () => _approveChange(id),
                    ),
                  ],
                ),
              ],
            ),
          ),
        );
      },
    );
  }

  Widget _aiTab() {
    final List<MapEntry<String, int>> stats = <String>[
      'totalEntities',
      'totalObservations',
      'pendingProposals',
      'approvedProposals',
    ].map((String key) => MapEntry<String, int>(
          key.replaceAll(RegExp(r'([a-z])([A-Z])'), r'$1 $2'),
          WikiAdminParsers.stat(_aiStats, key),
        )).toList();
    return ListView(
      padding: AppSpacing.all16,
      children: <Widget>[
        Wrap(
          spacing: 10,
          runSpacing: 10,
          children: stats
              .map(
                (MapEntry<String, int> entry) => SizedBox(
                  width: 180,
                  child: AppCard(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: <Widget>[
                        Text(entry.key,
                            style: Theme.of(context).textTheme.bodySmall),
                        Text('${entry.value}',
                            style: const TextStyle(
                                fontSize: 22, fontWeight: FontWeight.bold)),
                      ],
                    ),
                  ),
                ),
              )
              .toList(),
        ),
        const SizedBox(height: 16),
        Row(
          children: <Widget>[
            Text('Pending AI proposals (${_proposals.length})',
                style: Theme.of(context).textTheme.titleMedium),
            const Spacer(),
            IconButton(
              icon: const Icon(Icons.refresh),
              tooltip: 'Reindex knowledge base',
              onPressed: _reindex,
            ),
          ],
        ),
        const SizedBox(height: 8),
        if (_proposals.isEmpty)
          const AppCard(child: Text('All knowledge synchronized.'))
        else
          ..._proposals.map(
            (Map<String, dynamic> proposal) => Padding(
              padding: AppSpacing.bottom10,
              child: AppCard(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: <Widget>[
                    Text(
                      '${WikiAdminParsers.text(proposal, 'guide_title', 'Unknown guide')} -> '
                      '${WikiAdminParsers.text(proposal, 'field_target')}',
                      style: AppTypography.bold,
                    ),
                    const SizedBox(height: 6),
                    Text('Current: ${WikiAdminParsers.text(proposal, 'current_value')}'),
                    Text(
                      'Proposed: ${WikiAdminParsers.text(proposal, 'proposed_value')}',
                      style: const TextStyle(color: AppColors.jade),
                    ),
                    Text(
                      'Confidence: ${(WikiAdminParsers.confidence(proposal) * 100).round()}%',
                    ),
                    const SizedBox(height: 10),
                    Row(
                      children: <Widget>[
                        TextButton(
                          onPressed: () => _proposalAction(
                            WikiAdminParsers.text(proposal, 'id'),
                            false,
                          ),
                          child: const Text('Reject'),
                        ),
                        AppButton(
                          label: 'Approve & Bump',
                          icon: Icons.check,
                          onPressed: () => _proposalAction(
                            WikiAdminParsers.text(proposal, 'id'),
                            true,
                          ),
                        ),
                      ],
                    ),
                  ],
                ),
              ),
            ),
          ),
      ],
    );
  }

  Widget _reorderTab() {
    return ListView(
      padding: AppSpacing.all16,
      children: <Widget>[
        Text('Categories', style: Theme.of(context).textTheme.titleMedium),
        const SizedBox(height: 8),
        ...List<Widget>.generate(_categories.length, (int index) {
          return ListTile(
            leading: Text('${index + 1}'),
            title: Text(_categories[index].name),
            trailing: Row(
              mainAxisSize: MainAxisSize.min,
              children: <Widget>[
                IconButton(
                  icon: const Icon(Icons.arrow_upward),
                  onPressed: () => _move(_categories, index, true),
                ),
                IconButton(
                  icon: const Icon(Icons.arrow_downward),
                  onPressed: () => _move(_categories, index, false),
                ),
              ],
            ),
          );
        }),
        Align(
          alignment: Alignment.centerLeft,
          child: AppButton(
            label: 'Save category order',
            icon: Icons.save,
            variant: AppButtonVariant.secondary,
            onPressed: () => _saveOrder(pages: false),
          ),
        ),
        const SizedBox(height: 24),
        Text('Pages', style: Theme.of(context).textTheme.titleMedium),
        const SizedBox(height: 8),
        ...List<Widget>.generate(_pages.length, (int index) {
          return ListTile(
            leading: Text('${index + 1}'),
            title: Text(
              _pages[index].title,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
            ),
            trailing: Row(
              mainAxisSize: MainAxisSize.min,
              children: <Widget>[
                IconButton(
                  icon: const Icon(Icons.arrow_upward),
                  onPressed: () => _move(_pages, index, true),
                ),
                IconButton(
                  icon: const Icon(Icons.arrow_downward),
                  onPressed: () => _move(_pages, index, false),
                ),
              ],
            ),
          );
        }),
        Align(
          alignment: Alignment.centerLeft,
          child: AppButton(
            label: 'Save page order',
            icon: Icons.save,
            variant: AppButtonVariant.secondary,
            onPressed: () => _saveOrder(pages: true),
          ),
        ),
      ],
    );
  }

  Widget _versionTab() {
    return Center(
      child: Padding(
        padding: AppSpacing.all24,
        child: AppCard(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: <Widget>[
              const Icon(Icons.history, size: 44, color: AppColors.azure),
              const SizedBox(height: 12),
              const Text('Inspect a saved wiki version snapshot.'),
              const SizedBox(height: 16),
              TextField(
                controller: _versionController,
                decoration: const InputDecoration(
                  labelText: 'Version row ID',
                  hintText: 'e.g. 42',
                ),
              ),
              const SizedBox(height: 16),
              AppButton(
                label: 'Load version',
                icon: Icons.visibility,
                onPressed: _showVersionDetail,
              ),
            ],
          ),
        ),
      ),
    );
  }
}
