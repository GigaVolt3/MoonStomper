import 'dart:convert';
import 'dart:io';

import 'package:path_provider/path_provider.dart';

/// Tests must never write into the app data of the person who runs them.
bool get isRunningInTest => Platform.environment.containsKey('FLUTTER_TEST');

/// The app's own folder on Android. There is no HOME on a phone: a random
/// temporary folder was used instead, so every start began with empty settings.
Future<Directory> androidDataDirectory(String name) async {
  try {
    final Directory base = await getApplicationSupportDirectory();
    return Directory('${base.path}${Platform.pathSeparator}$name');
  } catch (_) {
    return Directory(
        '${Directory.systemTemp.path}${Platform.pathSeparator}$name');
  }
}

/// One JSON file that survives a sudden end of the app.
///
/// Writes run one after another, into a second file that then takes the place
/// of the first. Overwriting the file directly left it empty when the app was
/// closed at the wrong moment, and everything in it was gone.
class SafeJsonFile {
  SafeJsonFile(this.file);

  final File file;
  Future<void> _last = Future<void>.value();
  bool _waiting = false;

  Future<Map<String, dynamic>?> read() async {
    try {
      final dynamic parsed = jsonDecode(await file.readAsString());
      return parsed is Map<String, dynamic> ? parsed : null;
    } catch (_) {
      return null;
    }
  }

  /// [content] is asked for when the write starts, so a write that waits also
  /// covers every change made until then.
  Future<void> write(Object Function() content) {
    if (_waiting) return _last;
    _waiting = true;
    return _last = _last.then((_) async {
      _waiting = false;
      try {
        final File next = File('${file.path}.new');
        await next.writeAsString(jsonEncode(content()), flush: true);
        await next.rename(file.path);
      } catch (_) {
        // A full or locked disk. The data stays in memory for the next write.
      }
    });
  }
}
