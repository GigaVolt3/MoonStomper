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
import 'package:moonstomper_app/features/profile/profile_screen.dart';
import 'package:moonstomper_app/features/search/player_search_screen.dart';
import 'package:moonstomper_app/features/tournaments/tournament_screen.dart';
import 'package:moonstomper_app/features/wiki/wiki_screen.dart';
import 'package:moonstomper_app/models/guild_model.dart';
import 'package:moonstomper_app/models/user_model.dart';
import 'package:moonstomper_app/state/auth_controller.dart';
import 'package:moonstomper_app/state/guild_controller.dart';
import 'package:moonstomper_app/widgets/responsive_scaffold.dart';

Future<void> saveScreenshot(GlobalKey key, String filename) async {
  final RenderRepaintBoundary boundary =
      key.currentContext!.findRenderObject()! as RenderRepaintBoundary;
  final ui.Image image = await boundary.toImage(pixelRatio: 1.0);
  final ByteData? byteData = await image.toByteData(format: ui.ImageByteFormat.png);
  final pngBytes = byteData!.buffer.asUint8List();
  final String root =
      '${Directory.current.path.replaceAll(r'\', '/')}/build/qa/screenshots';
  await Directory(root).create(recursive: true);
  final file = File('$root/$filename');
  await file.writeAsBytes(pngBytes);
}

void main() {
  testWidgets('Capture Populated App Screenshots', (WidgetTester tester) async {
    tester.view.physicalSize = const Size(1440, 900);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(() => tester.view.resetPhysicalSize());


    final GlobalKey loginKey = GlobalKey();
    await tester.pumpWidget(
      MaterialApp(
        theme: AppTheme.darkTheme,
        debugShowCheckedModeBanner: false,
        home: RepaintBoundary(
          key: loginKey,
          child: const LoginScreen(),
        ),
      ),
    );
    await tester.pump(const Duration(milliseconds: 300));
    await tester.runAsync(() => saveScreenshot(loginKey, 'shot_login_redesigned.png'));


    final UserModel testUser = const UserModel(
      userId: '533451328014385182',
      username: 'Celestial Wanderer',
      avatar: '',
      role: 'owner',
      managedGuilds: ['123456789'],
    );
    AuthController.instance.setUserForTesting(testUser);


    final List<ChannelModel> testChannels = [
      const ChannelModel(id: 'c1', name: 'announcements', type: 'announcement'),
      const ChannelModel(id: 'c2', name: 'general', type: 'text'),
      const ChannelModel(id: 'c3', name: 'strategy-and-builds', type: 'text'),
      const ChannelModel(id: 'c4', name: 'Wanderer Lounge', type: 'voice', userCount: 3, hasBot: true),
      const ChannelModel(id: 'c5', name: 'Raid Voice 1', type: 'voice', userCount: 0, hasBot: false),
    ];
    final GuildModel testGuild1 = GuildModel(
      id: '123456789',
      name: 'Where Winds Meet Global',
      icon: null,
      channels: testChannels,
      connectedVoiceChannelId: 'c4',
      connectedVoiceChannelName: 'Wanderer Lounge',
    );
    final GuildModel testGuild2 = const GuildModel(
      id: '987654321',
      name: 'MoonStomper Clan',
      icon: null,
      channels: [],
    );


    GuildController.instance.setGuildsForTesting(
      [testGuild1, testGuild2],
      currentGuild: testGuild1,
      currentChannel: testChannels[1],
    );
    final GlobalKey chatKey = GlobalKey();
    await tester.pumpWidget(
      MaterialApp(
        theme: AppTheme.darkTheme,
        debugShowCheckedModeBanner: false,
        home: RepaintBoundary(
          key: chatKey,
          child: const ResponsiveScaffold(
            currentRoute: '/community-chat',
            child: ChatScreen(),
          ),
        ),
      ),
    );
    await tester.pump(const Duration(milliseconds: 300));
    await tester.runAsync(() => saveScreenshot(chatKey, 'shot_server_mode_populated.png'));


    GuildController.instance.setGuildsForTesting(
      [testGuild1, testGuild2],
      currentGuild: testGuild1,
      currentChannel: testChannels[3],
    );
    final GlobalKey voiceKey = GlobalKey();
    await tester.pumpWidget(
      MaterialApp(
        theme: AppTheme.darkTheme,
        debugShowCheckedModeBanner: false,
        home: RepaintBoundary(
          key: voiceKey,
          child: const ResponsiveScaffold(
            currentRoute: '/community-chat',
            child: ChatScreen(),
          ),
        ),
      ),
    );
    await tester.pump(const Duration(milliseconds: 300));
    await tester.runAsync(() => saveScreenshot(voiceKey, 'shot_voice_stage.png'));


    final GlobalKey profileKey = GlobalKey();
    await tester.pumpWidget(
      MaterialApp(
        theme: AppTheme.darkTheme,
        debugShowCheckedModeBanner: false,
        home: RepaintBoundary(
          key: profileKey,
          child: const ResponsiveScaffold(
            currentRoute: '/profile',
            child: ProfileScreen(),
          ),
        ),
      ),
    );
    await tester.pump(const Duration(milliseconds: 300));
    await tester.runAsync(() => saveScreenshot(profileKey, 'shot_profile_populated.png'));


    final GlobalKey wikiKey = GlobalKey();
    await tester.pumpWidget(
      MaterialApp(
        theme: AppTheme.darkTheme,
        debugShowCheckedModeBanner: false,
        home: RepaintBoundary(
          key: wikiKey,
          child: const ResponsiveScaffold(
            currentRoute: '/wiki',
            child: WikiScreen(),
          ),
        ),
      ),
    );
    await tester.pump(const Duration(milliseconds: 300));
    await tester.runAsync(() => saveScreenshot(wikiKey, 'shot_wiki_populated.png'));


    final GlobalKey eventsKey = GlobalKey();
    await tester.pumpWidget(
      MaterialApp(
        theme: AppTheme.darkTheme,
        debugShowCheckedModeBanner: false,
        home: RepaintBoundary(
          key: eventsKey,
          child: const ResponsiveScaffold(
            currentRoute: '/events',
            child: EventsScreen(),
          ),
        ),
      ),
    );
    await tester.pump(const Duration(milliseconds: 300));
    await tester.runAsync(() => saveScreenshot(eventsKey, 'shot_events_populated.png'));


    final GlobalKey searchKey = GlobalKey();
    await tester.pumpWidget(
      MaterialApp(
        theme: AppTheme.darkTheme,
        debugShowCheckedModeBanner: false,
        home: RepaintBoundary(
          key: searchKey,
          child: const ResponsiveScaffold(
            currentRoute: '/search',
            child: PlayerSearchScreen(),
          ),
        ),
      ),
    );
    await tester.pump(const Duration(milliseconds: 300));
    await tester.runAsync(() => saveScreenshot(searchKey, 'shot_directory_populated.png'));


    final GlobalKey tourneyKey = GlobalKey();
    await tester.pumpWidget(
      MaterialApp(
        theme: AppTheme.darkTheme,
        debugShowCheckedModeBanner: false,
        home: RepaintBoundary(
          key: tourneyKey,
          child: const ResponsiveScaffold(
            currentRoute: '/tournaments',
            child: TournamentScreen(),
          ),
        ),
      ),
    );
    await tester.pump(const Duration(milliseconds: 300));
    await tester.runAsync(() => saveScreenshot(tourneyKey, 'shot_tournaments_populated.png'));
  });
}
