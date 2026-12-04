import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter/foundation.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';





abstract class SecureTokenBackend {
  Future<Map<String, String>> readAll();
  Future<void> write(String key, String value);
  Future<void> delete(String key);
}


class FlutterSecureTokenBackend implements SecureTokenBackend {
  const FlutterSecureTokenBackend();

  static const FlutterSecureStorage _storage = FlutterSecureStorage(aOptions: AndroidOptions());

  @override
  Future<Map<String, String>> readAll() => _storage.readAll();

  @override
  Future<void> write(String key, String value) => _storage.write(key: key, value: value);

  @override
  Future<void> delete(String key) => _storage.delete(key: key);
}







class LocalStorage {
  static LocalStorage? _instance;
  static LocalStorage get instance => _instance ??= LocalStorage._();

  LocalStorage._();

  static const String _legacySecretPrefix = 'sec_';

  final Map<String, dynamic> _data = <String, dynamic>{};
  final Map<String, String> _secureTokens = <String, String>{};
  SecureTokenBackend _secureBackend = const FlutterSecureTokenBackend();
  bool _secureTokensLoaded = false;
  File? _file;
  bool _initialized = false;

  Future<void> init() async {
    if (_initialized) return;

    try {
      final Directory dir = _resolveStorageDirectory();
      if (!dir.existsSync()) {
        dir.createSync(recursive: true);
      }
      _file = File('${dir.path}${Platform.pathSeparator}moonstomper_storage.json');

      if (_file!.existsSync()) {
        final String content = await _file!.readAsString();
        if (content.isNotEmpty) {
          final dynamic parsed = jsonDecode(content);
          if (parsed is Map<String, dynamic>) {
            _data.addAll(parsed);
          }
        }
      }
    } catch (e) {

    } finally {
      _initialized = true;
    }

    await _loadSecureTokens();
  }


  @visibleForTesting
  void useSecureTokenBackendForTesting(SecureTokenBackend backend) {
    _secureBackend = backend;
    _secureTokens.clear();
    _secureTokensLoaded = false;
  }

  Future<void> _loadSecureTokens() async {
    if (!_secureTokensLoaded) {
      try {
        final Map<String, String> stored = await _secureBackend.readAll();
        _secureTokens.addAll(stored);
        _secureTokensLoaded = true;
      } catch (_) {



      }
    }
    await migrateLegacySecureTokens();
  }




  Future<void> migrateLegacySecureTokens() async {
    final List<String> legacyKeys = _data.keys.where((String k) => k.startsWith(_legacySecretPrefix)).toList();
    if (legacyKeys.isEmpty) return;

    for (final String legacyKey in legacyKeys) {
      final dynamic raw = _data[legacyKey];
      if (raw is! String) continue;
      final String key = legacyKey.substring(_legacySecretPrefix.length);
      try {
        final String token = utf8.decode(base64Decode(raw));
        await _secureBackend.write(key, token);
        _secureTokens[key] = token;
        _data.remove(legacyKey);
      } catch (_) {


      }
    }
    await _persist();
  }

  Directory _resolveStorageDirectory() {
    if (Platform.isWindows) {
      final Directory? portableDir = _resolvePortableDataDir();
      if (portableDir != null) return portableDir;
      final String? appData = Platform.environment['APPDATA'] ?? Platform.environment['LOCALAPPDATA'];
      if (appData != null && appData.isNotEmpty) {
        return Directory('$appData${Platform.pathSeparator}MoonStomperApp');
      }
    } else if (Platform.isAndroid || Platform.isLinux) {
      final String? home = Platform.environment['HOME'];
      if (home != null && home.isNotEmpty) {
        return Directory('$home${Platform.pathSeparator}.moonstomper_app');
      }
    }
    return Directory.systemTemp.createTempSync('moonstomper_');
  }

  /// For Velopack portable distributions, keep settings outside `current/` so
  /// atomic package replacements never overwrite user data.
  static Directory? _resolvePortableDataDir() {
    try {
      final File exe = File(Platform.resolvedExecutable);
      final Directory exeDir = exe.parent;
      final Directory parentDir = exeDir.parent;
      final Directory candidateRoot =
          File('${parentDir.path}${Platform.pathSeparator}Update.exe').existsSync()
              ? parentDir
              : exeDir;
      final File portableMarker =
          File('${candidateRoot.path}${Platform.pathSeparator}.portable');
      final Directory portableData =
          Directory('${candidateRoot.path}${Platform.pathSeparator}portable_data');
      if (portableMarker.existsSync() && portableData.existsSync()) {
        return portableData;
      }
    } catch (_) {}
    return null;
  }

  String? getString(String key) {
    final dynamic val = _data[key];
    return val is String ? val : null;
  }

  Future<void> setString(String key, String value) async {
    _data[key] = value;
    await _persist();
  }

  bool? getBool(String key) {
    final dynamic val = _data[key];
    return val is bool ? val : null;
  }

  Future<void> setBool(String key, bool value) async {
    _data[key] = value;
    await _persist();
  }

  int? getInt(String key) {
    final dynamic val = _data[key];
    return val is int ? val : null;
  }

  Future<void> setInt(String key, int value) async {
    _data[key] = value;
    await _persist();
  }

  Future<void> remove(String key) async {
    if (key.startsWith(_legacySecretPrefix)) {

      await removeSecureToken(key.substring(_legacySecretPrefix.length));
      return;
    }
    _data.remove(key);
    await _persist();
  }

  Future<void> clear() async {
    _data.clear();
    _secureTokens.clear();
    await _persist();
  }



  Future<void> saveSecureToken(String key, String token) async {
    _secureTokens[key] = token;
    try {
      await _secureBackend.write(key, token);
    } catch (_) {

    }
    if (_data.remove('$_legacySecretPrefix$key') != null) {
      await _persist();
    }
  }



  String? getSecureToken(String key) {
    final String? secure = _secureTokens[key];
    if (secure != null) return secure;

    final String? legacy = getString('$_legacySecretPrefix$key');
    if (legacy == null) return null;
    try {
      final String token = utf8.decode(base64Decode(legacy));
      _secureTokens[key] = token;
      unawaited(_migrateLegacyValue(key, legacy));
      return token;
    } catch (_) {
      return null;
    }
  }

  Future<void> _migrateLegacyValue(String key, String encoded) async {
    try {
      final String token = utf8.decode(base64Decode(encoded));
      await _secureBackend.write(key, token);
      _secureTokens[key] = token;
      _data.remove('$_legacySecretPrefix$key');
      await _persist();
    } catch (_) {

    }
  }

  Future<void> removeSecureToken(String key) async {
    _secureTokens.remove(key);
    _data.remove('$_legacySecretPrefix$key');
    try {
      await _secureBackend.delete(key);
    } catch (_) {

    }
    await _persist();
  }

  Future<void> _persist() async {
    if (_file == null) return;
    try {
      await _file!.writeAsString(jsonEncode(_data), flush: true);
    } catch (_) {

    }
  }
}
