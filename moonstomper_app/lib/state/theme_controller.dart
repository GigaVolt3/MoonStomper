import 'package:flutter/material.dart';
import '../core/storage/local_storage.dart';

class ThemeController extends ChangeNotifier {
  static ThemeController? _instance;
  static ThemeController get instance => _instance ??= ThemeController._();

  ThemeController._();

  ThemeMode _themeMode = ThemeMode.dark;

  ThemeMode get themeMode => _themeMode;
  bool get isDark => _themeMode == ThemeMode.dark;

  void initTheme() {
    final String? saved = LocalStorage.instance.getString('app_theme');
    if (saved == 'light') {
      _themeMode = ThemeMode.light;
    } else {
      _themeMode = ThemeMode.dark;
    }
    notifyListeners();
  }

  Future<void> toggleTheme() async {
    _themeMode = _themeMode == ThemeMode.dark ? ThemeMode.light : ThemeMode.dark;
    await LocalStorage.instance.setString('app_theme', _themeMode == ThemeMode.dark ? 'dark' : 'light');
    notifyListeners();
  }

  Future<void> setThemeMode(ThemeMode mode) async {
    _themeMode = mode;
    await LocalStorage.instance.setString('app_theme', _themeMode == ThemeMode.dark ? 'dark' : 'light');
    notifyListeners();
  }
}
