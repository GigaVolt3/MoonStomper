import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:moonstomper_app/core/services/voice_call_service.dart';
import 'package:moonstomper_app/core/theme/app_theme.dart';
import 'package:moonstomper_app/features/chat/voice_dock.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  setUp(() async {
    VoiceCallService.testMode = true;
    await VoiceCallService.instance.leave();
    VoiceDockController.instance.setRoomLabel('');
  });

  tearDown(() async {
    await VoiceCallService.instance.leave();
    VoiceCallService.testMode = false;
  });

  Future<void> pumpDock(WidgetTester tester) async {
    await tester.pumpWidget(MaterialApp(
      theme: AppTheme.darkTheme,
      home: const Scaffold(
        body: SizedBox.expand(),
        bottomNavigationBar: VoiceDock(),
      ),
    ));
    await tester.pumpAndSettle();
  }

  testWidgets('dock stays hidden until a voice room connects', (tester) async {
    await pumpDock(tester);
    expect(find.byType(VoiceDock), findsOneWidget);
    expect(find.text('War Council voice'), findsNothing);

    await VoiceCallService.instance.join(
      guildId: 'guild-1',
      channelId: 'voice-1',
      username: 'Tester',
    );
    VoiceDockController.instance.setRoomLabel('War Council');
    await tester.pumpAndSettle();

    expect(find.text('War Council voice'), findsOneWidget);
    expect(find.textContaining('Connected'), findsOneWidget);
  });

  testWidgets('dock survives a rebuild, then mutes, deafens and leaves',
      (tester) async {
    await pumpDock(tester);
    await VoiceCallService.instance.join(
      guildId: 'guild-1',
      channelId: 'voice-1',
      username: 'Tester',
    );
    VoiceDockController.instance.setRoomLabel('War Council');
    await tester.pumpAndSettle();

    // Simulate navigating to another segment: the shell rebuilds, the
    // singleton session and label remain.
    await pumpDock(tester);
    expect(find.text('War Council voice'), findsOneWidget);

    await tester.tap(find.byTooltip('Mute'));
    await tester.pumpAndSettle();
    expect(VoiceCallService.instance.isMuted, isTrue);
    expect(find.byTooltip('Unmute'), findsOneWidget);

    await tester.tap(find.byTooltip('Deafen'));
    await tester.pumpAndSettle();
    expect(VoiceCallService.instance.isDeafened, isTrue);
    expect(find.byTooltip('Undeafen'), findsOneWidget);

    await tester.tap(find.byTooltip('Open War Council voice room'));
    await tester.pumpAndSettle();
    expect(find.text('Participants'), findsOneWidget);
    expect(find.text('Web Peer'), findsOneWidget);
    expect(find.text('Leave voice'), findsOneWidget);

    await tester.ensureVisible(find.text('Leave voice'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Leave voice'));
    await tester.pumpAndSettle();
    expect(VoiceCallService.instance.isConnected, isFalse);
    expect(find.text('War Council voice'), findsNothing);
  });
}
