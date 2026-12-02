import 'package:flutter/material.dart';
import '../core/theme/app_colors.dart';
import '../core/theme/app_spacing.dart';

enum AppBadgeVariant { gold, jade, crimson, azure, violet, muted, cyan }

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
    final Color color = _getColor();
    final Color bg = color.withValues(alpha: 0.15);



    return ConstrainedBox(
      constraints: const BoxConstraints(maxWidth: 240),
      child: Container(
        padding: AppSpacing.h8v4,
        decoration: BoxDecoration(
          color: bg,
          borderRadius: BorderRadius.circular(6),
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

  Color _getColor() {
    switch (variant) {
      case AppBadgeVariant.gold:
        return AppColors.gold;
      case AppBadgeVariant.jade:
        return AppColors.jade;
      case AppBadgeVariant.crimson:
        return AppColors.crimson;
      case AppBadgeVariant.azure:
        return AppColors.azure;
      case AppBadgeVariant.violet:
        return AppColors.violet;
      case AppBadgeVariant.cyan:
        return AppColors.cyan;
      case AppBadgeVariant.muted:
        return AppColors.textMutedDark;
    }
  }
}
