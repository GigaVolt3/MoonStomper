import 'dart:convert';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:moonstomper_app/core/api/api_client.dart';
import 'package:moonstomper_app/core/services/voice_call_service.dart';
import 'package:moonstomper_app/core/theme/app_theme.dart';
import 'package:moonstomper_app/features/chat/chat_screen.dart';
import 'package:moonstomper_app/features/chat/voice_dock.dart';
import 'package:moonstomper_app/models/guild_model.dart';
import 'package:moonstomper_app/models/user_model.dart';
import 'package:moonstomper_app/state/auth_controller.dart';
import 'package:moonstomper_app/state/guild_controller.dart';
import 'package:moonstomper_app/widgets/responsive_scaffold.dart';

const Map<String, String> _json = <String, String>{
  'content-type': 'application/json',
};

const GuildModel _guild = GuildModel(
  id: 'guild-1',
  name: 'Guild One',
  channels: <ChannelModel>[
    ChannelModel(id: 'text-1', name: 'general', type: 'text'),
    ChannelModel(id: 'voice-1', name: 'Voice Lounge', type: 'voice'),
  ],
);


Future<void> _pumpChat(WidgetTester tester) async {


  tester.view.physicalSize = const Size(1400, 900);
  tester.view.devicePixelRatio = 1.0;
  addTearDown(tester.view.resetPhysicalSize);

  GuildController.instance.setGuildsForTesting(
    <GuildModel>[_guild],
    currentGuild: _guild,
    currentChannel: _guild.channels.first,
  );
  await tester.pumpWidget(MaterialApp(
    theme: AppTheme.darkTheme,
    home: const ResponsiveScaffold(
      currentRoute: '/community-chat',
      child: ChatScreen(),
    ),
  ));
  await tester.pumpAndSettle();
}

Finder get _composer => find.byType(TextField).first;
Finder get _sendButton => find.byIcon(Icons.send_rounded);


Future<void> _flushSend(WidgetTester tester) async {
  await tester.pump();
  await tester.pump(const Duration(milliseconds: 100));
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  setUp(() {
    AuthController.instance.setUserForTesting(const UserModel(
      userId: 'chat-user',
      username: 'Chat User',
      avatar: '',
      role: 'user',
    ));
    ApiClient.instance.setAuthToken('test-token');
  });

  testWidgets('a connection failure puts the text back in the composer',
      (tester) async {
    final List<String?> clientIds = <String?>[];
    ApiClient.instance.useHttpClientForTesting(MockClient((http.Request request) async {
      if (request.method == 'POST' && request.url.path.contains('/messages')) {
        final Map<String, dynamic> body =
            jsonDecode(request.body) as Map<String, dynamic>;
        clientIds.add(body['client_id'] as String?);

        throw const SocketException('offline');
      }
      return http.Response('{}', 200, headers: _json);
    }));

    await _pumpChat(tester);
    await tester.enterText(_composer, 'hello world');
    await tester.pump();

    await tester.tap(_sendButton);
    await _flushSend(tester);

    expect(clientIds.length, 1);
    expect(clientIds.single, isNotNull);

    expect(find.text('hello world'), findsOneWidget);
  });

  testWidgets('a resend after an ambiguous failure reuses the client id',
      (tester) async {
    final List<String?> clientIds = <String?>[];
    ApiClient.instance.useHttpClientForTesting(MockClient((http.Request request) async {
      if (request.method == 'POST' && request.url.path.contains('/messages')) {
        final Map<String, dynamic> body =
            jsonDecode(request.body) as Map<String, dynamic>;
        clientIds.add(body['client_id'] as String?);
        if (clientIds.length == 1) {
          throw const SocketException('offline');
        }
        return http.Response(
          jsonEncode(<String, dynamic>{
            'id': 'm1',
            'message_id': 'm1',
            'channel_id': 'text-1',
            'content': 'hi',
            'username': 'Chat User',
            'created_at': 1,
          }),
          200,
          headers: _json,
        );
      }
      return http.Response('{}', 200, headers: _json);
    }));

    await _pumpChat(tester);
    await tester.enterText(_composer, 'hi');
    await tester.pump();

    await tester.tap(_sendButton);
    await _flushSend(tester);



    await tester.enterText(_composer, 'hi');
    await tester.testTextInput.receiveAction(TextInputAction.done);
    await _flushSend(tester);

    expect(clientIds.length, 2);
    expect(clientIds[0], isNotNull);
    expect(clientIds[1], clientIds[0]);
  });

  testWidgets('a 403 send failure does not silently drop the message',
      (tester) async {
    ApiClient.instance.useHttpClientForTesting(MockClient((http.Request request) async {
      if (request.method == 'POST' && request.url.path.contains('/messages')) {
        return http.Response('{"error":"forbidden"}', 403, headers: _json);
      }
      return http.Response('{}', 200, headers: _json);
    }));

    await _pumpChat(tester);
    await tester.enterText(_composer, 'denied');
    await tester.pump();

    await tester.tap(_sendButton);
    await _flushSend(tester);



    // Failed sends put the typed text back in the composer.
    expect(find.text('denied'), findsOneWidget);
    expect(find.textContaining('Message not sent'), findsOneWidget);
  });

  testWidgets('disposing the chat screen keeps a live voice call for the dock',
      (tester) async {
    VoiceCallService.testMode = true;
    addTearDown(() async {
      await VoiceCallService.instance.leave();
      VoiceCallService.testMode = false;
    });

    await VoiceCallService.instance.join(
      guildId: 'guild-1',
      channelId: 'voice-1',
      username: 'Chat User',
    );
    expect(VoiceCallService.instance.isConnected, isTrue);

    await _pumpChat(tester);
    final int before = VoiceCallService.instance.leaveCalls;

    // C6: the persistent dock owns the call, so leaving Chat does not
    // hang up. Only an explicit leave ends it.
    await tester.pumpWidget(
      const MaterialApp(home: Scaffold(body: Text('somewhere else'))),
    );
    await tester.pumpAndSettle();

    expect(VoiceCallService.instance.leaveCalls, before);
    expect(VoiceCallService.instance.isConnected, isTrue);

    await VoiceDockController.instance.leave();
    expect(VoiceCallService.instance.isConnected, isFalse);
  });
}
