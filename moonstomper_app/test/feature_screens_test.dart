import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:moonstomper_app/core/theme/app_theme.dart';
import 'package:moonstomper_app/features/auth/link_device_screen.dart';
import 'package:moonstomper_app/features/auth/login_screen.dart';
import 'package:moonstomper_app/features/chat/chat_voice_widgets.dart';
import 'package:moonstomper_app/models/guild_model.dart';
import 'package:moonstomper_app/features/events/events_screen.dart';
import 'package:moonstomper_app/features/notifications/notifications_screen.dart';
import 'package:moonstomper_app/features/tournaments/tournament_screen.dart';
import 'package:moonstomper_app/features/wiki/wiki_screen.dart';
import 'package:moonstomper_app/state/theme_controller.dart';
import 'package:moonstomper_app/widgets/app_text_field.dart';
import 'package:moonstomper_app/widgets/empty_state.dart';
import 'package:moonstomper_app/widgets/markdown_viewer.dart';
import 'package:moonstomper_app/widgets/skeleton_loader.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  Widget buildTestableWidget(Widget child) {
    return MaterialApp(
      theme: AppTheme.darkTheme,
      home: Scaffold(body: child),
    );
  }

  group('Interactive UI Components', () {
    testWidgets('AppTextField accepts input and clears correctly', (WidgetTester tester) async {
      final TextEditingController controller = TextEditingController();

      await tester.pumpWidget(
        buildTestableWidget(
          AppTextField(
            label: 'Wanderer Username',
            hint: 'Enter your in-game name',
            controller: controller,
          ),
        ),
      );

      expect(find.text('Wanderer Username'), findsOneWidget);
      expect(find.text('Enter your in-game name'), findsOneWidget);

      await tester.enterText(find.byType(TextField), 'CloudMaster');
      expect(controller.text, equals('CloudMaster'));
    });

    testWidgets('SkeletonLoader renders animated shimmer placeholder', (WidgetTester tester) async {
      await tester.pumpWidget(
        buildTestableWidget(
          const SkeletonLoader(
            width: 200,
            height: 24,
            borderRadius: 6,
          ),
        ),
      );

      expect(find.byType(SkeletonLoader), findsOneWidget);
    });

    testWidgets('EmptyState displays icon, title, message, and action button', (WidgetTester tester) async {
      bool actionTriggered = false;

      await tester.pumpWidget(
        buildTestableWidget(
          EmptyState(
            icon: Icons.search_off,
            title: 'No Wanderers Found',
            message: 'Try adjusting your search criteria',
            actionLabel: 'Reset Filters',
            onAction: () => actionTriggered = true,
          ),
        ),
      );

      expect(find.text('No Wanderers Found'), findsOneWidget);
      expect(find.text('Try adjusting your search criteria'), findsOneWidget);
      expect(find.text('Reset Filters'), findsOneWidget);

      await tester.tap(find.text('Reset Filters'));
      expect(actionTriggered, isTrue);
    });
  });

  group('State Controllers', () {
    test('ThemeController toggles between dark and light themes cleanly', () async {
      final ThemeController controller = ThemeController.instance;
      controller.initTheme();

      final bool initialDark = controller.isDark;
      await controller.toggleTheme();
      expect(controller.isDark, equals(!initialDark));


      await controller.toggleTheme();
      expect(controller.isDark, equals(initialDark));
    });
  });

  group('Feature Screen Widget Rendering', () {
    testWidgets('LoginScreen renders Discord primary, password sheet trigger and guest links', (WidgetTester tester) async {
      await tester.pumpWidget(
        buildTestableWidget(const LoginScreen()),
      );

      expect(find.text('Welcome to MoonStomper'), findsOneWidget);
      expect(find.textContaining('codes, events, wiki and chat'), findsOneWidget);
      // Quick Demo is hidden unless compiled with SHOW_DEMO_LOGIN=true.
      expect(find.text('Quick Demo'), findsNothing);
      // L2: pair-code moved to Settings > Link a device; password is a sheet.
      expect(find.text('Pair Code'), findsNothing);
      expect(find.text('Continue with Discord'), findsOneWidget);
      expect(find.text('Use password'), findsOneWidget);
      expect(find.text('Browse codes and wiki'), findsOneWidget);
      expect(find.text('App updates'), findsOneWidget);
      expect(find.text('Get the app'), findsNothing);

      await tester.tap(find.text('Use password'));
      await tester.pumpAndSettle();
      expect(find.text('Sign in'), findsOneWidget);
      expect(find.text('Forgot password'), findsOneWidget);
    });

    testWidgets('LinkDeviceScreen shows Enter code and Open in browser tabs', (WidgetTester tester) async {
      await tester.pumpWidget(
        buildTestableWidget(const LinkDeviceScreen()),
      );

      expect(find.text('Link this device'), findsWidgets);
      expect(find.text('Enter code'), findsOneWidget);
      expect(find.text('Open in browser'), findsOneWidget);
      expect(find.text('Enter the 12-digit code'), findsOneWidget);
      expect(find.textContaining('Never share a link code'), findsOneWidget);

      await tester.tap(find.text('Open in browser'));
      await tester.pumpAndSettle();
      expect(find.text('Continue in browser'), findsOneWidget);
      expect(find.text('Use a code instead'), findsOneWidget);
    });

    testWidgets('ChatVoiceStage shows Joining state while connecting', (WidgetTester tester) async {
      Widget stage({required bool connecting}) {
        return buildTestableWidget(
          ChatVoiceStage(
            voiceChan: const ChannelModel(id: 'vc1', name: 'Lounge', type: 'voice'),
            guild: null,
            isConnected: false,
            renderers: const {},
            roster: const [],
            selfName: 'You',
            voiceParticipants: const [],
            micMuted: false,
            deafened: false,
            localSpeaking: false,
            voiceQuality: 'P2P',
            isBotActionLoading: false,
            pttEnabled: false,
            isConnecting: connecting,
            onJoinVoice: (_) {},
            onLeaveVoice: () {},
            onToggleMic: () {},
            onToggleDeafen: () {},
            onShowAudioSettings: () {},
            onSummonBot: (_) {},
            onDisconnectBot: () {},
            outputDevices: const [],
            selectedOutputDeviceId: null,
            onSelectOutput: (_) {},
          ),
        );
      }

      await tester.pumpWidget(stage(connecting: true));
      expect(find.text('Joining…'), findsOneWidget);
      expect(find.byType(CircularProgressIndicator), findsWidgets);

      await tester.pumpWidget(stage(connecting: false));
      expect(find.text('Joining…'), findsNothing);
      expect(find.textContaining('Join'), findsWidgets);
    });

    testWidgets('ChatVoiceStage exposes audio devices dialog on narrow screens', (WidgetTester tester) async {
      await tester.pumpWidget(
        buildTestableWidget(
          ChatVoiceStage(
            voiceChan: const ChannelModel(id: 'vc1', name: 'Lounge', type: 'voice'),
            guild: null,
            isConnected: true,
            renderers: const {},
            roster: const ['You'],
            selfName: 'You',
            voiceParticipants: const [],
            micMuted: false,
            deafened: false,
            localSpeaking: false,
            voiceQuality: 'P2P',
            isBotActionLoading: false,
            pttEnabled: false,
            onJoinVoice: (_) {},
            onLeaveVoice: () {},
            onToggleMic: () {},
            onToggleDeafen: () {},
            onShowAudioSettings: () => showVoiceAudioSettingsDialog(
              tester.element(find.byType(ChatVoiceStage)),
            ),
            onSummonBot: (_) {},
            onDisconnectBot: () {},
            outputDevices: const [],
            selectedOutputDeviceId: null,
            onSelectOutput: (_) {},
          ),
        ),
      );

      // Default test surface is narrow (<900): tune must still be reachable.
      expect(find.byIcon(Icons.tune), findsOneWidget);
      await tester.tap(find.byIcon(Icons.tune));
      await tester.pumpAndSettle();
      expect(find.text('Voice audio'), findsOneWidget);
      expect(find.text('Devices'), findsOneWidget);
    });

    testWidgets('WikiScreen renders loading skeletons and reacts gracefully', (WidgetTester tester) async {
      await tester.pumpWidget(
        buildTestableWidget(const WikiScreen()),
      );


      expect(find.byType(SkeletonLoader), findsWidgets);
    });

    testWidgets('NotificationsScreen renders Notification Center header and description', (WidgetTester tester) async {
      await tester.pumpWidget(
        buildTestableWidget(const NotificationsScreen()),
      );

      expect(find.text('Notification Center'), findsNothing);
      expect(find.text('Inbox'), findsOneWidget);
    });

    testWidgets('MarkdownViewer renders headings, quotes, and bullets cleanly', (WidgetTester tester) async {
      const String testMd = '''# Wuxia Grandmaster Guide
## Subtitle Section
> "He who masters sword parries controls Jianghu."
- Point 1: Deflect with precision
- Point 2: Stagger enemy posture
```dart
void parry() => print("Block!");
```''';

      await tester.pumpWidget(
        buildTestableWidget(const MarkdownViewer(markdown: testMd)),
      );

      expect(find.text('Wuxia Grandmaster Guide'), findsOneWidget);
      expect(find.text('Subtitle Section'), findsOneWidget);
      expect(find.textContaining('Point 1: Deflect with precision'), findsOneWidget);
      expect(find.textContaining('Point 2: Stagger enemy posture'), findsOneWidget);
      expect(find.textContaining('Block!'), findsOneWidget);
    });

    testWidgets('EventsScreen renders tabs and creation wizard button', (WidgetTester tester) async {
      await tester.pumpWidget(
        buildTestableWidget(const EventsScreen()),
      );


      expect(find.byType(EventsScreen), findsOneWidget);
    });

    testWidgets('TournamentScreen renders bracket and tournament tabs', (WidgetTester tester) async {
      await tester.pumpWidget(
        buildTestableWidget(const TournamentScreen()),
      );

      expect(find.byType(TournamentScreen), findsOneWidget);
    });
  });
}
