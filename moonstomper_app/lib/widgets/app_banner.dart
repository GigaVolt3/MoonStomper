import 'package:flutter/material.dart';
import '../core/theme/app_colors.dart';

enum AppBannerVariant { info, success, warning, error, offline }

/// Persistent inline banner (offline / info / warning). See DS6.
class AppBanner extends StatelessWidget {
  final String message;
  final AppBannerVariant variant;
  final IconData? icon;
  final String? actionLabel;
  final VoidCallback? onAction;
  final VoidCallback? onClose;

  const AppBanner({
    super.key,
    required this.message,
    this.variant = AppBannerVariant.info,
    this.icon,
    this.actionLabel,
    this.onAction,
    this.onClose,
  });

  /// Convenience for the offline state: "showing saved data".
  const AppBanner.offline({
    super.key,
    required this.message,
    this.actionLabel,
    this.onAction,
    this.onClose,
  })  : variant = AppBannerVariant.offline,
        icon = null;

  Color _color(bool isDark) {
    switch (variant) {
      case AppBannerVariant.success:
        return isDark ? AppColors.success : AppColors.successOnLight;
      case AppBannerVariant.warning:
      case AppBannerVariant.offline:
        return isDark ? AppColors.warning : AppColors.warningOnLight;
      case AppBannerVariant.error:
        return isDark ? AppColors.danger : AppColors.dangerOnLight;
      case AppBannerVariant.info:
        return isDark ? AppColors.info : AppColors.infoOnLight;
    }
  }

  IconData get _defaultIcon {
    switch (variant) {
      case AppBannerVariant.success:
        return Icons.check_circle_outline;
      case AppBannerVariant.warning:
        return Icons.warning_amber_outlined;
      case AppBannerVariant.error:
        return Icons.error_outline;
      case AppBannerVariant.offline:
        return Icons.wifi_off_outlined;
      case AppBannerVariant.info:
        return Icons.info_outline;
    }
  }

  @override
  Widget build(BuildContext context) {
    final bool isDark = Theme.of(context).brightness == Brightness.dark;
    final Color color = _color(isDark);
    final Color textColor =
        isDark ? AppColors.textPrimaryDark : AppColors.textPrimaryLight;

    return Semantics(
      container: true,
      liveRegion: true,
      label: message,
      child: Container(
        width: double.infinity,
        padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 10),
        decoration: BoxDecoration(
          color: color.withValues(alpha: isDark ? 0.14 : 0.10),
          border: Border(
            bottom: BorderSide(
              color: isDark ? AppColors.darkBorder : AppColors.lightBorder,
            ),
          ),
        ),
        child: Row(
          children: [
            Icon(icon ?? _defaultIcon, size: 20, color: color),
            const SizedBox(width: 10),
            Expanded(
              child: Text(
                message,
                style: TextStyle(
                  fontSize: 14,
                  height: 20 / 14,
                  color: textColor,
                ),
              ),
            ),
            if (actionLabel != null && onAction != null)
              TextButton(onPressed: onAction, child: Text(actionLabel!)),
            if (onClose != null)
              IconButton(
                tooltip: 'Close',
                iconSize: 20,
                color: textColor,
                onPressed: onClose,
                icon: const Icon(Icons.close),
              ),
          ],
        ),
      ),
    );
  }
}
