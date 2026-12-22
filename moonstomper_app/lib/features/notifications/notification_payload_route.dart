import '../../models/notification_model.dart';
import 'notification_route.dart';

/// Page for a tapped phone or PC alert. Uses the same rules as the inbox, so
/// an alert and its inbox row open the same place. Alerts sent without a type
/// are told apart by the ids they carry; anything else opens the inbox.
String routeForNotificationPayload(Map<String, dynamic> payload) {
  String id(String key) => payload[key]?.toString() ?? '';
  final Map<String, dynamic> json = <String, dynamic>{
    ...payload,
    'data': <String, dynamic>{'deepLink': payload, ...payload},
  };
  final String? exact = notificationRoute(NotificationModel.fromJson(json));
  if (exact != null) return exact;
  if (id('eventId').isNotEmpty) return '/events';
  return '/me/notifications';
}
