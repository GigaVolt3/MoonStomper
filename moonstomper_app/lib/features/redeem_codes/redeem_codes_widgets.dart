import 'package:flutter/material.dart';

import '../../core/theme/app_colors.dart';
import '../../core/theme/app_spacing.dart';
import '../../core/theme/app_typography.dart';
import '../../widgets/app_badge.dart';
import '../../widgets/app_button.dart';
import '../../widgets/app_card.dart';
import 'code_repository.dart';
import 'redeem_codes_logic.dart';

String formatCodeDate(String? iso) {
  if (iso == null || iso.isEmpty) return '';
  final DateTime? parsed = DateTime.tryParse(iso);
  if (parsed == null) return '';
  final DateTime local = parsed.toLocal();
  const List<String> months = <String>[
    'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
    'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
  ];
  return '${months[local.month - 1]} ${local.day}, ${local.year}';
}

String formatSyncTimestamp(String? iso) {
  if (iso == null || iso.isEmpty) return 'unknown';
  final DateTime? parsed = DateTime.tryParse(iso);
  if (parsed == null) return 'unknown';
  final DateTime local = parsed.toLocal();
  const List<String> months = <String>[
    'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
    'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
  ];
  final String hh = local.hour.toString().padLeft(2, '0');
  final String mm = local.minute.toString().padLeft(2, '0');
  return '${months[local.month - 1]} ${local.day}, $hh:$mm';
}

class CodesHeaderCard extends StatelessWidget {
  final int usedCount;
  final int totalCount;
  final int aggregateUsersUsed;
  final bool isGuest;
  final bool isOffline;
  final bool isStale;
  final int pendingQueueCount;
  final String? updatedAt;
  final int? savedAt;
  final bool refreshing;
  final VoidCallback onRefresh;
  final VoidCallback? onSignIn;

  const CodesHeaderCard({
    super.key,
    required this.usedCount,
    required this.totalCount,
    required this.aggregateUsersUsed,
    this.isGuest = false,
    required this.isOffline,
    required this.isStale,
    required this.pendingQueueCount,
    required this.updatedAt,
    this.savedAt,
    required this.refreshing,
    required this.onRefresh,
    this.onSignIn,
  });

  @override
  Widget build(BuildContext context) {
    final bool isDark = Theme.of(context).brightness == Brightness.dark;
    final Color mutedColor =
        isDark ? AppColors.textSecondaryDark : AppColors.textSecondaryLight;
    final double progress =
        totalCount > 0 ? (usedCount / totalCount).clamp(0.0, 1.0) : 0.0;

    return AppCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: <Widget>[
          Row(
            crossAxisAlignment: CrossAxisAlignment.center,
            children: <Widget>[
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: <Widget>[
                    Text(
                      'You used $usedCount of $totalCount',
                      style: Theme.of(context).textTheme.titleLarge?.copyWith(
                            color: AppColors.gold,
                            fontWeight: FontWeight.w700,
                          ),
                    ),
                    if (!isStale) ...<Widget>[
                      const SizedBox(height: 4),
                      Text(
                        updatedAt != null
                            ? 'Source updated ${formatSyncTimestamp(updatedAt)}'
                            : 'Waiting for source sync',
                        style: AppTypography.secondaryText.copyWith(
                          color: mutedColor,
                        ),
                      ),
                    ],
                  ],
                ),
              ),
              const SizedBox(width: AppSpacing.sm),
              IconButton(
                tooltip: 'Refresh codes',
                onPressed: refreshing ? null : onRefresh,
                icon: refreshing
                    ? const SizedBox(
                        width: 18,
                        height: 18,
                        child: CircularProgressIndicator(strokeWidth: 2),
                      )
                    : const Icon(Icons.refresh),
              ),
            ],
          ),
          const SizedBox(height: AppSpacing.sm),
          ClipRRect(
            borderRadius: BorderRadius.circular(4),
            child: LinearProgressIndicator(
              value: progress,
              minHeight: 6,
              backgroundColor:
                  isDark ? AppColors.darkBorder : AppColors.lightBorder,
              valueColor: AlwaysStoppedAnimation<Color>(AppColors.gold),
            ),
          ),
          if (isGuest) ...<Widget>[
            const SizedBox(height: AppSpacing.sm),
            Container(
              width: double.infinity,
              padding: AppSpacing.all12,
              decoration: BoxDecoration(
                color: AppColors.azure.withValues(alpha: 0.12),
                borderRadius: BorderRadius.circular(8),
                border: Border.all(
                  color: AppColors.azure.withValues(alpha: 0.35),
                ),
              ),
              child: Wrap(
                alignment: WrapAlignment.spaceBetween,
                crossAxisAlignment: WrapCrossAlignment.center,
                spacing: AppSpacing.sm,
                runSpacing: AppSpacing.xs,
                children: <Widget>[
                  const Text(
                    'Saved on this device only. Sign in to sync across web, PC, and Android.',
                    style: TextStyle(
                      fontSize: 14,
                      fontWeight: FontWeight.w500,
                    ),
                  ),
                  if (onSignIn != null)
                    AppButton(
                      label: 'Sign in',
                      icon: Icons.login,
                      variant: AppButtonVariant.primary,
                      onPressed: onSignIn,
                    ),
                ],
              ),
            ),
          ],
          if (isOffline) ...<Widget>[
            const SizedBox(height: AppSpacing.sm),
            Container(
              width: double.infinity,
              padding: AppSpacing.all12,
              decoration: BoxDecoration(
                color: AppColors.azure.withValues(alpha: 0.12),
                borderRadius: BorderRadius.circular(8),
                border: Border.all(
                  color: AppColors.azure.withValues(alpha: 0.35),
                ),
              ),
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: <Widget>[
                  Icon(Icons.cloud_off, size: 18, color: AppColors.azure),
                  const SizedBox(width: AppSpacing.xs),
                  Expanded(
                    child: Text(
                      savedAt != null
                          ? 'Last known list - offline. Saved ${formatSyncTimestamp(DateTime.fromMillisecondsSinceEpoch(savedAt!).toIso8601String())}. Copying still works; queued actions will sync.'
                          : 'Last known list - offline. Copying still works; queued actions will sync.',
                      style: const TextStyle(
                        fontSize: 14,
                        fontWeight: FontWeight.w500,
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ],
          if (!isOffline && (pendingQueueCount > 0 || aggregateUsersUsed > 0)) ...<Widget>[
            const SizedBox(height: AppSpacing.sm),
            Wrap(
              spacing: AppSpacing.sm,
              runSpacing: AppSpacing.xs,
              children: <Widget>[
                if (pendingQueueCount > 0)
                  AppBadge(
                    label: '$pendingQueueCount pending sync',
                    variant: AppBadgeVariant.azure,
                    icon: Icons.sync,
                  ),
                if (aggregateUsersUsed > 0)
                  AppBadge(
                    label: '$aggregateUsersUsed players tracking',
                    variant: AppBadgeVariant.violet,
                    icon: Icons.people_outline,
                  ),
              ],
            ),
          ],
          if (isStale) ...<Widget>[
            const SizedBox(height: AppSpacing.sm),
            Container(
              width: double.infinity,
              padding: AppSpacing.all12,
              decoration: BoxDecoration(
                color: AppColors.gold.withValues(alpha: 0.12),
                borderRadius: BorderRadius.circular(8),
                border: Border.all(
                  color: AppColors.gold.withValues(alpha: 0.4),
                ),
              ),
              child: Text(
                'Source last updated ${formatSyncTimestamp(updatedAt)} — showing last known codes.',
                style: TextStyle(
                  color: AppColors.gold,
                  fontSize: 14,
                  fontWeight: FontWeight.w600,
                ),
              ),
            ),
          ],
        ],
      ),
    );
  }
}

class CodesQuickCopyCarousel extends StatelessWidget {
  final RedeemCodeEntry? entry;
  final RedeemCodeEntry? lastCopiedEntry;
  final String positionLabel;
  final bool isNew;
  final bool isDone;
  final bool hasActiveCodes;
  final bool canPrevious;
  final bool canNext;
  final bool isBusy;
  final VoidCallback onCopyAndAdvance;
  final VoidCallback onPrevious;
  final VoidCallback onNext;
  final VoidCallback? onReportLast;

  const CodesQuickCopyCarousel({
    super.key,
    required this.entry,
    required this.lastCopiedEntry,
    required this.positionLabel,
    required this.isNew,
    required this.isDone,
    required this.hasActiveCodes,
    required this.canPrevious,
    required this.canNext,
    required this.isBusy,
    required this.onCopyAndAdvance,
    required this.onPrevious,
    required this.onNext,
    this.onReportLast,
  });

  @override
  Widget build(BuildContext context) {
    final bool isDark = Theme.of(context).brightness == Brightness.dark;
    final Color mutedColor =
        isDark ? AppColors.textSecondaryDark : AppColors.textSecondaryLight;
    final Color cardFill = isDone
        ? AppColors.jade.withValues(alpha: 0.12)
        : AppColors.gold.withValues(alpha: 0.12);
    final Color cardBorder = isDone
        ? AppColors.jade.withValues(alpha: 0.45)
        : AppColors.gold.withValues(alpha: 0.55);

    final RedeemCodeEntry? current = entry;
    final bool currentUsed = current?.isUsed ?? false;
    final bool currentReported =
        current != null && (current.isReported || current.isReportedExpired);
    final String reportLabel = lastCopiedEntry == null
        ? 'Copy a code first'
        : ((lastCopiedEntry!.isReported || lastCopiedEntry!.isReportedExpired)
            ? 'View report'
            : 'Report ${lastCopiedEntry!.code}');
    final bool canReportLast = lastCopiedEntry != null && onReportLast != null;

    return AppCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: <Widget>[
          Row(
            children: <Widget>[
              Expanded(
                child: Text(
                  positionLabel,
                  style: AppTypography.label13SemiBold.copyWith(
                    color: mutedColor,
                  ),
                ),
              ),
              if (isDone)
                AppBadge(
                  label: hasActiveCodes ? 'All done' : 'Empty',
                  variant: AppBadgeVariant.jade,
                )
              else if (currentUsed)
                const AppBadge(
                  label: 'Used',
                  variant: AppBadgeVariant.jade,
                )
              else if (currentReported)
                const AppBadge(
                  label: 'Reported',
                  variant: AppBadgeVariant.danger,
                )
              else if (isNew)
                const AppBadge(
                  label: 'New',
                  variant: AppBadgeVariant.cyan,
                )
              else
                const SizedBox.shrink(),
            ],
          ),
          const SizedBox(height: AppSpacing.sm),
          Material(
            color: Colors.transparent,
            child: InkWell(
              onTap: (isDone || isBusy) ? null : onCopyAndAdvance,
              borderRadius: BorderRadius.circular(12),
              child: Container(
                width: double.infinity,
                padding: const EdgeInsets.symmetric(
                  horizontal: 16,
                  vertical: 18,
                ),
                decoration: BoxDecoration(
                  color: cardFill,
                  borderRadius: BorderRadius.circular(12),
                  border: Border.all(color: cardBorder),
                ),
                child: Column(
                  children: <Widget>[
                    if (isDone && hasActiveCodes)
                      Row(
                        mainAxisAlignment: MainAxisAlignment.center,
                        children: <Widget>[
                          Icon(Icons.check, size: 20, color: AppColors.jade),
                          const SizedBox(width: 8),
                          Text(
                            'All done',
                            textAlign: TextAlign.center,
                            style: TextStyle(
                              fontSize: 20,
                              fontWeight: FontWeight.w800,
                              color: AppColors.jade,
                            ),
                          ),
                        ],
                      )
                    else
                      Text(
                        isDone ? 'No active codes' : current!.code,
                        textAlign: TextAlign.center,
                        style: TextStyle(
                          fontFamily: 'monospace',
                          fontSize: 20,
                          fontWeight: FontWeight.w800,
                          letterSpacing: 1.1,
                          color: isDone
                              ? AppColors.jade
                              : (isDark
                                  ? AppColors.textPrimaryDark
                                  : AppColors.textPrimaryLight),
                        ),
                      ),
                    const SizedBox(height: 6),
                    Text(
                      isDone
                          ? (hasActiveCodes
                              ? 'All active codes have been marked used. Unmark one below to copy again.'
                              : 'Check back later for newly synced codes.')
                          : (currentUsed
                              ? 'Tap to copy this code again'
                              : (currentReported
                                  ? 'Reported - your copy stays usable. Tap to copy it again.'
                                  : 'Tap to copy, mark used, and move to the next uncopied code')),
                      textAlign: TextAlign.center,
                      style: AppTypography.secondaryText.copyWith(
                        color: mutedColor,
                        fontSize: 14,
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),
          const SizedBox(height: AppSpacing.sm),
          Row(
            children: <Widget>[
              IconButton(
                tooltip: 'Previous code',
                onPressed: canPrevious ? onPrevious : null,
                icon: const Icon(Icons.chevron_left),
              ),
              const SizedBox(width: AppSpacing.xs),
              if (lastCopiedEntry == null)
                const Expanded(child: SizedBox.shrink())
              else
                Expanded(
                  child: AppButton(
                    label: reportLabel,
                    variant: AppButtonVariant.outline,
                    onPressed: canReportLast ? onReportLast : null,
                  ),
                ),
              const SizedBox(width: AppSpacing.xs),
              IconButton(
                tooltip: 'Next uncopied code',
                onPressed: canNext ? onNext : null,
                icon: const Icon(Icons.chevron_right),
              ),
            ],
          ),
        ],
      ),
    );
  }
}

class CodesFilterBar extends StatelessWidget {
  final CodeFilterTab activeTab;
  final int allCount;
  final int newCount;
  final int unusedCount;
  final int usedCount;
  final int reportedCount;
  final CodeSort activeSort;
  final TextEditingController searchController;
  final String searchQuery;
  final ValueChanged<CodeFilterTab> onTabChanged;
  final ValueChanged<CodeSort> onSortChanged;
  final ValueChanged<String> onSearchChanged;

  const CodesFilterBar({
    super.key,
    required this.activeTab,
    required this.allCount,
    required this.newCount,
    required this.unusedCount,
    required this.usedCount,
    required this.reportedCount,
    required this.activeSort,
    required this.searchController,
    required this.searchQuery,
    required this.onTabChanged,
    required this.onSortChanged,
    required this.onSearchChanged,
  });

  @override
  Widget build(BuildContext context) {
    return LayoutBuilder(
      builder: (BuildContext context, BoxConstraints constraints) {
        final bool wide = constraints.maxWidth >= 700;
        final Widget tabs = Wrap(
          spacing: AppSpacing.xs,
          runSpacing: AppSpacing.xs,
          children: <Widget>[
            _tabChip('All ($allCount)', CodeFilterTab.all),
            _tabChip('New ($newCount)', CodeFilterTab.newlyAdded),
            _tabChip('Not used ($unusedCount)', CodeFilterTab.unused),
            _tabChip('Used ($usedCount)', CodeFilterTab.used),
            _tabChip('Reported ($reportedCount)', CodeFilterTab.reported),
          ],
        );
        final Widget searchField = TextField(
          controller: searchController,
          onChanged: onSearchChanged,
          decoration: InputDecoration(
            hintText: 'Search codes…',
            prefixIcon: const Icon(Icons.search, size: 18),
            suffixIcon: searchQuery.isNotEmpty
                ? IconButton(
                    tooltip: 'Clear search',
                    icon: const Icon(Icons.clear, size: 18),
                    onPressed: () {
                      searchController.clear();
                      onSearchChanged('');
                    },
                  )
                : null,
            isDense: true,
            border: OutlineInputBorder(
              borderRadius: BorderRadius.circular(10),
            ),
          ),
        );
        final String sortLabel = switch (activeSort) {
          CodeSort.newest => 'Newest',
          CodeSort.expiring => 'Expiring',
          CodeSort.az => 'A-Z',
        };
        final Widget sortButton = PopupMenuButton<CodeSort>(
          tooltip: 'Sort codes',
          onSelected: onSortChanged,
          itemBuilder: (BuildContext menuContext) => <PopupMenuEntry<CodeSort>>[
            const PopupMenuItem<CodeSort>(
                value: CodeSort.newest, child: Text('Newest')),
            const PopupMenuItem<CodeSort>(
                value: CodeSort.expiring, child: Text('Expiring')),
            const PopupMenuItem<CodeSort>(
                value: CodeSort.az, child: Text('A-Z')),
          ],
          child: Container(
            constraints: const BoxConstraints(minHeight: 48),
            padding: const EdgeInsets.symmetric(horizontal: 12),
            alignment: Alignment.center,
            decoration: BoxDecoration(
              borderRadius: BorderRadius.circular(10),
              border: Border.all(
                color: Theme.of(context).brightness == Brightness.dark
                    ? AppColors.darkBorder
                    : AppColors.lightBorder,
              ),
            ),
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: <Widget>[
                const Icon(Icons.sort, size: 18),
                const SizedBox(width: 6),
                Text('Sort: $sortLabel'),
                const Icon(Icons.arrow_drop_down, size: 18),
              ],
            ),
          ),
        );

        if (wide) {
          return Row(
            children: <Widget>[
              Expanded(child: tabs),
              const SizedBox(width: AppSpacing.md),
              SizedBox(width: 260, child: searchField),
              const SizedBox(width: AppSpacing.sm),
              sortButton,
            ],
          );
        }
        return Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: <Widget>[
            tabs,
            const SizedBox(height: AppSpacing.sm),
            Row(
              children: <Widget>[
                Expanded(child: searchField),
                const SizedBox(width: AppSpacing.sm),
                sortButton,
              ],
            ),
          ],
        );
      },
    );
  }

  Widget _tabChip(String label, CodeFilterTab tab) {
    final bool selected = activeTab == tab;
    return ChoiceChip(
      label: Text(label),
      selected: selected,
      onSelected: (_) => onTabChanged(tab),
    );
  }
}

class RedeemCodeCard extends StatelessWidget {
  final RedeemCodeEntry item;
  final bool isNew;
  final bool isSelected;
  final bool isBusy;
  final bool isGuest;
  final bool isQueued;
  final VoidCallback onSelect;
  final VoidCallback onCopy;
  final VoidCallback? onToggleUsed;
  final VoidCallback? onReportExpired;

  const RedeemCodeCard({
    super.key,
    required this.item,
    required this.isNew,
    required this.isSelected,
    required this.isBusy,
    this.isGuest = false,
    this.isQueued = false,
    required this.onSelect,
    required this.onCopy,
    this.onToggleUsed,
    this.onReportExpired,
  });

  @override
  Widget build(BuildContext context) {
    final bool isUsed = item.isUsed;
    final bool isReported = item.isReported || item.isReportedExpired;
    final bool isExpired = item.isExpired;
    final bool isDark = Theme.of(context).brightness == Brightness.dark;
    final Color mutedColor =
        isDark ? AppColors.textSecondaryDark : AppColors.textSecondaryLight;

    final String metaLine = _buildMetaLine();
    final _ExpiryChip? expiry = _expiryChip(item);
    final String note = isReported
        ? 'Reported ${formatCodeDate(item.reportedAt != null ? DateTime.fromMillisecondsSinceEpoch(item.reportedAt!).toIso8601String() : null)}. We are checking this code; your copy stays usable.'
        : (isQueued
            ? 'Queued - this mark sends when you reconnect. You keep your copy either way.'
            : (isGuest && !isUsed && !isExpired
                ? 'Copying works as a guest. Marking used saves on this device and syncs when you sign in.'
                : ''));

    return Opacity(
      opacity: isUsed || isExpired ? 0.76 : 1.0,
      child: AppCard(
        onTap: onSelect,
        borderColor: isSelected ? AppColors.gold : null,
        semanticLabel: 'Redeem code ${item.code}',
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: <Widget>[
            // The badges move under the code when there is no room beside it.
            SizedBox(
              width: double.infinity,
              child: Wrap(
              alignment: WrapAlignment.spaceBetween,
              crossAxisAlignment: WrapCrossAlignment.center,
              spacing: AppSpacing.xs,
              runSpacing: AppSpacing.xs,
              children: <Widget>[
                SelectableText(
                    item.code,
                    onTap: onSelect,
                    style: TextStyle(
                      fontFamily: 'monospace',
                      fontSize: 18,
                      fontWeight: FontWeight.w700,
                      letterSpacing: 0.8,
                      decoration: isUsed ? TextDecoration.lineThrough : null,
                    ),
                ),
                Wrap(
                  spacing: AppSpacing.xs,
                  runSpacing: AppSpacing.xs,
                  children: <Widget>[
                    if (isExpired)
                      const AppBadge(
                        label: 'Expired',
                        variant: AppBadgeVariant.muted,
                      )
                    else if (isReported)
                      const AppBadge(
                        label: 'Reported',
                        variant: AppBadgeVariant.danger,
                      )
                    else if (isUsed)
                      const AppBadge(
                        label: 'Used',
                        variant: AppBadgeVariant.jade,
                      )
                    else if (isNew)
                      const AppBadge(
                        label: 'New',
                        variant: AppBadgeVariant.cyan,
                      )
                    else
                      const AppBadge(
                        label: 'Not used',
                        variant: AppBadgeVariant.info,
                      ),
                    if (expiry != null)
                      AppBadge(
                        label: expiry.label,
                        variant: expiry.variant,
                      ),
                    if (isQueued)
                      const AppBadge(
                        label: 'Queued',
                        variant: AppBadgeVariant.warning,
                        icon: Icons.schedule,
                      ),
                  ],
                ),
              ],
              ),
            ),
            const SizedBox(height: AppSpacing.xs),
            Text(
              metaLine,
              style: AppTypography.secondaryText.copyWith(
                color: mutedColor,
                fontSize: 12,
              ),
            ),
            if (note.isNotEmpty) ...<Widget>[
              const SizedBox(height: AppSpacing.xs),
              Text(
                note,
                style: AppTypography.secondaryText.copyWith(
                  color: mutedColor,
                  fontSize: 12,
                ),
              ),
            ],
            if (!isExpired) ...<Widget>[
              const SizedBox(height: AppSpacing.sm),
              Wrap(
                spacing: AppSpacing.sm,
                runSpacing: AppSpacing.sm,
                children: <Widget>[
                  AppButton(
                    label: 'Copy',
                    icon: Icons.copy,
                    variant: AppButtonVariant.secondary,
                    onPressed: onCopy,
                  ),
                  AppButton(
                    label: isUsed ? 'Undo' : (isQueued ? 'Queued' : 'Mark used'),
                    icon: isUsed ? Icons.check_circle : Icons.check_circle_outline,
                    variant: AppButtonVariant.secondary,
                    onPressed: isBusy ? null : onToggleUsed,
                  ),
                  AppButton(
                    label: isReported ? 'View report' : 'Report',
                    icon: Icons.flag_outlined,
                    variant: AppButtonVariant.ghost,
                    onPressed: isBusy ? null : onReportExpired,
                  ),
                ],
              ),
            ],
          ],
        ),
      ),
    );
  }

  static _ExpiryChip? _expiryChip(RedeemCodeEntry item) {
    if (item.isExpired) {
      return const _ExpiryChip('Expired', AppBadgeVariant.muted);
    }
    final DateTime? parsed = DateTime.tryParse(item.expiresAt ?? '');
    if (parsed == null) return null;
    final Duration left = parsed.difference(DateTime.now());
    // inDays rounds towards zero: an hour ago would still count as today.
    if (left.isNegative) {
      return const _ExpiryChip('Expired', AppBadgeVariant.danger);
    }
    if (left.inDays <= 7) {
      final int days = left.inHours <= 0 ? 0 : (left.inHours / 24).ceil();
      return _ExpiryChip(
        days <= 0 ? 'Expires today' : 'Expires in $days day${days == 1 ? '' : 's'}',
        AppBadgeVariant.warning,
      );
    }
    return null;
  }

  String _buildMetaLine() {
    final List<String> parts = <String>[];
    final String added = formatCodeDate(item.addedAt);
    if (added.isNotEmpty) parts.add('Added $added');
    if (item.isExpired) {
      final String expired = formatCodeDate(item.expiredAt);
      if (expired.isNotEmpty) parts.add('Expired $expired');
    } else {
      final String expires = formatCodeDate(item.expiresAt);
      parts.add(expires.isNotEmpty ? 'Expires $expires' : 'No expiry listed');
    }
    return parts.join(' · ');
  }
}

class _ExpiryChip {
  final String label;
  final AppBadgeVariant variant;

  const _ExpiryChip(this.label, this.variant);
}

class CodesStatePanel extends StatelessWidget {
  final IconData icon;
  final String title;
  final String message;
  final VoidCallback? onRetry;

  const CodesStatePanel({
    super.key,
    required this.icon,
    required this.title,
    required this.message,
    this.onRetry,
  });

  @override
  Widget build(BuildContext context) {
    return AppCard(
      padding: AppSpacing.all24,
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: <Widget>[
          Icon(icon, size: 36, color: AppColors.gold),
          const SizedBox(height: AppSpacing.sm),
          Text(
            title,
            textAlign: TextAlign.center,
            style: Theme.of(context).textTheme.titleMedium?.copyWith(
                  fontWeight: FontWeight.w700,
                ),
          ),
          const SizedBox(height: AppSpacing.xs),
          Text(
            message,
            textAlign: TextAlign.center,
            style: AppTypography.secondaryText,
          ),
          if (onRetry != null) ...<Widget>[
            const SizedBox(height: AppSpacing.md),
            AppButton(
              label: 'Try again',
              icon: Icons.refresh,
              onPressed: onRetry,
            ),
          ],
        ],
      ),
    );
  }
}
