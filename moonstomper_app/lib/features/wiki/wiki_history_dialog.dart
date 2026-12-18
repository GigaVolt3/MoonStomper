import 'dart:convert';

import 'package:flutter/material.dart';
import '../../core/api/api_client.dart';
import '../../core/api/api_endpoints.dart';
import '../../core/services/user_resolver_service.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_spacing.dart';
import '../../core/utils/formatters.dart';
import '../../widgets/app_badge.dart';
import '../../widgets/app_button.dart';
import '../notifications/date_sort.dart';
import 'wiki_block_diff.dart';
import '../../core/theme/app_typography.dart';

class WikiHistoryDialog extends StatefulWidget {
  final String pageId;
  final String pageTitle;
  final int currentVersion;
  final String currentExcerpt;
  final VoidCallback onRollback;

  const WikiHistoryDialog({
    super.key,
    required this.pageId,
    required this.pageTitle,
    required this.currentVersion,
    required this.onRollback,
    this.currentExcerpt = '',
  });

  @override
  State<WikiHistoryDialog> createState() => _WikiHistoryDialogState();
}

class _WikiHistoryDialogState extends State<WikiHistoryDialog> {
  bool _isLoading = true;
  String? _errorMessage;
  List<Map<String, dynamic>> _versions = <Map<String, dynamic>>[];
  bool _isRollingBack = false;

  @override
  void initState() {
    super.initState();
    _fetchVersions();
  }

  Future<void> _fetchVersions() async {
    setState(() {
      _isLoading = true;
      _errorMessage = null;
    });

    try {
      final dynamic res = await ApiClient.instance
          .get(ApiEndpoints.wikiVersions(widget.pageId));
      if (res is List) {
        setState(() {
          _versions = sortMapRowsByDateDesc(
            res.map((item) => Map<String, dynamic>.from(item as Map)),
            keys: const <String>[
              'created_at',
              'createdAt',
              'updated_at',
              'updatedAt',
            ],
          );
          _isLoading = false;
        });
      } else if (res is Map && res['error'] != null) {
        setState(() {
          _errorMessage = res['error'].toString();
          _isLoading = false;
        });
      } else {
        setState(() {
          _versions = <Map<String, dynamic>>[];
          _isLoading = false;
        });
      }
    } catch (e) {
        debugPrint(e.toString());
      setState(() {
        _errorMessage = 'Failed to load revisions. Try again.';
        _isLoading = false;
      });
    }
  }

  Future<void> _showChanges(int index) async {
    final Map<String, dynamic> version = _versions[index];
    final Map<String, dynamic>? previous =
        index + 1 < _versions.length ? _versions[index + 1] : null;
    try {
      final dynamic newerRes = await ApiClient.instance
          .get(ApiEndpoints.wikiVersionDetail(version['id'].toString()));
      final dynamic olderRes = previous == null
          ? null
          : await ApiClient.instance
              .get(ApiEndpoints.wikiVersionDetail(previous['id'].toString()));
      if (!mounted) return;
      final List<dynamic> newer = _snapshotBlocks(newerRes);
      final List<dynamic> older = _snapshotBlocks(olderRes);
      final List<WikiBlockDiffEntry> entries = diffWikiBlocks(older, newer);
      await showDialog<void>(
        context: context,
        builder: (ctx) => AlertDialog(
          backgroundColor: AppColors.darkBackground,
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(12),
            side: const BorderSide(color: AppColors.darkBorder),
          ),
          title: Text(
            previous == null
                ? 'Changes in v${version['version']}'
                : 'v${previous['version']} \u2192 v${version['version']}',
            style: const TextStyle(fontSize: 16),
          ),
          content: SizedBox(
            width: 520,
            height: 360,
            child: _blockDiffList(entries),
          ),
          actions: <Widget>[
            TextButton(
              onPressed: () => Navigator.pop(ctx),
              child: const Text('Close'),
            ),
          ],
        ),
      );
    } catch (_) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('Could not load the block changes for this version.'),
          backgroundColor: AppColors.crimson,
        ),
      );
    }
  }

  List<dynamic> _snapshotBlocks(dynamic response) {
    if (response is! Map) return const <dynamic>[];
    final dynamic raw = response['snapshot_blocks'];
    if (raw is List) return raw;
    if (raw is String && raw.isNotEmpty) {
      try {
        final dynamic parsed = jsonDecode(raw);
        if (parsed is List) return parsed;
      } catch (_) {}
    }
    return const <dynamic>[];
  }

  Widget _blockDiffList(List<WikiBlockDiffEntry> entries) {
    if (entries.isEmpty) {
      return const Center(
        child: Text(
          'No block snapshot recorded for these versions, so there is nothing to compare.',
          textAlign: TextAlign.center,
          style: TextStyle(color: AppColors.textMutedDark, fontSize: 13),
        ),
      );
    }
    final Map<String, int> summary = summarizeBlockDiff(entries);
    final List<WikiBlockDiffEntry> changed = entries
        .where((WikiBlockDiffEntry e) => e.status != 'unchanged')
        .toList();
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: <Widget>[
        Text(
          '${summary['added']} added, ${summary['removed']} removed, '
          '${summary['changed']} changed, ${summary['unchanged']} unchanged',
          style: AppTypography.caption12Secondary,
        ),
        const SizedBox(height: 8),
        Expanded(
          child: changed.isEmpty
              ? const Center(
                  child: Text(
                    'No block changes between these versions.',
                    style: TextStyle(color: AppColors.textMutedDark, fontSize: 13),
                  ),
                )
              : ListView.separated(
                  itemCount: changed.length,
                  separatorBuilder: (_, __) => const SizedBox(height: 6),
                  itemBuilder: (context, i) {
                    final WikiBlockDiffEntry entry = changed[i];
                    final Color color = entry.status == 'added'
                        ? AppColors.jade
                        : entry.status == 'removed'
                            ? AppColors.crimson
                            : AppColors.gold;
                    final String symbol = entry.status == 'added'
                        ? '+'
                        : entry.status == 'removed'
                            ? '\u2212'
                            : '~';
                    return Container(
                      padding: AppSpacing.all10,
                      decoration: BoxDecoration(
                        color: color.withValues(alpha: 0.08),
                        borderRadius: BorderRadius.circular(6),
                        border: Border.all(color: color.withValues(alpha: 0.3)),
                      ),
                      child: Row(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: <Widget>[
                          Text(
                            symbol,
                            style: TextStyle(
                                color: color, fontWeight: FontWeight.bold),
                          ),
                          const SizedBox(width: 8),
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: <Widget>[
                                Text(
                                  entry.label,
                                  style: AppTypography.body13,
                                  maxLines: 2,
                                  overflow: TextOverflow.ellipsis,
                                ),
                                const SizedBox(height: 2),
                                Text(
                                  entry.type +
                                      (entry.changedKeys.isNotEmpty
                                          ? ' \u00b7 ${entry.changedKeys.join(', ')}'
                                          : ''),
                                  style: AppTypography.caption12Secondary,
                                ),
                              ],
                            ),
                          ),
                        ],
                      ),
                    );
                  },
                ),
        ),
      ],
    );
  }

  Future<void> _rollbackTo(int targetVersion) async {
    final String live = widget.currentExcerpt.trim();
    final String lost = live.isEmpty
        ? 'the current live text'
        : '"${live.length > 90 ? '${live.substring(0, 87)}...' : live}"';
    final bool? confirmed = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        backgroundColor: AppColors.darkBackground,
        title: Text('Roll back this page to v$targetVersion?'),
        content: Text(
          'This replaces the live text on ${widget.pageTitle} with v$targetVersion.\n\n'
          'What is lost from the live page: $lost.\n\n'
          'It stays in History, so you can restore it later.',
          style: const TextStyle(
              fontSize: 13.5, color: AppColors.textSecondaryDark),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx, false),
            child: const Text('Cancel'),
          ),
          ElevatedButton(
            style: ElevatedButton.styleFrom(
                backgroundColor: AppColors.crimson,
                foregroundColor: Colors.white),
            onPressed: () => Navigator.pop(ctx, true),
            child: Text('Confirm roll back to v$targetVersion'),
          ),
        ],
      ),
    );

    if (confirmed != true) return;

    setState(() => _isRollingBack = true);

    try {
      final dynamic res = await ApiClient.instance.post(
        ApiEndpoints.wikiRollback(widget.pageId),
        body: <String, dynamic>{'target_version': targetVersion},
      );

      if (mounted) {
        if (res is Map && res['error'] != null) {
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(
                content: Text('Rollback failed: ${res['error']}'),
                backgroundColor: AppColors.crimson),
          );
        } else {
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(
              content:
                  Text('Rolled back to version $targetVersion.'),
              backgroundColor: AppColors.jade,
            ),
          );
          widget.onRollback();
          Navigator.pop(context);
        }
      }
    } catch (e) {
              debugPrint(e.toString());
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
              content: Text('Rollback request error. Try again.'),
              backgroundColor: AppColors.crimson),
        );
      }
    } finally {
      if (mounted) {
        setState(() => _isRollingBack = false);
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    return Dialog(
      backgroundColor: AppColors.darkBackground,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(16),
        side: const BorderSide(color: AppColors.darkBorder),
      ),
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 720, maxHeight: 600),
        child: Padding(
          padding: AppSpacing.all24,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [

              Row(
                children: [
                  const Icon(Icons.history, color: AppColors.gold, size: 24),
                  const SizedBox(width: 10),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          'Revision History: ${widget.pageTitle}',
                          style: const TextStyle(
                              fontSize: 17, fontWeight: FontWeight.bold),
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                        ),
                        const SizedBox(height: 2),
                        Text(
                          'Current Active Version: v${widget.currentVersion}',
                          style: AppTypography.caption12Secondary,
                        ),
                      ],
                    ),
                  ),
                  IconButton(
                    icon: const Icon(Icons.close, size: 20),
                    onPressed: () => Navigator.pop(context),
                  ),
                ],
              ),
              const SizedBox(height: 16),
              const Divider(height: 1, color: AppColors.darkBorder),
              const SizedBox(height: 12),


              Expanded(
                child: _buildBody(),
              ),

              const SizedBox(height: 12),
              const Divider(height: 1, color: AppColors.darkBorder),
              const SizedBox(height: 12),


              Row(
                mainAxisAlignment: MainAxisAlignment.end,
                children: [
                  AppButton(
                    label: 'Close',
                    variant: AppButtonVariant.secondary,
                    onPressed: () => Navigator.pop(context),
                  ),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _buildBody() {
    if (_isLoading) {
      return const Center(
        child: CircularProgressIndicator(color: AppColors.gold),
      );
    }

    if (_errorMessage != null) {
      return Center(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            const Icon(Icons.error_outline, color: AppColors.crimson, size: 36),
            const SizedBox(height: 8),
            Text(_errorMessage!,
                style: AppTypography.body13Crimson),
            const SizedBox(height: 12),
            AppButton(
              label: 'Retry',
              icon: Icons.refresh,
              variant: AppButtonVariant.secondary,
              onPressed: _fetchVersions,
            ),
          ],
        ),
      );
    }

    if (_versions.isEmpty) {
      return const Center(
        child: Text(
          'No prior revision history recorded for this article.\nEdits and updates will automatically generate versions.',
          textAlign: TextAlign.center,
          style: TextStyle(
              color: AppColors.textMutedDark, fontSize: 13.5, height: 1.5),
        ),
      );
    }

    return ListView.separated(
      itemCount: _versions.length,
      separatorBuilder: (_, __) => const SizedBox(height: 8),
      itemBuilder: (context, index) {
        final Map<String, dynamic> v = _versions[index];
        final int verNum = (v['version'] as num?)?.toInt() ?? (index + 1);
        final String rawChangedBy = v['changed_by']?.toString() ?? 'Scholar';
        final String changedBy =
            UserResolverService.resolve(rawChangedBy, fallback: 'Editor');
        final String reason = v['reason']?.toString() ?? 'Guide updated';
        final String? gameVer = v['game_version']?.toString();
        final dynamic createdAtRaw = v['created_at'];
        DateTime? createdAt;
        if (createdAtRaw is num) {
          createdAt = DateTime.fromMillisecondsSinceEpoch(createdAtRaw.toInt());
        } else if (createdAtRaw != null) {

          createdAt = DateTime.tryParse(createdAtRaw.toString());
        }

        final bool isCurrent = verNum == widget.currentVersion;

        return Container(
          padding: AppSpacing.all12,
          decoration: BoxDecoration(
            color: isCurrent ? AppColors.darkCardHover : AppColors.darkSurface,
            borderRadius: BorderRadius.circular(8),
            border: Border.all(
              color: isCurrent
                  ? AppColors.gold.withValues(alpha: 0.6)
                  : AppColors.darkBorder,
            ),
          ),
          child: Row(
            children: [
              AppBadge(
                label: 'v$verNum',
                variant:
                    isCurrent ? AppBadgeVariant.gold : AppBadgeVariant.muted,
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        Text(
                          'Edited by $changedBy',
                          style: const TextStyle(
                              fontWeight: FontWeight.bold, fontSize: 13),
                        ),
                        if (gameVer != null && gameVer.isNotEmpty) ...[
                          const SizedBox(width: 8),
                          AppBadge(
                              label: 'Patch $gameVer',
                              variant: AppBadgeVariant.azure),
                        ],
                        if (createdAt != null) ...[
                          const Spacer(),
                          Text(
                            Formatters.timeAgo(createdAt),
                            style: const TextStyle(
                                fontSize: 11.5, color: AppColors.textMutedDark),
                          ),
                        ],
                      ],
                    ),
                    const SizedBox(height: 4),
                    Text(
                      reason.isNotEmpty ? reason : 'No edit summary specified',
                      style: AppTypography.caption12Secondary,
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                    ),
                  ],
                ),
              ),
              const SizedBox(width: 12),
              if (index + 1 < _versions.length)
                TextButton.icon(
                  icon: const Icon(Icons.difference_outlined,
                      size: 15, color: AppColors.azure),
                  label: const Text('Changes',
                      style: TextStyle(color: AppColors.azure, fontSize: 12)),
                  onPressed: () => _showChanges(index),
                ),
              if (isCurrent)
                const AppBadge(label: 'ACTIVE', variant: AppBadgeVariant.jade)
              else
                AppButton(
                  label: 'Rollback',
                  icon: Icons.restore,
                  variant: AppButtonVariant.secondary,
                  isLoading: _isRollingBack,
                  onPressed: () => _rollbackTo(verNum),
                ),
            ],
          ),
        );
      },
    );
  }
}
