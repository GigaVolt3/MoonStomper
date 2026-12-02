import 'package:flutter/material.dart';
import '../../core/api/api_client.dart';
import '../../core/api/api_endpoints.dart';
import '../../core/services/user_resolver_service.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_spacing.dart';
import '../../core/utils/formatters.dart';
import '../../widgets/app_badge.dart';
import '../../widgets/app_button.dart';

class WikiHistoryDialog extends StatefulWidget {
  final String pageId;
  final String pageTitle;
  final int currentVersion;
  final VoidCallback onRollback;

  const WikiHistoryDialog({
    super.key,
    required this.pageId,
    required this.pageTitle,
    required this.currentVersion,
    required this.onRollback,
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
          _versions = res
              .map((item) => Map<String, dynamic>.from(item as Map))
              .toList();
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
      setState(() {
        _errorMessage = 'Failed to load revisions: $e';
        _isLoading = false;
      });
    }
  }

  Future<void> _rollbackTo(int targetVersion) async {
    final bool? confirmed = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        backgroundColor: AppColors.darkBackground,
        title: Text('Rollback to Version $targetVersion?'),
        content: Text(
          'This will restore article content and blocks to Version $targetVersion. '
          'A new revision will be created recording this rollback.',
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
            child: const Text('Confirm Rollback'),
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
                  Text('Successfully rolled back to Version $targetVersion'),
              backgroundColor: AppColors.jade,
            ),
          );
          widget.onRollback();
          Navigator.pop(context);
        }
      }
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
              content: Text('Rollback request error: $e'),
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
                          style: const TextStyle(
                              fontSize: 12, color: AppColors.textSecondaryDark),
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
                style: const TextStyle(color: AppColors.crimson, fontSize: 13)),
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
                      style: const TextStyle(
                          fontSize: 12, color: AppColors.textSecondaryDark),
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                    ),
                  ],
                ),
              ),
              const SizedBox(width: 12),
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
