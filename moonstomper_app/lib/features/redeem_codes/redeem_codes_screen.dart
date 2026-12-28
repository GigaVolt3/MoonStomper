import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:go_router/go_router.dart';

import '../../core/theme/app_colors.dart';
import '../../core/theme/app_spacing.dart';
import '../../core/theme/app_typography.dart';
import '../../state/auth_controller.dart';
import '../../widgets/app_button.dart';
import '../../widgets/app_overlay.dart';
import 'auto_claim.dart';
import 'auto_claim_card.dart';
import 'code_repository.dart';
import 'redeem_codes_logic.dart';
import 'redeem_codes_widgets.dart';

class RedeemCodesScreen extends StatefulWidget {
  final CodeRepository? repository;
  final RedeemCodesController? controller;
  final AutoClaimController? autoClaim;

  const RedeemCodesScreen({
    super.key,
    this.repository,
    this.controller,
    this.autoClaim,
  });

  @override
  State<RedeemCodesScreen> createState() => _RedeemCodesScreenState();
}

class _RedeemCodesScreenState extends State<RedeemCodesScreen> {
  late final AutoClaimController _claim =
      widget.autoClaim ?? AutoClaimController.instance;
  late final RedeemCodesController _controller;
  late final bool _ownsController;
  final TextEditingController _searchController = TextEditingController();
  late bool _wasAuthenticated;

  @override
  void initState() {
    super.initState();
    _wasAuthenticated = AuthController.instance.isAuthenticated;
    if (widget.controller != null) {
      _controller = widget.controller!;
      _ownsController = false;
    } else {
      // A run that goes on in the game keeps its list while this page is closed.
      final RedeemCodesController? running = _claim.activeBook;
      if (running != null) _claim.giveBackBook();
      _controller =
          running ?? RedeemCodesController(repository: widget.repository);
      _ownsController = true;
    }
    _controller.addListener(_onControllerChanged);
    AuthController.instance.addListener(_onAuthChanged);
    _controller.load();
  }

  @override
  void dispose() {
    AuthController.instance.removeListener(_onAuthChanged);
    _controller.removeListener(_onControllerChanged);
    if (_ownsController && !_claim.keepBook(_controller)) {
      _controller.dispose();
    }
    _searchController.dispose();
    super.dispose();
  }

  void _onControllerChanged() {
    if (mounted) setState(() {});
  }

  void _onAuthChanged() {
    final bool nowAuth = AuthController.instance.isAuthenticated;
    if (nowAuth != _wasAuthenticated) {
      _wasAuthenticated = nowAuth;
      _controller.load(forceRefresh: true);
    }
  }

  void _openSignIn() {
    if (GoRouter.maybeOf(context) != null) {
      context.go('/login?next=%2Fcodes');
    }
  }

  Future<void> _copyCode(String code) async {
    await Clipboard.setData(ClipboardData(text: code));
    _controller.selectCode(code);
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text('Copied $code'),
        duration: const Duration(seconds: 2),
      ),
    );
  }

  Future<void> _copyCarousel() async {
    final CarouselCopyResult res = await _controller.copyAndAdvanceCarousel(
      copyClipboard: (String code) => Clipboard.setData(ClipboardData(text: code)),
    );
    if (!mounted || res.copiedCode == null) return;
    if (res.error != null) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(res.error!),
          backgroundColor: AppColors.crimson,
        ),
      );
      return;
    }
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text(
          res.nextCode != null
              ? 'Copied ${res.copiedCode} · Next: ${res.nextCode}'
              : 'Copied ${res.copiedCode} · All done!',
        ),
        duration: const Duration(seconds: 2),
      ),
    );
  }

  Future<void> _copySelectedShortcut() async {
    if (_controller.carouselEntry != null) {
      await _copyCarousel();
      return;
    }
    final String? target = _controller.selectedCode ??
        (_controller.filteredActiveCodes.isNotEmpty
            ? _controller.filteredActiveCodes.first.code
            : null);
    if (target == null || target.isEmpty) return;
    await _copyCode(target);
  }

  Future<void> _toggleUsed(String code) async {
    final String? err = await _controller.toggleUsed(code);
    if (!mounted || err == null) return;
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text(err),
        backgroundColor: AppColors.crimson,
      ),
    );
  }

  Future<void> _reportCode(String code) async {
    if (_controller.isGuest) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: const Text('Sign in to report a code.'),
          backgroundColor: AppColors.surface,
          // A bar with a button stays forever unless told otherwise.
          persist: false,
          action: SnackBarAction(
            label: 'Sign in',
            textColor: AppColors.gold,
            onPressed: _openSignIn,
          ),
        ),
      );
      return;
    }

    RedeemCodeEntry? entry;
    for (final RedeemCodeEntry c in _controller.codes) {
      if (c.code == code) {
        entry = c;
        break;
      }
    }
    final String? reason = await showAppOverlay<String>(
      context,
      title: 'Report this code',
      child: _ReportCodeSheet(
        code: code,
        initialReason: entry?.reportReason ?? 'used',
      ),
    );
    if (!mounted || reason == null) return;

    final String? err = await _controller.reportExpired(code, reason: reason);
    if (!mounted) return;
    if (err != null) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(err),
          backgroundColor: AppColors.crimson,
        ),
      );
      return;
    }
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text(
          _controller.isOffline
              ? 'Report queued - will sync when online.'
              : 'Report sent. Thanks for helping keep codes clean.',
        ),
      ),
    );
  }

  bool _isTextInputFocused() {
    final BuildContext? focusCtx = FocusManager.instance.primaryFocus?.context;
    if (focusCtx == null) return false;
    if (focusCtx.widget is EditableText) return true;
    return focusCtx.findAncestorWidgetOfExactType<EditableText>() != null;
  }

  KeyEventResult _handleKeyEvent(FocusNode node, KeyEvent event) {
    if (event is! KeyDownEvent) return KeyEventResult.ignored;
    if (event.logicalKey != LogicalKeyboardKey.keyC) return KeyEventResult.ignored;
    final HardwareKeyboard hw = HardwareKeyboard.instance;
    final bool primaryModifier = hw.isControlPressed || hw.isMetaPressed;
    if (!primaryModifier || hw.isAltPressed || hw.isShiftPressed) {
      return KeyEventResult.ignored;
    }
    if (_isTextInputFocused()) return KeyEventResult.ignored;
    _copySelectedShortcut();
    return KeyEventResult.handled;
  }

  @override
  Widget build(BuildContext context) {
    return Focus(
      autofocus: false,
      onKeyEvent: _handleKeyEvent,
      child: SafeArea(
        child: RefreshIndicator(
          onRefresh: () => _controller.load(forceRefresh: true),
          child: _buildContent(),
        ),
      ),
    );
  }

  Widget _scrollBox(Widget child) {
    return ListView(
      physics: const AlwaysScrollableScrollPhysics(),
      padding: AppSpacing.all16,
      children: <Widget>[
        Center(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 1120),
            child: child,
          ),
        ),
      ],
    );
  }

  Widget _buildContent() {
    if (_controller.loading) {
      return _scrollBox(
        const Padding(
          padding: EdgeInsets.symmetric(vertical: 48),
          child: Center(child: CircularProgressIndicator()),
        ),
      );
    }

    if (_controller.isUnavailable) {
      return _scrollBox(
        const CodesStatePanel(
          icon: Icons.block,
          title: 'Redeem codes are currently unavailable',
          message: 'This feature is temporarily turned off. Check back later.',
        ),
      );
    }

    if (_controller.error != null && _controller.codes.isEmpty) {
      return _scrollBox(
        CodesStatePanel(
          icon: Icons.error_outline,
          title: 'Could not load redeem codes',
          message: _controller.error!,
          onRetry: () => _controller.load(forceRefresh: true),
        ),
      );
    }

    final List<RedeemCodeEntry> activeList = _controller.filteredActiveCodes;
    final List<RedeemCodeEntry> expiredList = _controller.filteredExpiredCodes;
    final bool nothingAtAll = _controller.activeTotalCount == 0 &&
        _controller.expiredCount == 0 &&
        _controller.searchQuery.isEmpty &&
        _controller.activeTab == CodeFilterTab.all;

    Widget box(Widget child) => Center(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 1120),
            child: child,
          ),
        );

    return LayoutBuilder(
      builder: (BuildContext context, BoxConstraints constraints) {
        final double inner = constraints.maxWidth - 32 < 1120
            ? constraints.maxWidth - 32
            : 1120;
        final int cols = inner >= 920 ? 2 : 1;
        return CustomScrollView(
          physics: const AlwaysScrollableScrollPhysics(),
          slivers: <Widget>[
            SliverToBoxAdapter(
              child: Padding(
                padding: const EdgeInsets.fromLTRB(16, 16, 16, 0),
                child: box(
                  Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: <Widget>[
                      CodesHeaderCard(
                        usedCount: _controller.usedActiveCount,
                        totalCount: _controller.activeTotalCount,
                        aggregateUsersUsed: _controller.stats.aggregateUsersUsed,
                        isGuest: _controller.isGuest,
                        isOffline: _controller.isOffline,
                        isStale: _controller.isStale,
                        pendingQueueCount: _controller.pendingActions.length,
                        updatedAt: _controller.updatedAt,
                        savedAt: _controller.savedAt,
                        refreshing: _controller.refreshing,
                        onRefresh: () => _controller.load(forceRefresh: true),
                        onSignIn: _openSignIn,
                      ),
                      const SizedBox(height: AppSpacing.md),
                      CodesQuickCopyCarousel(
                        entry: _controller.carouselEntry,
                        lastCopiedEntry: _controller.lastCopiedEntry,
                        positionLabel: _controller.carouselPositionLabel,
                        isNew: _controller.carouselEntry != null &&
                            _controller.isNewCode(_controller.carouselEntry!),
                        isDone: _controller.carouselEntry == null,
                        hasActiveCodes: _controller.allActiveCodes.isNotEmpty,
                        canPrevious: _controller.canCarouselPrevious,
                        canNext: _controller.canCarouselNext,
                        isBusy: _controller.carouselEntry != null &&
                            _controller.isCodeBusy(_controller.carouselEntry!.code),
                        onCopyAndAdvance: _copyCarousel,
                        onPrevious: () =>
                            _controller.moveCarousel(-1, preferUnused: false),
                        onNext: () => _controller.moveCarousel(1, preferUnused: true),
                        onReportLast: _controller.lastCopiedCode == null
                            ? null
                            : () => _reportCode(_controller.lastCopiedCode!),
                      ),
                      const SizedBox(height: AppSpacing.md),
                      AutoClaimCard(claim: _claim, book: _controller),
                      CodesFilterBar(
                        activeTab: _controller.activeTab,
                        allCount: _controller.activeTotalCount,
                        newCount: _controller.newActiveCount,
                        unusedCount: _controller.unusedActiveCount,
                        usedCount: _controller.usedActiveCount,
                        reportedCount: _controller.reportedActiveCount,
                        activeSort: _controller.sort,
                        searchController: _searchController,
                        searchQuery: _controller.searchQuery,
                        onTabChanged: _controller.setTab,
                        onSortChanged: _controller.setSort,
                        onSearchChanged: _controller.setSearchQuery,
                      ),
                    ],
                  ),
                ),
              ),
            ),
            const SliverToBoxAdapter(child: SizedBox(height: AppSpacing.md)),
            if (_controller.activeTab != CodeFilterTab.expired) ...<Widget>[
              if (activeList.isEmpty &&
                  (_controller.activeTab != CodeFilterTab.all ||
                      expiredList.isEmpty))
                SliverToBoxAdapter(
                  child: Padding(
                    padding: const EdgeInsets.symmetric(horizontal: 16),
                    child: box(
                      CodesStatePanel(
                        icon: nothingAtAll
                            ? Icons.confirmation_number_outlined
                            : (_controller.searchQuery.isNotEmpty
                                ? Icons.search_off
                                : Icons.filter_list_off),
                        title: nothingAtAll
                            ? 'No codes yet'
                            : (_controller.searchQuery.isNotEmpty
                                ? 'No codes match this search'
                                : 'No codes in this filter'),
                        message: nothingAtAll
                            ? 'New codes appear here when events and rewards are posted. You can read the wiki in the meantime, or check back after the next event.'
                            : (_controller.searchQuery.isNotEmpty
                                ? 'Try clearing your search, or switch to All to see every code.'
                                : 'You have no codes here yet. Try All, or refresh to check for new event codes.'),
                        onRetry: nothingAtAll
                            ? () => _controller.load(forceRefresh: true)
                            : null,
                      ),
                    ),
                  ),
                )
              else if (activeList.isNotEmpty)
                _sliverCards(activeList, isExpiredSection: false, cols: cols),
            ],
            if (_controller.activeTab == CodeFilterTab.all &&
                expiredList.isNotEmpty) ...<Widget>[
              SliverToBoxAdapter(
                child: Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 16),
                  child: box(
                    InkWell(
                      onTap: () => _controller.setExpiredExpanded(
                          !_controller.expiredExpanded),
                      child: Padding(
                        padding: const EdgeInsets.symmetric(vertical: 12),
                        child: Row(
                          children: <Widget>[
                            Expanded(
                              child: Text('Expired codes (${expiredList.length})'),
                            ),
                            Icon(_controller.expiredExpanded
                                ? Icons.expand_less
                                : Icons.expand_more),
                          ],
                        ),
                      ),
                    ),
                  ),
                ),
              ),
              if (_controller.expiredExpanded)
                _sliverCards(expiredList, isExpiredSection: true, cols: cols),
            ] else if (_controller.activeTab == CodeFilterTab.expired &&
                expiredList.isNotEmpty)
              _sliverCards(expiredList, isExpiredSection: true, cols: cols)
            else if (_controller.activeTab == CodeFilterTab.expired &&
                expiredList.isEmpty)
              const SliverToBoxAdapter(
                child: Padding(
                  padding: EdgeInsets.symmetric(horizontal: 16),
                  child: CodesStatePanel(
                    icon: Icons.history,
                    title: 'No expired codes',
                    message: 'No archived codes match your search.',
                  ),
                ),
              ),
            SliverToBoxAdapter(
              child: Padding(
                padding: AppSpacing.all16,
                child: Text(
                  'Codes mirrored from yar.gg (codes.yar.gg)',
                  textAlign: TextAlign.center,
                  style: AppTypography.secondaryText.copyWith(fontSize: 12),
                ),
              ),
            ),
          ],
        );
      },
    );
  }

  Widget _sliverCards(
    List<RedeemCodeEntry> items, {
    required bool isExpiredSection,
    required int cols,
  }) {
    final int rows = (items.length + cols - 1) ~/ cols;
    return SliverList.builder(
      itemCount: rows,
      itemBuilder: (BuildContext context, int row) {
        final int start = row * cols;
        final int end = (start + cols).clamp(0, items.length);
        final List<RedeemCodeEntry> chunk = items.sublist(start, end);
        return Padding(
          padding: const EdgeInsets.fromLTRB(16, 0, 16, AppSpacing.sm),
          child: Center(
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 1120),
              child: cols == 1
                  ? _buildItemCard(chunk.first, isExpiredSection)
                  : Row(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: <Widget>[
                        Expanded(child: _buildItemCard(chunk[0], isExpiredSection)),
                        const SizedBox(width: AppSpacing.md),
                        Expanded(
                          child: chunk.length > 1
                              ? _buildItemCard(chunk[1], isExpiredSection)
                              : const SizedBox(),
                        ),
                      ],
                    ),
            ),
          ),
        );
      },
    );
  }

  Widget _buildItemCard(RedeemCodeEntry item, bool isExpiredSection) {
    final bool queued = _controller.pendingActions
        .any((PendingCodeAction a) => a.code == item.code);
    return RedeemCodeCard(
      item: item,
      isNew: _controller.isNewCode(item),
      isSelected: _controller.selectedCode == item.code,
      isBusy: _controller.isCodeBusy(item.code),
      isGuest: _controller.isGuest,
      isQueued: queued,
      onSelect: () => _controller.selectCode(item.code),
      onCopy: () => _copyCode(item.code),
      onToggleUsed: isExpiredSection ? null : () => _toggleUsed(item.code),
      onReportExpired: isExpiredSection ? null : () => _reportCode(item.code),
    );
  }

}

/// One report sheet: plain reasons in a radiogroup, then a gold Send report.
/// Pops the chosen reason id (or null when cancelled).
class _ReportCodeSheet extends StatefulWidget {
  final String code;
  final String initialReason;

  const _ReportCodeSheet({
    required this.code,
    required this.initialReason,
  });

  @override
  State<_ReportCodeSheet> createState() => _ReportCodeSheetState();
}

class _ReportCodeSheetState extends State<_ReportCodeSheet> {
  late String _reason;

  @override
  void initState() {
    super.initState();
    _reason = codeReportReasons
            .any((CodeReportReason r) => r.id == widget.initialReason)
        ? widget.initialReason
        : 'expired';
  }

  @override
  Widget build(BuildContext context) {
    final bool isDark = Theme.of(context).brightness == Brightness.dark;
    final Color mutedColor =
        isDark ? AppColors.textSecondaryDark : AppColors.textSecondaryLight;
    return SingleChildScrollView(
      child: Padding(
        padding: const EdgeInsets.fromLTRB(20, 4, 20, 20),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: <Widget>[
            SelectableText(
              widget.code,
              style: const TextStyle(
                fontFamily: 'monospace',
                fontSize: 16,
                fontWeight: FontWeight.w700,
                letterSpacing: 0.8,
              ),
            ),
            const SizedBox(height: AppSpacing.xs),
            Text(
              'Reporting hides this code for review by the team. Your own copy stays usable and nothing is deleted for you.',
              style: AppTypography.secondaryText.copyWith(color: mutedColor),
            ),
            const SizedBox(height: AppSpacing.sm),
            Semantics(
              label: 'Reason for reporting',
              child: RadioGroup<String>(
                groupValue: _reason,
                onChanged: (String? value) {
                  if (value != null) setState(() => _reason = value);
                },
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: codeReportReasons.map((CodeReportReason reason) {
                    return RadioListTile<String>(
                      value: reason.id,
                      title: Text(reason.label),
                      subtitle: Text(reason.help),
                      contentPadding: EdgeInsets.zero,
                      visualDensity: VisualDensity.compact,
                    );
                  }).toList(),
                ),
              ),
            ),
            const SizedBox(height: AppSpacing.md),
            AppButton(
              label: 'Send report',
              icon: Icons.send,
              onPressed: () => Navigator.of(context).pop(_reason),
            ),
            const SizedBox(height: AppSpacing.xs),
            AppButton(
              label: 'Cancel',
              variant: AppButtonVariant.ghost,
              onPressed: () => Navigator.of(context).pop(),
            ),
          ],
        ),
      ),
    );
  }
}
