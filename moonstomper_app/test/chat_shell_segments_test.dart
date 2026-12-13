import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:moonstomper_app/core/api/api_client.dart';
import 'package:moonstomper_app/core/theme/app_theme.dart';
import 'package:moonstomper_app/features/ai_chat/ai_chat_screen.dart';
import 'package:moonstomper_app/features/chat/chat_screen.dart';
import 'package:moonstomper_app/features/messages/messages_screen.dart';
import 'package:moonstomper_app/models/guild_model.dart';
import 'package:moonstomper_app/models/user_model.dart';
import 'package:moonstomper_app/state/auth_controller.dart';
import 'package:moonstomper_app/state/guild_controller.dart';

const GuildModel _guild = GuildModel(
  id: 'guild-1',
  name: 'Guild One',
  channels: <ChannelModel>[
    ChannelModel(id: 'text-1', name: 'general', type: 'text'),
  ],
);

String _read(String rel) => File(rel).readAsStringSync();

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  setUp(() {
    AuthController.instance.setUserForTesting(const UserModel(
      userId: 'chat-user',
      username: 'Chat User',
      avatar: '',
      role: 'user',
      managedGuilds: <String>[],
    ));
    ApiClient.instance.useHttpClientForTesting(MockClient(
      (http.Request request) async =>
          http.Response('{}', 200, headers: const <String, String>{
        'content-type': 'application/json',
      }),
    ));
  });

  group('C5 Chat shell segments', () {
    test('ships Servers, Messages and Assistant segments', () {
      final String src = _read('lib/features/chat/chat_screen.dart');
      expect(src, contains('enum ChatSegment { servers, messages, assistant }'));
      expect(src, contains("return 'Servers';"));
      expect(src, contains("return 'Messages';"));
      expect(src, contains("return 'Assistant';"));
      expect(src, contains('AppSegmented<ChatSegment>'));
      expect(src, contains('const MessagesScreen()'));
      expect(src, contains('const AiChatScreen()'));
    });

    test('removes Server Mode and keeps navigation visible', () {
      final String src = _read('lib/widgets/responsive_scaffold.dart');
      expect(src, isNot(contains('Server Mode')));
      expect(src, isNot(contains('Portal Mode')));
      expect(src, isNot(contains('isServerMode')));
      expect(src, isNot(contains('_buildModeSwitcher')));
      // Chat still de-duplicates its compact header, but nav is not hidden.
      expect(src, contains('isChatRoute'));
    });

    test('router keeps /messages, dm and conversationId deep links', () {
      final String src = _read('lib/core/router/app_router.dart');
      expect(src, contains("_legacyRedirect('/messages', (_) => '/chat?dm=1'"));
      expect(src,
          contains("_legacyRedirect('/ai-chat', (_) => '/chat/assistant')"));
      expect(src, contains("initialDmMode: state.uri.queryParameters['dm'] == '1'"));
      expect(src, contains("initialSegment: ChatSegment.assistant"));
    });

    testWidgets('switching segments hosts the existing screens',
        (tester) async {
      tester.view.physicalSize = const Size(390, 844);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(tester.view.resetPhysicalSize);
      GuildController.instance.setGuildsForTesting(
        const <GuildModel>[_guild],
        currentGuild: _guild,
        currentChannel: _guild.channels.first,
      );

      await tester.pumpWidget(const MaterialApp(
        home: Scaffold(body: ChatScreen()),
      ));
      await tester.pump(const Duration(milliseconds: 100));

      expect(find.text('Servers'), findsOneWidget);
      expect(find.text('Messages'), findsOneWidget);
      expect(find.text('Assistant'), findsOneWidget);
      expect(find.byType(MessagesScreen), findsNothing);

      await tester.tap(find.text('Messages'));
      await tester.pump(const Duration(milliseconds: 100));
      expect(find.byType(MessagesScreen), findsOneWidget);

      await tester.tap(find.text('Assistant').first);
      await tester.pump(const Duration(milliseconds: 100));
      expect(find.byType(AiChatScreen), findsOneWidget);
    });
  });
}
