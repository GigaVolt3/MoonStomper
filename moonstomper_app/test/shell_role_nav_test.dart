import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

// SH6: Server/Portal mode is removed. Role decides what shows: Manage for
// server admins and owners, Admin for owners (see shell_navigation_test.dart).
// Source-level checks mirror the token guard test style: they pin the
// removal so a merge cannot silently reintroduce the mode switch.
void main() {
  final String scaffold =
      File('lib/widgets/responsive_scaffold.dart').readAsStringSync();
  final String chatSidebar =
      File('lib/features/chat/chat_sidebar_widgets.dart').readAsStringSync();

  test('the legacy scaffold has no mode switcher widget or copy', () {
    expect(scaffold, isNot(contains('_buildModeSwitcher')));
    expect(scaffold, isNot(contains('isServerMode')));
    expect(RegExp('portal mode', caseSensitive: false).hasMatch(scaffold),
        isFalse);
    expect(RegExp('server mode', caseSensitive: false).hasMatch(scaffold),
        isFalse);
  });

  test('navigation is never hidden by the chat route', () {
    // Chat may own its pinned header, but the bottom bar always renders.
    expect(scaffold, contains('bottomNavigationBar: Column('));
    expect(scaffold, isNot(contains('isServerMode ? null')));
  });

  test('mode vocabulary is gone from chat chrome', () {
    expect(RegExp('portal mode', caseSensitive: false).hasMatch(chatSidebar),
        isFalse);
    expect(RegExp('server mode', caseSensitive: false).hasMatch(chatSidebar),
        isFalse);
  });
}
