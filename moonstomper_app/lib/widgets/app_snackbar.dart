import 'package:flutter/material.dart';

import '../core/theme/app_colors.dart';

void showAppSnackBar(
  BuildContext context,
  String message, {
  bool isError = false,
  bool hideCurrent = false,
  bool floating = false,
}) {
  final ScaffoldMessengerState messenger = ScaffoldMessenger.of(context);
  if (hideCurrent) messenger.hideCurrentSnackBar();
  messenger.showSnackBar(
    SnackBar(
      content: Text(message),
      backgroundColor: isError ? AppColors.crimson : AppColors.jade,
      behavior: floating ? SnackBarBehavior.floating : null,
    ),
  );
}
