import 'dart:io';
import 'dart:typed_data';
import 'dart:ui' as ui;

import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:moonstomper_app/core/services/voice_call_service.dart';
import 'package:moonstomper_app/core/services/voice_settings.dart';
import 'package:moonstomper_app/core/theme/app_theme.dart';
import 'package:moonstomper_app/features/chat/chat_screen.dart';
import 'package:moonstomper_app/models/guild_model.dart';
import 'package:moonstomper_app/models/user_model.dart';
import 'package:moonstomper_app/state/auth_controller.dart';
import 'package:moonstomper_app/state/guild_controller.dart';
import 'package:moonstomper_app/widgets/responsive_scaffold.dart';

Future<void> _capture(GlobalKey key, String name) async {
  final RenderRepaintBoundary boundary =
      key.currentContext!.findRenderObject()! as RenderRepaintBoundary;
  final ui.Image image = await boundary.toImage(pixelRatio: 1.0);
  final ByteData data =
      (await image.toByteData(format: ui.ImageByteFormat.png))!;
  final String root =
      '${Directory.current.path.replaceAll(r'\', '/')}/build/qa/screenshots';
  await Directory(root).create(recursive: true);
  await File('$root/$name').writeAsBytes(data.buffer.asUint8List());
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  const UserModel user = UserModel(
      userId: 'flow-user', username: 'FlowTester', avatar: '', role: 'user');
  final GuildModel guild = GuildModel(
    id: 'guild-flow',
    name: 'Flow Guild',
    channels: const <ChannelModel>[
      ChannelModel(id: 'text', name: 'general', type: 'text'),
      ChannelModel(id: 'voice', name: 'Voice Lounge', type: 'voice'),
    ],
  );

  setUp(() async {
    VoiceCallService.testMode = true;
    await VoiceCallService.instance.leave();
    AuthController.instance.setUserForTesting(user);
    GuildController.instance.setGuildsForTesting(<GuildModel>[guild],
        currentGuild: guild, currentChannel: guild.channels.last);
    VoiceSettings.instance.pttEnabled = true;
  });

  tearDown(() async {
    await VoiceCallService.instance.leave();
    VoiceCallService.testMode = false;
  });

  testWidgets('joined voice UI: screenshot, controls, back continuity',
      (tester) async {
    tester.view.physicalSize = const Size(1200, 800);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(() => tester.view.resetPhysicalSize());

    final GlobalKey stageKey = GlobalKey();
    await tester.pumpWidget(MaterialApp(
      theme: AppTheme.darkTheme,
      home: RepaintBoundary(
        key: stageKey,
        child: const ResponsiveScaffold(
          currentRoute: '/community-chat',
          child: ChatScreen(),
        ),
      ),
      routes: <String, WidgetBuilder>{
        '/other': (_) => const Scaffold(body: Text('Other screen')),
      },
    ));
    await tester.pumpAndSettle();

    final Finder join = find.text('Join voice (P2P)');
    expect(join, findsOneWidget);
    await tester.tap(join);
    await tester.pumpAndSettle();

    final VoiceCallService voice = VoiceCallService.instance;
    expect(voice.isConnected, isTrue);
    expect(find.text('Voice connected'), findsOneWidget);
    expect(find.text('Web Peer'), findsOneWidget);
    expect(find.text('Speaking'), findsWidgets);
    expect(find.text('PTT'), findsOneWidget);

    await tester.tap(find.byTooltip('Mute Mic').first);
    await tester.tap(find.byTooltip('Deafen').first);
    await tester.pumpAndSettle();
    expect(voice.isMuted, isTrue);
    expect(voice.isDeafened, isTrue);


    await tester.runAsync(() => _capture(stageKey, 'ui-joined-widget.png'));


    final NavigatorState navigator =
        tester.state<NavigatorState>(find.byType(Navigator).first);
    navigator.pushNamed('/other');
    await tester.pumpAndSettle();
    expect(find.text('Other screen'), findsOneWidget);
    expect(voice.isConnected, isTrue);
    navigator.pop();
    await tester.pumpAndSettle();
    expect(find.text('Voice connected'), findsOneWidget);
    expect(voice.isConnected, isTrue);
  });

  testWidgets('compact joined UI screenshot at phone width', (tester) async {
    tester.view.physicalSize = const Size(500, 800);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(() => tester.view.resetPhysicalSize());

    final GlobalKey stageKey = GlobalKey();
    await tester.pumpWidget(MaterialApp(
      theme: AppTheme.darkTheme,
      home: RepaintBoundary(
        key: stageKey,
        child: const ResponsiveScaffold(
          currentRoute: '/community-chat',
          child: ChatScreen(),
        ),
      ),
    ));
    await tester.pumpAndSettle();
    // Compact opens on the channel list; tapping the voice channel opens
    // its stage with a back arrow in the header.
    await tester.tap(find.text('Voice Lounge').first);
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(ElevatedButton, 'Join'));
    await tester.pumpAndSettle();

    expect(VoiceCallService.instance.isConnected, isTrue);
    expect(find.text('Web Peer'), findsOneWidget);
    await tester.runAsync(() => _capture(stageKey, 'ui-joined-mobile-widget.png'));
  });
}
