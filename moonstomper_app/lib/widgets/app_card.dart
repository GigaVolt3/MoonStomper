import 'package:flutter/material.dart';
import '../core/theme/app_colors.dart';
import '../core/theme/app_spacing.dart';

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
    final Color defaultBg = isDark ? AppColors.darkCard : AppColors.lightCard;
    final Color hoverBg = isDark ? AppColors.darkCardHover : AppColors.lightCardHover;
    final Color border = widget.borderColor ?? (isDark ? AppColors.darkBorder : AppColors.lightBorder);

    Widget card = Container(
      padding: widget.padding,
      decoration: BoxDecoration(
        color: widget.backgroundColor ?? (_isHovered && widget.onTap != null ? hoverBg : defaultBg),
        borderRadius: BorderRadius.circular(12),
        border: Border.all(
          color: _isFocused && widget.onTap != null ? AppColors.cyan : border,
          width: _isFocused && widget.onTap != null ? 2 : 1,
        ),
        boxShadow: _isHovered && widget.onTap != null
            ? const <BoxShadow>[
                BoxShadow(
                  color: Color(0x1F000000),
                  blurRadius: 8,
                  offset: Offset(0, 4),
                )
              ]
            : null,
      ),
      child: widget.child,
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
