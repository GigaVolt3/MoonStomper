import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:moonstomper_app/core/api/api_endpoints.dart';
import 'package:moonstomper_app/core/theme/app_theme.dart';
import 'package:moonstomper_app/features/auth/login_screen.dart';
import 'package:moonstomper_app/features/messages/messages_models.dart';
import 'package:moonstomper_app/features/messages/messages_screen.dart';
import 'package:moonstomper_app/models/user_model.dart';
import 'package:moonstomper_app/widgets/responsive_scaffold.dart';

void main() {
  test('ApiEndpoints exposes account OTP and messaging endpoints', () {
    expect(ApiEndpoints.accountSignupRequest, '/api/account/signup/request');
    expect(ApiEndpoints.accountSignupVerify, '/api/account/signup/verify');
    expect(ApiEndpoints.accountLogin, '/api/account/login');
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
      'memberCount': 3,
      'unreadCount': 2,
    });
    expect(conv.isGroup, isTrue);
    expect(conv.displayTitle, 'Moon Squad');
    expect(conv.unreadCount, 2);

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

  test('nav destinations include /messages', () {
    expect(
      allNavDestinations.any((NavDestinationItem d) => d.route == '/messages'),
      isTrue,
    );
  });

  testWidgets('LoginScreen supports Sign In, Sign Up, Forgot Password, and ID help',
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

    expect(find.text('Sign In'), findsOneWidget);
    expect(find.text('Sign Up'), findsOneWidget);

    await tester.tap(find.text('Sign In'));
    await tester.pumpAndSettle();
    expect(find.text('Sign in with App Account'), findsOneWidget);
    expect(find.text('Forgot password?'), findsOneWidget);

    await tester.tap(find.text('Forgot password?'));
    await tester.pumpAndSettle();
    expect(find.text('Send Reset Code'), findsOneWidget);

    await tester.tap(find.text('Sign Up'));
    await tester.pumpAndSettle();
    expect(find.text('Send OTP via Discord DM'), findsOneWidget);

    await tester.tap(find.byIcon(Icons.help_outline));
    await tester.pumpAndSettle();
    expect(find.text('How to copy your Discord User ID'), findsOneWidget);
  });

  testWidgets('MessagesScreen renders cleanly on mobile and desktop viewports',
      (WidgetTester tester) async {
    for (final Size size in <Size>[const Size(360, 640), const Size(1280, 800)]) {
      tester.view.physicalSize = size;
      tester.view.devicePixelRatio = 1.0;
      await tester.pumpWidget(
        MaterialApp(
          theme: AppTheme.darkTheme,
          home: const MessagesScreen(),
        ),
      );
      await tester.pump();
      expect(find.byType(MessagesScreen), findsOneWidget);
    }
    addTearDown(() => tester.view.resetPhysicalSize());
  });
}
