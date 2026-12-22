import 'package:flutter/material.dart';
import '../core/theme/app_colors.dart';

enum AppStepState { done, current, upcoming, blocked }

class AppStep {
  final String label;
  final String? description;
  final AppStepState state;

  const AppStep({
    required this.label,
    this.description,
    this.state = AppStepState.upcoming,
  });
}

/// Horizontal stepper for guided flows (rewards upload, event sign-up).
/// Pass explicit [AppStep.state]s, or [currentStep] to derive them:
/// steps before it are done, it is current, the rest are upcoming.
class AppStepper extends StatelessWidget {
  final List<AppStep> steps;
  final int? currentStep;

  const AppStepper({super.key, required this.steps, this.currentStep});

  List<AppStepState> get _states {
    if (currentStep == null) {
      return steps.map((AppStep s) => s.state).toList();
    }
    final int cur = currentStep!.clamp(0, steps.length - 1);
    return List<AppStepState>.generate(steps.length, (int i) {
      if (i < cur) return AppStepState.done;
      if (i == cur) return AppStepState.current;
      return AppStepState.upcoming;
    });
  }

  @override
  Widget build(BuildContext context) {
    final bool isDark = Theme.of(context).brightness == Brightness.dark;
    final Color accent = isDark ? AppColors.gold : AppColors.goldOnLight;
    final Color onAccent = isDark ? Colors.black : Colors.white;
    final Color muted =
        isDark ? AppColors.textMutedDark : AppColors.textMutedLight;
    final Color fg =
        isDark ? AppColors.textPrimaryDark : AppColors.textPrimaryLight;
    final Color track = isDark ? AppColors.darkBorder : AppColors.lightBorder;
    final Color circleBg =
        isDark ? AppColors.darkSurface : AppColors.lightSurface;
    final Color blocked = isDark ? AppColors.danger : AppColors.dangerOnLight;
    final List<AppStepState> states = _states;

    // Four labels share one row: past 1.3x they would break inside words.
    return MediaQuery.withClampedTextScaling(
      maxScaleFactor: 1.3,
      child: Stack(
        children: [
          // Connector track behind the circles (one segment per gap).
          Positioned(
            top: 15,
            left: 16,
            right: 16,
            child: Row(
              children: [
                for (int i = 1; i < steps.length; i++)
                  Expanded(
                    child: Container(
                      height: 2,
                      color: states[i] == AppStepState.done ||
                              states[i] == AppStepState.current
                          ? accent
                          : track,
                    ),
                  ),
              ],
            ),
          ),
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              for (int i = 0; i < steps.length; i++)
                Expanded(
                  child: Semantics(
                    container: true,
                    label: '${steps[i].label}, ${states[i].name}',
                    selected: states[i] == AppStepState.current,
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Container(
                          width: 32,
                          height: 32,
                          decoration: BoxDecoration(
                            shape: BoxShape.circle,
                            color: states[i] == AppStepState.done
                                ? accent
                                : circleBg,
                            border: Border.all(
                              color: switch (states[i]) {
                                AppStepState.done => accent,
                                AppStepState.current => accent,
                                AppStepState.blocked => blocked,
                                AppStepState.upcoming => track,
                              },
                              width: states[i] == AppStepState.upcoming ? 1 : 2,
                            ),
                          ),
                          alignment: Alignment.center,
                          child: states[i] == AppStepState.done
                              ? Icon(Icons.check, size: 16, color: onAccent)
                              : states[i] == AppStepState.blocked
                                  ? Icon(Icons.block, size: 14, color: blocked)
                                  : Text(
                                      '${i + 1}',
                                      style: TextStyle(
                                        fontSize: 14,
                                        fontWeight: FontWeight.w700,
                                        color: states[i] == AppStepState.current
                                            ? accent
                                            : muted,
                                      ),
                                    ),
                        ),
                        const SizedBox(height: 6),
                        Text(
                          steps[i].label,
                          textAlign: TextAlign.center,
                          style: TextStyle(
                            fontSize: 12,
                            height: 16 / 12,
                            color:
                                states[i] == AppStepState.upcoming ? muted : fg,
                            fontWeight: states[i] == AppStepState.current
                                ? FontWeight.w600
                                : FontWeight.w400,
                          ),
                        ),
                        if (steps[i].description != null)
                          Text(
                            steps[i].description!,
                            textAlign: TextAlign.center,
                            style: TextStyle(fontSize: 12, color: muted),
                          ),
                      ],
                    ),
                  ),
                ),
            ],
          ),
        ],
      ),
    );
  }
}
