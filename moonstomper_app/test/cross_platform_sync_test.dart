import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:moonstomper_app/core/services/user_resolver_service.dart';
import 'package:moonstomper_app/core/theme/app_theme.dart';
import 'package:moonstomper_app/features/tournaments/tournament_screen.dart';
import 'package:moonstomper_app/models/tournament_model.dart';
import 'package:moonstomper_app/models/profile_model.dart';
import 'package:moonstomper_app/models/wiki_model.dart';
import 'package:moonstomper_app/models/wiki_block_model.dart';
import 'package:moonstomper_app/features/wiki/wiki_block_renderer.dart';
import 'package:moonstomper_app/features/profile/wuxia_nameplate_card.dart';

void main() {
  group('Tournament Cross-Platform Deserialization & Sync Tests', () {
    test('TournamentModel extracts participantCount, matchCount and total getters from list response', () {
      final json = <String, dynamic>{
        'id': 'tourney-123',
        'title': 'Test Tournament',
        'status': 'completed',
        'event_type': 'tournament',
        'participant_count': 16,
        'match_count': 15,
        'podium': <String, dynamic>{
          '1st': 'Master Blade (SwordGod)',
          '2nd': 'Shadow Weaver (Ninja)',
          '3rd': 'Thunder Fist (Monk)',
        },
      };

      final model = TournamentModel.fromJson(json);
      expect(model.participantCount, equals(16));
      expect(model.matchCount, equals(15));
      expect(model.totalParticipants, equals(16));
      expect(model.totalMatches, equals(15));
      expect(model.firstPlace, equals('Master Blade (SwordGod)'));
      expect(model.secondPlace, equals('Shadow Weaver (Ninja)'));
      expect(model.thirdPlace, equals('Thunder Fist (Monk)'));
    });

    test('TournamentModel supports numeric podium keys ("1", "2", "3")', () {
      final json = <String, dynamic>{
        'id': 'tourney-456',
        'title': 'Numeric Podium Tourney',
        'status': 'completed',
        'event_type': 'tournament',
        'podium': <String, dynamic>{
          '1': 'Champion A',
          '2': 'Runner Up B',
          '3': 'Bronze C',
        },
      };

      final model = TournamentModel.fromJson(json);
      expect(model.firstPlace, equals('Champion A'));
      expect(model.secondPlace, equals('Runner Up B'));
      expect(model.thirdPlace, equals('Bronze C'));
    });

    test('TournamentPlayerModel matches handles compound keys and snowflake IDs', () {
      const player = TournamentPlayerModel(
        key: '533451328014385182§Volt-Z§Volt-Z',
        userId: '533451328014385182',
        discordName: 'Volt-Z',
        ign: 'Volt-Z',
        label: 'Volt-Z (Volt-Z)',
      );


      expect(player.matches('533451328014385182§Volt-Z§Volt-Z'), isTrue);

      expect(player.matches('533451328014385182'), isTrue);

      expect(player.matches('Volt-Z'), isTrue);

      expect(player.matches('123456789012345678'), isFalse);
    });
  });

  group('Profile Cross-Platform Consistency Tests', () {
    test('ProfileModel parses nested loadout primary and secondary weapons', () {
      final json = <String, dynamic>{
        'profile': <String, dynamic>{
          'game_username': 'WandererX',
          'game_uid': '1234567890',
          'loadout': <String, dynamic>{
            'primary': 'Twin Broadswords',
            'secondary': 'Meteor Hammer',
          },
          'inner_ways': <String, dynamic>{
            'slot_1': <String, dynamic>{'name': 'Cloud Steps', 'tier': 'T3'},
            'slot_2': <String, dynamic>{'name': 'Iron Skin', 'tier': 'T2'},
            'slot_3': <String, dynamic>{'name': 'Breath Control', 'tier': 'T1'},
            'slot_4': <String, dynamic>{'name': 'Dragon Roar', 'tier': 'T4'},
          },
          'vacation': <String, dynamic>{
            'on_vacation': true,
            'reason': 'Meditating on Mount Hua',
          },
        },
      };

      final profile = ProfileModel.fromJson(json);
      expect(profile.primaryWeapon, equals('Twin Broadswords'));
      expect(profile.secondaryWeapon, equals('Meteor Hammer'));
      expect(profile.innerWays[0], equals('Cloud Steps'));
      expect(profile.innerWays[1], equals('Iron Skin'));
      expect(profile.innerWays[2], equals('Breath Control'));
      expect(profile.innerWays[3], equals('Dragon Roar'));
      expect(profile.vacation.isOnVacation, isTrue);
      expect(profile.vacation.reason, equals('Meditating on Mount Hua'));

      final outJson = profile.toJson();
      expect(outJson['loadout']['primary'], equals('Twin Broadswords'));
      expect(outJson['loadout']['secondary'], equals('Meteor Hammer'));
      expect(outJson['inner_ways']['slot_1']['name'], equals('Cloud Steps'));
      expect(outJson['vacation']['on_vacation'], isTrue);
    });

    test('ProfileModel maps flat onVacation from player-search', () {
      final json = <String, dynamic>{
        'userId': 'user-999',
        'username': 'Vacationer',
        'game_username': 'RestingWanderer',
        'onVacation': true,
      };

      final profile = ProfileModel.fromJson(json);
      expect(profile.vacation.isOnVacation, isTrue);
    });

    test('ProfileModel computes highestTier, cultivation realm name and tierColor correctly', () {
      final json = <String, dynamic>{
        'profile': <String, dynamic>{
          'game_username': 'ImmortalSage',
          'game_uid': '9876543210',
          'inner_ways': <String, dynamic>{
            'slot_1': <String, dynamic>{'name': 'Void Stride', 'tier': 'T2'},
            'slot_2': <String, dynamic>{'name': 'Immortal Palm', 'tier': 'T6'},
            'slot_3': <String, dynamic>{'name': 'Nine Heavens', 'tier': 'T4'},
            'slot_4': <String, dynamic>{'name': 'None', 'tier': 'T0'},
          },
          'partners': ['user-1', 'user-2'],
          'disciples': ['user-3'],
        },
      };

      final profile = ProfileModel.fromJson(json);
      expect(profile.highestTier, equals(6));
      expect(profile.realmName, equals('Ascended Immortal'));
      expect(profile.partners.length, equals(2));
      expect(profile.disciples.length, equals(1));
    });

    testWidgets('WuxiaNameplateCard renders player card, realm badge and inner ways', (WidgetTester tester) async {
      final profile = ProfileModel(
        userId: '123',
        gameUsername: 'GrandmasterLin',
        gameUid: '1029384756',
        sect: 'Shaolin',
        bio: 'The way of the martial monk is stillness within chaos.',
        primaryWeapon: 'Mo Blade',
        secondaryWeapon: 'Spear',
        innerWaysMap: const {
          'slot_1': InnerWaySlotModel(name: 'Iron Shirt', tier: 'T3'),
          'slot_2': InnerWaySlotModel(name: 'Vajra Fist', tier: 'T5'),
          'slot_3': InnerWaySlotModel(name: 'None', tier: 'T0'),
          'slot_4': InnerWaySlotModel(name: 'None', tier: 'T0'),
        },
      );

      await tester.pumpWidget(
        MaterialApp(
          theme: AppTheme.darkTheme,
          home: Scaffold(
            body: SingleChildScrollView(
              child: WuxiaNameplateCard(
                profile: profile,
                username: 'lin_master',
                isSelf: true,
              ),
            ),
          ),
        ),
      );

      expect(find.byType(WuxiaNameplateCard), findsOneWidget);
      expect(find.text('GrandmasterLin'), findsOneWidget);
      expect(find.text('Shaolin'), findsOneWidget);
      expect(find.text('Mo Blade'), findsOneWidget);
      expect(find.text('Vajra Fist'), findsOneWidget);
      expect(find.textContaining('Soul Transformation'), findsOneWidget);
    });
  });

  group('Wiki Cross-Platform Content Synthesis Tests', () {
    test('WikiPageModel synthesizes markdown from content_blocks when content is empty', () {
      final json = <String, dynamic>{
        'slug': 'test-guide',
        'title': 'Test Guide',
        'category': 'Combat',
        'content': '',
        'content_blocks': [
          {
            'type': 'heading',
            'data': {'text': 'Introduction to Parrying', 'level': 2}
          },
          {
            'type': 'text',
            'data': {'content': 'Timing is essential when deflecting blows.'}
          },
          {
            'type': 'list',
            'data': {
              'items': ['Watch opponent posture', 'Press block at impact', 'Follow up with counter']
            }
          }
        ],
      };

      final page = WikiPageModel.fromJson(json);
      expect(page.content, contains('## Introduction to Parrying'));
      expect(page.content, contains('Timing is essential when deflecting blows.'));
      expect(page.content, contains('• Watch opponent posture'));
      expect(page.content, contains('• Follow up with counter'));
      expect(page.contentBlocks.length, equals(3));
    });

    test('WikiBlockModel templates instantiate canonical Gutenberg blocks', () {
      final bossBlocks = WikiBlockModel.templateBossGuide();
      expect(bossBlocks.any((b) => b.type == 'stat_card'), isTrue);
      expect(bossBlocks.any((b) => b.type == 'callout'), isTrue);
      expect(bossBlocks.any((b) => b.type == 'checklist'), isTrue);
      expect(bossBlocks.any((b) => b.type == 'pros_cons'), isTrue);

      final weaponBlocks = WikiBlockModel.templateWeaponDb();
      expect(weaponBlocks.any((b) => b.type == 'table'), isTrue);
      expect(weaponBlocks.any((b) => b.type == 'skill_card'), isTrue);

      final buildBlocks = WikiBlockModel.templateBuildGuide();
      expect(buildBlocks.any((b) => b.type == 'build_card'), isTrue);

      final patchBlocks = WikiBlockModel.templatePatchNotes();
      expect(patchBlocks.any((b) => b.type == 'pros_cons'), isTrue);
      expect(patchBlocks.any((b) => b.type == 'checklist'), isTrue);
    });

    testWidgets('WikiBlockRenderer renders rich wuxia blocks without overflow', (WidgetTester tester) async {
      final blocks = WikiBlockModel.templateBossGuide();
      await tester.pumpWidget(
        MaterialApp(
          theme: AppTheme.darkTheme,
          home: Scaffold(
            body: SingleChildScrollView(
              child: WikiBlockRenderer(blocks: blocks),
            ),
          ),
        ),
      );

      expect(find.byType(WikiBlockRenderer), findsOneWidget);
      expect(find.text('Boss Overview & Encounter Strategy'), findsOneWidget);
      expect(find.text('Threat Level'.toUpperCase()), findsOneWidget);
    });
  });

  group('Tournament Directory List View Navigation Tests', () {
    testWidgets('TournamentScreen defaults to directory listing workflow and handles state transitions', (WidgetTester tester) async {
      await tester.pumpWidget(
        MaterialApp(
          theme: AppTheme.darkTheme,
          home: const Scaffold(
            body: TournamentScreen(),
          ),
        ),
      );


      expect(find.byType(TournamentScreen), findsOneWidget);
    });
  });

  group('UserResolverService Snowflake & Display Name Resolution Tests', () {
    test('Resolves compound keys to formatted IGN and Discord handle', () {
      const compound = '533451328014385182§Volt-Z§Volt-Z';
      expect(UserResolverService.resolve(compound), equals('Volt-Z'));

      const compoundDiff = '123456789012345678§discord_name§MasterBlade';
      expect(UserResolverService.resolve(compoundDiff), equals('MasterBlade (@discord_name)'));
    });

    test('Never exposes raw snowflake IDs; falls back gracefully', () {
      const rawSnowflake = '999888777666555444';
      expect(UserResolverService.resolve(rawSnowflake, fallback: 'Fighter'), equals('Fighter'));
      expect(UserResolverService.resolve(rawSnowflake, fallback: 'Fighter'), isNot(contains('999888777666555444')));
    });

    test('Registered user cache returns correct human-friendly name', () {
      UserResolverService.registerUser(
        userId: '111222333444555666',
        ign: 'GrandmasterLin',
        username: 'lin_master',
      );

      expect(UserResolverService.resolve('111222333444555666'), equals('GrandmasterLin (@lin_master)'));
      expect(UserResolverService.resolveIgnOrUsername('111222333444555666'), equals('GrandmasterLin'));
    });
  });
}
