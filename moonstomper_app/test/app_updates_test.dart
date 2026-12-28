import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:moonstomper_app/core/constants/app_version.dart';
import 'package:moonstomper_app/core/theme/app_theme.dart';
import 'package:moonstomper_app/core/updates/resumable_downloader.dart';
import 'package:moonstomper_app/core/updates/update_service.dart';
import 'package:moonstomper_app/core/updates/windows_velopack_updater.dart';
import 'package:moonstomper_app/features/me/me_screen.dart';
import 'package:moonstomper_app/features/settings/settings_screen.dart';
import 'package:moonstomper_app/features/settings/updates_screen.dart';
import 'package:moonstomper_app/models/user_model.dart';
import 'package:moonstomper_app/state/auth_controller.dart';
import 'package:moonstomper_app/widgets/shell_pages.dart';

UpdateService _service(String latest) => UpdateService.forTesting(
      isWindowsOverride: true,
      isAndroidOverride: false,
      manifestFetcher: (String _) async => <String, dynamic>{
        'latestVersion': latest,
        'currentVersion': AppVersion.version,
        'downloadUrl': 'https://example.test/app.exe',
        'updateAvailable': latest != AppVersion.version,
        'releaseNotes': '- A note',
      },
    )..autoDownload = false;

void _size(WidgetTester tester, Size size) {
  tester.view.physicalSize = size;
  tester.view.devicePixelRatio = 1.0;
  addTearDown(tester.view.reset);
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  setUp(() => AuthController.instance.setUserForTesting(const UserModel(
        userId: 'member-1',
        username: 'Member',
        avatar: '',
        role: 'member',
      )));

  test('the row says what is known, and no more', () async {
    final UpdateService current = _service(AppVersion.version);
    expect(appUpdateSummary(current), 'Version ${AppVersion.version}');
    await current.checkForUpdates(isManual: true);
    expect(appUpdateSummary(current), 'Version ${AppVersion.version}, up to date');
    expect(hasAppUpdate(current), isFalse);

    final UpdateService old = _service('99.0.0');
    await old.checkForUpdates(isManual: true);
    expect(hasAppUpdate(old), isTrue);
    expect(appUpdateSummary(old), 'Version 99.0.0 is available');
  });

  test('only update files older than the running version are deleted', () async {
    final Directory dir = await Directory.systemTemp.createTemp('ms-packages-');
    addTearDown(() => dir.delete(recursive: true));
    const List<String> old = <String>[
      'MoonStomper-1.0.33-full.nupkg',
      'MoonStomper-1.0.84-full.nupkg',
      'MoonStomper-1.0.84-delta.nupkg',
      'MoonStomper-Setup-1.0.9.exe',
    ];
    const List<String> keep = <String>[
      'MoonStomper-1.0.85-full.nupkg',
      'MoonStomper-1.0.86-full.nupkg',
      '.velopack_lock',
      'releases.win.json',
      'my-notes-1.0.1.exe',
    ];
    for (final String name in <String>[...old, ...keep]) {
      await File('${dir.path}/$name').writeAsString('x');
    }
    final int removed = await WindowsVelopackUpdater(
      downloader: ResumableDownloader(),
    ).removeOldPackages(installedVersion: '1.0.85', directory: dir);
    expect(removed, old.length);
    expect(
      dir.listSync().map((FileSystemEntity e) => e.uri.pathSegments.last).toSet(),
      keep.toSet(),
    );
  });

  testWidgets('the profile page opens App updates instead of Get the app',
      (WidgetTester tester) async {
    _size(tester, const Size(800, 2400));
    String? opened;
    final GoRouter router = GoRouter(routes: <RouteBase>[
      GoRoute(path: '/', builder: (_, __) => const Scaffold(body: MeScreen())),
      GoRoute(
        path: '/me/updates',
        builder: (_, GoRouterState state) {
          opened = state.uri.path;
          return const SizedBox();
        },
      ),
    ]);
    await tester.pumpWidget(
        MaterialApp.router(theme: AppTheme.darkTheme, routerConfig: router));
    await tester.pump(const Duration(seconds: 1));
    expect(find.text('Get the app'), findsNothing);
    await tester.tap(find.text('App updates'));
    await tester.pumpAndSettle();
    expect(opened, '/me/updates');
    expect(ShellPage.of('/me/updates').title, 'App updates');
  });

  testWidgets('Settings has no second copy', (WidgetTester tester) async {
    _size(tester, const Size(800, 3000));
    await tester.pumpWidget(MaterialApp(
      theme: AppTheme.darkTheme,
      home: const Scaffold(body: SettingsScreen()),
    ));
    await tester.pump();
    expect(find.text('Account and devices'), findsOneWidget);
    expect(find.text('Updates'), findsNothing);
    expect(find.text('Check for updates'), findsNothing);
  });

  for (final Size size in const <Size>[Size(360, 740), Size(1280, 800)]) {
    testWidgets('the page looks for updates by itself at ${size.width.toInt()}px',
        (WidgetTester tester) async {
      _size(tester, size);
      final UpdateService service = _service('99.0.0');
      await tester.pumpWidget(MaterialApp(
        theme: AppTheme.darkTheme,
        home: Scaffold(body: UpdatesScreen(service: service)),
      ));
      await tester.pump(const Duration(seconds: 1));
      await tester.pump(const Duration(seconds: 1));
      expect(service.manifest?.latestVersion, '99.0.0');
      expect(find.text('Check for updates now'), findsOneWidget);
      expect(find.text('Automatically check for updates'), findsOneWidget);
      expect(tester.takeException(), isNull);
    });
  }
}
