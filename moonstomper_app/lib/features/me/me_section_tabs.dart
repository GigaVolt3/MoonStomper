import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../../core/theme/app_colors.dart';
import '../../core/theme/app_spacing.dart';

/// Sections of the Me area shown as a single pill tab row on every Me page.
enum MeSection {
  overview('Overview', '/me'),
  profile('Profile', '/me/profile'),
  guild('My guild', '/me/guild'),
  inbox('Inbox', '/me/notifications'),
  invitations('Invitations', '/me/invitations'),
  settings('Settings', '/me/settings');

  const MeSection(this.label, this.route);

  final String label;
  final String route;
}

/// Pill tab row linking the Me sub-pages. Active tab follows the current route.
class MeSectionTabs extends StatelessWidget {
  const MeSectionTabs({
    super.key,
    required this.current,
    this.invitationCount,
    this.onSelect,
    this.padding = const EdgeInsets.symmetric(horizontal: AppSpacing.lg),
  });

  final MeSection current;

  /// Pending invitation count shown as a badge on the Invitations tab.
  final int? invitationCount;

  /// Optional override; defaults to navigating with go_router.
  final ValueChanged<MeSection>? onSelect;

  final EdgeInsetsGeometry padding;

  void _select(BuildContext context, MeSection section) {
    if (section == current) return;
    if (onSelect != null) {
      onSelect!(section);
      return;
    }
    context.go(section.route);
  }

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.only(top: AppSpacing.sm, bottom: AppSpacing.xs),
      child: SingleChildScrollView(
        scrollDirection: Axis.horizontal,
        padding: padding,
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: <Widget>[
            for (final MeSection section in MeSection.values) ...<Widget>[
              _MeSectionPill(
                section: section,
                selected: section == current,
                badge: section == MeSection.invitations &&
                        invitationCount != null &&
                        invitationCount! > 0
                    ? '$invitationCount'
                    : null,
                onTap: () => _select(context, section),
              ),
              if (section != MeSection.values.last)
                const SizedBox(width: AppSpacing.sm),
            ],
          ],
        ),
      ),
    );
  }
}

class _MeSectionPill extends StatelessWidget {
  const _MeSectionPill({
    required this.section,
    required this.selected,
    required this.badge,
    required this.onTap,
  });

  final MeSection section;
  final bool selected;
  final String? badge;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final bool isDark = Theme.of(context).brightness == Brightness.dark;
    final Color surface = isDark ? AppColors.darkSurface : AppColors.lightSurface;
    final Color border = isDark ? AppColors.darkBorder : AppColors.lightBorder;
    final Color muted =
        isDark ? AppColors.textSecondaryDark : AppColors.textSecondaryLight;
    final Color activeFg = isDark ? AppColors.goldLight : AppColors.goldOnLight;

    return Semantics(
      button: true,
      selected: selected,
      label: section.label,
      child: Material(
        color: Colors.transparent,
        child: InkWell(
          key: ValueKey<String>('me-section-tab-${section.name}'),
          onTap: onTap,
          borderRadius: BorderRadius.circular(999),
          child: AnimatedContainer(
            duration: const Duration(milliseconds: 150),
            constraints: const BoxConstraints(minHeight: 36),
            padding: const EdgeInsets.symmetric(
              horizontal: AppSpacing.card,
              vertical: AppSpacing.xs,
            ),
            decoration: BoxDecoration(
              color: selected ? AppColors.goldGlow : surface,
              borderRadius: BorderRadius.circular(999),
              border: Border.all(
                color: selected
                    ? AppColors.gold.withValues(alpha: 0.5)
                    : border,
              ),
            ),
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: <Widget>[
                Text(
                  section.label,
                  maxLines: 1,
                  style: TextStyle(
                    fontSize: 13,
                    fontWeight: selected ? FontWeight.w600 : FontWeight.w500,
                    color: selected ? activeFg : muted,
                  ),
                ),
                if (badge != null) ...<Widget>[
                  const SizedBox(width: AppSpacing.xs),
                  Container(
                    padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 1),
                    decoration: BoxDecoration(
                      color: AppColors.crimson,
                      borderRadius: BorderRadius.circular(999),
                    ),
                    child: Text(
                      badge!,
                      style: const TextStyle(
                        fontSize: 11,
                        fontWeight: FontWeight.w600,
                        color: AppColors.textPrimaryDark,
                      ),
                    ),
                  ),
                ],
              ],
            ),
          ),
        ),
      ),
    );
  }
}
