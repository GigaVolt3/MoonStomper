import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_messaging/firebase_messaging.dart';

import 'firebase_options.dart';
import 'notification_display_service.dart';
import 'push_payload.dart';

/// Background/terminated handler for data-only FCM messages.
///
/// The server sends notification+data payloads, so in the background the OS
/// renders the tray notification itself and this handler is skipped; it only
/// fires for data-only messages (legacy), where no tray notification exists
/// yet and we must display one ourselves via flutter_local_notifications.
@pragma('vm:entry-point')
Future<void> firebaseMessagingBackgroundHandler(RemoteMessage message) async {
  try {
    await Firebase.initializeApp(options: DefaultFirebaseOptions.android);
  } catch (_) {
    // Already initialized in this isolate.
  }
  if (message.notification != null) return;
  final PushPayload payload = parsePushData(
    message.data,
    notificationTitle: message.notification?.title,
    notificationBody: message.notification?.body,
  );
  final NotificationDisplayService display = NotificationDisplayService.instance;
  await display.init();
  // force: the settings cache is not loaded in the background isolate, and
  // the server already applied delivery gating before sending.
  await display.show(payload, deliveryAlert: true, force: true);
}
