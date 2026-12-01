import 'package:flutter_test/flutter_test.dart';
import 'package:moonstomper_app/core/api/api_endpoints.dart';
import 'package:moonstomper_app/features/chat/chat_parsers.dart';
import 'package:moonstomper_app/models/chat_message_model.dart';

void main() {
  group('Community chat parity parsers', () {
    test('bot voice status endpoint matches web contract', () {
      expect(
        ApiEndpoints.voiceBotStatus('g1'),
        '/api/beta/voice/discord/status?guildId=g1',
      );
    });

    test('parses translate language map from web payload', () {
      final Map<String, String> langs = ChatParsers.translateLangs(
        <String, dynamic>{
          'langs': <String, dynamic>{
            'en': 'English',
            'zh-CN': 'Chinese (Simplified)',
          },
        },
      );
      expect(langs['en'], 'English');
      expect(langs['zh-CN'], 'Chinese (Simplified)');
    });

    test('falls back to list-shaped language payloads', () {
      expect(
        ChatParsers.translateLangs(<String, dynamic>{
          'langs': <dynamic>[
            'en',
            <String, dynamic>{'code': 'fr', 'label': 'French'},
          ],
        }),
        equals(<String, String>{'en': 'en', 'fr': 'French'}),
      );
    });

    test('parses mention members with display name fallback', () {
      final List<Map<String, String>> members = ChatParsers.mentionMembers(
        <String, dynamic>{
          'members': <dynamic>[
            <String, dynamic>{
              'id': '1',
              'username': 'wanderer',
              'displayName': 'Wanderer',
            },
            <String, dynamic>{'id': '2', 'username': 'nameless'},
            <String, dynamic>{'id': '3'},
          ],
          'roles': <dynamic>[],
        },
      );
      expect(members, hasLength(3));
      expect(members.first['displayName'], 'Wanderer');
      expect(members[1]['displayName'], 'nameless');
      expect(members.last['displayName'], 'Member');
    });

    test('edit preserves identity and updates content via copyWith', () {
      final ChatMessageModel msg = ChatMessageModel(
        id: 'local-1',
        messageId: '123456789',
        channelId: 'chan-1',
        authorId: 'user-1',
        authorName: 'Tester',
        content: 'before',
        timestamp: DateTime(2026),
      );
      final ChatMessageModel edited = msg.copyWith(content: 'after');

      expect(edited.content, 'after');
      expect(edited.effectiveId, '123456789');
      expect(edited.authorId, msg.authorId);
      expect(msg.content, 'before');
    });
  });
}
