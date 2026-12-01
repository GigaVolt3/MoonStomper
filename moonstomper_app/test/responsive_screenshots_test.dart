import 'dart:io';
import 'dart:typed_data';
import 'dart:ui' as ui;

import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:moonstomper_app/core/theme/app_theme.dart';
import 'package:moonstomper_app/features/auth/login_screen.dart';
import 'package:moonstomper_app/features/chat/chat_screen.dart';
import 'package:moonstomper_app/features/events/events_screen.dart';
import 'package:moonstomper_app/features/owner/owner_screen.dart';
import 'package:moonstomper_app/features/profile/profile_screen.dart';
import 'package:moonstomper_app/features/settings/settings_screen.dart';
import 'package:moonstomper_app/features/tournaments/tournament_screen.dart';
import 'package:moonstomper_app/features/wiki/wiki_screen.dart';
import 'package:moonstomper_app/models/guild_model.dart';
import 'package:moonstomper_app/models/user_model.dart';
import 'package:moonstomper_app/state/auth_controller.dart';
import 'package:moonstomper_app/state/guild_controller.dart';
import 'package:moonstomper_app/widgets/responsive_scaffold.dart';

const Map<String, Size> kShotViewports = <String, Size>{
  'phone_320': Size(320, 568),
  'phone_390': Size(390, 844),
  'tablet_768': Size(768, 1024),
  'desktop_1440': Size(1440, 900),
};

typedef ShotScreenBuilder = Widget Function();

final Map<String, ShotScreenBuilder> kShotScreens = <String, ShotScreenBuilder>{
  'login': () => const LoginScreen(),
  'events': () => const EventsScreen(),
  'tournaments': () => const TournamentScreen(),
  'wiki': () => const WikiScreen(),
  'profile': () => const ProfileScreen(),
  'community_chat': () => const ChatScreen(),
  'owner': () => const OwnerScreen(),
  'settings': () => const SettingsScreen(),
};

void _seed() {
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
  final GuildModel g = GuildModel(
    id: '123456789',
    name: 'Where Winds Meet Global',
    channels: channels,
    connectedVoiceChannelId: 'c3',
    connectedVoiceChannelName: 'Wanderer Lounge',
  );
  GuildController.instance.setGuildsForTesting(
    <GuildModel>[g],
    currentGuild: g,
    currentChannel: channels[1],
  );
}

Future<void> _save(GlobalKey key, String path) async {
  final RenderRepaintBoundary b =
      key.currentContext!.findRenderObject()! as RenderRepaintBoundary;
  final ui.Image image = await b.toImage(pixelRatio: 1.0);
  final ByteData? data = await image.toByteData(format: ui.ImageByteFormat.png);
  if (data != null) await File(path).writeAsBytes(data.buffer.asUint8List());
}

void main() {
  testWidgets('capture responsive screenshots', (tester) async {
    _seed();
    final String root =
        '${Directory.current.path.replaceAll(r'\', '/')}/build/qa/screenshots';
    await tester.runAsync(() => Directory(root).create(recursive: true));

    for (final MapEntry<String, Size> vp in kShotViewports.entries) {
      tester.view.physicalSize = vp.value;
      tester.view.devicePixelRatio = 1.0;
      await tester
          .runAsync(() => Directory('$root/${vp.key}').create(recursive: true));

      for (final MapEntry<String, ShotScreenBuilder> s
          in kShotScreens.entries) {
        final GlobalKey key = GlobalKey(debugLabel: '${vp.key}_${s.key}');
        await tester.pumpWidget(
          MaterialApp(
            theme: AppTheme.darkTheme,
            debugShowCheckedModeBanner: false,
            home: RepaintBoundary(
              key: key,
              child: s.key == 'login'
                  ? s.value()
                  : ResponsiveScaffold(
                      currentRoute: '/${s.key}',
                      child: s.value(),
                    ),
            ),
          ),
        );
        await tester.pump(const Duration(milliseconds: 100));
        await tester.pump(const Duration(milliseconds: 100));
        await tester.runAsync(() => _save(key, '$root/${vp.key}/${s.key}.png'));
      }
    }
    stdout.writeln('SCREENSHOTS $root');
  });
}
