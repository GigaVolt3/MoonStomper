import 'package:flutter/material.dart';
import '../core/storage/local_storage.dart';

/// Theme preference: System (default), Light or Dark. Stored as
/// 'system' | 'light' | 'dark' under `app_theme`. Older installs only ever
/// stored 'light' or 'dark' (or nothing); those keep working.
class ThemeController extends ChangeNotifier {
  static ThemeController? _instance;
  static ThemeController get instance => _instance ??= ThemeController._();

  ThemeController._();

  ThemeMode _themeMode = ThemeMode.system;

  ThemeMode get themeMode => _themeMode;

  /// True when the app is currently drawn dark, including System mode.
  bool get isDark => _themeMode == ThemeMode.system
      ? WidgetsBinding.instance.platformDispatcher.platformBrightness == Brightness.dark
      : _themeMode == ThemeMode.dark;

  static String _encode(ThemeMode mode) => switch (mode) {
        ThemeMode.light => 'light',
        ThemeMode.dark => 'dark',
        ThemeMode.system => 'system',
      };

  void initTheme() {
    final String? saved = LocalStorage.instance.getString('app_theme');
    _themeMode = switch (saved) {
      'light' => ThemeMode.light,
      'dark' => ThemeMode.dark,
      _ => ThemeMode.system,
    };
    notifyListeners();
  }

  /// Existing quick toggle: flips what the user currently sees.
  Future<void> toggleTheme() =>
      setThemeMode(isDark ? ThemeMode.light : ThemeMode.dark);

  Future<void> setThemeMode(ThemeMode mode) async {
    _themeMode = mode;
    await LocalStorage.instance.setString('app_theme', _encode(mode));
    notifyListeners();
  }
}
