import 'dart:io';
import 'dart:typed_data';
import 'dart:ui' as ui;

import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:moonstomper_app/core/services/voice_call_service.dart';
import 'package:moonstomper_app/core/theme/app_theme.dart';
import 'package:moonstomper_app/features/chat/voice_dock.dart';
import 'package:moonstomper_app/features/chat/voice_overlay.dart';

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

  setUp(() async {
    VoiceCallService.testMode = true;
    await VoiceCallService.instance.leave();
    VoiceDockController.instance.setRoomLabel('');
    VoiceOverlay.resetLayoutForTesting();
  });

  tearDown(() async {
    await VoiceCallService.instance.leave();
    VoiceCallService.testMode = false;
  });

  Future<GlobalKey> pumpShell(WidgetTester tester,
      {bool light = false, Size size = const Size(900, 700)}) async {
    tester.view.physicalSize = size;
    tester.view.devicePixelRatio = 1.0;
    addTearDown(() => tester.view.resetPhysicalSize());
    final GlobalKey key = GlobalKey();
    await tester.pumpWidget(MaterialApp(
      theme: light ? AppTheme.lightTheme : AppTheme.darkTheme,
      home: RepaintBoundary(
        key: key,
        child: const Scaffold(
          body: Stack(
            children: <Widget>[
              SizedBox.expand(),
              VoiceOverlay(),
            ],
          ),
        ),
      ),
    ));
    await tester.pumpAndSettle();
    return key;
  }

  Future<void> connect(WidgetTester tester) async {
    await VoiceCallService.instance.join(
      guildId: 'guild-1',
      channelId: 'voice-1',
      username: 'Tester',
    );
    VoiceDockController.instance.setRoomLabel('War Council');
    await tester.pumpAndSettle();
  }

  testWidgets('hidden until connected; full UX states and controls',
      (tester) async {
    final SemanticsHandle semantics = tester.ensureSemantics();
    try {
      await pumpShell(tester);
      expect(find.text('War Council voice'), findsNothing);

      await connect(tester);

      expect(find.text('War Council voice'), findsOneWidget);
      expect(find.text('You (you)'), findsOneWidget);
      expect(find.text('Web Peer'), findsOneWidget);
      expect(find.text('Mute'), findsOneWidget);
      expect(find.text('Deafen'), findsOneWidget);
      expect(find.text('Leave'), findsOneWidget);

      // Speaking state is exposed to screen readers.
      expect(find.bySemanticsLabel(RegExp('Web Peer, speaking')),
          findsOneWidget);

      // Touch targets stay >= 44 px.
      for (final String label in <String>['Mute', 'Deafen', 'Leave']) {
        final Size size =
            tester.getSize(find.widgetWithText(OutlinedButton, label));
        expect(size.height, greaterThanOrEqualTo(44));
      }

      // Mute / deafen / leave update the session and hide the overlay.
      await tester.tap(find.text('Mute'));
      await tester.pumpAndSettle();
      expect(VoiceCallService.instance.isMuted, isTrue);
      expect(find.text('Unmute'), findsOneWidget);

      await tester.tap(find.text('Deafen'));
      await tester.pumpAndSettle();
      expect(VoiceCallService.instance.isDeafened, isTrue);
      expect(find.text('Undeafen'), findsOneWidget);

      await tester.tap(find.text('Leave'));
      await tester.pumpAndSettle();
      expect(VoiceCallService.instance.isConnected, isFalse);
      expect(find.text('War Council voice'), findsNothing);
    } finally {
      semantics.dispose();
    }
  });

  testWidgets('minimize, expand and drag keep the overlay usable',
      (tester) async {
    await pumpShell(tester);
    await connect(tester);

    await tester.tap(find.byTooltip('Minimize voice overlay'));
    await tester.pumpAndSettle();
    expect(find.text('Mute'), findsNothing);
    expect(find.textContaining('War Council'), findsOneWidget);

    await tester.drag(find.textContaining('War Council'), const Offset(-40, 30));
    await tester.pumpAndSettle();

    await tester.tap(find.byTooltip('Expand voice overlay'));
    await tester.pumpAndSettle();
    expect(find.text('Mute'), findsOneWidget);
    expect(find.text('Web Peer'), findsOneWidget);
  });

  testWidgets('light and dark themes render cleanly on phone width',
      (tester) async {
    for (final bool light in <bool>[false, true]) {
      await pumpShell(tester, light: light, size: const Size(320, 568));
      await connect(tester);
      expect(find.text('War Council voice'), findsOneWidget);
      expect(tester.takeException(), isNull);
      await VoiceCallService.instance.leave();
      await tester.pumpAndSettle();
    }
  });

  testWidgets('captures voice overlay screenshots for visual review',
      (tester) async {
    final GlobalKey phoneKey =
        await pumpShell(tester, size: const Size(390, 844));
    await connect(tester);
    await tester.runAsync(() => _capture(phoneKey, 'voice_overlay_phone.png'));
    await VoiceCallService.instance.leave();
    await tester.pumpAndSettle();

    final GlobalKey desktopKey =
        await pumpShell(tester, size: const Size(1440, 900));
    await connect(tester);
    await tester.runAsync(() => _capture(desktopKey, 'voice_overlay_desktop.png'));
  });
}
