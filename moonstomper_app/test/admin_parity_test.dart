import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

String _read(String path) {
  final File file = File(path);
  expect(file.existsSync(), isTrue, reason: 'missing $path');
  return file.readAsStringSync();
}

void main() {
  group('M9 Flutter parity: Manage 9 and Admin 5', () {
    test('Manage is nine sections with the web names', () {
      final String src =
          _read('lib/features/guild_admin/guild_admin_screen.dart');
      expect(src, contains('TabController(length: 9'));
      for (final String label in <String>[
        'Overview',
        'Members',
        'Events',
        'Rewards',
        'Codes',
        'Notifications',
        'Modules',
        'Settings',
        'Insights',
      ]) {
        expect(src, contains("text: '$label'"), reason: label);
      }
    });

    test('Admin is five sections: Status, Servers, Console, Data, Cluster', () {
      final String src = _read('lib/features/owner/owner_screen.dart');
      expect(src, contains('TabController(length: 5'));
      for (final String label in <String>[
        'Status',
        'Servers',
        'Console',
        'Data',
        'Cluster',
      ]) {
        expect(src, contains("text: '$label'"), reason: label);
      }
      expect(src, contains('_statusSection()'));
      expect(src, contains('_consoleSection()'));
      expect(src, contains('_dataSection()'));
    });

    test('destructive confirmations use the named-loss sheet', () {
      final String overlay = _read('lib/widgets/app_overlay.dart');
      expect(overlay, contains('Future<bool> showNamedLossConfirm'));
      expect(overlay, contains('String? readback'));
      expect(overlay, contains('This cannot be undone. You will lose:'));
      expect(_read('lib/features/owner/owner_screen.dart'),
          contains('showNamedLossConfirm'));
      expect(_read('lib/features/owner/owner_tools_screen.dart'),
          contains('showNamedLossConfirm'));
      expect(_read('lib/features/owner/owner_tools_screen.dart'),
          contains('readback: command'));
      expect(_read('lib/features/guild_admin/guild_admin_screen.dart'),
          contains('showNamedLossConfirm'));
      expect(_read('lib/features/guild_admin/guild_admin_screen.dart'),
          contains('showAppSheet<String>'));
    });

    test('P8: settings fields and notification enforcement mode exist', () {
      final String settings =
          _read('lib/features/guild_admin/guild_admin_sections.dart');
      for (final String field in <String>[
        'Command prefix',
        'Language code',
        'Welcome message',
        'Leave notice channel ID',
        'Log channel ID',
        'Server-wide Groq API key',
      ]) {
        expect(settings, contains(field), reason: field);
      }
      final String policy =
          _read('lib/features/guild_admin/guild_admin_settings_tabs.dart');
      expect(policy, contains("value: 'forced'"));
      expect(policy, contains("policy['policyMode']"));
    });

    test('P9: rewards Players tab and weekly repeat exist', () {
      final String src =
          _read('lib/features/guild_rewards/guild_rewards_manage_screen.dart');
      expect(src, contains("('players', 'All players')"));
      expect(src, contains('Repeat every week'));
      expect(src, contains('_playersView()'));
      expect(_read('lib/features/guild_rewards/guild_rewards_service.dart'),
          contains('/activity/players'));
      expect(_read('lib/features/guild_rewards/guild_rewards_service.dart'),
          contains('/rewards/schedules'));
    });
  });
}
