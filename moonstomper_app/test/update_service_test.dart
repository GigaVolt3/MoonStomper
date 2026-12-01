import 'package:flutter_test/flutter_test.dart';
import 'package:moonstomper_app/core/constants/app_version.dart';
import 'package:moonstomper_app/core/updates/update_service.dart';

void main() {
  group('UpdateService & Semantic Version Tests', () {
    test('compareVersions accurately compares semver strings', () {
      expect(UpdateService.compareVersions('1.0.2', '1.0.1'), 1);
      expect(UpdateService.compareVersions('1.0.1', '1.0.1'), 0);
      expect(UpdateService.compareVersions('1.0.0', '1.0.1'), -1);
      expect(UpdateService.compareVersions('v1.0.2', '1.0.1'), 1);
      expect(UpdateService.compareVersions('1.0.1+2', '1.0.1'), 0);
      expect(UpdateService.compareVersions('1.1.0', '1.0.9'), 1);
      expect(UpdateService.compareVersions('2.0.0', '1.99.99'), 1);
      expect(UpdateService.compareVersions('0.1.34', '1.0.0'), -1);
    });

    test('UpdateManifest.fromJson parses installedVersion and latestVersion correctly', () {
      final json = {
        'installedVersion': '1.0.0',
        'latestVersion': '1.0.1',
        'updateAvailable': true,
        'downloadUrl': 'https://moonstepdownload.voltz-01.workers.dev/pc',
        'fileSize': 12962611,
      };

      final manifest = UpdateManifest.fromJson(json);
      expect(manifest.currentVersion, '1.0.0');
      expect(manifest.latestVersion, '1.0.1');
      expect(manifest.updateAvailable, true);
      expect(manifest.downloadUrl, 'https://moonstepdownload.voltz-01.workers.dev/pc');
      expect(manifest.fileSize, 12962611);
    });

    test('UpdateManifest marks update available when latestVersion is greater than installed AppVersion', () {
      final json = {
        'installedVersion': AppVersion.version,
        'latestVersion': '9.9.9',
        'updateAvailable': false,
        'downloadUrl': 'https://moonstepdownload.voltz-01.workers.dev/pc',
      };

      final manifest = UpdateManifest.fromJson(json);
      expect(manifest.updateAvailable, true);
    });
  });
}
