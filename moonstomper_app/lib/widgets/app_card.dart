import 'package:flutter/material.dart';
import '../core/theme/app_colors.dart';
import '../core/theme/app_spacing.dart';

/// Marks everything inside a card, so a card placed in another card can
/// draw flat instead of stacking borders.
class _InsideCard extends InheritedWidget {
  const _InsideCard({required super.child});

  static bool of(BuildContext context) =>
      context.dependOnInheritedWidgetOfExactType<_InsideCard>() != null;

  @override
  bool updateShouldNotify(_InsideCard oldWidget) => false;
}

/// Bordered panel. Inside another card it turns into a flat inset area.
class AppCard extends StatefulWidget {
  final Widget child;
  final EdgeInsetsGeometry padding;
  final VoidCallback? onTap;
  final Color? borderColor;
  final Color? backgroundColor;
  final String? semanticLabel;

  const AppCard({
    super.key,
    required this.child,
    this.padding = AppSpacing.all16,
    this.onTap,
    this.borderColor,
    this.backgroundColor,
    this.semanticLabel,
  });

  @override
  State<AppCard> createState() => _AppCardState();
}

class _AppCardState extends State<AppCard> {
  bool _isHovered = false;
  bool _isFocused = false;

  @override
  Widget build(BuildContext context) {
    final bool isDark = Theme.of(context).brightness == Brightness.dark;
    final bool nested = _InsideCard.of(context);
    final Color defaultBg = nested
        ? (isDark ? AppColors.darkSurface : AppColors.lightCanvas)
        : (isDark ? AppColors.darkCard : AppColors.lightCard);
    final Color hoverBg =
        isDark ? AppColors.darkCardHover : AppColors.lightCardHover;
    final Color border = widget.borderColor ??
        (nested && widget.onTap == null
            ? Colors.transparent
            : (isDark ? AppColors.darkBorder : AppColors.lightBorder));

    Widget card = Container(
      padding: widget.padding,
      decoration: BoxDecoration(
        color: widget.backgroundColor ??
            (_isHovered && widget.onTap != null ? hoverBg : defaultBg),
        borderRadius: BorderRadius.circular(12),
        border: Border.all(
          color: _isFocused && widget.onTap != null ? AppColors.cyan : border,
          width: _isFocused && widget.onTap != null ? 2 : 1,
        ),
      ),
      child: _InsideCard(child: widget.child),
    );

    if (widget.onTap != null) {
      card = FocusableActionDetector(
        mouseCursor: SystemMouseCursors.click,
        onShowHoverHighlight: (bool v) => setState(() => _isHovered = v),
        onShowFocusHighlight: (bool v) => setState(() => _isFocused = v),
        actions: <Type, Action<Intent>>{
          ActivateIntent: CallbackAction<ActivateIntent>(onInvoke: (_) {
            widget.onTap?.call();
            return null;
          }),
        },
        child: Semantics(
          button: true,
          label: widget.semanticLabel,
          onTap: widget.onTap,
          child: GestureDetector(
            onTap: widget.onTap,
            behavior: HitTestBehavior.opaque,
            child: card,
          ),
        ),
      );
    }

    return card;
  }
}

/// List row (DS8): leading widget, title/subtitle, trailing action.
/// Interactive rows are focusable buttons with a 48dp minimum target.
class AppListRow extends StatelessWidget {
  final String title;
  final String? subtitle;
  final Widget? leading;
  final Widget? trailing;
  final VoidCallback? onTap;
  final String? semanticLabel;

  const AppListRow({
    super.key,
    required this.title,
    this.subtitle,
    this.leading,
    this.trailing,
    this.onTap,
    this.semanticLabel,
  });

  @override
  Widget build(BuildContext context) {
    final bool isDark = Theme.of(context).brightness == Brightness.dark;
    final Color titleColor =
        isDark ? AppColors.textPrimaryDark : AppColors.textPrimaryLight;
    final Color subtitleColor =
        isDark ? AppColors.textSecondaryDark : AppColors.textSecondaryLight;

    final Widget row = Container(
      constraints: const BoxConstraints(minHeight: 56),
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 12),
      decoration: BoxDecoration(
        color: isDark ? AppColors.darkCard : AppColors.lightCard,
        borderRadius: BorderRadius.circular(8),
        border: Border.all(
          color: isDark ? AppColors.darkBorder : AppColors.lightBorder,
        ),
      ),
      child: Row(
        children: [
          if (leading != null) ...[leading!, const SizedBox(width: 12)],
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              mainAxisSize: MainAxisSize.min,
              children: [
                Text(
                  title,
                  style: TextStyle(
                    fontSize: 16,
                    fontWeight: FontWeight.w600,
                    color: titleColor,
                  ),
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis,
                ),
                if (subtitle != null) ...[
                  const SizedBox(height: 2),
                  Text(
                    subtitle!,
                    style: TextStyle(fontSize: 14, color: subtitleColor),
                    maxLines: 3,
                    overflow: TextOverflow.ellipsis,
                  ),
                ],
              ],
            ),
          ),
          if (trailing != null) ...[const SizedBox(width: 12), trailing!],
        ],
      ),
    );

    if (onTap == null) return row;
    return Semantics(
      button: true,
      label: semanticLabel ?? title,
      onTap: onTap,
      child: InkWell(
        borderRadius: BorderRadius.circular(8),
        onTap: onTap,
        child: row,
      ),
    );
  }
}
