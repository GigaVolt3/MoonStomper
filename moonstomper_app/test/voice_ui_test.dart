import 'package:flutter/material.dart';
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

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  const UserModel user = UserModel(
    userId: 'test-user', username: 'Tester', avatar: '', role: 'user');
  final List<ChannelModel> channels = <ChannelModel>[
    const ChannelModel(id: 'text-1', name: 'general', type: 'text'),
    const ChannelModel(id: 'voice-1', name: 'Wanderer Lounge', type: 'voice'),
  ];
  final GuildModel guild = GuildModel(
    id: 'guild-1', name: 'Test Guild', channels: channels);

  setUp(() async {
    VoiceCallService.testMode = true;
    await VoiceCallService.instance.leave();
    AuthController.instance.setUserForTesting(user);
    GuildController.instance.setGuildsForTesting(<GuildModel>[guild],
        currentGuild: guild, currentChannel: channels.last);
    VoiceSettings.instance.pttEnabled = true;
  });

  tearDown(() async {
    await VoiceCallService.instance.leave();
    VoiceCallService.testMode = false;
  });

  Future<void> pumpChat(WidgetTester tester) async {
    await tester.pumpWidget(MaterialApp(
      theme: AppTheme.darkTheme,
      home: const ResponsiveScaffold(
        currentRoute: '/community-chat',
        child: ChatScreen(),
      ),
    ));
    await tester.pumpAndSettle();
  }

  testWidgets('voice stage renders join control and bot bridge card',
      (tester) async {
    await pumpChat(tester);
    expect(find.text('Wanderers in VC (0)'), findsOneWidget);
    expect(
        find.widgetWithText(ElevatedButton, 'Join'), findsOneWidget);
    expect(find.text('Discord Voice Bot Bridge'), findsNothing);
  });

  testWidgets('join shows active bar, participant speaking and controls',
      (tester) async {
    await pumpChat(tester);
    await tester.tap(find.widgetWithText(ElevatedButton, 'Join'));
    await tester.pumpAndSettle();

    final VoiceCallService voice = VoiceCallService.instance;
    expect(voice.isConnected, isTrue);
    expect(voice.peerNames, contains('Web Peer'));
    expect(find.text('Voice Connected'), findsOneWidget);
    expect(find.text('Web Peer'), findsOneWidget);
    expect(find.text('Speaking'), findsWidgets);
    expect(find.byTooltip('Mute'), findsWidgets);
    expect(find.byTooltip('Deafen'), findsWidgets);
    expect(find.byTooltip('Disconnect'), findsWidgets);
    expect(find.text('PTT'), findsOneWidget);

    await tester.tap(find.byTooltip('Mute').first);
    await tester.pumpAndSettle();
    expect(voice.isMuted, isTrue);
    expect(find.byTooltip('Unmute'), findsWidgets);

    await tester.tap(find.byTooltip('Deafen').first);
    await tester.pumpAndSettle();
    expect(voice.isDeafened, isTrue);
    expect(find.byTooltip('Undeafen'), findsWidgets);

    await voice.setPushToTalk(true);
    await tester.pumpAndSettle();
    expect(voice.pushToTalkActive, isTrue);
    await voice.setPushToTalk(false);
    await tester.pumpAndSettle();
    expect(voice.pushToTalkActive, isFalse);


    voice.traceFocus('loss');
    await tester.pumpAndSettle();
    expect(voice.isFocusLost, isTrue);
    voice.traceFocus('gain');
    await tester.pumpAndSettle();
    expect(voice.isFocusLost, isFalse);
  });

  testWidgets('leaving call restores idle stage', (tester) async {
    await pumpChat(tester);
    await tester.tap(find.widgetWithText(ElevatedButton, 'Join'));
    await tester.pumpAndSettle();
    expect(VoiceCallService.instance.isConnected, isTrue);

    await tester.tap(find.byTooltip('Disconnect').first);
    await tester.pumpAndSettle();
    expect(VoiceCallService.instance.isConnected, isFalse);
    expect(find.text('Wanderers in VC (0)'), findsOneWidget);
    expect(
        find.widgetWithText(ElevatedButton, 'Join'), findsOneWidget);
  });
}
