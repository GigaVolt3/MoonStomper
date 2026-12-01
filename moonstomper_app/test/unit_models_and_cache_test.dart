import 'package:flutter_test/flutter_test.dart';
import 'package:moonstomper_app/core/cache/lru_cache.dart';
import 'package:moonstomper_app/core/storage/local_storage.dart';
import 'package:moonstomper_app/core/utils/formatters.dart';
import 'package:moonstomper_app/models/chat_message_model.dart';
import 'package:moonstomper_app/models/event_model.dart';
import 'package:moonstomper_app/models/guild_model.dart';
import 'package:moonstomper_app/models/notification_model.dart';
import 'package:moonstomper_app/models/profile_model.dart';
import 'package:moonstomper_app/models/tournament_model.dart';
import 'package:moonstomper_app/models/user_model.dart';
import 'package:moonstomper_app/models/wiki_model.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  group('Domain Models Deserialization & Business Logic', () {
    test('UserModel role validation and serialization', () {
      final UserModel owner = UserModel.fromJson({
        'userId': 'u-001',
        'username': 'Grandmaster',
        'role': 'owner',
        'managedGuilds': ['g1', 'g2'],
      });
      expect(owner.isOwner, isTrue);
      expect(owner.isAdmin, isTrue);
      expect(owner.managedGuilds, contains('g1'));

      final UserModel member = UserModel.fromJson({
        'userId': 'u-002',
        'username': 'Novice',
        'role': 'member',
      });
      expect(member.isOwner, isFalse);
      expect(member.isAdmin, isFalse);

      final Map<String, dynamic> serialized = owner.toJson();
      expect(serialized['userId'], equals('u-001'));
      expect(serialized['role'], equals('owner'));
    });

    test('ProfileModel handles martial arts specs, inner ways, and vacation', () {
      final ProfileModel profile = ProfileModel.fromJson({
        'userId': 'u-777',
        'game_username': 'StormWalker',
        'sect': 'Wudang',
        'primary_weapon': 'Sword',
        'secondary_weapon': 'Fist',
        'inner_ways': ['Tai Chi Flow', 'Cloud Wanderer'],
        'vacation': {
          'is_active': true,
          'reason': 'Meditative Retreat',
          'end_date': '2026-12-01T00:00:00.000Z',
        },
        'level': 60,
      });

      expect(profile.gameUsername, equals('StormWalker'));
      expect(profile.sect, equals('Wudang'));
      expect(profile.innerWays.length, equals(4));
      expect(profile.innerWays[0], equals('Tai Chi Flow'));
      expect(profile.innerWays[1], equals('Cloud Wanderer'));
      expect(profile.innerWays[2], isEmpty);
      expect(profile.innerWays[3], isEmpty);
      expect(profile.vacation.isOnVacation, isTrue);
      expect(profile.vacation.reason, equals('Meditative Retreat'));
      expect(profile.level, equals(60));
    });

    test('EventModel computes role balances correctly', () {
      final EventModel event = EventModel.fromJson({
        'id': 'ev-101',
        'title': 'World Boss: Nine-Tailed Phoenix',
        'description': 'Guild raid in the high mountains',
        'max_participants': 12,
        'status': 'upcoming',
        'participants': [
          {'user_id': 'u1', 'username': 'IronWall', 'role': 'tank'},
          {'user_id': 'u2', 'username': 'HealWave', 'role': 'healer'},
          {'user_id': 'u3', 'username': 'HealHerb', 'role': 'healer'},
          {'user_id': 'u4', 'username': 'BladeMaster', 'role': 'dps'},
          {'user_id': 'u5', 'username': 'FlameStrike', 'role': 'dps'},
          {'user_id': 'u6', 'username': 'BackupBlade', 'role': 'sub'},
        ],
      });

      expect(event.title, equals('World Boss: Nine-Tailed Phoenix'));
      expect(event.tankCount, equals(1));
      expect(event.healerCount, equals(2));
      expect(event.dpsCount, equals(2));
      expect(event.subCount, equals(1));
      expect(event.participants.length, equals(6));
    });

    test('WikiPageModel parses tags and metrics', () {
      final WikiPageModel wiki = WikiPageModel.fromJson({
        'slug': 'wudang-swordplay',
        'title': 'Mastering Wudang Swordplay',
        'category': 'Combat Guides',
        'content': '# Advanced Sword Combo Guide',
        'author_name': 'Elder Lu',
        'views': 4520,
        'likes': 380,
        'tags': ['combat', 'wudang', 'swords'],
      });

      expect(wiki.slug, equals('wudang-swordplay'));
      expect(wiki.category, equals('Combat Guides'));
      expect(wiki.views, equals(4520));
      expect(wiki.tags, contains('wudang'));
    });

    test('WikiPageModel and WikiCommentModel handle metadata and comments', () {
      final WikiPageModel wiki = WikiPageModel.fromJson({
        'slug': 'taichi-inner-arts',
        'title': 'Tai Chi Inner Arts',
        'category': 'Inner Ways',
        'is_pinned': 1,
        'locked': true,
        'needs_update': 0,
        'last_verified_at': 1700000000000,
      });

      expect(wiki.isPinned, isTrue);
      expect(wiki.locked, isTrue);
      expect(wiki.needsUpdate, isFalse);
      expect(wiki.lastVerifiedAt, isNotNull);

      final WikiCommentModel comment = WikiCommentModel.fromJson({
        'id': 'c-1',
        'user_id': 'u-99',
        'username': 'SwordSeeker',
        'content': 'Excellent deflection timing breakdown!',
        'created_at': 1700000000000,
      });

      expect(comment.id, equals('c-1'));
      expect(comment.username, equals('SwordSeeker'));
      expect(comment.content, equals('Excellent deflection timing breakdown!'));
    });

    test('TournamentModel parses format, maxLives, reward, and canManage', () {
      final TournamentModel t = TournamentModel.fromJson({
        'canManage': true,
        'event': {
          'id': 't-101',
          'title': 'Huashan Grand Summit',
          'tournament_format': '3v3',
          'placement_mode': 'grand_finals',
          'max_lives': 2,
          'reward': 'Rare Artifact',
          'status': 'in_progress',
        },
        'matches': [
          {
            'id': 'm-1',
            'round': 1,
            'status': 'in_progress',
            'players': [
              {'key': 'p1', 'ign': 'Blade1'},
              {'key': 'p2', 'ign': 'Blade2'},
            ],
          }
        ],
      });

      expect(t.eventId, equals('t-101'));
      expect(t.format, equals('3v3'));
      expect(t.placementMode, equals('grand_finals'));
      expect(t.maxLives, equals(2));
      expect(t.reward, equals('Rare Artifact'));
      expect(t.canManage, isTrue);
      expect(t.matches.length, equals(1));
    });

    test('EventModel supports tournament classification and rewards', () {
      final EventModel event = EventModel.fromJson({
        'id': 'e-55',
        'title': 'Autumn Invitational',
        'event_type': 'tournament',
        'tournament_format': '1v1',
        'reward': 'Exclusive Title',
      });

      expect(event.eventType, equals('tournament'));
      expect(event.tournamentFormat, equals('1v1'));
      expect(event.isTournament, isTrue);
      expect(event.reward, equals('Exclusive Title'));
    });

    test('ProfileModel serializes and deserializes 10-digit gameUid', () {
      final ProfileModel p = ProfileModel.fromJson({
        'userId': 'u-300',
        'game_username': 'JadeDragon',
        'game_uid': '1088776655',
      });

      expect(p.gameUid, equals('1088776655'));
      final Map<String, dynamic> json = p.toJson();
      expect(json['game_uid'], equals('1088776655'));
    });

    test('ChatMessageModel parses sender role colors and bot flags', () {
      final ChatMessageModel botMsg = ChatMessageModel.fromJson({
        'id': 'msg-99',
        'channel_id': 'chan-announcements',
        'author_name': 'MoonStomper Bot',
        'content': 'Server maintenance completed smoothly.',
        'role_color': '#D4AF37',
        'is_bot': true,
      });

      expect(botMsg.isBot, isTrue);
      expect(botMsg.roleColorHex, equals('#D4AF37'));
      expect(botMsg.authorName, equals('MoonStomper Bot'));
    });

    test('ChatMessageModel parses and preserves reply_to, reply_author, and reply_content', () {
      final ChatMessageModel replyMsg = ChatMessageModel.fromJson({
        'id': 'msg-100',
        'message_id': 'm-reply-100',
        'channel_id': 'c1',
        'author_name': '_volt_z_',
        'content': 'owwww',
        'reply_to': 'm-orig-99',
        'reply_author': 'TargetMaster',
        'reply_content': 'watch out for the boss special',
      });

      expect(replyMsg.replyTo, equals('m-orig-99'));
      expect(replyMsg.replyAuthor, equals('TargetMaster'));
      expect(replyMsg.replyContent, equals('watch out for the boss special'));

      final Map<String, dynamic> json = replyMsg.toJson();
      expect(json['reply_to'], equals('m-orig-99'));
      expect(json['reply_author'], equals('TargetMaster'));
      expect(json['reply_content'], equals('watch out for the boss special'));
    });

    test('NotificationModel parses read status from both int and bool', () {
      final NotificationModel readInt = NotificationModel.fromJson({
        'id': 'notif-1',
        'title': 'Event Reminder',
        'content': 'Raid starts in 30 minutes',
        'is_read': 1,
      });
      expect(readInt.isRead, isTrue);

      final NotificationModel unreadBool = NotificationModel.fromJson({
        'id': 'notif-2',
        'title': 'New Mention',
        'content': 'You were tagged in #general',
        'is_read': false,
      });
      expect(unreadBool.isRead, isFalse);
    });

    test('GuildModel and ChannelModel parse hierarchy cleanly', () {
      final GuildModel guild = GuildModel.fromJson({
        'id': 'guild-88',
        'name': 'Cloud Pavilion',
        'memberCount': 250,
        'channels': [
          {'id': 'c1', 'name': 'welcome', 'type': 0},
          {'id': 'c2', 'name': 'announcements', 'type': 5},
        ],
      });

      expect(guild.name, equals('Cloud Pavilion'));
      expect(guild.memberCount, equals(250));
      expect(guild.channels.length, equals(2));
      expect(guild.channels[1].name, equals('announcements'));
    });
  });

  group('LruCache Bounded Memory & Eviction', () {
    test('Enforces maximum bounded capacity and evicts oldest entry', () {
      final LruCache<String, String> cache = LruCache<String, String>(maxEntries: 3);

      cache.put('a', 'alpha');
      cache.put('b', 'beta');
      cache.put('c', 'gamma');
      expect(cache.length, equals(3));


      cache.put('d', 'delta');
      expect(cache.length, equals(3));
      expect(cache.get('a'), isNull);
      expect(cache.get('b'), equals('beta'));
      expect(cache.get('c'), equals('gamma'));
      expect(cache.get('d'), equals('delta'));
    });

    test('Accessing a key refreshes its MRU priority', () {
      final LruCache<String, int> cache = LruCache<String, int>(maxEntries: 3);

      cache.put('x', 1);
      cache.put('y', 2);
      cache.put('z', 3);


      cache.get('x');


      cache.put('w', 4);
      expect(cache.get('y'), isNull);
      expect(cache.get('x'), equals(1));
      expect(cache.get('z'), equals(3));
      expect(cache.get('w'), equals(4));
    });

    test('Handles invalidation and clear cleanly', () {
      final LruCache<String, String> cache = LruCache<String, String>(maxEntries: 10);
      cache.put('key1', 'val1');
      cache.put('key2', 'val2');

      cache.invalidate('key1');
      expect(cache.get('key1'), isNull);
      expect(cache.get('key2'), equals('val2'));

      cache.clear();
      expect(cache.length, equals(0));
    });
  });

  group('LocalStorage Secure Token Storage', () {
    test('Stores and reads secure tokens faithfully', () async {
      final LocalStorage storage = LocalStorage.instance;
      await storage.init();

      const String token = 'ms_session_jwt_wanderer_token_999888';
      await storage.saveSecureToken('test_key', token);

      final String? retrieved = storage.getSecureToken('test_key');
      expect(retrieved, equals(token));

      await storage.remove('sec_test_key');
      expect(storage.getSecureToken('test_key'), isNull);
    });

    test('Stores primitive strings, ints, and booleans', () async {
      final LocalStorage storage = LocalStorage.instance;
      await storage.init();

      await storage.setString('server_name', 'Where Winds Meet EU');
      expect(storage.getString('server_name'), equals('Where Winds Meet EU'));

      await storage.setInt('max_retries', 5);
      expect(storage.getInt('max_retries'), equals(5));

      await storage.setBool('sound_enabled', true);
      expect(storage.getBool('sound_enabled'), isTrue);
    });
  });

  group('Formatters', () {
    test('Calculates human-readable byte formats', () {
      expect(Formatters.formatBytes(0), equals('0 B'));
      expect(Formatters.formatBytes(1024), equals('1.0 KB'));
      expect(Formatters.formatBytes(1048576 * 10), equals('10.0 MB'));
    });

    test('Formats system uptime hours and minutes', () {
      expect(Formatters.formatUptime(3665), equals('1h 1m'));
      expect(Formatters.formatUptime(7200), equals('2h 0m'));
      expect(Formatters.formatUptime(86400 * 2 + 3600), equals('49h 0m'));
    });
  });
}
