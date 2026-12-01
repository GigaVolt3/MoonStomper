import 'package:flutter_test/flutter_test.dart';
import 'package:moonstomper_app/core/api/api_endpoints.dart';
import 'package:moonstomper_app/features/notifications/notification_parsers.dart';

void main() {
  group('Advanced notification payload parsing', () {
    test('live stream and history endpoints match web contracts', () {
      expect(
        ApiEndpoints.notificationsStream,
        '/api/notifications/stream',
      );
      expect(
        ApiEndpoints.notificationsDeleteHistory,
        '/api/notifications/history',
      );
    });

    test('reads unread count from either response shape', () {
      expect(NotificationParsers.unreadCount(<String, dynamic>{'unread': 7}), 7);
      expect(
        NotificationParsers.unreadCount(<String, dynamic>{'unreadCount': '3'}),
        3,
      );
      expect(NotificationParsers.unreadCount('html'), 0);
    });

    test('parses level and mute rows with snake_case web keys', () {
      final dynamic payload = <String, dynamic>{
        'levels': <dynamic>[
          <String, dynamic>{
            'guild_id': 'g1',
            'channel_id': 'c1',
            'level': 'mentions',
          },
        ],
        'mutes': <dynamic>[
          <String, dynamic>{'guildId': 'g1', 'channelId': 'c2'},
        ],
      };
      expect(
        NotificationParsers.channelRows(payload, 'levels', levelKey: 'level'),
        equals(<Map<String, String>>[
          <String, String>{
            'guildId': 'g1',
            'channelId': 'c1',
            'level': 'mentions',
          },
        ]),
      );
      expect(
        NotificationParsers.channelRows(payload, 'mutes'),
        equals(<Map<String, String>>[
          <String, String>{
            'guildId': 'g1',
            'channelId': 'c2',
            'level': '',
          },
        ]),
      );
    });

    test('diagnostics never invent tokens and count from token list', () {
      final Map<String, dynamic> diag = NotificationParsers.diagnostics(
        <String, dynamic>{
          'fcmConfigured': false,
          'tokens': <dynamic>[
            <String, dynamic>{'tokenPreview': 'gsk...abc'},
          ],
        },
      );
      expect(diag['fcmConfigured'], isFalse);
      expect(diag['tokenCount'], 1);
      expect((diag['tokens'] as List<dynamic>).length, 1);
      expect(NotificationParsers.diagnostics(null), isEmpty);
    });
  });
}
