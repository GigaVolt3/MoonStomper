import 'dart:async';

import 'package:flutter/material.dart';

import '../core/theme/app_colors.dart';

enum AppToastVariant { success, error, info }

/// Toast (DS6): 5s auto-dismiss, pauses on hover/focus, Undo action slot,
/// announced as a live region. Use [showAppToast]; [showAppSnackBar] keeps
/// its old signature and delegates here.
class AppToast extends StatefulWidget {
  final String message;
  final AppToastVariant variant;
  final String? actionLabel;
  final VoidCallback? onAction;
  final Duration duration;
  final VoidCallback? onDismissed;

  const AppToast({
    super.key,
    required this.message,
    this.variant = AppToastVariant.success,
    this.actionLabel,
    this.onAction,
    this.duration = const Duration(seconds: 5),
    this.onDismissed,
  });

  @override
  State<AppToast> createState() => _AppToastState();
}

class _AppToastState extends State<AppToast> {
  Timer? _timer;
  Duration _remaining = const Duration(seconds: 5);
  DateTime? _startedAt;
  bool _dismissed = false;

  void _startTimer() {
    _timer?.cancel();
    _startedAt = DateTime.now();
    _timer = Timer(_remaining, _dismiss);
  }

  void _pauseTimer() {
    if (_timer == null || !_timer!.isActive) return;
    _timer!.cancel();
    final DateTime? started = _startedAt;
    if (started != null) {
      _remaining -= DateTime.now().difference(started);
      if (_remaining.isNegative) _remaining = Duration.zero;
    }
  }

  void _resumeTimer() {
    if (_dismissed) return;
    _startTimer();
  }

  void _dismiss() {
    if (_dismissed) return;
    _dismissed = true;
    _timer?.cancel();
    widget.onDismissed?.call();
  }

  @override
  void initState() {
    super.initState();
    _remaining = widget.duration;
    _startTimer();
  }

  @override
  void dispose() {
    _timer?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final bool isDark = Theme.of(context).brightness == Brightness.dark;
    final Color accent = switch (widget.variant) {
      AppToastVariant.success =>
        isDark ? AppColors.success : AppColors.successOnLight,
      AppToastVariant.error =>
        isDark ? AppColors.danger : AppColors.dangerOnLight,
      AppToastVariant.info => isDark ? AppColors.info : AppColors.infoOnLight,
    };
    final Color bg = isDark ? AppColors.darkCard : AppColors.lightCard;
    final Color border = isDark ? AppColors.darkBorder : AppColors.lightBorder;
    final Color fg =
        isDark ? AppColors.textPrimaryDark : AppColors.textPrimaryLight;
    final IconData icon = switch (widget.variant) {
      AppToastVariant.success => Icons.check_circle_outline,
      AppToastVariant.error => Icons.error_outline,
      AppToastVariant.info => Icons.info_outline,
    };

    return MouseRegion(
      onEnter: (_) => _pauseTimer(),
      onExit: (_) => _resumeTimer(),
      child: FocusScope(
        onFocusChange: (bool focused) {
          if (focused) {
            _pauseTimer();
          } else {
            _resumeTimer();
          }
        },
        child: Semantics(
          container: true,
          liveRegion: true,
          label: widget.message,
          child: Material(
            color: bg,
            elevation: 6,
            borderRadius: BorderRadius.circular(8),
            child: Container(
              padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
              decoration: BoxDecoration(
                borderRadius: BorderRadius.circular(8),
                border: Border.all(color: border),
              ),
              child: Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Icon(icon, size: 20, color: accent),
                  const SizedBox(width: 10),
                  Flexible(
                    child: Text(widget.message,
                        style: TextStyle(fontSize: 14, color: fg)),
                  ),
                  if (widget.actionLabel != null) ...[
                    const SizedBox(width: 8),
                    TextButton(
                      onPressed: () {
                        widget.onAction?.call();
                        _dismiss();
                      },
                      child: Text(widget.actionLabel!),
                    ),
                  ],
                  IconButton(
                    tooltip: 'Dismiss',
                    iconSize: 18,
                    color: fg,
                    visualDensity: VisualDensity.compact,
                    onPressed: _dismiss,
                    icon: const Icon(Icons.close),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

OverlayEntry? _activeToastEntry;

void _removeActiveToast() {
  final OverlayEntry? entry = _activeToastEntry;
  _activeToastEntry = null;
  if (entry != null && entry.mounted) entry.remove();
}

/// Shows [AppToast] in the root overlay (single active toast, no doubles).
/// Falls back to a SnackBar when no Overlay is available.
void showAppToast(
  BuildContext context,
  String message, {
  bool isError = false,
  String? actionLabel,
  VoidCallback? onAction,
  Duration duration = const Duration(seconds: 5),
}) {
  _removeActiveToast();
  final AppToastVariant variant =
      isError ? AppToastVariant.error : AppToastVariant.success;

  OverlayState? overlay;
  try {
    overlay = Overlay.of(context, rootOverlay: true);
  } catch (_) {
    overlay = null;
  }

  if (overlay == null) {
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content:
            Semantics(liveRegion: true, label: message, child: Text(message)),
        backgroundColor: isError ? AppColors.crimson : AppColors.jade,
        duration: duration,
        persist: false,
        action: actionLabel == null
            ? null
            : SnackBarAction(label: actionLabel, onPressed: onAction ?? () {}),
      ),
    );
    return;
  }

  late OverlayEntry entry;
  entry = OverlayEntry(
    builder: (BuildContext context) {
      final double width = MediaQuery.of(context).size.width;
      return Positioned(
        left: 16,
        right: 16,
        bottom: 24,
        child: Align(
          alignment:
              width >= 600 ? Alignment.bottomRight : Alignment.bottomCenter,
          child: ConstrainedBox(
            constraints: BoxConstraints(
              maxWidth: width >= 600 ? 360 : double.infinity,
            ),
            child: AppToast(
              message: message,
              variant: variant,
              actionLabel: actionLabel,
              onAction: onAction,
              duration: duration,
              onDismissed: () {
                if (_activeToastEntry == entry) _activeToastEntry = null;
                if (entry.mounted) entry.remove();
              },
            ),
          ),
        ),
      );
    },
  );
  _activeToastEntry = entry;
  overlay.insert(entry);
}

void showAppSnackBar(
  BuildContext context,
  String message, {
  bool isError = false,
  bool hideCurrent = false,
  bool floating = false,
  String? actionLabel,
  VoidCallback? onAction,
  Duration duration = const Duration(seconds: 5),
}) {
  if (hideCurrent) _removeActiveToast();
  showAppToast(
    context,
    message,
    isError: isError,
    actionLabel: actionLabel,
    onAction: onAction,
    duration: duration,
  );
}
