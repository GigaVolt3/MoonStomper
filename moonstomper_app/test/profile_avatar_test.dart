import 'package:flutter_test/flutter_test.dart';
import 'package:moonstomper_app/features/profile/edit_nameplate_validation.dart';
import 'package:moonstomper_app/models/profile_model.dart';

void main() {
  group('profile avatar source', () {
    test('parses resolved avatar and options', () {
      final ProfileModel p = ProfileModel.fromJson(<String, dynamic>{
        'profile': <String, dynamic>{
          'game_username': 'Volt-Z',
          'avatar': 'https://game.example/head.png',
          'avatar_source': 'wwm',
          'avatar_resolved_source': 'wwm',
          'avatar_options': <String, dynamic>{
            'discord': 'https://cdn.discordapp.com/avatars/1/a.png',
            'wwm': 'https://game.example/head.png',
            'wwm_linked': true,
          },
        },
      });
      expect(p.avatar, 'https://game.example/head.png');
      expect(p.avatarSource, 'wwm');
      expect(p.avatarResolvedSource, 'wwm');
      expect(p.discordAvatar, contains('discordapp'));
      expect(p.wwmAvatar, 'https://game.example/head.png');
      expect(p.wwmLinked, isTrue);
      expect(p.toJson()['avatar_source'], 'wwm');
    });

    test('update payload sends avatar_source', () {
      final Map<String, dynamic> body = buildNameplateUpdatePayload(
        ign: 'Volt-Z',
        uid: '0019608928',
        bio: '',
        sect: 'Midnight Blades',
        primaryWeapon: 'Spear',
        secondaryWeapon: 'Spear',
        slot1Name: '',
        slot1Tier: 'T0',
        slot2Name: '',
        slot2Tier: 'T0',
        slot3Name: '',
        slot3Tier: 'T0',
        slot4Name: '',
        slot4Tier: 'T0',
        partners: const <String>[],
        disciples: const <String>[],
        avatarSource: 'discord',
      );
      expect(body['avatar_source'], 'discord');
    });
  });
}
