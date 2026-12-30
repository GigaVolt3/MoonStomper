import 'package:flutter/material.dart';

import '../../core/api/api_client.dart';

/// Runs one action of the messenger and says so when it did not work. Without
/// this a tap without a connection simply did nothing. True when it worked.
Future<bool> runMessageAction(
  BuildContext context,
  Future<void> Function() action, {
  String failure = 'That did not work. Check your connection and try again.',
}) async {
  final ScaffoldMessengerState? messenger = ScaffoldMessenger.maybeOf(context);
  try {
    await action();
    return true;
  } catch (e) {
    debugPrint(e.toString());
    // A refusal by the server has its own reason; anything else is technical.
    final bool refused =
        e is ApiException && e.statusCode >= 400 && e.statusCode < 500 &&
            e.statusCode != 408 && e.message.trim().isNotEmpty;
    if (messenger != null && messenger.mounted) {
      messenger
        ..hideCurrentSnackBar()
        ..showSnackBar(SnackBar(content: Text(refused ? e.message : failure)));
    }
    return false;
  }
}
