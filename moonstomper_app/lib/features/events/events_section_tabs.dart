import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_spacing.dart';

/// Top pill tab strip shared by the Events and Tournaments views:
/// Events / Tournaments / Guild Rewards.
class EventsSectionTabs extends StatelessWidget {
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

  void _handleTap(BuildContext context, String segment) {
    if (activeSegment == segment) return;
    switch (segment) {
      case 'events':
        if (onEventsTap != null) {
          onEventsTap!();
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
        if (onTournamentsTap != null) {
          onTournamentsTap!();
          return;
        }
        GoRouter.maybeOf(context)?.push('/events/tournaments');
        return;
      case 'guild-rewards':
        if (onGuildRewardsTap != null) {
          onGuildRewardsTap!();
          return;
        }
        GoRouter.maybeOf(context)?.go('/me/guild-rewards');
        return;
    }
  }

  @override
  Widget build(BuildContext context) {
    return Wrap(
      spacing: 6,
      runSpacing: 6,
      crossAxisAlignment: WrapCrossAlignment.center,
      children: <Widget>[
        _pill(context, 'events', 'Events'),
        _pill(context, 'tournaments', 'Tournaments'),
        _pill(context, 'guild-rewards', 'Guild Rewards'),
      ],
    );
  }

  Widget _pill(BuildContext context, String segment, String label) {
    final bool selected = activeSegment == segment;
    return InkWell(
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
