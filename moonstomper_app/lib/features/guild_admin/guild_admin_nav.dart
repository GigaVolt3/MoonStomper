import 'package:flutter/material.dart';

import '../../core/theme/app_colors.dart';
import '../../core/theme/app_spacing.dart';
import '../../core/theme/app_typography.dart';

/// Manage section pills; index matches the Manage [TabBarView] ordering.

/// One Manage section pill. [id] is used for stable widget keys in tests.
class GuildAdminPillTab {
  const GuildAdminPillTab({
    required this.id,
    required this.text,
    required this.icon,
  });

  final String id;
  final String text;
  final IconData icon;
}

/// Horizontal, scrollable pill row for the Manage sections. Mirrors the web
/// manage sub-nav: rounded 999, accent-soft fill + accent border selected.
class GuildAdminSectionNav extends StatelessWidget {
  const GuildAdminSectionNav({
    super.key,
    required this.tabs,
    required this.selectedIndex,
    required this.onSelected,
    this.onWikiModeration,
  });

  final List<GuildAdminPillTab> tabs;
  final int selectedIndex;
  final ValueChanged<int> onSelected;
  final VoidCallback? onWikiModeration;

  @override
  Widget build(BuildContext context) {
    return SingleChildScrollView(
      scrollDirection: Axis.horizontal,
      child: Row(
        children: <Widget>[
          for (int i = 0; i < tabs.length; i++) ...<Widget>[
            GuildAdminPillButton(
              key: ValueKey<String>('manage-pill-${tabs[i].id}'),
              text: tabs[i].text,
              icon: tabs[i].icon,
              selected: i == selectedIndex,
              onTap: () => onSelected(i),
            ),
            if (i < tabs.length - 1 || onWikiModeration != null)
              const SizedBox(width: AppSpacing.sm),
          ],
          if (onWikiModeration != null)
            GuildAdminPillButton(
              key: const ValueKey<String>('manage-pill-wiki'),
              text: 'Wiki moderation',
              icon: Icons.menu_book_outlined,
              selected: false,
              onTap: onWikiModeration!,
            ),
        ],
      ),
    );
  }
}

class GuildAdminPillButton extends StatelessWidget {
  const GuildAdminPillButton({
    super.key,
    required this.text,
    required this.icon,
    required this.selected,
    required this.onTap,
  });

  final String text;
  final IconData icon;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final bool isDark = Theme.of(context).brightness == Brightness.dark;
    final Color accent = isDark ? AppColors.gold : AppColors.goldOnLight;
    final Color border = selected
        ? accent
        : (isDark ? AppColors.darkBorder : AppColors.lightBorder);
    final Color foreground = selected
        ? accent
        : (isDark ? AppColors.textSecondaryDark : AppColors.textSecondaryLight);

    return Semantics(
      button: true,
      selected: selected,
      child: Material(
        color: selected ? AppColors.goldGlow : Colors.transparent,
        shape: StadiumBorder(side: BorderSide(color: border)),
        child: InkWell(
          customBorder: const StadiumBorder(),
          onTap: onTap,
          child: ConstrainedBox(
            constraints: const BoxConstraints(minHeight: 40),
            child: Padding(
              padding: const EdgeInsets.symmetric(
                horizontal: AppSpacing.card,
                vertical: AppSpacing.xs,
              ),
              child: Row(
                mainAxisSize: MainAxisSize.min,
                children: <Widget>[
                  Icon(icon, size: 16, color: foreground),
                  const SizedBox(width: AppSpacing.xs + AppSpacing.xxs),
                  Text(
                    text,
                    style: AppTypography.label13SemiBold.copyWith(
                      color: foreground,
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}
