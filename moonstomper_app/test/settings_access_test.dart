import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:moonstomper_app/core/theme/app_theme.dart';
import 'package:moonstomper_app/features/settings/settings_screen.dart';
import 'package:moonstomper_app/models/user_model.dart';
import 'package:moonstomper_app/state/auth_controller.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  testWidgets('owner storage lives in Admin, not personal Settings', (tester) async {
    AuthController.instance.setUserForTesting(const UserModel(
      userId: 'member-1',
      username: 'Member',
      avatar: '',
      role: 'member',
    ));
    await tester.pumpWidget(MaterialApp(
      theme: AppTheme.darkTheme,
      home: const Scaffold(body: SettingsScreen(key: ValueKey('member'))),
    ));
    await tester.pump();
    expect(find.text('Storage'), findsNothing);

    AuthController.instance.setUserForTesting(const UserModel(
      userId: 'owner-1',
      username: 'Owner',
      avatar: '',
      role: 'owner',
    ));
    await tester.pumpWidget(MaterialApp(
      theme: AppTheme.darkTheme,
      home: const Scaffold(body: SettingsScreen(key: ValueKey('owner'))),
    ));
    await tester.pump();
    expect(find.text('Storage'), findsNothing);
  });
}
