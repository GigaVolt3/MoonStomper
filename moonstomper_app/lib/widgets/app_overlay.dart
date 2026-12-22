import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../core/theme/app_colors.dart';
import 'app_button.dart';
import 'app_text_field.dart';

enum AppOverlayStyle { sheet, dialog, fullScreen }

/// Unified overlay container (DS7): bottom sheet on phone, centred dialog
/// on wider screens, full-screen for forms. Labelled title, labelled close
/// button, Escape closes. Modal routes provide focus trapping/restoring.
class AppOverlayContainer extends StatelessWidget {
  final String title;
  final Widget child;
  final AppOverlayStyle style;
  final bool showClose;

  const AppOverlayContainer({
    super.key,
    required this.title,
    required this.child,
    this.style = AppOverlayStyle.dialog,
    this.showClose = true,
  });

  @override
  Widget build(BuildContext context) {
    final bool isDark = Theme.of(context).brightness == Brightness.dark;
    final Color bg = isDark ? AppColors.darkCard : AppColors.lightCard;
    final Color fg =
        isDark ? AppColors.textPrimaryDark : AppColors.textPrimaryLight;
    final BorderRadius radius = style == AppOverlayStyle.sheet
        ? const BorderRadius.vertical(top: Radius.circular(16))
        : BorderRadius.circular(16);

    return CallbackShortcuts(
      bindings: <ShortcutActivator, VoidCallback>{
        const SingleActivator(LogicalKeyboardKey.escape): () {
          Navigator.of(context).maybePop();
        },
      },
      child: Focus(
        autofocus: style == AppOverlayStyle.fullScreen,
        child: Material(
          color: bg,
          borderRadius: radius,
          clipBehavior: Clip.antiAlias,
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              if (style == AppOverlayStyle.sheet)
                Padding(
                  padding: EdgeInsets.only(top: 8),
                  child: Center(
                    child: SizedBox(
                      width: 40,
                      height: 4,
                      child: DecoratedBox(
                        decoration: BoxDecoration(
                          color: AppColors.borderStrong,
                          borderRadius: BorderRadius.all(Radius.circular(9)),
                        ),
                      ),
                    ),
                  ),
                ),
              Padding(
                padding: const EdgeInsets.fromLTRB(20, 12, 8, 0),
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Expanded(
                      child: Semantics(
                        header: true,
                        child: Text(
                          title,
                          style: TextStyle(
                            fontSize: 20,
                            height: 28 / 20,
                            fontWeight: FontWeight.w700,
                            color: fg,
                          ),
                        ),
                      ),
                    ),
                    if (showClose)
                      IconButton(
                        tooltip: 'Close',
                        onPressed: () => Navigator.of(context).maybePop(),
                        icon: const Icon(Icons.close),
                        color: fg,
                        constraints: const BoxConstraints(
                          minWidth: 48,
                          minHeight: 48,
                        ),
                      ),
                  ],
                ),
              ),
              Flexible(child: child),
            ],
          ),
        ),
      ),
    );
  }
}

Future<T?> showAppSheet<T>(
  BuildContext context, {
  required String title,
  required Widget child,
  bool isDismissible = true,
}) {
  return showModalBottomSheet<T>(
    context: context,
    isDismissible: isDismissible,
    isScrollControlled: true,
    useSafeArea: true,
    backgroundColor: Colors.transparent,
    // Lift the sheet above the keyboard so the last field and the submit
    // button stay reachable while typing.
    builder: (BuildContext context) => Padding(
      padding: EdgeInsets.only(bottom: MediaQuery.viewInsetsOf(context).bottom),
      child: ConstrainedBox(
        constraints: BoxConstraints(
          maxHeight: MediaQuery.sizeOf(context).height * 0.88,
        ),
        child: AppOverlayContainer(
          title: title,
          style: AppOverlayStyle.sheet,
          child: child,
        ),
      ),
    ),
  );
}

Future<T?> showAppDialog<T>(
  BuildContext context, {
  required String title,
  required Widget child,
  bool barrierDismissible = true,
}) {
  return showDialog<T>(
    context: context,
    barrierDismissible: barrierDismissible,
    builder: (BuildContext context) => Dialog(
      insetPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 24),
      backgroundColor: Colors.transparent,
      elevation: 0,
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 520),
        child: AppOverlayContainer(
          title: title,
          style: AppOverlayStyle.dialog,
          child: child,
        ),
      ),
    ),
  );
}

Future<T?> showAppFullScreen<T>(
  BuildContext context, {
  required String title,
  required Widget child,
}) {
  return Navigator.of(context).push<T>(
    MaterialPageRoute<T>(
      fullscreenDialog: true,
      builder: (BuildContext context) => Scaffold(
        appBar: AppBar(
          title: Text(title),
          leading: IconButton(
            tooltip: 'Close',
            onPressed: () => Navigator.of(context).maybePop(),
            icon: const Icon(Icons.close),
          ),
        ),
        body: child,
      ),
    ),
  );
}

/// Auto style: bottom sheet under 600, dialog at 600+, full-screen when
/// [style] says so.
Future<T?> showAppOverlay<T>(
  BuildContext context, {
  required String title,
  required Widget child,
  AppOverlayStyle? style,
}) {
  final AppOverlayStyle resolved = style ??
      (MediaQuery.of(context).size.width >= 600
          ? AppOverlayStyle.dialog
          : AppOverlayStyle.sheet);
  switch (resolved) {
    case AppOverlayStyle.sheet:
      return showAppSheet<T>(context, title: title, child: child);
    case AppOverlayStyle.dialog:
      return showAppDialog<T>(context, title: title, child: child);
    case AppOverlayStyle.fullScreen:
      return showAppFullScreen<T>(context, title: title, child: child);
  }
}

/// Destructive confirmation naming what will be lost (DS7). Returns true
/// only when the confirm button is tapped.
class AppDestructiveConfirmDialog extends StatelessWidget {
  final String title;
  final String message;
  final String confirmLabel;
  final String cancelLabel;

  const AppDestructiveConfirmDialog({
    super.key,
    required this.title,
    required this.message,
    this.confirmLabel = 'Delete',
    this.cancelLabel = 'Cancel',
  });

  @override
  Widget build(BuildContext context) {
    final bool isDark = Theme.of(context).brightness == Brightness.dark;
    return AppOverlayContainer(
      title: title,
      style: AppOverlayStyle.dialog,
      showClose: false,
      child: Padding(
        padding: const EdgeInsets.fromLTRB(20, 8, 20, 20),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(
              message,
              style: TextStyle(
                fontSize: 14,
                height: 20 / 14,
                color: isDark
                    ? AppColors.textSecondaryDark
                    : AppColors.textSecondaryLight,
              ),
            ),
            const SizedBox(height: 20),
            Row(
              mainAxisAlignment: MainAxisAlignment.end,
              children: [
                AppButton(
                  label: cancelLabel,
                  variant: AppButtonVariant.ghost,
                  onPressed: () => Navigator.of(context).pop(false),
                ),
                const SizedBox(width: 8),
                AppButton(
                  label: confirmLabel,
                  variant: AppButtonVariant.danger,
                  onPressed: () => Navigator.of(context).pop(true),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}

Future<bool> showDestructiveConfirm(
  BuildContext context, {
  required String title,
  required String message,
  String confirmLabel = 'Delete',
  String cancelLabel = 'Cancel',
}) async {
  final bool? result = await showDialog<bool>(
    context: context,
    barrierDismissible: false,
    builder: (BuildContext context) => Dialog(
      insetPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 24),
      backgroundColor: Colors.transparent,
      elevation: 0,
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 520),
        child: AppDestructiveConfirmDialog(
          title: title,
          message: message,
          confirmLabel: confirmLabel,
          cancelLabel: cancelLabel,
        ),
      ),
    ),
  );
  return result ?? false;
}

/// Typed confirmation (DS7/M1 primitive): confirm stays disabled until the
/// input equals [phrase] exactly (e.g. CLEAR for clear-all).
class AppTypedConfirmDialog extends StatefulWidget {
  final String title;
  final String message;
  final String phrase;
  final String confirmLabel;
  final String cancelLabel;

  const AppTypedConfirmDialog({
    super.key,
    required this.title,
    required this.message,
    required this.phrase,
    this.confirmLabel = 'Delete',
    this.cancelLabel = 'Cancel',
  });

  @override
  State<AppTypedConfirmDialog> createState() => _AppTypedConfirmDialogState();
}

class _AppTypedConfirmDialogState extends State<AppTypedConfirmDialog> {
  final TextEditingController _controller = TextEditingController();

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final bool isDark = Theme.of(context).brightness == Brightness.dark;
    final bool matches = _controller.text == widget.phrase;
    return AppOverlayContainer(
      title: widget.title,
      style: AppOverlayStyle.dialog,
      showClose: false,
      child: Padding(
        padding: const EdgeInsets.fromLTRB(20, 8, 20, 20),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(
              widget.message,
              style: TextStyle(
                fontSize: 14,
                height: 20 / 14,
                color: isDark
                    ? AppColors.textSecondaryDark
                    : AppColors.textSecondaryLight,
              ),
            ),
            const SizedBox(height: 12),
            AppTextField(
              label: 'Type ${widget.phrase} to confirm',
              controller: _controller,
              onChanged: (_) => setState(() {}),
            ),
            const SizedBox(height: 20),
            Row(
              mainAxisAlignment: MainAxisAlignment.end,
              children: [
                AppButton(
                  label: widget.cancelLabel,
                  variant: AppButtonVariant.ghost,
                  onPressed: () => Navigator.of(context).pop(false),
                ),
                const SizedBox(width: 8),
                AppButton(
                  label: widget.confirmLabel,
                  variant: AppButtonVariant.danger,
                  onPressed:
                      matches ? () => Navigator.of(context).pop(true) : null,
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}

Future<bool> showTypedConfirm(
  BuildContext context, {
  required String title,
  required String message,
  required String phrase,
  String confirmLabel = 'Delete',
  String cancelLabel = 'Cancel',
}) async {
  final bool? result = await showDialog<bool>(
    context: context,
    barrierDismissible: false,
    builder: (BuildContext context) => Dialog(
      insetPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 24),
      backgroundColor: Colors.transparent,
      elevation: 0,
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 520),
        child: AppTypedConfirmDialog(
          title: title,
          message: message,
          phrase: phrase,
          confirmLabel: confirmLabel,
          cancelLabel: cancelLabel,
        ),
      ),
    ),
  );
  return result ?? false;
}

/// Destructive confirmation as a bottom sheet on phone and a dialog on
/// tablet/desktop, naming what will be lost. Mirrors the web DS7 sheet used
/// across Manage and Admin (M9). Returns true only on the confirm action.
Future<bool> showNamedLossConfirm(
  BuildContext context, {
  required String title,
  required String message,
  String? readback,
  List<String> losses = const <String>[],
  String confirmLabel = 'Confirm',
  String cancelLabel = 'Cancel',
  bool danger = true,
}) async {
  final bool isDark = Theme.of(context).brightness == Brightness.dark;
  final bool? result = await showAppOverlay<bool>(
    context,
    title: title,
    child: Padding(
      padding: const EdgeInsets.fromLTRB(20, 8, 20, 20),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: <Widget>[
          Text(
            message,
            style: TextStyle(
              fontSize: 14,
              height: 20 / 14,
              color: isDark
                  ? AppColors.textSecondaryDark
                  : AppColors.textSecondaryLight,
            ),
          ),
          if (readback != null && readback.isNotEmpty) ...<Widget>[
            const SizedBox(height: 12),
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
              decoration: BoxDecoration(
                color: isDark ? AppColors.darkBackground : AppColors.lightCanvas,
                borderRadius: BorderRadius.circular(8),
                border: Border.all(
                  color: isDark ? AppColors.darkBorder : AppColors.lightBorder,
                ),
              ),
              child: SelectableText(
                readback,
                style: TextStyle(
                  fontFamily: 'monospace',
                  fontSize: 14,
                  color: isDark
                      ? AppColors.textPrimaryDark
                      : AppColors.textPrimaryLight,
                ),
              ),
            ),
          ],
          if (losses.isNotEmpty) ...<Widget>[
            const SizedBox(height: 12),
            Text(
              'This cannot be undone. You will lose:',
              style: TextStyle(
                fontSize: 14,
                height: 20 / 14,
                fontWeight: FontWeight.w700,
                color: isDark
                    ? AppColors.textPrimaryDark
                    : AppColors.textPrimaryLight,
              ),
            ),
            const SizedBox(height: 4),
            for (final String loss in losses)
              Padding(
                padding: const EdgeInsets.only(top: 2),
                child: Text(
                  '• $loss',
                  style: TextStyle(
                    fontSize: 14,
                    height: 20 / 14,
                    color: isDark
                        ? AppColors.textSecondaryDark
                        : AppColors.textSecondaryLight,
                  ),
                ),
              ),
          ],
          const SizedBox(height: 20),
          Row(
            mainAxisAlignment: MainAxisAlignment.end,
            children: <Widget>[
              AppButton(
                label: cancelLabel,
                variant: AppButtonVariant.ghost,
                onPressed: () => Navigator.of(context).pop(false),
              ),
              const SizedBox(width: 8),
              AppButton(
                label: confirmLabel,
                variant: danger
                    ? AppButtonVariant.danger
                    : AppButtonVariant.primary,
                onPressed: () => Navigator.of(context).pop(true),
              ),
            ],
          ),
        ],
      ),
    ),
  );
  return result ?? false;
}
