import 'package:flutter/material.dart';
import '../core/theme/app_colors.dart';

/// Segmented control (DS8): pill group, selected segment raised.
/// Keyboard focusable; selection announced via semantics.
class AppSegmented<T> extends StatelessWidget {
  final List<T> options;
  final T selected;
  final String Function(T) labelBuilder;
  final ValueChanged<T> onChanged;

  const AppSegmented({
    super.key,
    required this.options,
    required this.selected,
    required this.labelBuilder,
    required this.onChanged,
  });

  @override
  Widget build(BuildContext context) {
    final bool isDark = Theme.of(context).brightness == Brightness.dark;
    final Color bg = isDark ? AppColors.darkSurface : AppColors.lightSurface;
    final Color border = isDark ? AppColors.darkBorder : AppColors.lightBorder;
    final Color selectedBg =
        isDark ? AppColors.darkCardHover : AppColors.lightCardHover;
    final Color fg =
        isDark ? AppColors.textPrimaryDark : AppColors.textPrimaryLight;
    final Color muted =
        isDark ? AppColors.textMutedDark : AppColors.textMutedLight;

    return Container(
      padding: const EdgeInsets.all(4),
      decoration: BoxDecoration(
        color: bg,
        borderRadius: BorderRadius.circular(8),
        border: Border.all(color: border),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          for (final T option in options)
            Flexible(
              child: Semantics(
                button: true,
                selected: option == selected,
                label: labelBuilder(option),
                child: InkWell(
                  borderRadius: BorderRadius.circular(6),
                  onTap: () => onChanged(option),
                  child: Container(
                    constraints: const BoxConstraints(minHeight: 48),
                    padding: const EdgeInsets.symmetric(horizontal: 8),
                    alignment: Alignment.center,
                    decoration: BoxDecoration(
                      color: option == selected ? selectedBg : null,
                      borderRadius: BorderRadius.circular(6),
                      border: option == selected
                          ? Border.all(
                              color: isDark
                                  ? AppColors.darkBorderLight
                                  : AppColors.lightBorderLight,
                            )
                          : null,
                    ),
                    child: FittedBox(
                      fit: BoxFit.scaleDown,
                      child: Text(
                        labelBuilder(option),
                        maxLines: 1,
                        style: TextStyle(
                          fontSize: 14,
                          height: 20 / 14,
                          fontWeight: option == selected
                              ? FontWeight.w600
                              : FontWeight.w400,
                          color: option == selected ? fg : muted,
                        ),
                      ),
                    ),
                  ),
                ),
              ),
            ),
        ],
      ),
    );
  }
}
