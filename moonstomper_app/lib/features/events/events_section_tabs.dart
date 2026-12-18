import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_spacing.dart';

/// Top pill tab strip shared by the Events and Tournaments views:
/// Events / Tournaments / Guild Rewards.
class EventsSectionTabs extends StatefulWidget {
  const EventsSectionTabs({
    super.key,
    required this.activeSegment,
    this.onEventsTap,
    this.onTournamentsTap,
    this.onGuildRewardsTap,
  });

  /// 'events' or 'tournaments'.
  final String activeSegment;
  final VoidCallback? onEventsTap;
  final VoidCallback? onTournamentsTap;
  final VoidCallback? onGuildRewardsTap;

  @override
  State<EventsSectionTabs> createState() => _EventsSectionTabsState();
}

class _EventsSectionTabsState extends State<EventsSectionTabs> {
  static const List<String> _segments = <String>[
    'events',
    'tournaments',
    'guild-rewards',
  ];
  final Map<String, GlobalKey> _pillKeys = <String, GlobalKey>{
    for (final String segment in _segments) segment: GlobalKey(),
  };
  final GlobalKey _scrollKey = GlobalKey();
  final ScrollController _scrollController = ScrollController();

  @override
  void initState() {
    super.initState();
    _scheduleEnsureActive();
  }

  @override
  void dispose() {
    _scrollController.dispose();
    super.dispose();
  }

  @override
  void didUpdateWidget(covariant EventsSectionTabs oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.activeSegment != widget.activeSegment) {
      _scheduleEnsureActive();
    }
  }

  void _scheduleEnsureActive() {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted) return;
      final BuildContext? activeContext =
          _pillKeys[widget.activeSegment]?.currentContext;
      if (activeContext == null || !activeContext.mounted) return;
      final RenderObject? pillObject = activeContext.findRenderObject();
      if (pillObject is! RenderBox || !pillObject.hasSize) return;
      final RenderObject? scrollObject =
          _scrollKey.currentContext?.findRenderObject();
      if (scrollObject is! RenderBox || !scrollObject.hasSize) return;
      if (!_scrollController.hasClients) return;
      final Offset pillCenter = scrollObject.globalToLocal(
        pillObject.localToGlobal(
          Offset(pillObject.size.width / 2, pillObject.size.height / 2),
        ),
      );
      final double target = (_scrollController.offset +
              pillCenter.dx -
              scrollObject.size.width / 2)
          .clamp(0.0, _scrollController.position.maxScrollExtent)
          .toDouble();
      _scrollController.animateTo(
        target,
        duration: const Duration(milliseconds: 200),
        curve: Curves.easeOutCubic,
      );
    });
  }

  void _handleTap(BuildContext context, String segment) {
    if (widget.activeSegment == segment) return;
    switch (segment) {
      case 'events':
        if (widget.onEventsTap != null) {
          widget.onEventsTap!();
          return;
        }
        final GoRouter? router = GoRouter.maybeOf(context);
        if (router == null) return;
        if (router.canPop()) {
          router.pop();
        } else {
          router.go('/events');
        }
        return;
      case 'tournaments':
        if (widget.onTournamentsTap != null) {
          widget.onTournamentsTap!();
          return;
        }
        GoRouter.maybeOf(context)?.push('/events/tournaments');
        return;
      case 'guild-rewards':
        if (widget.onGuildRewardsTap != null) {
          widget.onGuildRewardsTap!();
          return;
        }
        GoRouter.maybeOf(context)?.go('/me/guild-rewards');
        return;
    }
  }

  @override
  Widget build(BuildContext context) {
    return SingleChildScrollView(
      key: _scrollKey,
      controller: _scrollController,
      scrollDirection: Axis.horizontal,
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: <Widget>[
          for (int i = 0; i < _segments.length; i++) ...<Widget>[
            KeyedSubtree(
              key: _pillKeys[_segments[i]],
              child: _pill(
                context,
                _segments[i],
                switch (_segments[i]) {
                  'events' => 'Events',
                  'tournaments' => 'Tournaments',
                  _ => 'Guild Rewards',
                },
              ),
            ),
            if (i < _segments.length - 1) const SizedBox(width: 6),
          ],
        ],
      ),
    );
  }

  Widget _pill(BuildContext context, String segment, String label) {
    final bool selected = widget.activeSegment == segment;
    return InkWell(
      key: ValueKey<String>('events-section-tab-$segment'),
      onTap: () => _handleTap(context, segment),
      borderRadius: BorderRadius.circular(999),
      child: AnimatedContainer(
        duration: const Duration(milliseconds: 160),
        padding: AppSpacing.h12v8,
        decoration: BoxDecoration(
          color: selected ? AppColors.gold : AppColors.panelInk,
          borderRadius: BorderRadius.circular(999),
          border: Border.all(
            color: selected ? AppColors.gold : AppColors.darkBorder,
          ),
        ),
        child: Text(
          label,
          style: TextStyle(
            fontSize: 12.5,
            fontWeight: selected ? FontWeight.w700 : FontWeight.w600,
            color: selected ? AppColors.onAccent : AppColors.textSecondaryDark,
          ),
        ),
      ),
    );
  }
}
