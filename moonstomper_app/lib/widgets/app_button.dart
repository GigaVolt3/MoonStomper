import 'package:flutter/material.dart';
import '../core/theme/app_colors.dart';

enum AppButtonVariant { primary, secondary, outline, danger, ghost }

/// Flat gold primary (no gradient), secondary, outline, ghost, danger.
/// Loading keeps the label and width, showing a spinner beside the label.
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

  bool _isDark(BuildContext context) =>
      Theme.of(context).brightness == Brightness.dark;

  Color _bgColor(BuildContext context) {
    final bool dark = _isDark(context);
    switch (variant) {
      case AppButtonVariant.primary:
        return dark ? AppColors.goldOnDark : AppColors.goldOnLight;
      case AppButtonVariant.secondary:
        return dark ? AppColors.darkCardHover : AppColors.lightCardHover;
      case AppButtonVariant.danger:
        return AppColors.dangerFill;
      case AppButtonVariant.outline:
      case AppButtonVariant.ghost:
        return Colors.transparent;
    }
  }

  Color _fgColor(BuildContext context) {
    final bool dark = _isDark(context);
    switch (variant) {
      case AppButtonVariant.primary:
        return dark ? AppColors.darkCanvas : Colors.white;
      case AppButtonVariant.secondary:
        return dark ? AppColors.textPrimaryDark : AppColors.textPrimaryLight;
      case AppButtonVariant.danger:
        return Colors.white;
      case AppButtonVariant.outline:
        return dark ? AppColors.textPrimaryDark : AppColors.textPrimaryLight;
      case AppButtonVariant.ghost:
        return dark ? AppColors.goldOnDark : AppColors.goldOnLight;
    }
  }

  @override
  Widget build(BuildContext context) {
    final bool dark = _isDark(context);
    final Color bg = customBackgroundColor ?? _bgColor(context);
    final Color fg = customForegroundColor ?? _fgColor(context);
    final VoidCallback? handler = isLoading ? null : onPressed;

    final Widget child = Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        if (isLoading) ...[
          SizedBox(
            width: 18,
            height: 18,
            child: CircularProgressIndicator(strokeWidth: 2, color: fg),
          ),
          const SizedBox(width: 8),
        ] else if (icon != null) ...[
          Icon(icon, size: 18),
          const SizedBox(width: 8),
        ],
        Flexible(
          child: Text(
            label,
            maxLines: 2,
            textAlign: TextAlign.center,
            overflow: TextOverflow.ellipsis,
          ),
        ),
      ],
    );

    switch (variant) {
      case AppButtonVariant.outline:
        return OutlinedButton(
          onPressed: handler,
          style: OutlinedButton.styleFrom(
            foregroundColor: fg,
            backgroundColor: bg,
            side: BorderSide(
              color:
                  dark ? AppColors.darkBorderLight : AppColors.lightBorderLight,
            ),
            minimumSize: const Size(0, 48),
          ),
          child: child,
        );
      case AppButtonVariant.ghost:
        return TextButton(
          onPressed: handler,
          style: TextButton.styleFrom(
            foregroundColor: fg,
            minimumSize: const Size(0, 48),
          ),
          child: child,
        );
      case AppButtonVariant.primary:
      case AppButtonVariant.secondary:
      case AppButtonVariant.danger:
        return ElevatedButton(
          onPressed: handler,
          style: ElevatedButton.styleFrom(
            backgroundColor: isLoading ? bg.withValues(alpha: 0.6) : bg,
            foregroundColor: fg,
            elevation: 0,
            minimumSize: const Size(0, 48),
            side: variant == AppButtonVariant.secondary
                ? BorderSide(
                    color: dark ? AppColors.darkBorder : AppColors.lightBorder,
                  )
                : null,
          ),
          child: child,
        );
    }
  }
}
