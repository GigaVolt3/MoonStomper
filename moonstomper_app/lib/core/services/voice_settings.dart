import 'package:flutter/foundation.dart';

import '../storage/local_storage.dart';

class VoiceSettings extends ChangeNotifier {
  VoiceSettings._();
  static final VoiceSettings instance = VoiceSettings._();

  static const String _prefix = 'vc_';

  bool get vadEnabled => _readBool('vad', defaultValue: !kIsWeb);
  set vadEnabled(bool value) => _writeBool('vad', value);

  bool get pttEnabled => _readBool('ptt', defaultValue: false);
  set pttEnabled(bool value) => _writeBool('ptt', value);




  bool get discordBridgeEnabled =>
      _readBool('discord_bridge', defaultValue: false);
  set discordBridgeEnabled(bool value) =>
      _writeBool('discord_bridge', value);


  double get sensitivity => _readDouble('sensitivity', defaultValue: 0.012);
  set sensitivity(double value) => _writeDouble('sensitivity', value);


  double get outputVolume => _readDouble('volume', defaultValue: 1.0);
  set outputVolume(double value) => _writeDouble('volume', value);

  bool get echoCancellation => _readBool('ec', defaultValue: true);
  set echoCancellation(bool value) => _writeBool('ec', value);

  bool get noiseSuppression => _readBool('ns', defaultValue: true);
  set noiseSuppression(bool value) => _writeBool('ns', value);

  bool get autoGainControl => _readBool('agc', defaultValue: true);
  set autoGainControl(bool value) => _writeBool('agc', value);

  String? get inputDeviceId => LocalStorage.instance.getString('${_prefix}input');
  set inputDeviceId(String? value) {
    if (value == null) {
      LocalStorage.instance.remove('${_prefix}input');
    } else {
      LocalStorage.instance.setString('${_prefix}input', value);
    }
    notifyListeners();
  }

  String? get outputDeviceId =>
      LocalStorage.instance.getString('${_prefix}output');
  set outputDeviceId(String? value) {
    if (value == null) {
      LocalStorage.instance.remove('${_prefix}output');
    } else {
      LocalStorage.instance.setString('${_prefix}output', value);
    }
    notifyListeners();
  }

  bool _readBool(String key, {required bool defaultValue}) =>
      LocalStorage.instance.getBool('$_prefix$key') ?? defaultValue;

  void _writeBool(String key, bool value) {
    LocalStorage.instance.setBool('$_prefix$key', value);
    notifyListeners();
  }

  double _readDouble(String key, {required double defaultValue}) {
    final String? raw = LocalStorage.instance.getString('$_prefix$key');
    if (raw == null) return defaultValue;
    return double.tryParse(raw) ?? defaultValue;
  }

  void _writeDouble(String key, double value) {
    LocalStorage.instance.setString('$_prefix$key', value.toString());
    notifyListeners();
  }
}
