import 'package:flutter_test/flutter_test.dart';
import 'package:moonstomper_app/core/api/api_endpoints.dart';
import 'package:moonstomper_app/features/guild_admin/guild_admin_parsers.dart';

void main() {
  group('Guild admin parity', () {
    test('module request and clear-away routes match web contracts', () {
      expect(ApiEndpoints.guildVacationClear('g1'), '/api/guild/g1/vacation/clear');
      expect(
        ApiEndpoints.guildRequestModule('g1'),
        '/api/guild/g1/request-module',
      );
      expect(
        ApiEndpoints.guildResolveModuleRequest('g1'),
        '/api/guild/g1/resolve-module-request',
      );
    });

    test('accepts both away-member id shapes', () {
      expect(
        GuildAdminParsers.awayMemberId(<String, dynamic>{'userId': '123'}),
        '123',
      );
      expect(
        GuildAdminParsers.awayMemberId(<String, dynamic>{'user_id': '456'}),
        '456',
      );
      expect(GuildAdminParsers.awayMemberId('garbage'), '');
    });

    test('never exposes a stored key, only the masked hint', () {
      expect(
        GuildAdminParsers.storedKeyHint(<String, dynamic>{
          'groq_api_key_set': true,
          'groq_api_key_hint': 'gsk_••••9abc',
        }),
        'gsk_••••9abc',
      );
      expect(
        GuildAdminParsers.storedKeyHint(<String, dynamic>{
          'groq_api_key_set': false,
          'groq_api_key_hint': 'gsk_••••9abc',
        }),
        '',
      );
    });
  });
}
