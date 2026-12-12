import 'package:flutter/material.dart';
import '../core/theme/app_colors.dart';

enum AppButtonVariant { primary, secondary, outline, danger }

class AppButton extends StatelessWidget {
  final String label;
  final VoidCallback? onPressed;
  final IconData? icon;
  final bool isLoading;
  final AppButtonVariant variant;
  final Color? customBackgroundColor;
  final Color? customForegroundColor;

  const AppButton({
    super.key,
    required this.label,
    this.onPressed,
    this.icon,
    this.isLoading = false,
    this.variant = AppButtonVariant.primary,
    this.customBackgroundColor,
    this.customForegroundColor,
  });

  @override
  Widget build(BuildContext context) {
    if (isLoading) {
      return Container(
        height: 48,
        padding: const EdgeInsets.symmetric(horizontal: 24),
        decoration: BoxDecoration(
          color: (customBackgroundColor ?? _getBgColor()).withValues(alpha: 0.6),
          borderRadius: BorderRadius.circular(8),
        ),
        child: Center(
          child: SizedBox(
            width: 18,
            height: 18,
            child: CircularProgressIndicator(
              strokeWidth: 2,
              color: customForegroundColor ?? _getFgColor(),
            ),
          ),
        ),
      );
    }

    if (variant == AppButtonVariant.outline) {
      return OutlinedButton.icon(
        onPressed: onPressed,
        style: OutlinedButton.styleFrom(
          foregroundColor: customForegroundColor,
          minimumSize: const Size(0, 48),
        ),
        icon: icon != null ? Icon(icon, size: 18) : const SizedBox.shrink(),
        label: Text(label),
      );
    }

    return ElevatedButton.icon(
      onPressed: onPressed,
      style: ElevatedButton.styleFrom(
        backgroundColor: customBackgroundColor ?? _getBgColor(),
        foregroundColor: customForegroundColor ?? _getFgColor(),
        minimumSize: const Size(0, 48),
      ),
      icon: icon != null ? Icon(icon, size: 18) : const SizedBox.shrink(),
      label: Text(label),
    );
  }

  Color _getBgColor() {
    switch (variant) {
      case AppButtonVariant.primary:
        return AppColors.gold;
      case AppButtonVariant.secondary:
        return AppColors.darkCardHover;
      case AppButtonVariant.danger:
        return AppColors.crimson;
      case AppButtonVariant.outline:
        return Colors.transparent;
    }
  }

  Color _getFgColor() {
    switch (variant) {
      case AppButtonVariant.primary:
        return Colors.black;
      case AppButtonVariant.secondary:
        return AppColors.textPrimaryDark;
      case AppButtonVariant.danger:
        return Colors.white;
      case AppButtonVariant.outline:
        return AppColors.gold;
    }
  }
}
