import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:moonstomper_app/core/theme/app_colors.dart';
import 'package:moonstomper_app/core/theme/app_theme.dart';
import 'package:moonstomper_app/widgets/app_badge.dart';
import 'package:moonstomper_app/widgets/app_banner.dart';
import 'package:moonstomper_app/widgets/app_button.dart';
import 'package:moonstomper_app/widgets/app_card.dart';
import 'package:moonstomper_app/widgets/app_error_state.dart';
import 'package:moonstomper_app/widgets/app_overlay.dart';
import 'package:moonstomper_app/widgets/app_progress.dart';
import 'package:moonstomper_app/widgets/app_segmented.dart';
import 'package:moonstomper_app/widgets/app_snackbar.dart';
import 'package:moonstomper_app/widgets/app_stepper.dart';
import 'package:moonstomper_app/widgets/app_text_field.dart';
import 'package:moonstomper_app/widgets/empty_state.dart';
import 'package:moonstomper_app/widgets/skeleton_loader.dart';

Widget _wrap(Widget child, {bool light = false}) {
  return MaterialApp(
    theme: light ? AppTheme.lightTheme : AppTheme.darkTheme,
    home: Scaffold(body: child),
  );
}

void main() {
  group('DS6 state widgets', () {
    testWidgets('EmptyState renders in light theme', (tester) async {
      await tester.pumpWidget(_wrap(
        const EmptyState(
          icon: Icons.inbox_outlined,
          title: 'Nothing here',
          message: 'Try something else',
        ),
        light: true,
      ));
      expect(find.text('Nothing here'), findsOneWidget);
      expect(find.text('Try something else'), findsOneWidget);
    });

    testWidgets('AppBanner offline shows message and action', (tester) async {
      bool tapped = false;
      await tester.pumpWidget(_wrap(
        AppBanner.offline(
          message: 'You are offline - showing saved data',
          actionLabel: 'Retry',
          onAction: () => tapped = true,
        ),
      ));
      expect(find.text('You are offline - showing saved data'), findsOneWidget);
      await tester.tap(find.text('Retry'));
      expect(tapped, isTrue);
    });

    testWidgets('AppErrorState retry fires', (tester) async {
      bool retried = false;
      await tester.pumpWidget(_wrap(AppErrorState(
        title: 'Could not load',
        message: 'Server error',
        onRetry: () => retried = true,
      )));
      await tester.tap(find.text('Retry'));
      expect(retried, isTrue);
    });

    testWidgets('SkeletonWithTimeout falls back to error after timeout',
        (tester) async {
      bool retried = false;
      await tester.pumpWidget(_wrap(SkeletonWithTimeout(
        isLoading: true,
        timeout: const Duration(seconds: 1),
        skeleton: const SkeletonLoader(width: 100, height: 20),
        child: const Text('Loaded'),
        onRetry: () => retried = true,
      )));
      expect(find.text('Loaded'), findsNothing);
      await tester.pump(const Duration(seconds: 1));
      await tester.pump();
      expect(find.text('Slow to load'), findsOneWidget);
      await tester.tap(find.text('Retry'));
      expect(retried, isTrue);
    });

    testWidgets('SkeletonWithTimeout shows child when loaded', (tester) async {
      await tester.pumpWidget(_wrap(const SkeletonWithTimeout(
        isLoading: false,
        skeleton: SkeletonLoader(width: 100, height: 20),
        child: Text('Loaded'),
      )));
      expect(find.text('Loaded'), findsOneWidget);
    });

    testWidgets('toast shows Undo action and auto-dismisses', (tester) async {
      bool undone = false;
      await tester.pumpWidget(_wrap(Builder(
        builder: (context) => Center(
          child: ElevatedButton(
            onPressed: () => showAppToast(
              context,
              'Deleted',
              actionLabel: 'Undo',
              onAction: () => undone = true,
            ),
            child: const Text('Show'),
          ),
        ),
      )));
      await tester.tap(find.text('Show'));
      await tester.pump();
      expect(find.text('Deleted'), findsOneWidget);
      await tester.tap(find.text('Undo'));
      expect(undone, isTrue);
      await tester.pump();
      expect(find.text('Deleted'), findsNothing);
    });

    testWidgets('toast auto-dismisses after duration', (tester) async {
      await tester.pumpWidget(_wrap(Builder(
        builder: (context) => Center(
          child: ElevatedButton(
            onPressed: () => showAppToast(
              context,
              'Saved',
              duration: const Duration(seconds: 2),
            ),
            child: const Text('Show'),
          ),
        ),
      )));
      await tester.tap(find.text('Show'));
      await tester.pump();
      expect(find.text('Saved'), findsOneWidget);
      await tester.pump(const Duration(seconds: 2));
      await tester.pump();
      expect(find.text('Saved'), findsNothing);
    });
  });

  group('DS7 overlay', () {
    testWidgets('destructive confirm returns true on confirm', (tester) async {
      bool? result;
      await tester.pumpWidget(_wrap(Builder(
        builder: (context) => Center(
          child: ElevatedButton(
            onPressed: () async {
              result = await showDestructiveConfirm(
                context,
                title: 'Delete event?',
                message: 'This deletes the event and all 12 sign-ups.',
                confirmLabel: 'Delete event',
              );
            },
            child: const Text('Open'),
          ),
        ),
      )));
      await tester.tap(find.text('Open'));
      await tester.pumpAndSettle();
      expect(find.text('This deletes the event and all 12 sign-ups.'),
          findsOneWidget);
      await tester.tap(find.text('Delete event'));
      await tester.pumpAndSettle();
      expect(result, isTrue);
    });

    testWidgets('typed confirm needs exact phrase', (tester) async {
      bool? result;
      await tester.pumpWidget(_wrap(Builder(
        builder: (context) => Center(
          child: ElevatedButton(
            onPressed: () async {
              result = await showTypedConfirm(
                context,
                title: 'Clear all rewards?',
                message: 'Every guild reward will be removed.',
                phrase: 'CLEAR',
                confirmLabel: 'Clear all',
              );
            },
            child: const Text('Open'),
          ),
        ),
      )));
      await tester.tap(find.text('Open'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Cancel'));
      await tester.pumpAndSettle();
      expect(result, isFalse);
    });

    testWidgets('typed confirm enables after exact phrase', (tester) async {
      bool? result;
      await tester.pumpWidget(_wrap(Builder(
        builder: (context) => Center(
          child: ElevatedButton(
            onPressed: () async {
              result = await showTypedConfirm(
                context,
                title: 'Clear all rewards?',
                message: 'Every guild reward will be removed.',
                phrase: 'CLEAR',
                confirmLabel: 'Clear all',
              );
            },
            child: const Text('Open'),
          ),
        ),
      )));
      await tester.tap(find.text('Open'));
      await tester.pumpAndSettle();
      await tester.enterText(find.byType(TextField), 'CLEAR');
      await tester.pump();
      await tester.tap(find.text('Clear all'));
      await tester.pumpAndSettle();
      expect(result, isTrue);
    });

    testWidgets('overlay closes on Escape', (tester) async {
      await tester.pumpWidget(_wrap(Builder(
        builder: (context) => Center(
          child: ElevatedButton(
            onPressed: () => showAppDialog<void>(
              context,
              title: 'Sheet title',
              child: const Text('Body'),
            ),
            child: const Text('Open'),
          ),
        ),
      )));
      await tester.tap(find.text('Open'));
      await tester.pumpAndSettle();
      expect(find.text('Sheet title'), findsOneWidget);
      await tester.sendKeyEvent(LogicalKeyboardKey.escape);
      await tester.pumpAndSettle();
      expect(find.text('Sheet title'), findsNothing);
    });
  });

  group('DS8 component variants', () {
    testWidgets('AppButton loading keeps label and spinner', (tester) async {
      await tester.pumpWidget(_wrap(const AppButton(
        label: 'Saving',
        isLoading: true,
      )));
      expect(find.text('Saving'), findsOneWidget);
      expect(find.byType(CircularProgressIndicator), findsOneWidget);
    });

    testWidgets('AppButton ghost renders and taps', (tester) async {
      bool tapped = false;
      await tester.pumpWidget(_wrap(AppButton(
        label: 'Ghost',
        variant: AppButtonVariant.ghost,
        onPressed: () => tapped = true,
      )));
      await tester.tap(find.text('Ghost'));
      expect(tapped, isTrue);
    });

    testWidgets('AppTextField shows helper and error text', (tester) async {
      await tester.pumpWidget(_wrap(const Column(
        children: [
          AppTextField(
            label: 'Name',
            hint: 'Enter name',
            helperText: 'Shown in your guild',
          ),
          AppTextField(label: 'IGN', errorText: 'IGN is required'),
        ],
      )));
      expect(find.text('Shown in your guild'), findsOneWidget);
      expect(find.text('IGN is required'), findsOneWidget);
    });

    testWidgets('semantic badges render', (tester) async {
      await tester.pumpWidget(_wrap(const Column(
        children: [
          AppBadge(label: 'OK', variant: AppBadgeVariant.success),
          AppBadge(label: 'FULL', variant: AppBadgeVariant.warning),
          AppBadge(label: 'X', variant: AppBadgeVariant.danger),
          AppBadge(label: 'i', variant: AppBadgeVariant.info),
          AppBadge(label: 'EPIC', variant: AppBadgeVariant.rarity),
        ],
      )));
      expect(find.text('FULL'), findsOneWidget);
      expect(find.text('EPIC'), findsOneWidget);
    });

    testWidgets('AppChip selection fires', (tester) async {
      bool tapped = false;
      await tester.pumpWidget(_wrap(AppChip(
        label: 'Standard',
        selected: true,
        onTap: () => tapped = true,
      )));
      await tester.tap(find.text('Standard'));
      expect(tapped, isTrue);
    });

    testWidgets('AppStepper derives done/current from index', (tester) async {
      await tester.pumpWidget(_wrap(const AppStepper(
        currentStep: 1,
        steps: [
          AppStep(label: 'Join'),
          AppStep(label: 'Prepare'),
          AppStep(label: 'Upload'),
        ],
      )));
      expect(find.text('Join'), findsOneWidget);
      expect(find.text('Prepare'), findsOneWidget);
      expect(find.text('Upload'), findsOneWidget);
      expect(find.byIcon(Icons.check), findsOneWidget);
    });

    testWidgets('AppProgress shows percentage', (tester) async {
      await tester.pumpWidget(_wrap(const AppProgress(
        value: 0.5,
        label: 'Uploading',
        showPercentage: true,
      )));
      expect(find.text('50%'), findsOneWidget);
      expect(find.byType(LinearProgressIndicator), findsOneWidget);
    });

    testWidgets('AppStageList renders stages', (tester) async {
      await tester.pumpWidget(_wrap(const AppStageList(
        currentIndex: 1,
        stages: [
          AppStage(label: 'Reading screenshot'),
          AppStage(label: 'Checking rows'),
          AppStage(label: 'Saving'),
        ],
      )));
      expect(find.text('Checking rows'), findsOneWidget);
    });

    testWidgets('AppSegmented selection fires', (tester) async {
      String? chosen;
      await tester.pumpWidget(_wrap(StatefulBuilder(
        builder: (context, setState) => AppSegmented<String>(
          options: const ['Upcoming', 'History'],
          selected: 'Upcoming',
          labelBuilder: (s) => s,
          onChanged: (v) => chosen = v,
        ),
      )));
      await tester.tap(find.text('History'));
      expect(chosen, 'History');
    });

    testWidgets('AppListRow taps', (tester) async {
      bool tapped = false;
      await tester.pumpWidget(_wrap(AppListRow(
        title: 'Row title',
        subtitle: 'Row subtitle',
        onTap: () => tapped = true,
      )));
      await tester.tap(find.text('Row title'));
      expect(tapped, isTrue);
    });

    test('semantic colour aliases match legacy hues', () {
      expect(AppColors.success, AppColors.jade);
      expect(AppColors.warning, AppColors.orange);
      expect(AppColors.danger, AppColors.crimson);
      expect(AppColors.info, AppColors.azure);
      expect(AppColors.focus, AppColors.cyan);
    });
  });
}
