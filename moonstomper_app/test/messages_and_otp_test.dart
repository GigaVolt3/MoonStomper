import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:moonstomper_app/core/api/api_endpoints.dart';
import 'package:moonstomper_app/core/services/voice_protocol.dart';
import 'package:moonstomper_app/core/theme/app_theme.dart';
import 'package:moonstomper_app/features/auth/login_screen.dart';
import 'package:moonstomper_app/features/chat/chat_screen.dart';
import 'package:moonstomper_app/features/messages/messages_models.dart';
import 'package:moonstomper_app/features/messages/messages_screen.dart';
import 'package:moonstomper_app/features/settings/settings_screen.dart';
import 'package:moonstomper_app/models/user_model.dart';
import 'package:moonstomper_app/widgets/responsive_scaffold.dart';

void main() {
  test('ApiEndpoints exposes account OTP, password set, and messaging endpoints',
      () {
    expect(ApiEndpoints.accountSignupRequest, '/api/account/signup/request');
    expect(ApiEndpoints.accountSignupVerify, '/api/account/signup/verify');
    expect(ApiEndpoints.accountLogin, '/api/account/login');
    expect(ApiEndpoints.accountPasswordRequest, '/api/account/password/request');
    expect(ApiEndpoints.accountPasswordVerify, '/api/account/password/verify');
    expect(ApiEndpoints.accountResetRequest, '/api/account/reset/request');
    expect(ApiEndpoints.accountResetVerify, '/api/account/reset/verify');
    expect(ApiEndpoints.accountLogout, '/api/account/logout');
    expect(ApiEndpoints.messagesWs, '/ws/messages');
    expect(ApiEndpoints.messagesConversations, '/api/messages/conversations');
    expect(ApiEndpoints.messagesUploads, '/api/messages/uploads');
    expect(ApiEndpoints.messageAttachmentFile('att-1'),
        '/api/messages/attachments/att-1/file');
  });

  test('UserModel and messaging models deserialize cleanly', () {
    final UserModel u = UserModel.fromJson(<String, dynamic>{
      'discordUserId': '100000000000000099',
      'username': 'moonwalker',
      'displayName': 'Moon Walker',
      'role': 'user',
    });
    expect(u.userId, '100000000000000099');
    expect(u.appAccount, isTrue);

    final ConversationItem conv = ConversationItem.fromJson(<String, dynamic>{
      'id': 'c1',
      'type': 'group',
      'name': 'Moon Squad',
      'inviteCode': 'inv-xyz',
      'memberCount': 3,
      'unreadCount': 2,
    });
    expect(conv.isGroup, isTrue);
    expect(conv.displayTitle, 'Moon Squad');
    expect(conv.inviteCode, 'inv-xyz');
    expect(conv.unreadCount, 2);

    expect(
      voiceRoomForChannel('dm:abc-123', 'abc-123'),
      'vc-abc-123',
    );

    final DirectMessageItem msg = DirectMessageItem.fromJson(<String, dynamic>{
      'id': 42,
      'conversationId': 'c1',
      'content': 'Hello!',
      'kind': 'text',
      'mine': true,
      'createdAt': 1700000000000,
    });
    expect(msg.numericId, 42);
    expect(msg.mine, isTrue);
  });

  test('DMs live inside /community-chat instead of a separate /messages nav tab',
      () {
    expect(
      allNavDestinations.any((NavDestinationItem d) => d.route == '/messages'),
      isFalse,
    );
    expect(
      allNavDestinations
          .any((NavDestinationItem d) => d.route == '/community-chat'),
      isTrue,
    );
  });

  testWidgets(
      'LoginScreen shows Discord-only signup + Discord username/password login without ID OTP signup',
      (WidgetTester tester) async {
    tester.view.physicalSize = const Size(412, 915);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(() => tester.view.resetPhysicalSize());

    await tester.pumpWidget(
      MaterialApp(
        theme: AppTheme.darkTheme,
        home: const LoginScreen(),
      ),
    );

    // L2: Discord is primary; username/password lives in a sheet.
    expect(find.text('Continue with Discord'), findsOneWidget);
    expect(find.text('Discord Username'), findsNothing);
    expect(find.text('Verify with Discord ID'), findsNothing);

    await tester.tap(find.text('Use password'));
    await tester.pumpAndSettle();
    expect(find.text('Discord Username'), findsOneWidget);
    expect(find.text('Sign in'), findsOneWidget);
    expect(find.text('Forgot password'), findsOneWidget);

    await tester.tap(find.text('Forgot password'));
    await tester.pumpAndSettle();
    expect(find.text('Send Reset Code'), findsOneWidget);

    await tester.tap(find.text('Back to sign in'));
    await tester.pumpAndSettle();
    expect(find.text('Continue with Discord'), findsOneWidget);
  });

  testWidgets('SettingsScreen exposes Quick Password Login OTP card',
      (WidgetTester tester) async {
    await tester.pumpWidget(
      MaterialApp(
        theme: AppTheme.darkTheme,
        home: const Scaffold(
          body: SettingsScreen(),
        ),
      ),
    );
    await tester.pump();
    expect(find.text('Quick Password Login'), findsOneWidget);
    expect(find.text('New Password (min 8 chars)'), findsOneWidget);
    expect(find.text('Send OTP to Discord'), findsOneWidget);
  });

  testWidgets('ChatScreen embeds MessagesScreen inside DM mode across viewports',
      (WidgetTester tester) async {
    for (final Size size in <Size>[const Size(360, 640), const Size(1280, 800)]) {
      tester.view.physicalSize = size;
      tester.view.devicePixelRatio = 1.0;
      await tester.pumpWidget(
        MaterialApp(
          theme: AppTheme.darkTheme,
          home: const Scaffold(
            body: ChatScreen(initialDmMode: true),
          ),
        ),
      );
      await tester.pump();
      expect(find.byType(MessagesScreen), findsOneWidget);
    }
    addTearDown(() => tester.view.resetPhysicalSize());
  });
}
