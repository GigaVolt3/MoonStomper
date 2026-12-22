import 'package:flutter_test/flutter_test.dart';
import 'package:moonstomper_app/features/notifications/notification_payload_route.dart';

void main() {
  test('a tapped alert opens the exact page', () {
    final Map<String, Map<String, dynamic>> cases = <String, Map<String, dynamic>>{
      '/chat?dm=1&conversationId=c1': <String, dynamic>{'conversationId': 'c1'},
      '/wiki?page=boss-guide': <String, dynamic>{'pageSlug': 'boss-guide'},
      '/events': <String, dynamic>{'eventId': 'e1'},
      '/events/tournaments?eventId=e2': <String, dynamic>{
        'eventId': 'e2',
        'type': 'tournament',
      },
      '/me/notifications': <String, dynamic>{},
    };
    cases.forEach((String route, Map<String, dynamic> payload) {
      expect(routeForNotificationPayload(payload), route);
    });
  });
}
