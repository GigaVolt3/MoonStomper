import 'package:flutter/material.dart';
import '../core/theme/app_colors.dart';

/// Progress bar (DS8): 8dp pill track, gold fill. Null [value] is
/// indeterminate. [label] is the accessible name; percentage shows when
/// [showPercentage] and a value are set.
class AppProgress extends StatelessWidget {
  final double? value;
  final String? label;
  final bool showPercentage;
  final Color? color;

  const AppProgress({
    super.key,
    this.value,
    this.label,
    this.showPercentage = false,
    this.color,
  });

  @override
  Widget build(BuildContext context) {
    final bool isDark = Theme.of(context).brightness == Brightness.dark;
    final Color fill =
        color ?? (isDark ? AppColors.gold : AppColors.goldOnLight);
    final Color trackBg = isDark ? AppColors.darkCanvas : AppColors.lightCanvas;
    final Color border = isDark ? AppColors.darkBorder : AppColors.lightBorder;
    final Color fg =
        isDark ? AppColors.textSecondaryDark : AppColors.textSecondaryLight;
    final double? clamped = value?.clamp(0.0, 1.0).toDouble();
    final String semanticsLabel = label ??
        (clamped == null
            ? 'Loading'
            : 'Progress ${(clamped * 100).round()} percent');

    return Semantics(
      container: true,
      label: semanticsLabel,
      value: clamped == null ? null : '${(clamped * 100).round()}%',
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        mainAxisSize: MainAxisSize.min,
        children: [
          if (label != null || showPercentage)
            Padding(
              padding: const EdgeInsets.only(bottom: 6),
              child: Row(
                children: [
                  if (label != null)
                    Expanded(
                      child: Text(
                        label!,
                        style: TextStyle(fontSize: 13, color: fg),
                      ),
                    )
                  else
                    const Spacer(),
                  if (showPercentage && clamped != null)
                    Text(
                      '${(clamped * 100).round()}%',
                      style: TextStyle(
                        fontSize: 13,
                        fontWeight: FontWeight.w600,
                        color: fg,
                      ),
                    ),
                ],
              ),
            ),
          ClipRRect(
            borderRadius: BorderRadius.circular(999),
            child: Container(
              decoration: BoxDecoration(
                borderRadius: BorderRadius.circular(999),
                border: Border.all(color: border),
              ),
              child: LinearProgressIndicator(
                value: clamped,
                minHeight: 8,
                backgroundColor: trackBg,
                valueColor: AlwaysStoppedAnimation<Color>(fill),
              ),
            ),
          ),
        ],
      ),
    );
  }
}

enum AppStageState { done, current, upcoming }

class AppStage {
  final String label;
  final AppStageState state;

  const AppStage({required this.label, this.state = AppStageState.upcoming});
}

/// Named-stage list for upload/processing flows (done / now / todo).
/// [currentIndex] derives states when stages carry none.
class AppStageList extends StatelessWidget {
  final List<AppStage> stages;
  final int? currentIndex;

  const AppStageList({super.key, required this.stages, this.currentIndex});

  AppStageState _stateFor(int i) {
    if (currentIndex == null) return stages[i].state;
    final int cur = currentIndex!.clamp(0, stages.length - 1);
    if (i < cur) return AppStageState.done;
    if (i == cur) return AppStageState.current;
    return AppStageState.upcoming;
  }

  @override
  Widget build(BuildContext context) {
    final bool isDark = Theme.of(context).brightness == Brightness.dark;
    final Color fg =
        isDark ? AppColors.textPrimaryDark : AppColors.textPrimaryLight;
    final Color muted =
        isDark ? AppColors.textMutedDark : AppColors.textMutedLight;
    final Color doneColor =
        isDark ? AppColors.success : AppColors.successOnLight;
    final Color accent = isDark ? AppColors.gold : AppColors.goldOnLight;

    return Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        for (int i = 0; i < stages.length; i++)
          Padding(
            padding: const EdgeInsets.only(bottom: 8),
            child: Row(
              children: [
                Icon(
                  _stateFor(i) == AppStageState.done
                      ? Icons.check_circle_outline
                      : _stateFor(i) == AppStageState.current
                          ? Icons.hourglass_top_outlined
                          : Icons.circle_outlined,
                  size: 18,
                  color: _stateFor(i) == AppStageState.done
                      ? doneColor
                      : _stateFor(i) == AppStageState.current
                          ? accent
                          : muted,
                ),
                const SizedBox(width: 10),
                Text(
                  stages[i].label,
                  style: TextStyle(
                    fontSize: 14,
                    height: 20 / 14,
                    color: _stateFor(i) == AppStageState.upcoming ? muted : fg,
                    fontWeight: _stateFor(i) == AppStageState.current
                        ? FontWeight.w600
                        : FontWeight.w400,
                  ),
                ),
              ],
            ),
          ),
      ],
    );
  }
}
