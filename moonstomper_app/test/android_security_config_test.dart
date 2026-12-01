import 'dart:io';

import 'package:flutter_test/flutter_test.dart';






String _read(String relativePath) => File(relativePath).readAsStringSync();

String? _attr(String xml, String name) {
  final Match? match = RegExp('$name="([^"]*)"').firstMatch(xml);
  return match?.group(1);
}

List<String> _domains(String xml) => RegExp(r'<domain[^>]*>([^<]+)</domain>')
    .allMatches(xml)
    .map((Match m) => m.group(1)!.trim())
    .toList();

void main() {
  group('Android manifest backup policy', () {
    final String manifest = _read('android/app/src/main/AndroidManifest.xml');

    test('auto-backup and legacy full backup are disabled', () {
      expect(_attr(manifest, 'android:allowBackup'), 'false');
      expect(_attr(manifest, 'android:fullBackupContent'), 'false');
    });

    test('Android 12+ extraction rules exclude every app domain', () {
      expect(
        _attr(manifest, 'android:dataExtractionRules'),
        '@xml/data_extraction_rules',
      );
      final String rules =
          _read('android/app/src/main/res/xml/data_extraction_rules.xml');
      const List<String> domains = <String>[
        'root',
        'file',
        'database',
        'sharedpref',
        'external',
        'device_root',
        'device_file',
        'device_database',
        'device_sharedpref',
      ];
      for (final String domain in domains) {
        final int exclusions = RegExp(
          '<exclude domain="$domain" path="\\." />',
        ).allMatches(rules).length;
        expect(
          exclusions,
          2,
          reason: '$domain must be excluded from both cloud-backup and '
              'device-transfer',
        );
      }
      expect(rules, contains('<cloud-backup>'));
      expect(rules, contains('<device-transfer>'));
    });
  });

  group('Android network security config', () {
    final String manifest = _read('android/app/src/main/AndroidManifest.xml');
    final String releaseConfig =
        _read('android/app/src/main/res/xml/network_security_config.xml');
    final String debugConfig =
        _read('android/app/src/debug/res/xml/network_security_config.xml');

    test('manifest points at the network security config', () {
      expect(
        _attr(manifest, 'android:networkSecurityConfig'),
        '@xml/network_security_config',
      );
      expect(manifest, isNot(contains('usesCleartextTraffic="true"')));
    });

    test('release config denies cleartext and names no dev host', () {
      expect(_attr(releaseConfig, 'cleartextTrafficPermitted'), 'false');
      expect(_domains(releaseConfig), isEmpty);
      expect(releaseConfig, isNot(contains('10.0.2.2')));
      expect(releaseConfig, isNot(contains('localhost')));
    });

    test('debug override allows cleartext only for loopback and emulator', () {
      expect(_attr(debugConfig, 'cleartextTrafficPermitted'), 'false');
      expect(debugConfig, contains('cleartextTrafficPermitted="true"'));
      expect(_domains(debugConfig), <String>[
        'localhost',
        '127.0.0.1',
        '10.0.2.2',
      ]);
    });
  });
}
