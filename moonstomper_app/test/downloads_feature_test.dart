import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:moonstomper_app/core/theme/app_theme.dart';
import 'package:moonstomper_app/features/downloads/downloads_repository.dart';
import 'package:moonstomper_app/features/downloads/downloads_screen.dart';

const Map<String, dynamic> _payload = <String, dynamic>{
  'pc': <String, dynamic>{
    'file': 'MoonStomper-Setup.exe',
    'bytes': 115343360,
    'version': '1.0.23',
    'isNative': true,
    'isWebpageBased': false,
  },
  'mobile': <String, dynamic>{
    'file': 'MoonStomper.apk',
    'bytes': 0,
    'version': '1.0.22',
    'isNative': false,
    'isWebpageBased': true,
    'missing': true,
  },
  'legacy_pc': <String, dynamic>{
    'file': 'MoonStomper-legacy.exe',
    'bytes': 1024,
    'version': '0.1.27',
  },
};

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  DownloadsRepository repo() =>
      DownloadsRepository(fetch: () async => _payload);

  test('parses download info with legacy build and native flags', () async {
    final DownloadInfo info = await repo().load();
    expect(info.pc.versionLabel, 'v1.0.23');
    expect(info.pc.bytes, 115343360);
    expect(info.pc.isNative, isTrue);
    expect(info.mobile.isWebpageBased, isTrue);
    expect(info.mobile.missing, isTrue);
    expect(info.legacyPc?.file, 'MoonStomper-legacy.exe');
    expect(info.legacyMobile, isNull);
    expect(info.pcUrl, contains('/pc'));
    expect(info.mobileUrl, contains('/mobile'));
  });

  test('surfaces malformed responses instead of returning empty data', () async {
    final DownloadsRepository bad = DownloadsRepository(
      fetch: () async => <String, dynamic>{'error': 'nope'},
    );

    final DownloadInfo info = await bad.load();
    expect(info.pc.file, '');

    final DownloadsRepository broken =
        DownloadsRepository(fetch: () async => 'html');
    expect(broken.load(), throwsA(isA<FormatException>()));
  });

  testWidgets('renders adaptive download cards from injected data',
      (WidgetTester tester) async {
    await tester.pumpWidget(
      MaterialApp(
        theme: AppTheme.darkTheme,
        home: Scaffold(body: DownloadsScreen(repository: repo())),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('Get the app'), findsNothing);
    expect(find.text('Not available yet'), findsWidgets);
    expect(find.text('Download Android APK (.apk)'), findsNothing);
    expect(find.text('PC Client'), findsOneWidget);
    expect(find.text('Mobile App'), findsOneWidget);
    expect(find.text('Use the web app'), findsOneWidget);
    expect(find.text('Updates'), findsOneWidget);
    expect(find.text('Check for updates'), findsOneWidget);
    expect(find.text('v1.0.23'), findsWidgets);
    expect(find.text('110.0 MB'), findsOneWidget);
    expect(find.text('Native App'), findsOneWidget);
    expect(find.text('Webpage Shell'), findsOneWidget);
    expect(
      find.text('Download Windows Installer (.exe)'),
      findsOneWidget,
    );
  });
}
