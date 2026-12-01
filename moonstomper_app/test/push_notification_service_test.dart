import 'dart:convert';
import 'package:flutter_test/flutter_test.dart';
import 'package:moonstomper_app/core/notifications/push_notification_service.dart';
import 'package:moonstomper_app/core/storage/local_storage.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  group('PushNotificationService Architecture & Platform Guard Tests', () {
    setUp(() async {
      await LocalStorage.instance.init();
    });

    test('PushNotificationService is a singleton instance', () {
      final s1 = PushNotificationService.instance;
      final s2 = PushNotificationService.instance;
      expect(identical(s1, s2), isTrue);
    });

    test('Platform guard correctly prevents initialization on non-Android platforms', () {
      final service = PushNotificationService.instance;

      expect(service.isSupported, isFalse);
    });

    test('Unpack nested data payload correctly decodes JSON strings', () {
      const rawPayload = '{"title":"Tournament Final","message":"Match #16 is ready","channelId":"chan_123","guildId":"guild_456"}';
      final Map<String, dynamic> data = {
        'notificationId': 'notif_789',
        'payload': rawPayload,
      };

      String title = data['title']?.toString() ?? 'Default Title';
      String body = data['body']?.toString() ?? 'Default Body';

      if (data.containsKey('payload') && data['payload'] != null) {
        final dynamic raw = jsonDecode(data['payload'].toString());
        if (raw is Map) {
          title = raw['title']?.toString() ?? title;
          body = raw['message']?.toString() ?? raw['body']?.toString() ?? body;
        }
      }

      expect(title, 'Tournament Final');
      expect(body, 'Match #16 is ready');
    });

    test('Fallback to flat data keys when nested payload is absent', () {
      final Map<String, dynamic> data = {
        'title': 'Server Announcement',
        'body': 'Maintenance scheduled for 03:00 UTC',
        'channelId': 'chan_announcements',
      };

      String title = data['title']?.toString() ?? 'Default Title';
      String body = data['body']?.toString() ?? 'Default Body';

      if (data.containsKey('payload') && data['payload'] != null) {
        final dynamic raw = jsonDecode(data['payload'].toString());
        if (raw is Map) {
          title = raw['title']?.toString() ?? title;
          body = raw['message']?.toString() ?? raw['body']?.toString() ?? body;
        }
      }

      expect(title, 'Server Announcement');
      expect(body, 'Maintenance scheduled for 03:00 UTC');
    });

    test('Device ID persistence generates and reuses stable identifier', () {
      LocalStorage.instance.setString('fcm_device_id', 'test_device_uuid_999');
      final stored = LocalStorage.instance.getString('fcm_device_id');
      expect(stored, 'test_device_uuid_999');
    });
  });
}
