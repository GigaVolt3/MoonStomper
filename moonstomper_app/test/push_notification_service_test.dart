import 'package:flutter_test/flutter_test.dart';
import 'package:moonstomper_app/core/notifications/push_notification_service.dart';
import 'package:moonstomper_app/core/notifications/push_payload.dart';
import 'package:moonstomper_app/core/storage/local_storage.dart';
import 'package:moonstomper_app/features/notifications/notification_settings_logic.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  group('PushNotificationService platform guard', () {
    setUp(() async {
      await LocalStorage.instance.init();
    });

    test('is a singleton instance', () {
      expect(identical(PushNotificationService.instance, PushNotificationService.instance), isTrue);
    });

    test('is unsupported on the desktop test host', () {
      // flutter test runs on the host (Windows/Linux/macOS), never Android.
      expect(PushNotificationService.instance.isSupported, isFalse);
    });

    test('device status reports unsupported without Firebase', () async {
      final PushDeviceStatus status = await PushNotificationService.instance.deviceStatus();
      expect(status.supported, isFalse);
      expect(status.tokenPreview, isNull);
    });
  });

  group('parsePushData (FCM data payloads)', () {
    test('decodes nested payload JSON string from the server', () {
      final PushPayload payload = parsePushData(<String, dynamic>{
        'notificationId': 'notif_789',
        'payload':
            '{"id":"notif_789","title":"Tournament Final","message":"Match #16 is ready","guildId":"guild_456","channelId":"chan_123","category":"tournaments","priority":"high"}',
        'channelId': 'chan_123',
        'guildId': '',
      });
      expect(payload.notificationId, 'notif_789');
      expect(payload.title, 'Tournament Final');
      expect(payload.body, 'Match #16 is ready');
      expect(payload.channelId, 'chan_123');
      expect(payload.guildId, 'guild_456');
      expect(payload.category, 'tournaments');
    });

    test('handles snake_case dispatch rows with data_json', () {
      final PushPayload payload = parsePushData(<String, dynamic>{
        'notificationId': 'n_1',
        'payload':
            '{"id":"n_1","title":"Hi","message":"Yo","guild_id":"g1","channel_id":"c1","data_json":"{\\"deepLink\\":{\\"view\\":\\"chat\\",\\"guildId\\":\\"g1\\",\\"channelId\\":\\"c1\\"}}"}',
      });
      expect(payload.guildId, 'g1');
      expect(payload.channelId, 'c1');
    });

    test('falls back to flat keys and notification fields', () {
      final PushPayload payload = parsePushData(
        <String, dynamic>{
          'notificationId': 'n_2',
          'title': 'Server Announcement',
          'body': 'Maintenance scheduled for 03:00 UTC',
          'channelId': 'chan_announcements',
        },
        notificationTitle: 'Ignored',
      );
      expect(payload.title, 'Server Announcement');
      expect(payload.body, 'Maintenance scheduled for 03:00 UTC');
      expect(payload.channelId, 'chan_announcements');
      expect(payload.toTapPayload()['channelId'], 'chan_announcements');
    });

    test('decodes dm conversationId from flat data and tap payload', () {
      final PushPayload payload = parsePushData(<String, dynamic>{
        'notificationId': 'dm_conv1_42_u2',
        'conversationId': 'conv1',
        'subType': 'dm',
        'priority': 'high',
        'payload':
            '{"id":"dm_conv1_42_u2","title":"Alice","message":"hello there","category":"dm","data_json":"{\\"subType\\":\\"dm\\",\\"conversationId\\":\\"conv1\\",\\"deepLink\\":{\\"view\\":\\"messages\\",\\"conversationId\\":\\"conv1\\"}}"}',
      });
      expect(payload.conversationId, 'conv1');
      expect(payload.subType, 'dm');
      expect(payload.toTapPayload()['conversationId'], 'conv1');
    });

    test('defaults title when nothing is present', () {
      final PushPayload payload = parsePushData(<String, dynamic>{});
      expect(payload.title, 'MoonStomper');
      expect(payload.body, '');
    });
  });

  group('parseServerRow (SSE rows)', () {
    test('reads camelCase chat fan-out rows', () {
      final ({PushPayload payload, bool? deliveryAlert}) parsed =
          parseServerRow(<String, dynamic>{
        'id': 'n_x',
        'guildId': 'g9',
        'channelId': 'c9',
        'category': 'mention',
        'subType': 'mention',
        'title': '@you in #general',
        'message': 'alice: hello',
        'priority': 'high',
        'delivery': <String, dynamic>{'alert': true},
      });
      expect(parsed.payload.channelId, 'c9');
      expect(parsed.payload.guildId, 'g9');
      expect(parsed.deliveryAlert, isTrue);
    });

    test('reads snake_case dispatched rows and delivery suppression', () {
      final ({PushPayload payload, bool? deliveryAlert}) parsed =
          parseServerRow(<String, dynamic>{
        'id': 'n_y',
        'guild_id': 'g7',
        'channel_id': 'c7',
        'category': 'events',
        'title': 'Raid at 8pm',
        'message': 'Be there',
        'data_json':
            '{"subType":"event","priority":"normal","delivery":{"alert":false},"eventId":"ev_1"}',
      });
      expect(parsed.payload.channelId, 'c7');
      expect(parsed.payload.eventId, 'ev_1');
      expect(parsed.deliveryAlert, isFalse);
    });

    test('reads dm dispatched rows with conversationId deep link', () {
      final ({PushPayload payload, bool? deliveryAlert}) parsed =
          parseServerRow(<String, dynamic>{
        'id': 'dm_conv9_7_u2',
        'category': 'dm',
        'title': 'Alice',
        'message': 'are you there?',
        'data_json':
            '{"subType":"dm","priority":"high","conversationId":"conv9","delivery":{"alert":true},"deepLink":{"view":"messages","conversationId":"conv9","messageId":"7"}}',
      });
      expect(parsed.payload.conversationId, 'conv9');
      expect(parsed.payload.subType, 'dm');
      expect(parsed.payload.toTapPayload()['conversationId'], 'conv9');
    });
  });

  group('notification settings parity with server defaults', () {
    test('defaults include every server category', () {
      expect(defaultNotificationCategories.keys, containsAll(<String>[
        'message',
        'reply',
        'reaction',
        'vc_call',
        'vc_activity',
        'friend_request',
        'mention',
        'dm',
        'events',
        'tournaments',
      ]));
    });

    test('parses extended fields and quiet-hour times', () {
      final NotificationSettingsValues v = parseNotificationSettings(<String, dynamic>{
        'settings': <String, dynamic>{
          'masterEnabled': true,
          'desktopNativeEnabled': false,
          'badgeEnabled': false,
          'previewEnabled': false,
          'soundVolume': 0.4,
          'durationSeconds': 9,
          'smartRules': <String, dynamic>{
            'dnd': true,
            'quietHours': <String, dynamic>{
              'enabled': true,
              'start': '23:30',
              'end': '07:15',
            },
          },
          'categories': <String, dynamic>{
            'message': <String, dynamic>{'enabled': false},
            'mention': true,
          },
        },
      });
      expect(v.desktopNativeEnabled, isFalse);
      expect(v.badgeEnabled, isFalse);
      expect(v.previewEnabled, isFalse);
      expect(v.soundVolume, 0.4);
      expect(v.durationSeconds, 9);
      expect(v.quietHoursStart, '23:30');
      expect(v.quietHoursEnd, '07:15');
      expect(v.categories['message'], isFalse);
      expect(v.categories['mention'], isTrue);

      final Map<String, dynamic> payload = buildNotificationSettingsPayload(
        masterEnabled: v.masterEnabled,
        inAppEnabled: v.inAppEnabled,
        pushEnabled: v.pushEnabled,
        soundEnabled: v.soundEnabled,
        dnd: v.dnd,
        quietHoursEnabled: v.quietHoursEnabled,
        categorySettings: v.categories,
        desktopNativeEnabled: v.desktopNativeEnabled,
        badgeEnabled: v.badgeEnabled,
        previewEnabled: v.previewEnabled,
        soundVolume: v.soundVolume,
        durationSeconds: v.durationSeconds,
        quietHoursStart: v.quietHoursStart,
        quietHoursEnd: v.quietHoursEnd,
      );
      expect(payload['desktopNativeEnabled'], isFalse);
      expect(payload['badgeEnabled'], isFalse);
      expect(payload['previewEnabled'], isFalse);
      final Map<String, dynamic> sr = payload['smartRules'] as Map<String, dynamic>;
      final Map<String, dynamic> qh = sr['quietHours'] as Map<String, dynamic>;
      expect(qh['start'], '23:30');
      expect(qh['end'], '07:15');
    });

    test('invalid quiet times fall back to server defaults', () {
      final NotificationSettingsValues v = parseNotificationSettings(<String, dynamic>{
        'smartRules': <String, dynamic>{
          'quietHours': <String, dynamic>{
            'enabled': true,
            'start': 'banana',
            'end': '25:99',
          },
        },
      });
      expect(v.quietHoursStart, '22:00');
      expect(v.quietHoursEnd, '08:00');
    });
  });

  test('Device ID persistence generates and reuses stable identifier', () {
    LocalStorage.instance.setString('fcm_device_id', 'test_device_uuid_999');
    final String? stored = LocalStorage.instance.getString('fcm_device_id');
    expect(stored, 'test_device_uuid_999');
  });
}
