import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

/// PRJ-88 token guard: raw `0xFF…` colour literals must not appear in `lib/`
/// outside the token home, `core/theme/app_colors.dart`. Define new colours as
/// named tokens there instead of inlining hex values.
///
/// If a raw literal is genuinely required (e.g. it is computed or injected by
/// a platform channel and cannot reference a token), add an explicit allowlist
/// entry below with a written reason. Stale entries fail the test too, so the
/// list cannot rot.
const String tokenHome = 'lib/core/theme/app_colors.dart';

const Map<String, Map<int, String>> allowlist = <String, Map<int, String>>{
  // 'lib/features/example/example_screen.dart': {
  //   42: 'colour is received from a platform channel and cannot be a token',
  // },
};

final RegExp _literalPattern = RegExp(r'0xFF[0-9A-Fa-f]{6}');

void main() {
  test('lib/ has no raw 0xFF colour literals outside app_colors.dart',
      () async {
    final libDir = Directory('lib');
    expect(await libDir.exists(), isTrue,
        reason: 'this test must run from the moonstomper_app package root');

    final violations = <String>[];

    await for (final entity
        in libDir.list(recursive: true, followLinks: false)) {
      if (entity is! File || !entity.path.endsWith('.dart')) continue;
      final normalized = entity.path.replaceAll('\\', '/');
      if (normalized == tokenHome) continue;
      final lines = await entity.readAsLines();
      final allowed = allowlist[normalized] ?? const <int, String>{};
      for (var i = 0; i < lines.length; i++) {
        if (!_literalPattern.hasMatch(lines[i])) continue;
        if (allowed.containsKey(i + 1)) continue;
        violations.add('$normalized:${i + 1}: ${lines[i].trim()}');
      }
    }

    // Allowlist entries must stay real: an entry whose line no longer carries a
    // raw literal (or whose file vanished) must be deleted.
    for (final entry in allowlist.entries) {
      final file = File(entry.key);
      if (!await file.exists()) {
        violations.add('stale allowlist: ${entry.key} does not exist');
        continue;
      }
      final lines = await file.readAsLines();
      for (final lineNo in entry.value.keys) {
        final inRange = lineNo >= 1 && lineNo <= lines.length;
        if (!inRange || !_literalPattern.hasMatch(lines[lineNo - 1])) {
          violations
              .add('stale allowlist entry ${entry.key}:$lineNo — remove it');
        }
      }
    }

    expect(
      violations,
      isEmpty,
      reason: 'Define the colour in $tokenHome and use the token.\n'
          '${violations.join('\n')}',
    );
  });
}
