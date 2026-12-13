import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:moonstomper_app/features/ai_chat/ai_chat_screen.dart';
import 'package:moonstomper_app/features/auth/login_screen.dart';
import 'package:moonstomper_app/features/chat/chat_screen.dart';
import 'package:moonstomper_app/features/events/events_screen.dart';
import 'package:moonstomper_app/features/guild_admin/guild_admin_screen.dart';
import 'package:moonstomper_app/features/notifications/notifications_screen.dart';
import 'package:moonstomper_app/features/owner/owner_screen.dart';
import 'package:moonstomper_app/features/profile/profile_screen.dart';
import 'package:moonstomper_app/features/redeem_codes/redeem_codes_screen.dart';
import 'package:moonstomper_app/features/search/player_search_screen.dart';
import 'package:moonstomper_app/features/settings/settings_screen.dart';
import 'package:moonstomper_app/features/tournaments/tournament_screen.dart';
import 'package:moonstomper_app/features/wiki/wiki_screen.dart';
import 'package:moonstomper_app/models/guild_model.dart';
import 'package:moonstomper_app/models/user_model.dart';
import 'package:moonstomper_app/state/auth_controller.dart';
import 'package:moonstomper_app/state/guild_controller.dart';
import 'package:moonstomper_app/widgets/responsive_scaffold.dart';

const Map<String, Size> kViewports = <String, Size>{
  'phone_320': Size(320, 568),
  'phone_360': Size(360, 640),
  'phone_375': Size(375, 812),
  'phone_390': Size(390, 844),
  'phone_412': Size(412, 915),
  'phone_430': Size(430, 932),
  'phone_landscape': Size(844, 390),
  'medium_600': Size(600, 900),
  'tablet_768': Size(768, 1024),
  'desktop_1024': Size(1024, 768),
  'desktop_1440': Size(1440, 900),
};

typedef ScreenBuilder = Widget Function();

final Map<String, ScreenBuilder> kScreens = <String, ScreenBuilder>{
  'login': () => const LoginScreen(),
  'login_long_error': () => const LoginScreen(),
  'events': () => const EventsScreen(),
  'codes': () => const RedeemCodesScreen(),
  'tournaments': () => const TournamentScreen(),
  'wiki': () => const WikiScreen(),
  'search': () => const PlayerSearchScreen(),
  'profile': () => const ProfileScreen(),
  'ai_chat': () => const AiChatScreen(),
  'community_chat': () => const ChatScreen(),
  'notifications': () => const NotificationsScreen(),
  'guild_admin': () => const GuildAdminScreen(),
  'owner': () => const OwnerScreen(),
  'settings': () => const SettingsScreen(),
};

void _seedState() {
  AuthController.instance.setUserForTesting(const UserModel(
    userId: '533451328014385182',
    username: 'Celestial Wanderer',
    avatar: '',
    role: 'owner',
    managedGuilds: ['123456789'],
  ));
  const List<ChannelModel> channels = <ChannelModel>[
    ChannelModel(id: 'c1', name: 'announcements', type: 'announcement'),
    ChannelModel(id: 'c2', name: 'general', type: 'text'),
    ChannelModel(
        id: 'c3',
        name: 'Wanderer Lounge',
        type: 'voice',
        userCount: 3,
        hasBot: true),
  ];
  final GuildModel guild = GuildModel(
    id: '123456789',
    name: 'Where Winds Meet Global',
    channels: channels,
    connectedVoiceChannelId: 'c3',
    connectedVoiceChannelName: 'Wanderer Lounge',
  );
  GuildController.instance.setGuildsForTesting(
    <GuildModel>[guild],
    currentGuild: guild,
    currentChannel: channels[1],
  );
}


String _loc(FlutterErrorDetails d) {
  final String all = d.toString();
  final RegExp re = RegExp(r'(?:lib[/\\][^\s]+\.dart:\d+:\d+)');
  final Iterable<Match> matches = re.allMatches(all);
  if (matches.isEmpty) return 'unknown';
  return matches.map((m) => m.group(0)!).toSet().join(', ');
}

void main() {
  final String outDir =
      '${Directory.current.path.replaceAll(r'\', '/')}/build/qa';

  testWidgets('responsive audit - all screens at all viewports',
      (tester) async {
    _seedState();
    final List<String> findings = <String>[];



    final void Function(FlutterErrorDetails) original = FlutterError.onError!;
    FlutterError.onError = (FlutterErrorDetails details) {
      final String msg = details.exceptionAsString().split('\n').first;
      findings.add('${_loc(details)} :: $msg');
    };
    addTearDown(() => FlutterError.onError = original);

    for (final MapEntry<String, Size> viewport in kViewports.entries) {
      final String vp = viewport.key;
      tester.view.physicalSize = viewport.value;
      tester.view.devicePixelRatio = 1.0;

      for (final MapEntry<String, ScreenBuilder> screen in kScreens.entries) {

        AuthController.instance.setErrorForTesting(
          screen.key == 'login_long_error'
              ? 'The pairing code is invalid or has expired (codes expire after '
                  '60 seconds). Please click Login with Discord to generate a '
                  'fresh code, or switch accounts and try again.'
              : null,
        );
        stdout.writeln('AUDIT $vp/${screen.key}');
        findings.add('@@ $vp/${screen.key}');
        try {
          await tester.pumpWidget(MaterialApp(
            theme: ThemeData(
              brightness: Brightness.dark,
              colorScheme: ColorScheme.dark(
                primary: const Color(0xFFF59E0B),
                surface: const Color(0xFF151922),
                error: const Color(0xFFEF4444),
              ),
            ),
            home: screen.key.startsWith('login')
                ? screen.value()
                : ResponsiveScaffold(
                    currentRoute: '/${screen.key}',
                    child: screen.value(),
                  ),
          ));
          await tester.pump(const Duration(milliseconds: 50));
          await tester.pump(const Duration(milliseconds: 50));
          stdout.writeln('  ..pumped');
        } catch (e) {
          findings.add('PUMP FAILED :: ${e.toString().split('\n').first}');
        }
      }
    }

    stdout.writeln('AUDIT loops done, findings=${findings.length}');

    final StringBuffer report = StringBuffer()
      ..writeln('MoonStomper responsive audit')
      ..writeln('Generated: ${DateTime.now().toIso8601String()}')
      ..writeln('Viewports: ${kViewports.keys.join(', ')}')
      ..writeln('Screens: ${kScreens.keys.join(', ')}')
      ..writeln('');

    String? current;
    final Map<String, List<String>> grouped = <String, List<String>>{};
    for (final String line in findings) {
      if (line.startsWith('@@ ')) {
        current = line.substring(3);
        grouped.putIfAbsent(current, () => <String>[]);
      } else if (current != null) {
        grouped[current]!.add(line);
      }
    }
    int total = 0;
    for (final MapEntry<String, List<String>> g in grouped.entries) {
      if (g.value.isEmpty) continue;
      total += g.value.length;
      report.writeln('### ${g.key} (${g.value.length})');
      for (final String f in g.value.toSet()) {
        report.writeln('  - $f');
      }
    }
    report.writeln('');
    report.writeln('TOTAL FINDINGS: $total');

    stdout.writeln('AUDIT report built, chars=${report.length}');
    await tester.runAsync(() async {
      await Directory(outDir).create(recursive: true);
      await File('$outDir/responsive_audit.txt')
          .writeAsString(report.toString());
    });
    stdout.writeln('AUDIT report written');
    stdout.writeln('AUDIT TOTAL=$total report=$outDir/responsive_audit.txt');
    expect(
      total,
      0,
      reason: 'Render/layout errors found across the viewport matrix. '
          'See $outDir/responsive_audit.txt for the exact widget and line.',
    );
  });
}
