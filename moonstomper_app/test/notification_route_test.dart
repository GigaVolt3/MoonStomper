import 'package:flutter_test/flutter_test.dart';
import 'package:moonstomper_app/features/notifications/notification_route.dart';
import 'package:moonstomper_app/models/notification_model.dart';

NotificationModel n({
  String type = 'system',
  String? eventId,
  String? pageSlug,
  String? channelId,
  Map<String, dynamic>? deepLink,
}) {
  return NotificationModel(
    id: '1',
    title: 't',
    message: 'm',
    type: type,
    createdAt: DateTime(2026),
    eventId: eventId,
    pageSlug: pageSlug,
    channelId: channelId,
    deepLink: deepLink,
  );
}

void main() {
  test('tournament event opens tournament with id', () {
    expect(notificationRoute(n(type: 'tournament', eventId: 'e1')),
        '/events/tournaments?eventId=e1');
    expect(notificationRoute(n(type: 'events', deepLink: <String, dynamic>{'subType': 'tournament', 'eventId': 'e2'})),
        '/events/tournaments?eventId=e2');
  });

  test('other events open events list', () {
    expect(notificationRoute(n(type: 'event', eventId: 'e1')), '/events');
    expect(notificationRoute(n(type: 'events')), '/events');
  });

  test('wiki with slug opens page', () {
    expect(notificationRoute(n(type: 'wiki', pageSlug: 'my page')),
        '/wiki?page=my%20page');
  });

  test('dm with conversation id opens chat', () {
    expect(
        notificationRoute(n(
            type: 'dm',
            deepLink: <String, dynamic>{'conversationId': 'c9'})),
        '/chat?dm=1&conversationId=c9');
  });

  test('rewards, invitations and membership', () {
    expect(notificationRoute(n(type: 'reward')), '/guild');
    expect(notificationRoute(n(type: 'invitation')), '/me/invitations');
    expect(notificationRoute(n(type: 'membership_requests')), '/me/guild-admin');
    expect(notificationRoute(n(type: 'join_request_decisions')), '/guild/mine');
  });

  test('unknown stays', () {
    expect(notificationRoute(n()), isNull);
  });
}
