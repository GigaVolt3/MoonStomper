import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:go_router/go_router.dart';

import '../../core/theme/app_colors.dart';
import '../../core/theme/app_spacing.dart';
import '../../core/theme/app_typography.dart';
import '../../state/auth_controller.dart';
import 'code_repository.dart';
import 'redeem_codes_logic.dart';
import 'redeem_codes_widgets.dart';

class RedeemCodesScreen extends StatefulWidget {
  final CodeRepository? repository;
  final RedeemCodesController? controller;

  const RedeemCodesScreen({
    super.key,
    this.repository,
    this.controller,
  });

  @override
  State<RedeemCodesScreen> createState() => _RedeemCodesScreenState();
}

class _RedeemCodesScreenState extends State<RedeemCodesScreen> {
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
      _controller = RedeemCodesController(repository: widget.repository);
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
    if (_ownsController) {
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

  Future<void> _reportExpired(String code) async {
    final bool wasGuest = _controller.isGuest;
    final String? err = await _controller.reportExpired(code);
    if (!mounted) return;
    if (err != null) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(err),
          backgroundColor:
              wasGuest ? AppColors.darkSurface : AppColors.crimson,
          action: wasGuest
              ? SnackBarAction(
                  label: 'Sign in',
                  textColor: AppColors.gold,
                  onPressed: _openSignIn,
                )
              : null,
        ),
      );
      return;
    }
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text(
          _controller.isOffline
              ? 'Report queued — will sync when online.'
              : 'Reported $code as expired.',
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
          child: SingleChildScrollView(
            physics: const AlwaysScrollableScrollPhysics(),
            padding: AppSpacing.all16,
            child: Center(
              child: ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 1120),
                child: _buildContent(),
              ),
            ),
          ),
        ),
      ),
    );
  }

  Widget _buildContent() {
    if (_controller.loading) {
      return const Padding(
        padding: EdgeInsets.symmetric(vertical: 48),
        child: Center(child: CircularProgressIndicator()),
      );
    }

    if (_controller.isUnavailable) {
      return const CodesStatePanel(
        icon: Icons.block,
        title: 'Redeem codes are currently unavailable',
        message: 'This feature is temporarily turned off. Check back later.',
      );
    }

    if (_controller.error != null && _controller.codes.isEmpty) {
      return CodesStatePanel(
        icon: Icons.error_outline,
        title: 'Could not load redeem codes',
        message: _controller.error!,
        onRetry: () => _controller.load(forceRefresh: true),
      );
    }

    final List<RedeemCodeEntry> activeList = _controller.filteredActiveCodes;
    final List<RedeemCodeEntry> expiredList = _controller.filteredExpiredCodes;

    return Column(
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
              : () => _reportExpired(_controller.lastCopiedCode!),
        ),
        const SizedBox(height: AppSpacing.md),
        CodesFilterBar(
          activeTab: _controller.activeTab,
          allCount: _controller.activeTotalCount,
          unusedCount: _controller.unusedActiveCount,
          usedCount: _controller.usedActiveCount,
          expiredCount: _controller.expiredCount,
          searchController: _searchController,
          searchQuery: _controller.searchQuery,
          onTabChanged: _controller.setTab,
          onSearchChanged: _controller.setSearchQuery,
        ),
        const SizedBox(height: AppSpacing.md),
        if (_controller.activeTab != CodeFilterTab.expired) ...<Widget>[
          if (activeList.isEmpty &&
              (_controller.activeTab != CodeFilterTab.all ||
                  expiredList.isEmpty))
            const CodesStatePanel(
              icon: Icons.confirmation_number_outlined,
              title: 'No matching codes',
              message: 'Try clearing your search or switching tabs.',
            )
          else if (activeList.isNotEmpty)
            _buildCardGrid(
              activeList,
              isExpiredSection: false,
            ),
        ],
        if ((_controller.activeTab == CodeFilterTab.all ||
                _controller.activeTab == CodeFilterTab.expired) &&
            expiredList.isNotEmpty) ...<Widget>[
          const SizedBox(height: AppSpacing.md),
          _buildExpiredSection(expiredList),
        ] else if (_controller.activeTab == CodeFilterTab.expired &&
            expiredList.isEmpty)
          const CodesStatePanel(
            icon: Icons.history,
            title: 'No expired codes',
            message: 'No archived codes match your search.',
          ),
        const SizedBox(height: AppSpacing.lg),
        Text(
          'Codes mirrored from yar.gg (codes.yar.gg)',
          textAlign: TextAlign.center,
          style: AppTypography.secondaryText.copyWith(fontSize: 12),
        ),
      ],
    );
  }

  Widget _buildCardGrid(
    List<RedeemCodeEntry> items, {
    required bool isExpiredSection,
  }) {
    return LayoutBuilder(
      builder: (BuildContext context, BoxConstraints constraints) {
        final int cols = constraints.maxWidth >= 920
            ? 2
            : 1;
        if (cols == 1) {
          return Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: items.map((RedeemCodeEntry item) {
              return Padding(
                padding: const EdgeInsets.only(bottom: AppSpacing.sm),
                child: _buildItemCard(item, isExpiredSection),
              );
            }).toList(),
          );
        }
        final double width = (constraints.maxWidth - AppSpacing.md) / 2;
        return Wrap(
          spacing: AppSpacing.md,
          runSpacing: AppSpacing.sm,
          children: items.map((RedeemCodeEntry item) {
            return SizedBox(
              width: width,
              child: _buildItemCard(item, isExpiredSection),
            );
          }).toList(),
        );
      },
    );
  }

  Widget _buildItemCard(RedeemCodeEntry item, bool isExpiredSection) {
    return RedeemCodeCard(
      item: item,
      isNew: _controller.isNewCode(item),
      isSelected: _controller.selectedCode == item.code,
      isBusy: _controller.isCodeBusy(item.code),
      onSelect: () => _controller.selectCode(item.code),
      onCopy: () => _copyCode(item.code),
      onToggleUsed: isExpiredSection ? null : () => _toggleUsed(item.code),
      onReportExpired: isExpiredSection ? null : () => _reportExpired(item.code),
    );
  }

  Widget _buildExpiredSection(List<RedeemCodeEntry> expiredList) {
    if (_controller.activeTab == CodeFilterTab.expired) {
      return _buildCardGrid(expiredList, isExpiredSection: true);
    }
    return ExpansionTile(
      initiallyExpanded: _controller.expiredExpanded,
      onExpansionChanged: _controller.setExpiredExpanded,
      title: Text('Expired codes (${expiredList.length})'),
      childrenPadding: const EdgeInsets.only(top: AppSpacing.sm),
      children: <Widget>[
        _buildCardGrid(expiredList, isExpiredSection: true),
      ],
    );
  }
}
