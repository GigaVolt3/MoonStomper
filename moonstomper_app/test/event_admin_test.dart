import 'package:flutter_test/flutter_test.dart';
import 'package:moonstomper_app/core/api/api_endpoints.dart';
import 'package:moonstomper_app/features/events/event_admin_parsers.dart';

void main() {
  group('Event administration parity', () {
    test('routes match guild-side web contracts', () {
      expect(
        ApiEndpoints.guildEventTemplates('g1'),
        '/api/guild/g1/event-templates',
      );
      expect(
        ApiEndpoints.guildEventTemplate('g1', 't1'),
        '/api/guild/g1/event-templates/t1',
      );
      expect(
        ApiEndpoints.guildEventParticipant('g1', 'e1', 'u1'),
        '/api/guild/g1/events/e1/participants/u1',
      );
      expect(
        ApiEndpoints.guildEventJudges('g1', 'e1'),
        '/api/guild/g1/events/e1/judges',
      );
      expect(
        ApiEndpoints.guildEventExport('g1', 'e1', 'csv'),
        '/api/guild/g1/events/e1/export?format=csv',
      );
      expect(ApiEndpoints.stickers, '/api/stickers');
      expect(ApiEndpoints.stickerFile('s1'), '/api/stickers/s1/file');
      expect(ApiEndpoints.emojiList('g1'), '/api/emoji/list?guild_id=g1');
      expect(ApiEndpoints.emojiUpload, '/api/emoji/upload');
      expect(
        ApiEndpoints.emojiDelete('e1', 'g1'),
        '/api/emoji/e1?guild_id=g1',
      );
    });

    test('parses templates, participants and judges defensively', () {
      final dynamic templates = <dynamic>[
        <String, dynamic>{'id': 't1', 'name': 'Raid night'},
      ];
      expect(EventAdminParsers.rows(templates).single['name'], 'Raid night');

      final dynamic participants = <dynamic>[
        <String, dynamic>{
          'user_id': 'u1',
          'username': 'Wanderer',
          'status': 'accepted',
          'check_in_time': 1700000000000,
        },
        <String, dynamic>{'userId': 'u2'},
      ];
      final List<Map<String, dynamic>> rows =
          EventAdminParsers.rows(participants);
      expect(EventAdminParsers.userId(rows.first), 'u1');
      expect(EventAdminParsers.checkedIn(rows.first), isTrue);
      expect(EventAdminParsers.checkedIn(rows.last), isFalse);

      expect(EventAdminParsers.rows('html'), isEmpty);
      expect(EventAdminParsers.text(null, 'title'), '—');
    });
  });
}
