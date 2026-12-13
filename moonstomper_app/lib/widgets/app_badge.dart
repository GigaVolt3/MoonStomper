import 'package:flutter/material.dart';
import '../core/theme/app_colors.dart';
import '../core/theme/app_spacing.dart';

/// Semantic variants (success/warning/danger/info/neutral) plus rarity.
/// Legacy names (gold/jade/crimson/azure/violet/muted/cyan) still work.
enum AppBadgeVariant {
  gold,
  jade,
  crimson,
  azure,
  violet,
  muted,
  cyan,
  success,
  warning,
  danger,
  info,
  neutral,
  rarity,
}

class AppBadge extends StatelessWidget {
  final String label;
  final AppBadgeVariant variant;
  final IconData? icon;

  const AppBadge({
    super.key,
    required this.label,
    this.variant = AppBadgeVariant.gold,
    this.icon,
  });

  @override
  Widget build(BuildContext context) {
    final bool isDark = Theme.of(context).brightness == Brightness.dark;
    final Color color = _getColor(isDark);
    final Color bg = color.withValues(alpha: 0.15);

    return ConstrainedBox(
      constraints: const BoxConstraints(maxWidth: 240),
      child: Container(
        padding: AppSpacing.h8v4,
        decoration: BoxDecoration(
          color: bg,
          borderRadius: BorderRadius.circular(999),
          border: Border.all(color: color.withValues(alpha: 0.4), width: 1),
        ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            if (icon != null) ...[
              Icon(icon, size: 12, color: color),
              const SizedBox(width: 4),
            ],
            Flexible(
              child: Text(
                label,
                style: TextStyle(
                  fontSize: 11,
                  fontWeight: FontWeight.w600,
                  color: color,
                  letterSpacing: 0.2,
                ),
                overflow: TextOverflow.ellipsis,
              ),
            ),
          ],
        ),
      ),
    );
  }

  Color _getColor(bool isDark) {
    switch (variant) {
      case AppBadgeVariant.gold:
        return isDark ? AppColors.gold : AppColors.goldOnLight;
      case AppBadgeVariant.jade:
      case AppBadgeVariant.success:
        return isDark ? AppColors.jade : AppColors.successOnLight;
      case AppBadgeVariant.crimson:
      case AppBadgeVariant.danger:
        return isDark ? AppColors.crimson : AppColors.dangerOnLight;
      case AppBadgeVariant.azure:
      case AppBadgeVariant.info:
        return isDark ? AppColors.azure : AppColors.infoOnLight;
      case AppBadgeVariant.violet:
        return AppColors.violet;
      case AppBadgeVariant.warning:
        return isDark ? AppColors.warning : AppColors.warningOnLight;
      case AppBadgeVariant.rarity:
        return isDark ? AppColors.rarity : AppColors.rarityOnLight;
      case AppBadgeVariant.cyan:
        return isDark ? AppColors.cyan : AppColors.focusOnLight;
      case AppBadgeVariant.muted:
      case AppBadgeVariant.neutral:
        return isDark ? AppColors.textMutedDark : AppColors.textMutedLight;
    }
  }
}

/// Selectable chip (DS8). Non-interactive when [onTap] is null.
class AppChip extends StatelessWidget {
  final String label;
  final bool selected;
  final VoidCallback? onTap;
  final IconData? icon;

  const AppChip({
    super.key,
    required this.label,
    this.selected = false,
    this.onTap,
    this.icon,
  });

  @override
  Widget build(BuildContext context) {
    final bool isDark = Theme.of(context).brightness == Brightness.dark;
    final Color accent = isDark ? AppColors.gold : AppColors.goldOnLight;
    final Color fg = selected
        ? accent
        : (isDark ? AppColors.textMutedDark : AppColors.textMutedLight);
    final Color bg = selected
        ? accent.withValues(alpha: 0.14)
        : (isDark ? AppColors.darkCardHover : AppColors.lightCardHover);
    final Color border = selected
        ? accent
        : (isDark ? AppColors.darkBorder : AppColors.lightBorder);

    final Widget chip = Container(
      constraints: const BoxConstraints(minHeight: 36),
      padding: const EdgeInsets.symmetric(horizontal: 10),
      decoration: BoxDecoration(
        color: bg,
        borderRadius: BorderRadius.circular(999),
        border: Border.all(color: border),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          if (icon != null) ...[
            Icon(icon, size: 14, color: fg),
            const SizedBox(width: 4),
          ],
          Text(
            label,
            style: TextStyle(
              fontSize: 12,
              fontWeight: FontWeight.w600,
              color: fg,
            ),
          ),
        ],
      ),
    );

    if (onTap == null) return chip;
    return Semantics(
      button: true,
      selected: selected,
      label: label,
      onTap: onTap,
      child: InkWell(
        borderRadius: BorderRadius.circular(999),
        onTap: onTap,
        child: chip,
      ),
    );
  }
}
