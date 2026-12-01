import 'dart:io' show Platform;
import 'package:flutter/foundation.dart' show debugPrint, kIsWeb;
import 'package:flutter/services.dart';
import '../api/api_client.dart';
import '../api/api_endpoints.dart';
import '../storage/local_storage.dart';


class PushNotificationService {
  static final PushNotificationService instance = PushNotificationService._internal();
  PushNotificationService._internal();

  static const MethodChannel _channel = MethodChannel('com.moonstomper.chat/fcm');
  bool _isInitialized = false;
  String? _fcmToken;
  String? _deviceId;

  String? get fcmToken => _fcmToken;
  bool get isSupported => !kIsWeb && Platform.isAndroid;


  Future<void> initialize({void Function(Map<String, dynamic> payload)? onNotificationTap}) async {
    if (!isSupported) {
      debugPrint('[PushNotificationService] Push notifications skipped (unsupported platform).');
      return;
    }
    if (_isInitialized) return;

    try {
      _channel.setMethodCallHandler((MethodCall call) async {
        if (call.method == 'onTokenReceived') {
          final String? token = call.arguments?.toString();
          if (token != null && token.isNotEmpty) {
            _fcmToken = token;
            await registerTokenWithBackend();
          }
        } else if (call.method == 'onNotificationTap') {
          if (call.arguments is Map && onNotificationTap != null) {
            onNotificationTap(Map<String, dynamic>.from(call.arguments as Map));
          }
        }
      });


      final dynamic token = await _channel.invokeMethod('getFcmToken');
      if (token != null && token.toString().isNotEmpty) {
        _fcmToken = token.toString();
        debugPrint('[PushNotificationService] Native FCM token obtained.');
      }

      _isInitialized = true;
    } catch (e) {
      debugPrint('[PushNotificationService] Initialization error: $e');
    }
  }


  String _getOrGenerateDeviceId() {
    if (_deviceId != null) return _deviceId!;
    final String? stored = LocalStorage.instance.getString('fcm_device_id');
    if (stored != null && stored.isNotEmpty) {
      _deviceId = stored;
      return stored;
    }
    final String newId = 'device_${DateTime.now().millisecondsSinceEpoch}';
    LocalStorage.instance.setString('fcm_device_id', newId);
    _deviceId = newId;
    return newId;
  }


  Future<bool> registerTokenWithBackend() async {
    if (!isSupported) return false;
    if (_fcmToken == null || _fcmToken!.isEmpty) {
      try {
        final dynamic token = await _channel.invokeMethod('getFcmToken');
        if (token != null && token.toString().isNotEmpty) {
          _fcmToken = token.toString();
        }
      } catch (_) {}
    }
    if (_fcmToken == null || _fcmToken!.isEmpty) return false;

    final String deviceId = _getOrGenerateDeviceId();

    try {
      final dynamic res = await ApiClient.instance.post(
        ApiEndpoints.pushToken,
        body: <String, dynamic>{
          'token': _fcmToken,
          'platform': 'android',
          'deviceId': deviceId,
        },
      );
      debugPrint('[PushNotificationService] Registered FCM token with backend.');
      return res != null && res['success'] == true;
    } catch (e) {
      debugPrint('[PushNotificationService] Failed to register token with backend: $e');
      return false;
    }
  }


  Future<void> unregisterTokenWithBackend() async {
    if (!isSupported || _fcmToken == null) return;
    try {
      final String deviceId = _getOrGenerateDeviceId();
      await ApiClient.instance.delete(
        ApiEndpoints.pushToken,
        body: <String, dynamic>{
          'token': _fcmToken,
          'deviceId': deviceId,
        },
      );
      debugPrint('[PushNotificationService] Unregistered FCM token from backend.');
    } catch (e) {
      debugPrint('[PushNotificationService] Failed to unregister token: $e');
    }
  }
}
