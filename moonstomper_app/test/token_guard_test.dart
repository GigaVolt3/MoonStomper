import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

const String tokenHome = 'lib/core/theme/app_colors.dart';

const Map<String, Map<int, String>> allowlist = <String, Map<int, String>>{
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
