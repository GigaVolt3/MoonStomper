import 'package:flutter_test/flutter_test.dart';
import 'package:moonstomper_app/core/api/api_endpoints.dart';
import 'package:moonstomper_app/models/chat_message_model.dart';
import 'package:moonstomper_app/models/event_model.dart';
import 'package:moonstomper_app/models/guild_model.dart';
import 'package:moonstomper_app/models/profile_model.dart';

void main() {
  group('Backend Endpoint Contracts Verification', () {
    test('Community chat routes match routes/beta.js exactly', () {
      expect(ApiEndpoints.betaServers, equals('/api/beta/servers'));
      expect(ApiEndpoints.betaChannels('123'), equals('/api/beta/servers/123/channels'));
      expect(ApiEndpoints.betaMembers('123'), equals('/api/beta/servers/123/members'));
      expect(ApiEndpoints.betaMessages('123', '456'), equals('/api/beta/servers/123/456/messages?limit=50'));
      expect(ApiEndpoints.betaMessages('123', '456', before: '789'), equals('/api/beta/servers/123/456/messages?limit=50&before=789'));
      expect(ApiEndpoints.betaSendMessage('123', '456'), equals('/api/beta/servers/123/456/messages'));
      expect(ApiEndpoints.betaMessageDetail('123', '456', '789'), equals('/api/beta/servers/123/456/messages/789'));
      expect(ApiEndpoints.betaStream('123', '456'), equals('/api/beta/stream?guild=123&channel=456'));
    });

    test('Events, profile, and notification routes match server.js', () {
      expect(ApiEndpoints.userEvents, equals('/api/user-events'));
      expect(ApiEndpoints.eventRegister('ev-1'), equals('/api/user-events/ev-1/register'));
      expect(ApiEndpoints.eventCancel('ev-1'), equals('/api/user-events/ev-1/cancel'));
      expect(ApiEndpoints.userProfile, equals('/api/user/profile'));
      expect(ApiEndpoints.userProfileUpdate, equals('/api/user/profile/update'));
      expect(ApiEndpoints.notifications, equals('/api/notifications/history'));
    });
  });

  group('Model Deserialization Tests', () {
    test('ChannelModel handles string type from beta.js', () {
      final Map<String, dynamic> json = {
        'id': '1462862275953033380',
        'name': '📢announcements',
        'type': 'announcement',
        'topic': 'Server news',
        'nsfw': false,
        'canSend': true,
        'lastMessageId': '1573903450847322274'
      };

      final ChannelModel ch = ChannelModel.fromJson(json);
      expect(ch.id, equals('1462862275953033380'));
      expect(ch.name, equals('📢announcements'));
      expect(ch.isAnnouncement, isTrue);
      expect(ch.canSend, isTrue);
      expect(ch.topic, equals('Server news'));
    });

    test('ChatMessageModel parses SQLite mirror row payload from beta.js', () {
      final Map<String, dynamic> json = {
        'id': 4924,
        'guild_id': '1462859333577605355',
        'channel_id': '1462862275953033380',
        'message_id': '1566420975916941503',
        'author_id': '533451328014385182',
        'username': '_volt_z_',
        'avatar': 'https://cdn.discordapp.com/avatars/533451328014385182/avatar.webp?size=64',
        'color': '#f1c40f',
        'content': '@everyone gvg in 30 min',
        'reply_to': '1566410000000000000',
        'created_at': 1793534263353
      };

      final ChatMessageModel msg = ChatMessageModel.fromJson(json);
      expect(msg.messageId, equals('1566420975916941503'));
      expect(msg.effectiveId, equals('1566420975916941503'));
      expect(msg.authorName, equals('_volt_z_'));
      expect(msg.roleColorHex, equals('#f1c40f'));
      expect(msg.content, equals('@everyone gvg in 30 min'));
      expect(msg.replyTo, equals('1566410000000000000'));
      expect(msg.timestamp.millisecondsSinceEpoch, equals(1793534263353));
    });

    test('ProfileModel unwraps nested profile object from /api/user/profile', () {
      final Map<String, dynamic> serverResponse = {
        'exists': true,
        'username': 'Volt-Z',
        'updatedAt': 1793534263353,
        'redeemCodesUsed': 7,
        'profile': {
          'game_username': 'HeroWanderer',
          'bio': 'Master of the Spear',
          'sect': 'Wudang',
          'primary_weapon': 'Spear',
          'secondary_weapon': 'Sword',
          'inner_ways': ['Skill A', 'Skill B', 'Skill C', 'Skill D'],
          'vacation': {
            'is_active': true,
            'reason': 'Traveling across mountains',
          }
        }
      };

      final ProfileModel profile = ProfileModel.fromJson(serverResponse);
      expect(profile.gameUsername, equals('HeroWanderer'));
      expect(profile.bio, equals('Master of the Spear'));
      expect(profile.sect, equals('Wudang'));
      expect(profile.primaryWeapon, equals('Spear'));
      expect(profile.innerWays.length, equals(4));
      expect(profile.vacation.isOnVacation, isTrue);
      expect(profile.vacation.reason, equals('Traveling across mountains'));
      expect(profile.redeemCodesUsed, equals(7));
    });

    test('EventModel parses /api/user-events enriched response', () {
      final Map<String, dynamic> json = {
        'id': 'ev-100',
        'guild_id': '1462859333577605355',
        'guild_name': 'MoonStep',
        'title': 'Grand GvG Siege',
        'description': '3v3 Tournament & Castle Conquest',
        'start_time': 1793534263353,
        'max_participants': 20,
        'participant_count': 15,
        'is_full': false,
        'my_registration': {
          'status': 'accepted',
          'role_selected': 'Tank',
        }
      };

      final EventModel event = EventModel.fromJson(json);
      expect(event.id, equals('ev-100'));
      expect(event.guildName, equals('MoonStep'));
      expect(event.participantCount, equals(15));
      expect(event.isRegistered, isTrue);
      expect(event.myRole, equals('Tank'));
    });
  });
}
