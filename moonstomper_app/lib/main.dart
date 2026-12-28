import 'dart:async';
import 'dart:io';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'core/api/api_client.dart';
import 'core/cache/app_storage.dart';
import 'core/cache/cache_database.dart';
import 'core/cache/sync_service.dart';
import 'core/notifications/notification_display_service.dart';
import 'core/notifications/notification_hub.dart';
import 'core/notifications/notification_settings_cache.dart';
import 'core/notifications/push_notification_service.dart';
import 'core/router/app_router.dart';
import 'models/user_model.dart';
import 'core/services/user_resolver_service.dart';
import 'core/services/voice_harness.dart';
import 'core/storage/local_storage.dart';
import 'core/theme/app_theme.dart';
import 'core/theme/theme_tokens.dart';
import 'core/updates/update_service.dart';
import 'core/services/voice_call_service.dart';
import 'features/messages/messages_controller.dart';
import 'features/notifications/notification_payload_route.dart';
import 'features/wwm/wwm_controller.dart';
import 'state/auth_controller.dart';
import 'state/guild_controller.dart';
import 'state/theme_controller.dart';

void main(List<String> args) async {
  WidgetsFlutterBinding.ensureInitialized();


  PaintingBinding.instance.imageCache.maximumSize = 100;
  PaintingBinding.instance.imageCache.maximumSizeBytes = 20 * 1024 * 1024;


  await LocalStorage.instance.init();
  await CacheDatabase.instance.init();
  ApiClient.instance.init();
  ThemeController.instance.initTheme();




  installSessionHooks();


  SyncService.instance.startOutboxWorker();
  UpdateService.instance.setCriticalOperationChecker(
    () => VoiceCallService.instance.isConnected,
  );
  UpdateService.instance.initStartupCheck();
  // Not during the start itself, that is busy enough.
  Timer(const Duration(seconds: 30), () => AppStorage.instance.cleanUp());


  if (Platform.isWindows) {
    await _registerWindowsProtocol();
  }


  String? deepLinkCode;
  if (args.isNotEmpty) {
    for (final String arg in args) {
      if (arg.contains('moonstomper://') || arg.contains('code=')) {
        final RegExp reg = RegExp(r'\b\d{12}\b');
        final Match? match = reg.firstMatch(arg);
        if (match != null) {
          deepLinkCode = match.group(0);
          break;
        }
      }
    }
  }


  const bool compiledStubUi = bool.fromEnvironment('VOICE_HARNESS_UI');
  if (compiledStubUi || Platform.environment['VOICE_HARNESS_UI'] == '1') {


    const String compiledUser = String.fromEnvironment('VOICE_HARNESS_USER');
    final String stubId = compiledUser.isNotEmpty
        ? compiledUser
        : (Platform.environment['VOICE_HARNESS_USER'] ?? 'u-stub');
    AuthController.instance.setUserForTesting(UserModel(
      userId: stubId,
      username: 'StubUser',
      avatar: '',
      // Debug-only UI check hook: VOICE_HARNESS_ROLE=server_admin|owner.
      role: Platform.environment['VOICE_HARNESS_ROLE'] ?? 'user',
      isTestUser: true,
    ));
    ApiClient.instance.setAuthToken(stubId);
    ApiClient.instance.onSessionExpired = () {
      ApiClient.instance.setAuthToken(stubId);
    };
    const String compiledUrl = String.fromEnvironment('VOICE_HARNESS_URL');
    final String stubUrl = compiledUrl.isNotEmpty
        ? compiledUrl
        : (Platform.environment['VOICE_HARNESS_URL'] ?? '');
    if (stubUrl.isNotEmpty) ApiClient.instance.setBaseUrl(stubUrl);
    debugPrint('[VOICE_HARNESS] stub login as $stubId at ${ApiClient.instance.baseUrl}');
  } else if (deepLinkCode != null) {
    await AuthController.instance.redeemDeviceCode(deepLinkCode);
  } else {
    await AuthController.instance.initSession();
    // Debug-only: sign in through the backend's dev login (DEV_MODE servers only),
    // e.g. flutter run --dart-define=DEV_LOGIN_ROLE=owner
    const String devLoginRole = String.fromEnvironment('DEV_LOGIN_ROLE');
    if (kDebugMode && devLoginRole.isNotEmpty) {
      await AuthController.instance.devLogin(devLoginRole);
    }
  }



  AuthController.instance.initDeepLinkListener();

  // Notifications: load the settings gate cache, set up OS display
  // (Android local notifications / Windows toasts), and keep the live
  // SSE hub connected for the whole session when logged in.
  await NotificationSettingsCache.instance.loadFromLocalStorage();
  await NotificationDisplayService.instance.init();
  if (AuthController.instance.user != null) {
    unawaited(NotificationHub.instance.start());
  }

  UserResolverService.prewarm();

  // WWM build DPS: initialize once auth is ready, and reset on logout/login.
  listenForAccountChanges();
  unawaited(WwmController.instance.init());

  runApp(const MoonStomperApp());


  if (kDebugMode) {
    unawaited(VoiceHarness.maybeRun());
  }
}





void installSessionHooks() {
  ApiClient.instance.onSessionExpired =
      AuthController.instance.handleSessionExpired;
}

String? _lastAccountId;

/// Drops everything that belongs to one person when they sign out or when
/// this device is linked to somebody else.
void listenForAccountChanges() {
  _lastAccountId = AuthController.instance.user?.userId;
  AuthController.instance.addListener(_onAccountChanged);
}

void _onAccountChanged() {
  final String? before = _lastAccountId;
  final String? now = AuthController.instance.user?.userId;
  if (now == before) return;
  _lastAccountId = now;
  if (before != null) {
    GuildController.instance.reset();
    MessagesController.instance.reset();
  }
  unawaited(_switchAccountServices(before: before, now: now));
}

Future<void> _switchAccountServices({String? before, String? now}) async {
  if (before != null) await WwmController.instance.reset();
  if (now == null) return;
  if (before != null) {
    // The alert stream is still signed in as the previous person.
    await NotificationHub.instance.stop();
    unawaited(NotificationHub.instance.start());
  }
  unawaited(WwmController.instance.init());
}

Future<void> _registerWindowsProtocol() async {
  try {
    final String exePath = Platform.resolvedExecutable;
    await Process.run('reg', <String>[
      'add', 'HKCU\\Software\\Classes\\moonstomper', '/ve', '/t', 'REG_SZ', '/d', 'URL:MoonStomper Protocol', '/f'
    ]);
    await Process.run('reg', <String>[
      'add', 'HKCU\\Software\\Classes\\moonstomper', '/v', 'URL Protocol', '/t', 'REG_SZ', '/d', '', '/f'
    ]);
    await Process.run('reg', <String>[
      'add', 'HKCU\\Software\\Classes\\moonstomper\\shell\\open\\command', '/ve', '/t', 'REG_SZ', '/d', '"$exePath" "%1"', '/f'
    ]);
  } catch (_) {}
}

class MoonStomperApp extends StatefulWidget {
  const MoonStomperApp({super.key});

  @override
  State<MoonStomperApp> createState() => _MoonStomperAppState();
}

class _MoonStomperAppState extends State<MoonStomperApp> {
  late final GoRouter _router;

  void _routeFromNotificationPayload(Map<String, dynamic> payload) =>
      _router.go(routeForNotificationPayload(payload));

  @override
  void initState() {
    super.initState();
    _router = AppRouter.createRouter();
    NotificationDisplayService.instance.activeConversationIdProvider =
        () => MessagesController.instance.activeId;
    NotificationDisplayService.instance.setTapHandler(_routeFromNotificationPayload);
    final Map<String, dynamic>? pendingLocal = NotificationDisplayService.instance.consumePendingTap();
    if (pendingLocal != null) {
      WidgetsBinding.instance.addPostFrameCallback((_) => _routeFromNotificationPayload(pendingLocal));
    }
    PushNotificationService.instance.initialize(onNotificationTap: _routeFromNotificationPayload);
    final Map<String, dynamic>? pendingPush = PushNotificationService.instance.consumePendingTap();
    if (pendingPush != null) {
      WidgetsBinding.instance.addPostFrameCallback((_) => _routeFromNotificationPayload(pendingPush));
    }
  }

  @override
  Widget build(BuildContext context) {
    final ThemeController themeCtrl = ThemeController.instance;

    return AnimatedBuilder(
      animation: themeCtrl,
      builder: (context, _) {
        return MaterialApp.router(
          title: 'MoonStomper',
          debugShowCheckedModeBanner: false,
          theme: AppTheme.lightTheme,
          darkTheme: AppTheme.darkTheme,
          themeMode: themeCtrl.themeMode,
          routerConfig: _router,
          builder: (BuildContext context, Widget? child) =>
              ThemeTokens(child: child ?? const SizedBox.shrink()),
        );
      },
    );
  }
}
