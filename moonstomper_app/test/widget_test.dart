import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:moonstomper_app/core/utils/formatters.dart';
import 'package:moonstomper_app/models/profile_model.dart';
import 'package:moonstomper_app/models/user_model.dart';
import 'package:moonstomper_app/widgets/app_badge.dart';
import 'package:moonstomper_app/widgets/app_button.dart';
import 'package:moonstomper_app/widgets/app_card.dart';

void main() {
  group('Design System Widgets', () {
    testWidgets('AppBadge renders label and icon correctly', (WidgetTester tester) async {
      await tester.pumpWidget(
        const MaterialApp(
          home: Scaffold(
            body: AppBadge(
              label: 'WUDANG',
              variant: AppBadgeVariant.gold,
              icon: Icons.shield,
            ),
          ),
        ),
      );

      expect(find.text('WUDANG'), findsOneWidget);
      expect(find.byIcon(Icons.shield), findsOneWidget);
    });

    testWidgets('AppButton handles tap interactions and loading state', (WidgetTester tester) async {
      bool tapped = false;

      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: AppButton(
              label: 'Save Profile',
              onPressed: () => tapped = true,
            ),
          ),
        ),
      );

      expect(find.text('Save Profile'), findsOneWidget);
      await tester.tap(find.text('Save Profile'));
      expect(tapped, isTrue);


      await tester.pumpWidget(
        const MaterialApp(
          home: Scaffold(
            body: AppButton(
              label: 'Save Profile',
              isLoading: true,
            ),
          ),
        ),
      );

      expect(find.byType(CircularProgressIndicator), findsOneWidget);
    });

    testWidgets('AppCard renders child and responds to clicks', (WidgetTester tester) async {
      bool cardTapped = false;

      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: AppCard(
              onTap: () => cardTapped = true,
              child: const Text('Wanderer Card Content'),
            ),
          ),
        ),
      );

      expect(find.text('Wanderer Card Content'), findsOneWidget);
      await tester.tap(find.text('Wanderer Card Content'));
      expect(cardTapped, isTrue);
    });
  });

  group('Domain Models & Serialization', () {
    test('UserModel serializes and deserializes cleanly', () {
      final Map<String, dynamic> json = {
        'userId': '123456789',
        'username': 'TestWanderer',
        'avatar': 'https://cdn.discordapp.com/avatars/123/abc.png',
        'role': 'owner',
        'isTestUser': false,
        'managedGuilds': ['guild-1', 'guild-2'],
      };

      final UserModel user = UserModel.fromJson(json);
      expect(user.userId, equals('123456789'));
      expect(user.username, equals('TestWanderer'));
      expect(user.isOwner, isTrue);
      expect(user.isAdmin, isTrue);
      expect(user.managedGuilds.length, equals(2));

      final Map<String, dynamic> serialized = user.toJson();
      expect(serialized['userId'], equals('123456789'));
    });

    test('ProfileModel handles martial arts inner ways and vacation correctly', () {
      final Map<String, dynamic> json = {
        'userId': 'u-99',
        'game_username': 'ShadowBlade',
        'bio': 'Master of the Four Winds',
        'sect': 'Shaolin',
        'primary_weapon': 'Spear',
        'secondary_weapon': 'Dual Blades',
        'inner_ways': ['Dragon Roar', 'Cloud Step', 'Tiger Stance', 'Lotus Heart'],
        'vacation': {
          'is_active': true,
          'reason': 'Training Retreat',
        },
        'level': 45,
      };

      final ProfileModel profile = ProfileModel.fromJson(json);
      expect(profile.gameUsername, equals('ShadowBlade'));
      expect(profile.sect, equals('Shaolin'));
      expect(profile.innerWays.length, equals(4));
      expect(profile.innerWays[0], equals('Dragon Roar'));
      expect(profile.vacation.isOnVacation, isTrue);
      expect(profile.vacation.reason, equals('Training Retreat'));
      expect(profile.level, equals(45));
    });

    test('Formatters format uptime, bytes, and relative dates', () {
      expect(Formatters.formatBytes(500), equals('500 B'));
      expect(Formatters.formatBytes(2048), equals('2.0 KB'));
      expect(Formatters.formatBytes(1048576 * 5), equals('5.0 MB'));
      expect(Formatters.formatUptime(3665), equals('1h 1m'));
    });
  });
}
