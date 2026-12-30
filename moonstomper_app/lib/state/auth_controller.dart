import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:url_launcher/url_launcher.dart';
import '../core/api/api_client.dart';
import '../core/api/api_endpoints.dart';
import '../core/cache/cache_database.dart';
import '../core/notifications/notification_hub.dart';
import '../core/notifications/notification_settings_cache.dart';
import '../core/notifications/push_notification_service.dart';
import '../core/services/voice_call_service.dart';
import '../core/storage/local_storage.dart';
import '../models/user_model.dart';

class AccountAuthResult {
  final bool ok;
  final String? error;
  final String? code;
  final String? inviteUrl;
  final String? instructions;
  final String? discordUserId;
  final String? discordLabel;
  final int resendAfterSeconds;

  const AccountAuthResult({
    required this.ok,
    this.error,
    this.code,
    this.inviteUrl,
    this.instructions,
    this.discordUserId,
    this.discordLabel,
    this.resendAfterSeconds = 60,
  });
}

class AuthController extends ChangeNotifier {
  static AuthController? _instance;
  static AuthController get instance => _instance ??= AuthController._();


  static const MethodChannel _deepLinkChannel =
      MethodChannel('com.moonstomper.chat/deeplink');
  String? _lastHandledDeepLinkCode;

  AuthController._();

  UserModel? _user;
  bool _isLoading = false;
  String? _errorMessage;

  UserModel? get user => _user;
  bool get isAuthenticated => _user != null;
  bool get isLoading => _isLoading;
  String? get errorMessage => _errorMessage;

  String get currentBaseUrl => ApiClient.instance.baseUrl;
  String get browserLoginUrl => '$currentBaseUrl${ApiEndpoints.authAppLogin}';



  void _setUser(UserModel? user) {
    final UserModel? previous = _user;
    _user = user;
    ApiClient.instance.setUserScope(user?.userId);
    if (user != null) {
      unawaited(LocalStorage.instance
          .setString(_savedUserKey, jsonEncode(user.toJson())));
    }
    if (previous != null &&
        user != null &&
        user.userId != previous.userId) {
      _clearPerUserState();
    }
  }

  /// Who was signed in last (no token), so the app opens with its saved content
  /// when it starts without a connection. Removed on sign-out.
  static const String _savedUserKey = 'last_user';

  UserModel? _savedUser() {
    try {
      final dynamic saved = jsonDecode(
          LocalStorage.instance.getString(_savedUserKey) ?? 'null');
      if (saved is! Map<String, dynamic>) return null;
      final UserModel user = UserModel.fromJson(saved);
      return user.userId.isEmpty ? null : user;
    } catch (_) {
      return null;
    }
  }

  void _clearPerUserState() {
    _leaveVoice();
    unawaited(NotificationSettingsCache.instance.clear());
    ApiClient.instance.clearCache();
    unawaited(CacheDatabase.instance.clearAllCache());
  }



  void initDeepLinkListener() {
    if (!Platform.isAndroid) return;
    _deepLinkChannel.setMethodCallHandler((call) async {
      if (call.method == 'onDeepLink' && call.arguments is String) {
        await handleDeepLink(call.arguments as String);
      }
    });
  }

  Future<void> handleDeepLink(String link) async {
    final Uri uri = Uri.tryParse(link) ?? Uri();



    if (uri.scheme != 'moonstomper' || uri.host != 'auth') return;
    final String? code = uri.queryParameters['code'];
    if (code == null || code.isEmpty || code == _lastHandledDeepLinkCode) {
      return;
    }
    _lastHandledDeepLinkCode = code;
    await redeemDeviceCode(code);
  }

  void switchServer(String newUrl) {
    ApiClient.instance.setBaseUrl(newUrl);
    _errorMessage = null;
    notifyListeners();
  }

  Future<void> initSession() async {
    ApiClient.instance.onSessionExpired = handleSessionExpired;
    _isLoading = true;
    notifyListeners();

    try {
      final String? token = LocalStorage.instance.getSecureToken('auth_token');
      if (token != null && token.isNotEmpty) {
        ApiClient.instance.setAuthToken(token);
        await refreshUser();
        // Only a "no" from the server ends the session, and that removes the
        // token. Without an answer the last account stays signed in.
        if (_user == null &&
            LocalStorage.instance.getSecureToken('auth_token') != null) {
          final UserModel? saved = _savedUser();
          if (saved != null) {
            _setUser(saved);
            unawaited(NotificationHub.instance.start());
          }
        }
      }
    } catch (_) {

      _setUser(null);
    } finally {
      _isLoading = false;
      notifyListeners();
    }
  }

  Future<bool> refreshUser() async {
    try {
      final dynamic res = await ApiClient.instance.get(ApiEndpoints.authUser, useCache: false);
      if (res != null && res is Map<String, dynamic> && res['loggedIn'] == true && res['user'] != null) {
        _setUser(UserModel.fromJson(res['user'] as Map<String, dynamic>));
        _errorMessage = null;
        PushNotificationService.instance.registerTokenWithBackend();
        unawaited(NotificationHub.instance.start());
        notifyListeners();
        return true;
      }
      if (res is Map<String, dynamic> && res['loggedIn'] == false) {
        handleSessionExpired('Your session has expired. Please sign in again.');
        return false;
      }
      return _user != null;
    } catch (e) {
      if (e is ApiException && (e.statusCode == 401 || e.statusCode == 403)) {
        handleSessionExpired('Your session has expired. Please sign in again.');
        return false;
      }
      // Timeouts, network errors and server errors do not prove the session ended.
      return _user != null;
    }
  }



  Future<bool> loginWithDiscord() async {
    _isLoading = true;
    _errorMessage = null;
    notifyListeners();

    HttpServer? loopbackServer;
    StreamSubscription<HttpRequest>? sub;
    Timer? clipPoller;

    try {
      int? port;
      try {
        loopbackServer = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
        port = loopbackServer.port;
      } catch (_) {

      }

      final String baseUrl = ApiClient.instance.baseUrl;
      final String loginUrl = port != null
          ? '$baseUrl${ApiEndpoints.authAppLogin}?port=$port'
          : '$baseUrl${ApiEndpoints.authAppLogin}';

      await openUrlInBrowser(loginUrl);

      final Completer<String?> codeCompleter = Completer<String?>();

      if (loopbackServer != null) {
        sub = loopbackServer.listen((HttpRequest request) async {
          final Uri uri = request.uri;
          final String? code = uri.queryParameters['code'];

          request.response.headers.add('Access-Control-Allow-Origin', '*');
          request.response.headers.add('Access-Control-Allow-Methods', 'GET, OPTIONS');
          request.response.headers.add('Access-Control-Allow-Headers', '*');

          if (request.method == 'OPTIONS') {
            request.response.statusCode = HttpStatus.ok;
            await request.response.close();
            return;
          }

          request.response.headers.contentType = ContentType.html;
          request.response.write('''<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><title>MoonStomper Login</title>
<style>
  body { font-family: 'Segoe UI', system-ui, sans-serif; background: #0d1117; color: #e6edf3; display: flex; align-items: center; justify-content: center; height: 100vh; margin: 0; }
  .box { text-align: center; padding: 2.5rem; background: #161b22; border: 1px solid #30363d; border-radius: 16px; max-width: 440px; box-shadow: 0 8px 24px rgba(0,0,0,0.5); }
  h2 { color: #58a6ff; margin-bottom: 0.5rem; }
  p { color: #8b949e; line-height: 1.5; }
</style>
</head>
<body>
  <div class="box">
        <h2>Signed in</h2>
    <p>Returning to the app...</p>
  </div>
  <script>setTimeout(function(){ try { window.close(); } catch(e){} }, 1500);</script>
</body>
</html>''');
          await request.response.close();

          if (code != null && code.isNotEmpty && !codeCompleter.isCompleted) {
            codeCompleter.complete(code);
          }
        });
      }


      int pollCount = 0;
      clipPoller = Timer.periodic(const Duration(milliseconds: 1000), (Timer t) async {
        pollCount++;
        if (codeCompleter.isCompleted || pollCount > 60) {
          t.cancel();
          return;
        }
        try {
          final ClipboardData? data = await Clipboard.getData('text/plain');
          final String? text = data?.text?.trim();
          if (text != null && text.isNotEmpty) {
            final RegExp regex = RegExp(r'\b\d{12}\b');
            final Match? match = regex.firstMatch(text);
            if (match != null && !codeCompleter.isCompleted) {
              codeCompleter.complete(match.group(0)!);
              t.cancel();
            }
          }
        } catch (_) {}
      });


      final String? receivedCode = await codeCompleter.future.timeout(
        const Duration(seconds: 120),
        onTimeout: () => null,
      );

      if (receivedCode != null) {
        return await redeemDeviceCode(receivedCode);
      }
      _errorMessage =
          'Sign-in timed out or the code expired. Tap Login with Discord to try again.';
      return false;
    } catch (e) {
      debugPrint(e.toString());
      _errorMessage = 'Discord authorization failed. Try again.';
      return false;
    } finally {
      clipPoller?.cancel();
      if (sub != null) {
        await sub.cancel();
      }
      if (loopbackServer != null) {
        final serverToClose = loopbackServer;
        Future.delayed(const Duration(seconds: 15), () {
          try {
            serverToClose.close(force: true);
          } catch (_) {}
        });
      }
      _isLoading = false;
      notifyListeners();
    }
  }


  Future<bool> demoLogin() async {
    _isLoading = true;
    _errorMessage = null;
    notifyListeners();

    try {
      final dynamic res = await ApiClient.instance.post(
        ApiEndpoints.authTestLogin,
        body: <String, dynamic>{},
      );

      String? token;
      if (res is Map<String, dynamic>) {
        token = res['token']?.toString() ?? res['_extracted_token']?.toString();
      }

      if (token != null && token.isNotEmpty) {
        await LocalStorage.instance.saveSecureToken('auth_token', token);
        ApiClient.instance.setAuthToken(token);
        if (res is Map<String, dynamic> && res['user'] != null && res['user'] is Map<String, dynamic>) {
          _setUser(UserModel.fromJson(res['user'] as Map<String, dynamic>));
          _errorMessage = null;
          notifyListeners();
        }
        await refreshUser();
        return _user != null;
      } else if (res is Map<String, dynamic> && res['user'] != null) {
        _setUser(UserModel.fromJson(res['user'] as Map<String, dynamic>));
        notifyListeners();
        return true;
      }
      _errorMessage = 'Demo sign-in failed. Try again.';
      return false;
    } catch (e) {
      debugPrint(e.toString());
      _errorMessage = 'Demo sign-in failed. Try again.';
      return false;
    } finally {
      _isLoading = false;
      notifyListeners();
    }
  }


  Future<bool> redeemDeviceCode(String rawCode) async {
    final RegExp regex = RegExp(r'\b\d{12}\b');
    final Match? match = regex.firstMatch(rawCode);
    final String code = match != null ? match.group(0)! : rawCode.trim();

    if (code.isEmpty) {
      _errorMessage = 'Please enter a valid 12-digit code';
      notifyListeners();
      return false;
    }

    _isLoading = true;
    _errorMessage = null;
    notifyListeners();

    try {
      final dynamic res = await ApiClient.instance.get(
        '${ApiEndpoints.authDevice}?code=$code&format=json',
        useCache: false,
        followRedirects: false,
      );

      String? token;
      if (res is Map<String, dynamic>) {
        token = res['token']?.toString() ?? res['_extracted_token']?.toString();
        final String? location = res['location']?.toString();
        if (location != null && location.contains('login=expired')) {
          _errorMessage = 'Sign-in code expired. Please click Login with Discord to sign in.';
          return false;
        }
      }

      if (token != null && token.isNotEmpty) {
        await LocalStorage.instance.saveSecureToken('auth_token', token);
        ApiClient.instance.setAuthToken(token);
        if (res is Map<String, dynamic> && res['user'] != null && res['user'] is Map<String, dynamic>) {
          _setUser(UserModel.fromJson(res['user'] as Map<String, dynamic>));
          _errorMessage = null;
          notifyListeners();
        }
        return await refreshUser();
      }
      _errorMessage = 'Invalid or expired pairing code. Please try again.';
      return false;
    } on ApiException catch (e) {
        debugPrint(e.toString());
      if (e.statusCode == 401) {
        _errorMessage = 'The pairing code is invalid or has expired (codes expire after 60 seconds). Please click Login with Discord to generate a fresh code.';
      } else {
        _errorMessage = 'Sign-in failed. Try again.';
      }
      return false;
    } catch (e) {
      debugPrint(e.toString());
      _errorMessage = 'Sign-in failed. Try again.';
      return false;
    } finally {
      _isLoading = false;
      notifyListeners();
    }
  }


  Future<bool> checkClipboardForCode() async {
    try {
      final ClipboardData? data = await Clipboard.getData('text/plain');
      final String? text = data?.text?.trim();
      if (text != null && text.isNotEmpty) {
        final RegExp regex = RegExp(r'\b\d{12}\b');
        final Match? match = regex.firstMatch(text);
        if (match != null) {
          final String code = match.group(0)!;
          return await redeemDeviceCode(code);
        }
      }
    } catch (_) {}
    return false;
  }


  Future<bool> devLogin(String role) async {
    _isLoading = true;
    _errorMessage = null;
    notifyListeners();

    try {
      final dynamic res = await ApiClient.instance.post(
        ApiEndpoints.devLogin,
        body: <String, String>{'role': role},
      );

      String? token;
      if (res is Map<String, dynamic>) {
        token = res['token']?.toString() ?? res['_extracted_token']?.toString();
      }

      if (token != null && token.isNotEmpty) {
        await LocalStorage.instance.saveSecureToken('auth_token', token);
        ApiClient.instance.setAuthToken(token);
        if (res is Map<String, dynamic> && res['user'] != null && res['user'] is Map<String, dynamic>) {
          _setUser(UserModel.fromJson(res['user'] as Map<String, dynamic>));
          _errorMessage = null;
          notifyListeners();
        }
        final bool success = await refreshUser();
        return success;
      } else if (res is Map<String, dynamic> && res['user'] != null) {
        _setUser(UserModel.fromJson(res['user'] as Map<String, dynamic>));
        notifyListeners();
        return true;
      }
      _errorMessage = 'Dev sign-in failed. Try again.';
      return false;
    } catch (e) {
      debugPrint(e.toString());
      _errorMessage = 'Dev sign-in failed. Try again.';
      return false;
    } finally {
      _isLoading = false;
      notifyListeners();
    }
  }

  Future<bool> _applySessionResponse(dynamic res) async {
    if (res is! Map<String, dynamic>) return false;
    final String? token =
        res['token']?.toString() ?? res['_extracted_token']?.toString();
    if (token != null && token.isNotEmpty) {
      await LocalStorage.instance.saveSecureToken('auth_token', token);
      ApiClient.instance.setAuthToken(token);
    }
    if (res['user'] is Map<String, dynamic>) {
      _setUser(UserModel.fromJson(res['user'] as Map<String, dynamic>));
      _errorMessage = null;
      PushNotificationService.instance.registerTokenWithBackend();
      unawaited(NotificationHub.instance.start());
      notifyListeners();
      return true;
    }
    return await refreshUser();
  }

  AccountAuthResult _mapAccountException(Object error) {
    if (error is ApiException) {
      final Map<String, dynamic> data = error.data is Map<String, dynamic>
          ? error.data as Map<String, dynamic>
          : const <String, dynamic>{};
      return AccountAuthResult(
        ok: false,
        error: error.message,
        code: data['code']?.toString(),
        inviteUrl: data['inviteUrl']?.toString(),
        instructions: data['instructions']?.toString(),
        resendAfterSeconds:
            int.tryParse(data['retryAfterSeconds']?.toString() ?? '') ?? 0,
      );
    }
    debugPrint(error.toString());
    return AccountAuthResult(ok: false, error: 'Something went wrong. Try again.');
  }

  Future<AccountAuthResult> requestSignupOtp({
    required String discordId,
    required String username,
    String? displayName,
    required String password,
  }) async {
    _isLoading = true;
    _errorMessage = null;
    notifyListeners();
    try {
      final dynamic res = await ApiClient.instance.post(
        ApiEndpoints.accountSignupRequest,
        body: <String, dynamic>{
          'discordId': discordId.trim(),
          'username': username.trim(),
          if (displayName != null && displayName.trim().isNotEmpty)
            'displayName': displayName.trim(),
          'password': password,
        },
      );
      final Map<String, dynamic> data = res is Map<String, dynamic>
          ? res
          : const <String, dynamic>{};
      final Map<String, dynamic>? du =
          data['discordUser'] as Map<String, dynamic>?;
      final String? duId = du?['discordUserId']?.toString();
      final String? name =
          du?['globalName']?.toString() ?? du?['username']?.toString();
      return AccountAuthResult(
        ok: true,
        discordUserId: duId,
        discordLabel: name != null && du?['username'] != null
            ? '$name (@${du!['username']})'
            : (name ?? duId),
        resendAfterSeconds:
            int.tryParse(data['resendAfterSeconds']?.toString() ?? '') ?? 60,
      );
    } catch (e) {
      final AccountAuthResult res = _mapAccountException(e);
      if (res.code != 'DM_CLOSED' &&
          (res.inviteUrl == null || res.inviteUrl!.isEmpty)) {
        _errorMessage = res.error;
      }
      return res;
    } finally {
      _isLoading = false;
      notifyListeners();
    }
  }

  Future<AccountAuthResult> verifySignupOtp({
    required String discordUserId,
    required String otp,
  }) async {
    _isLoading = true;
    _errorMessage = null;
    notifyListeners();
    try {
      final dynamic res = await ApiClient.instance.post(
        ApiEndpoints.accountSignupVerify,
        body: <String, dynamic>{
          'discordUserId': discordUserId.trim(),
          'otp': otp.trim(),
        },
      );
      final bool signedIn = await _applySessionResponse(res);
      if (!signedIn) {
        return const AccountAuthResult(
          ok: false,
          error: 'Could not establish session after verification.',
        );
      }
      return const AccountAuthResult(ok: true);
    } catch (e) {
      final AccountAuthResult res = _mapAccountException(e);
      _errorMessage = res.error;
      return res;
    } finally {
      _isLoading = false;
      notifyListeners();
    }
  }

  Future<AccountAuthResult> loginWithPassword({
    required String identifier,
    required String password,
  }) async {
    _isLoading = true;
    _errorMessage = null;
    notifyListeners();
    try {
      final dynamic res = await ApiClient.instance.post(
        ApiEndpoints.accountLogin,
        body: <String, dynamic>{
          'identifier': identifier.trim(),
          'password': password,
        },
      );
      final bool signedIn = await _applySessionResponse(res);
      if (!signedIn) {
        return const AccountAuthResult(
          ok: false,
          error: 'Login succeeded but session could not be verified.',
        );
      }
      return const AccountAuthResult(ok: true);
    } catch (e) {
      final AccountAuthResult res = _mapAccountException(e);
      _errorMessage = res.error;
      return res;
    } finally {
      _isLoading = false;
      notifyListeners();
    }
  }

  Future<AccountAuthResult> requestPasswordReset({
    required String discordId,
  }) async {
    _isLoading = true;
    _errorMessage = null;
    notifyListeners();
    try {
      final dynamic res = await ApiClient.instance.post(
        ApiEndpoints.accountResetRequest,
        body: <String, dynamic>{'discordId': discordId.trim()},
      );
      final Map<String, dynamic> data = res is Map<String, dynamic>
          ? res
          : const <String, dynamic>{};
      final Map<String, dynamic>? du =
          data['discordUser'] as Map<String, dynamic>?;
      final String? duId = du?['discordUserId']?.toString();
      final String? name =
          du?['globalName']?.toString() ?? du?['username']?.toString();
      return AccountAuthResult(
        ok: true,
        discordUserId: duId,
        discordLabel: name ?? duId,
        resendAfterSeconds:
            int.tryParse(data['resendAfterSeconds']?.toString() ?? '') ?? 60,
      );
    } catch (e) {
      final AccountAuthResult res = _mapAccountException(e);
      if (res.code != 'DM_CLOSED' &&
          (res.inviteUrl == null || res.inviteUrl!.isEmpty)) {
        _errorMessage = res.error;
      }
      return res;
    } finally {
      _isLoading = false;
      notifyListeners();
    }
  }

  Future<AccountAuthResult> verifyPasswordReset({
    required String discordUserId,
    required String otp,
    required String password,
  }) async {
    _isLoading = true;
    _errorMessage = null;
    notifyListeners();
    try {
      final dynamic res = await ApiClient.instance.post(
        ApiEndpoints.accountResetVerify,
        body: <String, dynamic>{
          'discordUserId': discordUserId.trim(),
          'otp': otp.trim(),
          'password': password,
        },
      );
      final bool signedIn = await _applySessionResponse(res);
      if (!signedIn) {
        return const AccountAuthResult(
          ok: false,
          error: 'Password reset succeeded but session failed.',
        );
      }
      return const AccountAuthResult(ok: true);
    } catch (e) {
      final AccountAuthResult res = _mapAccountException(e);
      _errorMessage = res.error;
      return res;
    } finally {
      _isLoading = false;
      notifyListeners();
    }
  }

  void handleSessionExpired([String? message]) {
    unawaited(NotificationHub.instance.stop());
    _clearPerUserState();
    _setUser(null);
    ApiClient.instance.setAuthToken(null);
    unawaited(_purgeSessionStorage());
    _errorMessage = message ?? 'Your session has expired. Please sign in again.';
    notifyListeners();
  }





  Future<Map<String, dynamic>?> fetchAccountMe() async {
    try {
      final dynamic res =
          await ApiClient.instance.get(ApiEndpoints.accountMe, useCache: false);
      if (res is Map<String, dynamic> && res['user'] is Map<String, dynamic>) {
        return res['user'] as Map<String, dynamic>;
      }
      return null;
    } catch (_) {
      return null;
    }
  }

  Future<AccountAuthResult> requestPasswordOtp({
    required String password,
    String? username,
  }) async {
    try {
      final dynamic res = await ApiClient.instance.post(
        ApiEndpoints.accountPasswordRequest,
        body: <String, dynamic>{
          'password': password,
          if (username != null && username.trim().isNotEmpty)
            'username': username.trim(),
        },
      );
      final Map<String, dynamic> data = res is Map<String, dynamic>
          ? res
          : const <String, dynamic>{};
      if (data['ok'] == true) {
        final Map<String, dynamic>? dUser =
            data['discordUser'] as Map<String, dynamic>?;
        final String? uname = dUser?['username']?.toString();
        final String? gName = dUser?['globalName']?.toString();
        return AccountAuthResult(
          ok: true,
          discordUserId: dUser?['discordUserId']?.toString(),
          discordLabel: gName != null && uname != null
              ? '$gName (@$uname)'
              : (uname != null ? '@$uname' : null),
          resendAfterSeconds:
              int.tryParse(data['resendAfterSeconds']?.toString() ?? '') ?? 60,
        );
      }
      return AccountAuthResult(
        ok: false,
        error: data['error']?.toString() ?? 'Failed to send verification code',
      );
    } catch (e) {
      return _mapAccountException(e);
    }
  }

  Future<AccountAuthResult> verifyPasswordOtp({
    required String otp,
  }) async {
    try {
      final dynamic res = await ApiClient.instance.post(
        ApiEndpoints.accountPasswordVerify,
        body: <String, dynamic>{
          'otp': otp.trim(),
        },
      );
      if (res is Map<String, dynamic> && res['ok'] == true) {
        await _applySessionResponse(res);
        return const AccountAuthResult(ok: true);
      }
      return AccountAuthResult(
        ok: false,
        error: (res is Map ? res['error']?.toString() : null) ??
            'Failed to verify OTP',
      );
    } catch (e) {
      return _mapAccountException(e);
    }
  }

  Future<void> logout() async {
    _leaveVoice();
    await NotificationHub.instance.stop();
    await NotificationSettingsCache.instance.clear();
    try {
      await PushNotificationService.instance.unregisterTokenWithBackend();
    } catch (_) {}

    try {
      await ApiClient.instance.post(ApiEndpoints.accountLogout);
    } catch (_) {}

    try {
      await ApiClient.instance.get(ApiEndpoints.authLogout, useCache: false);
    } catch (_) {}

    await _purgeSessionStorage();
    ApiClient.instance.setAuthToken(null);
    _setUser(null);
    notifyListeners();
  }



  void _leaveVoice() {
    try {
      if (VoiceCallService.instance.isConnected) {
        unawaited(VoiceCallService.instance.leave());
      }
    } catch (_) {

    }
  }

  Future<void> _purgeSessionStorage() async {
    await LocalStorage.instance.remove('sec_auth_token');
    await LocalStorage.instance.remove(_savedUserKey);
    await LocalStorage.instance.remove('active_guild_id');
    await LocalStorage.instance.remove('fcm_device_id');
    await CacheDatabase.instance.clearAllCache();
  }

  void setUserForTesting(UserModel? user) {
    _setUser(user);
    notifyListeners();
  }

  void setErrorForTesting(String? message) {
    _errorMessage = message;
    notifyListeners();
  }

  void setLoadingForTesting(bool loading) {
    _isLoading = loading;
    notifyListeners();
  }


  static Future<void> openUrlInBrowser(String url) async {
    try {
      if (Platform.isWindows) {
        final ProcessResult res = await Process.run('explorer.exe', <String>[url]);
        if (res.exitCode != 0) {
          await Process.run('cmd', <String>['/c', 'start', '', url]);
        }
      } else if (Platform.isMacOS) {
        await Process.run('open', <String>[url]);
      } else if (Platform.isLinux) {
        await Process.run('xdg-open', <String>[url]);
      } else {
        await launchUrl(Uri.parse(url), mode: LaunchMode.externalApplication);
      }
    } catch (_) {
      try {
        if (Platform.isWindows) {
          await Process.run('cmd', <String>['/c', 'start', '', url]);
        }
      } catch (_) {}
    }
  }
}
