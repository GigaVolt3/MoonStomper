import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:crypto/crypto.dart' as crypto;
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:moonstomper_app/core/theme/app_theme.dart';
import 'package:moonstomper_app/core/updates/bsdiff_patcher.dart';
import 'package:moonstomper_app/core/updates/bzip2_decoder.dart';
import 'package:moonstomper_app/core/updates/update_service.dart';
import 'package:moonstomper_app/features/settings/settings_updates_tab.dart';

// Real BSDIFF40 + bzip2 fixture generated with Python bz2 stdlib
const String _oldB64 =
    'QUFBQUFCQkJCQkNDQ0NDRERERERFRUVFRUFBQUFBQkJCQkJDQ0NDQ0RERERERUVFRUVBQUFBQUJCQkJCQ0NDQ0NEREREREVFRUVFQUFBQUFCQkJCQkNDQ0NDRERERERFRUVFRUFBQUFBQkJCQkJDQ0NDQ0RERERERUVFRUVBQUFBQUJCQkJCQ0NDQ0NEREREREVFRUVFQUFBQUFCQkJCQkNDQ0NDRERERERFRUVFRUFBQUFBQkJCQkJDQ0NDQ0RERERERUVFRUVBQUFBQUJCQkJCQ0NDQ0NEREREREVFRUVFQUFBQUFCQkJCQkNDQ0NDRERERERFRUVFRUFBQUFBQkJCQkJDQ0NDQ0RERERERUVFRUVBQUFBQUJCQkJCQ0NDQ0NEREREREVFRUVFQUFBQUFCQkJCQkNDQ0NDRERERERFRUVFRUFBQUFBQkJCQkJDQ0NDQ0RERERERUVFRUVBQUFBQUJCQkJCQ0NDQ0NEREREREVFRUVFQUFBQUFCQkJCQkNDQ0NDRERERERFRUVFRUFBQUFBQkJCQkJDQ0NDQ0RERERERUVFRUVBQUFBQUJCQkJCQ0NDQ0NEREREREVFRUVFQUFBQUFCQkJCQkNDQ0NDRERERERFRUVFRUFBQUFBQkJCQkJDQ0NDQ0RERERERUVFRUVBQUFBQUJCQkJCQ0NDQ0NEREREREVFRUVFQUFBQUFCQkJCQkNDQ0NDRERERERFRUVFRUFBQUFBQkJCQkJDQ0NDQ0RERERERUVFRUVBQUFBQUJCQkJCQ0NDQ0NEREREREVFRUVFQUFBQUFCQkJCQkNDQ0NDRERERERFRUVFRUFBQUFBQkJCQkJDQ0NDQ0RERERERUVFRUVBQUFBQUJCQkJCQ0NDQ0NEREREREVFRUVFQUFBQUFCQkJCQkNDQ0NDRERERERFRUVFRUFBQUFBQkJCQkJDQ0NDQ0RERERERUVFRUVBQUFBQUJCQkJCQ0NDQ0NEREREREVFRUVFQUFBQUFCQkJCQkNDQ0NDRERERERFRUVFRUFBQUFBQkJCQkJDQ0NDQ0RERERERUVFRUVBQUFBQUJCQkJCQ0NDQ0NEREREREVFRUVFQUFBQUFCQkJCQkNDQ0NDRERERERFRUVFRUFBQUFBQkJCQkJDQ0NDQ0RERERERUVFRUVBQUFBQUJCQkJCQ0NDQ0NEREREREVFRUVFQUFBQUFCQkJCQkNDQ0NDRERERERFRUVFRUFBQUFBQkJCQkJDQ0NDQ0RERERERUVFRUVBQUFBQUJCQkJCQ0NDQ0NEREREREVFRUVFQUFBQUFCQkJCQkNDQ0NDRERERERFRUVFRQABAgMEBQYHCAkKCwwNDg8QERITFBUWFxgZGhscHR4fICEiIyQlJicoKSorLC0uLzAxMjM0NTY3ODk6Ozw9Pj9AQUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVpbXF1eX2BhYmNkZWZnaGlqa2xtbm9wcXJzdHV2d3h5ent8fX5/gIGCg4SFhoeIiYqLjI2Oj5CRkpOUlZaXmJmam5ydnp+goaKjpKWmp6ipqqusra6vsLGys7S1tre4ubq7vL2+v8DBwsPExcbHyMnKy8zNzs/Q0dLT1NXW19jZ2tvc3d7f4OHi4+Tl5ufo6err7O3u7/Dx8vP09fb3+Pn6+/z9/v8AAQIDBAUGBwgJCgsMDQ4PEBESExQVFhcYGRobHB0eHyAhIiMkJSYnKCkqKywtLi8wMTIzNDU2Nzg5Ojs8PT4/QEFCQ0RFRkdISUpLTE1OT1BRUlNUVVZXWFlaW1xdXl9gYWJjZGVmZ2hpamtsbW5vcHFyc3R1dnd4eXp7fH1+f4CBgoOEhYaHiImKi4yNjo+QkZKTlJWWl5iZmpucnZ6foKGio6SlpqeoqaqrrK2ur7CxsrO0tba3uLm6u7y9vr/AwcLDxMXGx8jJysvMzc7P0NHS09TV1tfY2drb3N3e3+Dh4uPk5ebn6Onq6+zt7u/w8fLz9PX29/j5+vv8/f7/AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8gISIjJCUmJygpKissLS4vMDEyMzQ1Njc4OTo7PD0+P0BBQkNERUZHSElKS0xNTk9QUVJTVFVWV1hZWltcXV5fYGFiY2RlZmdoaWprbG1ub3BxcnN0dXZ3eHl6e3x9fn+AgYKDhIWGh4iJiouMjY6PkJGSk5SVlpeYmZqbnJ2en6ChoqOkpaanqKmqq6ytrq+wsbKztLW2t7i5uru8vb6/wMHCw8TFxsfIycrLzM3Oz9DR0tPU1dbX2Nna29zd3t/g4eLj5OXm5+jp6uvs7e7v8PHy8/T19vf4+fr7/P3+/wABAgMEBQYHCAkKCwwNDg8QERITFBUWFxgZGhscHR4fICEiIyQlJicoKSorLC0uLzAxMjM0NTY3ODk6Ozw9Pj9AQUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVpbXF1eX2BhYmNkZWZnaGlqa2xtbm9wcXJzdHV2d3h5ent8fX5/gIGCg4SFhoeIiYqLjI2Oj5CRkpOUlZaXmJmam5ydnp+goaKjpKWmp6ipqqusra6vsLGys7S1tre4ubq7vL2+v8DBwsPExcbHyMnKy8zNzs/Q0dLT1NXW19jZ2tvc3d7f4OHi4+Tl5ufo6err7O3u7/Dx8vP09fb3+Pn6+/z9/v8=';
const String _newB64 =
    'QUFBQUFCQkJCQkNDQ0NDRERERERFRUVFRUFBQUFBQkJCQkJDQ0NDQ0RERERERUVFRUVBQUFBQUJCQkJCQ0NDQ0NEREREREVFRUVFQUFBQUFCQkJCQkNDQ0NDRERERERFRUVFRUFBQUFBQkJCQkJDQ0NDQ0RERERERUVFRUVBQUFBQUJCQkJCQ0NDQ0NEREREREVFRUVFQUFBQUFCQkJCQkNDQ0NDRERERERFRUVFRUFBQUFBQkJCQkJDQ0NDQ0RERERERUVFRUVBQUFBQUJCQkJCQ0NDQ0NEREREREVFRUVFQUFBQUFCQkJCQkNDQ0NDRERERERFRUVFRUFBQUFBQkJCQkJDQ0NDQ0RERERERUVFRUVBQUFBQUJCQkJCQ0NDQ0NEREREREVFRUVFTU9PTlNUT01QRVJfRElGRl9QQVRDSF9URVNUX1paWlpaWlpaRUVFRUVBQUFBQUJCQkJCQ0NDQ0NEREREREVFRUVFQUFBQUFCQkJCQkNDQ0NDRERERERFRUVFRUFBQUFBQkJCQkJDQ0NDQ0RERERERUVFRUVBQUFBQUJCQkJCQ0NDQ0NEREREREVFRUVFQUFBQUFCQkJCQkNDQ0NDRERERERFRUVFRUFBQUFBQkJCQkJDQ0NDQ0RERERERUVFRUVBQUFBQUJCQkJCQ0NDQ0NEREREREVFRUVFQUFBQUFCQkJCQkNDQ0NDRERERERFRUVFRUFBQUFBQkJCQkJDQ0NDQ0RERERERUVFRUVBQUFBQUJCQkJCQ0NDQ0NEREREREVFRUVFQUFBQUFCQkJCQkNDQ0NDRERERERFRUVFRUFBQUFBQkJCQkJDQ0NDQ0RERERERUVFRUVBQUFBQUJCQkJCQ0NDQ0NEREREREVFRUVFQUFBQUFCQkJCQkNDQ0NDRERERERFRUVFRUFBQUFBQkJCQkJDQ0NDQ0RERERERUVFRUVBQUFBQUJCQkJCQ0NDQ0NEREREREVFRUVFQUFBQUFCQkJCQkNDQ0NDRERERERFRUVFRUFBQUFBQkJCQkJDQ0NDQ0RERERERUVFRUVBQUFBQUJCQkJCQ0NDQ0NEREREREVFRUVFQUFBQUFCQkJCQkNDQ0NDRERERERFRUVFRUFBQUFBQkJCQkJDQ0NDQ0RERERERUVFRUVBQUFBQUJCQkJCQ0NDQ0NEREREREVFRUVFQUFBQUFCQkJCQkNDQ0NDRERERERFRUVFRQECAwQBAgMEAQIDBAECAwQBAgMEAQIDBAECAwQBAgMEAQIDBAECAwQBAgMEAQIDBAECAwQBAgMEAQIDBAECAwQBAgMEAQIDBAECAwQBAgMEAQIDBAECAwQBAgMEAQIDBAECAwQBAgMEAQIDBAECAwQBAgMEAQIDBAECAwQBAgMEAQIDBAECAwQBAgMEAQIDBAECAwQBAgMEAQIDBAECAwQBAgMEAQIDBAECAwQBAgMEAQIDBAECAwQBAgMEAQIDBAECAwQBAgMEQUFBQUFCQkJCQkNDQ0NDRERERERFRUVFRUFBQUFBQkJCQkJDQ0NDQ0RERERERUVFRUVBQUFBQUJCQkJCQ0NDQ0NEREREREVFRUVFQUFBQUFCQkJCQkNDQ0NDRERERERFRUVFRUFBQUFBQkJCQkJDQ0NDQ0RERERERUVFRUVBQUFBQUJCQkJCQ0NDQ0NEREREREVFRUVFAAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8gISIjJCUmJygpKissLS4vMDEyMzQ1Njc4OTo7PD0+P0BBQkNERUZHSElKS0xNTk9QUVJTVFVWV1hZWltcXV5fYGFiY2RlZmdoaWprbG1ub3BxcnN0dXZ3eHl6e3x9fn+AgYKDhIWGh4iJiouMjY6PkJGSk5SVlpeYmZqbnJ2en6ChoqOkpaanqKmqq6ytrq+wsbKztLW2t7i5uru8vb6/wMHCw8TFxsfIycrLzM3Oz9DR0tPU1dbX2Nna29zd3t/g4eLj5OXm5+jp6uvs7e7v8PHy8/T19vf4+fr7/P3+/wABAgMEBQYHCAkKCwwNDg8QERITFBUWFxgZGhscHR4fICEiIyQlJicoKSorLC0uLzAxMjM0NTY3ODk6Ozw9Pj9AQUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVpbXF1eX2BhYmNkZWZnaGlqa2xtbm9wcXJzdHV2d3h5ent8fX5/gIGCg4SFhoeIiYqLjI2Oj5CRkpOUlZaXmJmam5ydnp+goaKjpKWmp6ipqqusra6vsLGys7S1tre4ubq7vL2+v8DBwsPExcbHyMnKy8zNzs/Q0dLT1NXW19jZ2tvc3d7f4OHi4+Tl5ufo6err7O3u7/Dx8vP09fb3+Pn6+/z9/v8AAQIDBAUGBwgJCgsMDQ4PEBESExQVFhcYGRobHB0eHyAhIiMkJSYnKCkqKywtLi8wMTIzNDU2Nzg5Ojs8PT4/QEFCQ0RFRkdISUpLTE1OT1BRUlNUVVZXWFlaW1xdXl9gYWJjZGVmZ2hpamtsbW5vcHFyc3R1dnd4eXp7fH1+f4CBgoOEhYaHiImKi4yNjo+QkZKTlJWWl5iZmpucnZ6foKGio6SlpqeoqaqrrK2ur7CxsrO0tba3uLm6u7y9vr/AwcLDxMXGx8jJysvMzc7P0NHS09TV1tfY2drb3N3e3+Dh4uPk5ebn6Onq6+zt7u/w8fLz9PX29/j5+vv8/f7/AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8gISIjJCUmJygpKissLS4vMDEyMzQ1Njc4OTo7PD0+P0BBQkNERUZHSElKS0xNTk9QUVJTVFVWV1hZWltcXV5fYGFiY2RlZmdoaWprbG1ub3BxcnN0dXZ3eHl6e3x9fn+AgYKDhIWGh4iJiouMjY6PkJGSk5SVlpeYmZqbnJ2en6ChoqOkpaanqKmqq6ytrq+wsbKztLW2t7i5uru8vb6/wMHCw8TFxsfIycrLzM3Oz9DR0tPU1dbX2Nna29zd3t/g4eLj5OXm5+jp6uvs7e7v8PHy8/T19vf4+fr7/P3+/w==';
const String _patchB64 =
    'QlNESUZGNDBFAAAAAAAAACsAAAAAAAAA8ggAAAAAAABCWmg5MUFZJlNZr+dT8QAAFHxkfAAUAAQEEAAEAEAAAQAAQCAAIaZQNqaaEAAAvE255AgdpCLNPyCs/F3JFOFCQr+dT8RCWmg5MUFZJlNZqG0o1gAABEAAwBAACCAAMMwFU2pCjjxdyRThQkKhtKNYQlpoOTFBWSZTWVd5WlIAAGlGADwAL2PcEKAAVFA00MmJgSRTIyaaegdCBMIE4gWpCBRrbv/e31snbYq0ZbEtkVvHoKRdyRThQkFd5WlI';

class _FakeHttpClient extends http.BaseClient {
  _FakeHttpClient(this._handler);
  final Future<http.StreamedResponse> Function(http.BaseRequest req) _handler;

  @override
  Future<http.StreamedResponse> send(http.BaseRequest request) => _handler(request);
}

class _FakeAndroidBridge implements AndroidInstallerBridge {
  _FakeAndroidBridge({
    required this.installed,
    this.verifyResult,
    this.verifyError,
    this.installResult = true,
    this.installError,
  });

  final InstalledAndroidAppInfo installed;
  final AndroidApkVerificationResult? verifyResult;
  final Exception? verifyError;
  final bool installResult;
  final Exception? installError;
  final StreamController<Map<String, dynamic>> events =
      StreamController<Map<String, dynamic>>.broadcast();

  final List<String> verifiedPaths = <String>[];
  final List<String> installedPaths = <String>[];
  bool permissionRequested = false;

  @override
  Future<InstalledAndroidAppInfo> getInstalledAppInfo() async => installed;

  @override
  Future<AndroidApkVerificationResult> verifyApk({
    required String path,
    String? expectedPackageId,
    String? expectedVersionName,
    String? expectedCertSha256,
  }) async {
    verifiedPaths.add(path);
    if (verifyError != null) throw verifyError!;
    return verifyResult ??
        AndroidApkVerificationResult(
          valid: true,
          packageName: expectedPackageId ?? installed.packageName,
          versionName: expectedVersionName ?? '1.0.31',
          versionCode: installed.versionCode + 1,
          signingCertSha256s: installed.signingCertSha256s,
        );
  }

  @override
  Future<bool> requestInstallPermission() async {
    permissionRequested = true;
    return true;
  }

  @override
  Future<bool> installApk({
    required String path,
    String? expectedPackageId,
    String? expectedVersionName,
    String? expectedCertSha256,
  }) async {
    installedPaths.add(path);
    if (installError != null) throw installError!;
    return installResult;
  }

  @override
  Stream<Map<String, dynamic>> get installEvents => events.stream;
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  late Directory tempDir;

  setUp(() async {
    tempDir = await Directory.systemTemp.createTemp('ms_diff_test_');
  });

  tearDown(() async {
    if (await tempDir.exists()) {
      await tempDir.delete(recursive: true);
    }
  });

  group('BSDIFF40 + BZip2 streaming reconstruction', () {
    test('reconstructs target binary byte-for-byte from real BSDIFF40 bzip2 patch', () async {
      final Uint8List oldBytes = base64Decode(_oldB64);
      final Uint8List expectedNew = base64Decode(_newB64);
      final Uint8List patchBytes = base64Decode(_patchB64);

      final File oldFile = File('${tempDir.path}/base.apk')..writeAsBytesSync(oldBytes);
      final File patchFile = File('${tempDir.path}/update.bsdiff')..writeAsBytesSync(patchBytes);
      final File outFile = File('${tempDir.path}/target.apk');

      final List<double> progressSteps = <double>[];
      await BsdiffPatcher.applyPatch(
        oldFile: oldFile,
        patchFile: patchFile,
        newFile: outFile,
        onProgress: (double pct, int written, int total) {
          progressSteps.add(pct);
        },
      );

      expect(await outFile.exists(), isTrue);
      final Uint8List actual = await outFile.readAsBytes();
      expect(actual, equals(expectedNew));
      expect(progressSteps, isNotEmpty);
      expect(progressSteps.last, closeTo(1.0, 0.01));
    });

    test('verifyEndOfStream drains zero-output symbols but rejects real trailing payload', () async {
      final Uint8List patchBytes = base64Decode(_patchB64);
      final hdr = BsdiffPatcher.readHeader(
        Uint8List.fromList(patchBytes.sublist(0, BsdiffPatcher.headerSize)),
        patchBytes.length,
      );
      final int diffStart = BsdiffPatcher.headerSize + hdr.ctrlLen;
      final int extraStart = diffStart + hdr.diffLen;
      final File slice = File('${tempDir.path}/diff-slice.bz2')
        ..writeAsBytesSync(patchBytes.sublist(diffStart, extraStart));
      final RandomAccessFile raf = slice.openSync(mode: FileMode.read);
      addTearDown(() async => raf.closeSync());

      // Consuming only part of the stream leaves real output behind:
      // verification must still reject it.
      final StreamingBZip2Reader partial = StreamingBZip2Reader(raf, 0, slice.lengthSync());
      final Uint8List one = Uint8List(1);
      expect(partial.readInto(one, 0, 1), 1);
      expect(() => partial.verifyEndOfStream(), throwsA(isA<BZip2FormatException>()));

      // Draining to the exact uncompressed size verifies cleanly even when
      // zero-output BWT symbols remain (regression: GNU bsdiff patches for
      // large files ended with an RLE count byte of 0).
      final StreamingBZip2Reader drained = StreamingBZip2Reader(raf, 0, slice.lengthSync());
      final Uint8List buf = Uint8List(1024);
      int total = 0;
      int n = 0;
      while ((n = drained.readInto(buf, 0, buf.length)) > 0) {
        total += n;
      }
      expect(total, greaterThan(0));
      expect(() => drained.verifyEndOfStream(), returnsNormally);
    });

    test('rejects corrupted header, truncated stream and cancelled reconstruction cleanly', () async {
      final File oldFile = File('${tempDir.path}/base.apk')
        ..writeAsBytesSync(base64Decode(_oldB64));
      final File corruptPatch = File('${tempDir.path}/corrupt.bsdiff')
        ..writeAsBytesSync(utf8.encode('NOT_BSDIFF_HEADER_00000000000000'));
      final File outFile = File('${tempDir.path}/out.apk');

      await expectLater(
        BsdiffPatcher.applyPatch(oldFile: oldFile, patchFile: corruptPatch, newFile: outFile),
        throwsA(isA<BsdiffException>()),
      );
      expect(await outFile.exists(), isFalse);

      final Uint8List validPatch = base64Decode(_patchB64);
      final File flippedPatch = File('${tempDir.path}/flipped.bsdiff')
        ..writeAsBytesSync(Uint8List.fromList(<int>[
          ...validPatch.sublist(0, validPatch.length - 5),
          validPatch[validPatch.length - 5] ^ 0xFF,
          ...validPatch.sublist(validPatch.length - 4),
        ]));
      await expectLater(
        BsdiffPatcher.applyPatch(oldFile: oldFile, patchFile: flippedPatch, newFile: outFile),
        throwsA(isA<BsdiffException>()),
      );

      final File validFile = File('${tempDir.path}/valid.bsdiff')..writeAsBytesSync(validPatch);
      await expectLater(
        BsdiffPatcher.applyPatch(
          oldFile: oldFile,
          patchFile: validFile,
          newFile: outFile,
          isCancelled: () => true,
        ),
        throwsA(isA<BsdiffException>()),
      );
      expect(await outFile.exists(), isFalse);
    });
  });

  group('PatchChainPlanner (consecutive, skipped & oversized)', () {
    const List<PatchArtifact> patches = <PatchArtifact>[
      PatchArtifact(
        fromVersion: '1.0.28',
        toVersion: '1.0.29',
        fileName: 'MoonStomper-1.0.28-to-1.0.29.bsdiff',
        url: 'https://moonstepdownload.voltz-01.workers.dev/android/patches/MoonStomper-1.0.28-to-1.0.29.bsdiff',
        size: 3000000,
      ),
      PatchArtifact(
        fromVersion: '1.0.29',
        toVersion: '1.0.31',
        fileName: 'MoonStomper-1.0.29-to-1.0.31.bsdiff',
        url: 'https://moonstepdownload.voltz-01.workers.dev/android/patches/MoonStomper-1.0.29-to-1.0.31.bsdiff',
        size: 5000000,
      ),
      PatchArtifact(
        fromVersion: '1.0.30',
        toVersion: '1.0.31',
        fileName: 'MoonStomper-1.0.30-to-1.0.31.bsdiff',
        url: 'https://moonstepdownload.voltz-01.workers.dev/android/patches/MoonStomper-1.0.30-to-1.0.31.bsdiff',
        size: 4000000,
      ),
    ];

    test('selects direct patch for consecutive update', () {
      final List<PatchArtifact> chain = PatchChainPlanner.findBestPatchChain(
        installedVersion: '1.0.30',
        targetVersion: '1.0.31',
        patches: patches,
        fullSize: 100000000,
      );
      expect(chain.length, 1);
      expect(chain.first.fromVersion, '1.0.30');
    });

    test('selects multi-hop patch chain when skipping multiple releases', () {
      final List<PatchArtifact> chain = PatchChainPlanner.findBestPatchChain(
        installedVersion: '1.0.28',
        targetVersion: '1.0.31',
        patches: patches,
        fullSize: 100000000,
      );
      expect(chain.map((PatchArtifact p) => '${p.fromVersion}->${p.toVersion}').toList(),
          <String>['1.0.28->1.0.29', '1.0.29->1.0.31']);
    });

    test('rejects patch chain when total size exceeds 85% of full APK (falls back to full)', () {
      final List<PatchArtifact> chain = PatchChainPlanner.findBestPatchChain(
        installedVersion: '1.0.28',
        targetVersion: '1.0.31',
        patches: patches,
        fullSize: 9000000, // 8M >= 85% of 9M (7.65M)
      );
      expect(chain, isEmpty);
    });
  });

  group('ResumableDownloader (Range resume, retries, SHA-256 & security)', () {
    test('resumes partial download with HTTP Range 206 and verifies SHA-256', () async {
      final Uint8List payload = Uint8List.fromList(utf8.encode('MOONSTOMPER_RESUMABLE_PAYLOAD_DATA_1234567890'));
      final String expectedSha = crypto.sha256.convert(payload).toString();
      final File dest = File('${tempDir.path}/payload.bin');
      File('${dest.path}.part').writeAsBytesSync(payload.sublist(0, 15));
      File('${dest.path}.part.meta').writeAsStringSync(jsonEncode(<String, dynamic>{
        'url': 'https://moonstepdownload.voltz-01.workers.dev/android/patches/p.bsdiff',
        'sha256': expectedSha,
      }));

      String? capturedRange;
      int attempts = 0;
      final ResumableDownloader dl = ResumableDownloader(
        backoffDelay: (_, __) => Duration.zero,
        clientFactory: () => _FakeHttpClient((http.BaseRequest req) async {
          attempts++;
          if (attempts == 1) {
            return http.StreamedResponse(const Stream<List<int>>.empty(), 503);
          }
          capturedRange = req.headers['Range'];
          final Uint8List tail = payload.sublist(15);
          return http.StreamedResponse(
            Stream<List<int>>.value(tail),
            206,
            headers: <String, String>{
              'content-range': 'bytes 15-${payload.length - 1}/${payload.length}',
              'content-length': '${tail.length}',
            },
          );
        }),
      );

      final ResumableDownloadResult result = await dl.download(
        url: 'https://moonstepdownload.voltz-01.workers.dev/android/patches/p.bsdiff',
        destination: dest,
        allowedHosts: const <String>{'moonstepdownload.voltz-01.workers.dev'},
        expectedSize: payload.length,
        expectedSha256: expectedSha,
      );

      expect(attempts, 2);
      expect(capturedRange, 'bytes=15-');
      expect(result.resumed, isTrue);
      expect(result.sha256, expectedSha);
      expect(await dest.readAsBytes(), equals(payload));
      expect(await File('${dest.path}.part').exists(), isFalse);
    });

    test('rejects untrusted host redirects and corrupted SHA-256 payloads', () async {
      final ResumableDownloader dl = ResumableDownloader(
        maxRetries: 0,
        clientFactory: () => _FakeHttpClient((http.BaseRequest req) async {
          return http.StreamedResponse(
            Stream<List<int>>.value(utf8.encode('tampered-bytes')),
            200,
          );
        }),
      );

      final File dest = File('${tempDir.path}/bad.bin');
      await expectLater(
        dl.download(
          url: 'https://moonstepdownload.voltz-01.workers.dev/pc',
          destination: dest,
          allowedHosts: const <String>{'moonstepdownload.voltz-01.workers.dev'},
          expectedSha256: '0' * 64,
        ),
        throwsA(isA<ResumableDownloadException>()),
      );
      expect(await dest.exists(), isFalse);
      expect(await File('${dest.path}.part').exists(), isFalse);

      await expectLater(
        dl.download(
          url: 'https://evil.example.com/payload.apk',
          destination: dest,
          allowedHosts: const <String>{'moonstepdownload.voltz-01.workers.dev'},
        ),
        throwsA(isA<ResumableDownloadException>()),
      );
    });
  });

  group('AndroidUpdateEngine (patch, fallback, storage, signature & permissions)', () {
    test('reconstructs APK from BSDIFF patch, verifies SHA-256 and skips full download', () async {
      final Uint8List oldBytes = base64Decode(_oldB64);
      final Uint8List newBytes = base64Decode(_newB64);
      final Uint8List patchBytes = base64Decode(_patchB64);
      final String newSha = crypto.sha256.convert(newBytes).toString();
      final String patchSha = crypto.sha256.convert(patchBytes).toString();

      final File installedApk = File('${tempDir.path}/installed_base.apk')..writeAsBytesSync(oldBytes);
      final _FakeAndroidBridge bridge = _FakeAndroidBridge(
        installed: InstalledAndroidAppInfo(
          packageName: 'com.moonstomper.chat',
          versionName: '1.0.30',
          versionCode: 10158,
          sourceApkPath: installedApk.path,
          sourceApkSize: oldBytes.length,
          signingCertSha256s: const <String>['abcd1234'],
          canRequestPackageInstalls: true,
          availableBytes: 500 * 1024 * 1024,
        ),
      );

      final List<String> requestedUrls = <String>[];
      final AndroidUpdateEngine engine = AndroidUpdateEngine(
        bridge: bridge,
        downloader: ResumableDownloader(
          clientFactory: () => _FakeHttpClient((http.BaseRequest req) async {
            requestedUrls.add(req.url.toString());
            return http.StreamedResponse(Stream<List<int>>.value(patchBytes), 200);
          }),
        ),
      );

      final UpdateManifest manifest = UpdateManifest.fromJson(<String, dynamic>{
        'installedVersion': '1.0.30',
        'latestVersion': '1.0.31',
        'platform': 'android',
        'downloadUrl': 'https://moonstepdownload.voltz-01.workers.dev/mobile',
        'fileSize': newBytes.length,
        'sha256': newSha,
        'differential': <String, dynamic>{
          'engine': 'bsdiff4',
          'packageId': 'com.moonstomper.chat',
          'signingCertSha256': 'abcd1234',
          'full': <String, dynamic>{
            'url': 'https://moonstepdownload.voltz-01.workers.dev/android/apks/MoonStomper-1.0.31.apk',
            'size': newBytes.length,
            'sha256': newSha,
          },
          'patches': <Map<String, dynamic>>[
            <String, dynamic>{
              'fromVersion': '1.0.30',
              'toVersion': '1.0.31',
              'fileName': 'MoonStomper-1.0.30-to-1.0.31.bsdiff',
              'url': 'https://moonstepdownload.voltz-01.workers.dev/android/patches/MoonStomper-1.0.30-to-1.0.31.bsdiff',
              'size': patchBytes.length,
              'sha256': patchSha,
              'targetSha256': newSha,
            },
          ],
        },
      });

      final List<UpdateStatus> phases = <UpdateStatus>[];
      final AndroidPreparedUpdate prepared = await engine.prepareUpdate(
        manifest: manifest,
        workDir: Directory('${tempDir.path}/work'),
        allowedHosts: const <String>{'moonstepdownload.voltz-01.workers.dev'},
        cancelToken: CancellationToken(),
        onProgress: (UpdateStatus phase, double p, int a, int b) => phases.add(phase),
      );

      expect(prepared.mode, UpdateDeliveryMode.differential);
      expect(requestedUrls, <String>[
        'https://moonstepdownload.voltz-01.workers.dev/android/patches/MoonStomper-1.0.30-to-1.0.31.bsdiff',
      ]);
      expect(await prepared.apkFile.readAsBytes(), equals(newBytes));
      expect(bridge.verifiedPaths, contains(prepared.apkFile.path));
      expect(phases, containsAllInOrder(<UpdateStatus>[
        UpdateStatus.downloading,
        UpdateStatus.reconstructing,
        UpdateStatus.verifying,
      ]));
    });

    test('falls back to full APK when patch is corrupt and blocks on insufficient storage or bad signature', () async {
      final Uint8List oldBytes = base64Decode(_oldB64);
      final Uint8List newBytes = base64Decode(_newB64);
      final String newSha = crypto.sha256.convert(newBytes).toString();
      final File installedApk = File('${tempDir.path}/base.apk')..writeAsBytesSync(oldBytes);

      final _FakeAndroidBridge bridge = _FakeAndroidBridge(
        installed: InstalledAndroidAppInfo(
          packageName: 'com.moonstomper.chat',
          versionName: '1.0.30',
          versionCode: 10158,
          sourceApkPath: installedApk.path,
          sourceApkSize: oldBytes.length,
          signingCertSha256s: const <String>['abcd1234'],
          canRequestPackageInstalls: true,
          availableBytes: 500 * 1024 * 1024,
        ),
      );

      final AndroidUpdateEngine engine = AndroidUpdateEngine(
        bridge: bridge,
        downloader: ResumableDownloader(
          maxRetries: 0,
          clientFactory: () => _FakeHttpClient((http.BaseRequest req) async {
            if (req.url.path.endsWith('.bsdiff')) {
              return http.StreamedResponse(Stream<List<int>>.value(utf8.encode('corrupt')), 200);
            }
            return http.StreamedResponse(Stream<List<int>>.value(newBytes), 200);
          }),
        ),
      );

      final UpdateManifest manifest = UpdateManifest.fromJson(<String, dynamic>{
        'installedVersion': '1.0.30',
        'latestVersion': '1.0.31',
        'downloadUrl': 'https://moonstepdownload.voltz-01.workers.dev/mobile',
        'fileSize': newBytes.length,
        'sha256': newSha,
        'differential': <String, dynamic>{
          'engine': 'bsdiff4',
          'full': <String, dynamic>{
            'url': 'https://moonstepdownload.voltz-01.workers.dev/android/apks/MoonStomper-1.0.31.apk',
            'size': newBytes.length,
            'sha256': newSha,
          },
          'patches': <Map<String, dynamic>>[
            <String, dynamic>{
              'fromVersion': '1.0.30',
              'toVersion': '1.0.31',
              'fileName': 'MoonStomper-1.0.30-to-1.0.31.bsdiff',
              'url': 'https://moonstepdownload.voltz-01.workers.dev/android/patches/MoonStomper-1.0.30-to-1.0.31.bsdiff',
              'size': 7,
            },
          ],
        },
      });

      final AndroidPreparedUpdate fallback = await engine.prepareUpdate(
        manifest: manifest,
        workDir: Directory('${tempDir.path}/work2'),
        allowedHosts: const <String>{'moonstepdownload.voltz-01.workers.dev'},
        cancelToken: CancellationToken(),
      );
      expect(fallback.mode, UpdateDeliveryMode.full);
      expect(await fallback.apkFile.readAsBytes(), equals(newBytes));

      // Insufficient storage guard
      final AndroidUpdateEngine lowDiskEngine = AndroidUpdateEngine(
        bridge: _FakeAndroidBridge(
          installed: InstalledAndroidAppInfo(
            packageName: 'com.moonstomper.chat',
            versionName: '1.0.30',
            versionCode: 10158,
            sourceApkPath: installedApk.path,
            sourceApkSize: oldBytes.length,
            signingCertSha256s: const <String>['abcd1234'],
            canRequestPackageInstalls: true,
            availableBytes: 1024,
          ),
        ),
        downloader: ResumableDownloader(),
      );
      await expectLater(
        lowDiskEngine.prepareUpdate(
          manifest: manifest,
          workDir: Directory('${tempDir.path}/work3'),
          allowedHosts: const <String>{'moonstepdownload.voltz-01.workers.dev'},
          cancelToken: CancellationToken(),
        ),
        throwsA(predicate<Object>((Object e) => e.toString().contains('Insufficient storage'))),
      );

      // Signature mismatch on reconstructed/downloaded APK must fail verification
      final AndroidUpdateEngine sigMismatchEngine = AndroidUpdateEngine(
        bridge: _FakeAndroidBridge(
          installed: InstalledAndroidAppInfo(
            packageName: 'com.moonstomper.chat',
            versionName: '1.0.30',
            versionCode: 10158,
            sourceApkPath: installedApk.path,
            sourceApkSize: oldBytes.length,
            signingCertSha256s: const <String>['abcd1234'],
            canRequestPackageInstalls: true,
            availableBytes: 500 * 1024 * 1024,
          ),
          verifyResult: const AndroidApkVerificationResult(
            valid: false,
            packageName: 'com.moonstomper.chat',
            versionName: '1.0.31',
            versionCode: 10159,
            signingCertSha256s: <String>['deadbeef'],
          ),
          verifyError: PlatformException(
            code: 'SIGNATURE_MISMATCH',
            message: 'Signing key mismatch',
          ),
        ),
        downloader: ResumableDownloader(
          maxRetries: 0,
          clientFactory: () => _FakeHttpClient((_) async =>
              http.StreamedResponse(Stream<List<int>>.value(newBytes), 200)),
        ),
      );
      await expectLater(
        sigMismatchEngine.prepareUpdate(
          manifest: manifest,
          workDir: Directory('${tempDir.path}/work4'),
          allowedHosts: const <String>{'moonstepdownload.voltz-01.workers.dev'},
          cancelToken: CancellationToken(),
        ),
        throwsA(isA<PlatformException>()),
      );

      // Install permission missing sets needsInstallPermission cleanly
      final _FakeAndroidBridge permBridge = _FakeAndroidBridge(
        installed: InstalledAndroidAppInfo(
          packageName: 'com.moonstomper.chat',
          versionName: '1.0.30',
          versionCode: 10158,
          sourceApkPath: installedApk.path,
          sourceApkSize: oldBytes.length,
          signingCertSha256s: const <String>['abcd1234'],
          canRequestPackageInstalls: false,
          availableBytes: 500 * 1024 * 1024,
        ),
        installResult: false,
        installError: PlatformException(code: 'PERMISSION_REQUIRED', message: 'Need permission'),
      );
      final UpdateService permService = UpdateService.forTesting(
        isAndroidOverride: true,
        isWindowsOverride: false,
        workDirProvider: () async => Directory('${tempDir.path}/work5'),
        androidEngine: AndroidUpdateEngine(
          bridge: permBridge,
          downloader: ResumableDownloader(
            clientFactory: () => _FakeHttpClient((_) async =>
                http.StreamedResponse(Stream<List<int>>.value(newBytes), 200)),
          ),
        ),
        manifestFetcher: (_) async => <String, dynamic>{
          'installedVersion': '1.0.30',
          'latestVersion': '9.9.9',
          'downloadUrl': 'https://moonstepdownload.voltz-01.workers.dev/mobile',
          'fileSize': newBytes.length,
          'sha256': newSha,
        },
      );
      await permService.checkForUpdates(isManual: true);
      await permService.downloadUpdate();
      final bool permOk = await permService.installUpdate();
      expect(permOk, isFalse);
      expect(permService.needsInstallPermission, isTrue);
      expect(await permService.openInstallPermissionSettings(), isTrue);
      expect(permBridge.permissionRequested, isTrue);
      permService.dispose();
      await permBridge.events.close();
      await bridge.events.close();
    });
  });

  group('WindowsVelopackUpdater (delta chain, portable, migration & locked-file waitPid)', () {
    test('detects Velopack installed, portable, and legacy NSIS environments', () {
      final Directory installRoot = Directory('${tempDir.path}/AppData/Local/MoonStomper')..createSync(recursive: true);
      File('${installRoot.path}/Update.exe').writeAsStringSync('stub');
      File('${installRoot.path}/sq.version').writeAsStringSync('1.0.30');
      final Directory currentDir = Directory('${installRoot.path}/current')..createSync();
      final File exeFile = File('${currentDir.path}/moonstomper_app.exe')..writeAsStringSync('exe');

      final WindowsVelopackUpdater updater = WindowsVelopackUpdater(
        downloader: ResumableDownloader(),
        executablePathOverride: exeFile.path,
      );
      expect(updater.detectEnvironment().mode, WindowsInstallMode.velopackInstalled);

      File('${installRoot.path}/.portable').writeAsStringSync('');
      expect(updater.detectEnvironment().mode, WindowsInstallMode.velopackPortable);

      final Directory nsisDir = Directory('${tempDir.path}/Programs/MoonStomper')..createSync(recursive: true);
      File('${nsisDir.path}/Uninstall.exe').writeAsStringSync('uninst');
      final File nsisExe = File('${nsisDir.path}/moonstomper_app.exe')..writeAsStringSync('exe');
      expect(updater.detectEnvironment(executablePath: nsisExe.path).mode, WindowsInstallMode.legacyNsis);
    });

    test('chains multi-hop Velopack deltas, accepts repacked NUPKG bytes and passes --waitPid', () async {
      final Directory veloRoot = Directory('${tempDir.path}/MoonStomper')..createSync();
      final File updateExe = File('${veloRoot.path}${Platform.pathSeparator}Update.exe')
        ..writeAsStringSync('stub');
      File('${veloRoot.path}/sq.version').writeAsStringSync('1.0.29');
      final Directory currentDir = Directory('${veloRoot.path}/current')..createSync();
      final File appExe = File('${currentDir.path}/moonstomper_app.exe')..writeAsStringSync('exe');
      final Directory packagesDir = Directory('${veloRoot.path}/packages')..createSync();

      File('${packagesDir.path}/MoonStomper-1.0.29-full.nupkg').writeAsStringSync('base-29');

      final Uint8List delta30 = Uint8List.fromList(utf8.encode('delta-30'));
      final Uint8List delta31 = Uint8List.fromList(utf8.encode('delta-31'));
      final Uint8List full30 = Uint8List.fromList(utf8.encode('reconstructed-full-30'));
      final Uint8List full31 = Uint8List.fromList(utf8.encode('reconstructed-full-31'));

      final List<List<String>> procCalls = <List<String>>[];
      final List<List<String>> detachedCalls = <List<String>>[];

      final WindowsVelopackUpdater updater = WindowsVelopackUpdater(
        executablePathOverride: appExe.path,
        downloader: ResumableDownloader(
          clientFactory: () => _FakeHttpClient((http.BaseRequest req) async {
            if (req.url.path.endsWith('1.0.30-delta.nupkg')) {
              return http.StreamedResponse(Stream<List<int>>.value(delta30), 200);
            }
            if (req.url.path.endsWith('1.0.31-delta.nupkg')) {
              return http.StreamedResponse(Stream<List<int>>.value(delta31), 200);
            }
            return http.StreamedResponse(const Stream<List<int>>.empty(), 404);
          }),
        ),
        processRunner: (String exe, List<String> args, {String? workingDirectory}) async {
          procCalls.add(<String>[exe, ...args]);
          if (args.contains('patch')) {
            final int outIdx = args.indexOf('--output') + 1;
            final String outPath = args[outIdx];
            if (outPath.contains('1.0.30')) {
              File(outPath).writeAsBytesSync(full30);
            } else {
              File(outPath).writeAsBytesSync(full31);
            }
            return ProcessResult(0, 0, '', '');
          }
          return ProcessResult(0, 0, '', '');
        },
        detachedStarter: (String exe, List<String> args, {String? workingDirectory}) async {
          detachedCalls.add(<String>[exe, ...args]);
        },
      );

      final UpdateManifest manifest = UpdateManifest.fromJson(<String, dynamic>{
        'installedVersion': '1.0.29',
        'latestVersion': '1.0.31',
        'downloadUrl': 'https://moonstepdownload.voltz-01.workers.dev/pc',
        'fileSize': 25000000,
        'differential': <String, dynamic>{
          'engine': 'velopack',
          'velopackFeedUrl': 'https://moonstepdownload.voltz-01.workers.dev/windows/releases.win.json',
          'velopackAssets': <Map<String, dynamic>>[
            <String, dynamic>{
              'PackageId': 'MoonStomper',
              'Version': '1.0.29',
              'Type': 'Full',
              'FileName': 'MoonStomper-1.0.29-full.nupkg',
              'Size': 24000000,
              'SHA256': crypto.sha256.convert(utf8.encode('base-29')).toString(),
            },
            <String, dynamic>{
              'PackageId': 'MoonStomper',
              'Version': '1.0.30',
              'Type': 'Full',
              'FileName': 'MoonStomper-1.0.30-full.nupkg',
              'Size': 24500000,
              // Published-full SHA intentionally differs from the bytes the
              // fake `Update.exe patch` writes: Velopack repacks the zip, so
              // reconstructed bytes never match the published package hash.
              'SHA256': crypto.sha256.convert(utf8.encode('published-full-30-bytes')).toString(),
            },
            <String, dynamic>{
              'PackageId': 'MoonStomper',
              'Version': '1.0.30',
              'Type': 'Delta',
              'FileName': 'MoonStomper-1.0.30-delta.nupkg',
              'Size': delta30.length,
              'SHA256': crypto.sha256.convert(delta30).toString(),
            },
            <String, dynamic>{
              'PackageId': 'MoonStomper',
              'Version': '1.0.31',
              'Type': 'Full',
              'FileName': 'MoonStomper-1.0.31-full.nupkg',
              'Size': 25000000,
              'SHA256': crypto.sha256.convert(utf8.encode('published-full-31-bytes')).toString(),
            },
            <String, dynamic>{
              'PackageId': 'MoonStomper',
              'Version': '1.0.31',
              'Type': 'Delta',
              'FileName': 'MoonStomper-1.0.31-delta.nupkg',
              'Size': delta31.length,
              'SHA256': crypto.sha256.convert(delta31).toString(),
            },
          ],
        },
      });

      final WindowsPreparedUpdate prepared = await updater.prepareUpdate(
        manifest: manifest,
        installedVersion: '1.0.29',
        allowedHosts: const <String>{'moonstepdownload.voltz-01.workers.dev'},
        cancelToken: CancellationToken(),
      );

      expect(prepared.mode, UpdateDeliveryMode.differentialChain);
      expect(prepared.requiresVelopackApply, isTrue);
      expect(await prepared.packageOrInstaller.readAsBytes(), equals(full31));
      expect(procCalls.length, 2);
      expect(procCalls[0][0], updateExe.path);
      expect(procCalls[0], contains('patch'));

      final bool launched = await updater.applyAndLaunch(
        prepared: prepared,
        restartAfterApply: true,
      );
      expect(launched, isTrue);
      expect(detachedCalls.single[0], updateExe.path);
      expect(detachedCalls.single, containsAll(<String>['apply', '--silent', '--waitPid']));
    });
  });

  group('Unified UpdateService & UI (critical call protection + progress)', () {
    test('auto-download defaults to enabled; explicit opt-out is preserved', () {
      addTearDown(() {
        // Restore default-on for other tests sharing the in-memory store.
        UpdateService.forTesting().autoDownload = true;
      });
      final UpdateService service = UpdateService.forTesting();
      // Nothing stored yet in a fresh install: automatic inside the app.
      expect(service.autoDownload, isTrue);
      service.autoDownload = false;
      expect(service.autoDownload, isFalse);
      service.autoDownload = true;
      expect(service.autoDownload, isTrue);
    });

    testWidgets('blocks install during active voice call and renders unified differential UI', (WidgetTester tester) async {
      bool voiceActive = true;
      final Uint8List newBytes = base64Decode(_newB64);
      final Uint8List patchBytes = base64Decode(_patchB64);
      final String newSha = crypto.sha256.convert(newBytes).toString();
      final String patchSha = crypto.sha256.convert(patchBytes).toString();
      final File baseApk = File('${tempDir.path}/base_ui.apk')
        ..writeAsBytesSync(base64Decode(_oldB64));

      final _FakeAndroidBridge bridge = _FakeAndroidBridge(
        installed: InstalledAndroidAppInfo(
          packageName: 'com.moonstomper.chat',
          versionName: '1.0.30',
          versionCode: 10158,
          sourceApkPath: baseApk.path,
          sourceApkSize: baseApk.lengthSync(),
          signingCertSha256s: const <String>['abcd'],
          canRequestPackageInstalls: true,
          availableBytes: 500 * 1024 * 1024,
        ),
      );

      final UpdateService service = UpdateService.forTesting(
        isAndroidOverride: true,
        isWindowsOverride: false,
        criticalOperationChecker: () => voiceActive,
        workDirProvider: () async => Directory('${tempDir.path}/svc_work'),
        androidEngine: AndroidUpdateEngine(
          bridge: bridge,
          downloader: ResumableDownloader(
            clientFactory: () => _FakeHttpClient((_) async =>
                http.StreamedResponse(Stream<List<int>>.value(patchBytes), 200)),
          ),
        ),
        manifestFetcher: (_) async => <String, dynamic>{
          'installedVersion': '1.0.30',
          'latestVersion': '9.9.9',
          'isMandatory': true,
          'updateAvailable': true,
          'downloadUrl': 'https://moonstepdownload.voltz-01.workers.dev/mobile',
          'fileSize': 100000000,
          'sha256': newSha,
          'differential': <String, dynamic>{
            'engine': 'bsdiff4',
            'packageId': 'com.moonstomper.chat',
            'signingCertSha256': 'abcd',
            'full': <String, dynamic>{
              'url': 'https://moonstepdownload.voltz-01.workers.dev/android/apks/MoonStomper-9.9.9.apk',
              'size': 100000000,
              'sha256': newSha,
            },
            'patches': <Map<String, dynamic>>[
              <String, dynamic>{
                'fromVersion': '1.0.30',
                'toVersion': '9.9.9',
                'fileName': 'MoonStomper-1.0.30-to-9.9.9.bsdiff',
                'url': 'https://moonstepdownload.voltz-01.workers.dev/android/patches/MoonStomper-1.0.30-to-9.9.9.bsdiff',
                'size': patchBytes.length,
                'sha256': patchSha,
                'targetSha256': newSha,
              },
            ],
          },
        },
      );

      await tester.runAsync(() async {
        await service.checkForUpdates(isManual: true);
        expect(service.status, UpdateStatus.updateAvailable);
        expect(service.deliveryMode, UpdateDeliveryMode.differential);
        expect(service.estimatedBytesSaved, greaterThan(90000000));

        await service.downloadUpdate();
        expect(service.status, UpdateStatus.readyToInstall);

        // Voice call active -> must defer and not launch installer
        final bool blocked = await service.installUpdate();
        expect(blocked, isFalse);
        expect(service.installDeferredForCriticalOp, isTrue);
        expect(bridge.installedPaths, isEmpty);
      });

      await tester.pumpWidget(
        MaterialApp(
          theme: AppTheme.darkTheme,
          home: Scaffold(
            body: SettingsUpdatesTab(
              updateService: service,
              onAutoCheckChanged: (_) {},
              onAutoDownloadChanged: (_) {},
            ),
          ),
        ),
      );

      expect(find.text('DELTA PATCH'), findsOneWidget);
      expect(find.textContaining('Voice call active'), findsOneWidget);
      expect(find.text('Update v9.9.9 Verified & Ready'), findsOneWidget);

      // End voice call -> install proceeds cleanly
      voiceActive = false;
      await tester.runAsync(() async {
        final bool installed = await service.installUpdate();
        expect(installed, isTrue);
        expect(bridge.installedPaths.length, 1);
        service.dispose();
        await bridge.events.close();
      });
    });

    testWidgets('SettingsUpdatesTab inside a Dialog live-updates from downloading to readyToInstall', (WidgetTester tester) async {
      final Uint8List newBytes = base64Decode(_newB64);
      final Uint8List patchBytes = base64Decode(_patchB64);
      final String newSha = crypto.sha256.convert(newBytes).toString();
      final String patchSha = crypto.sha256.convert(patchBytes).toString();
      final File baseApk = File('${tempDir.path}/dialog_base.apk')
        ..writeAsBytesSync(base64Decode(_oldB64));

      final _FakeAndroidBridge bridge = _FakeAndroidBridge(
        installed: InstalledAndroidAppInfo(
          packageName: 'com.moonstomper.chat',
          versionName: '1.0.30',
          versionCode: 10158,
          sourceApkPath: baseApk.path,
          sourceApkSize: baseApk.lengthSync(),
          signingCertSha256s: const <String>['abcd'],
          canRequestPackageInstalls: true,
          availableBytes: 500 * 1024 * 1024,
        ),
      );

      final Completer<void> allowFinish = Completer<void>();
      final UpdateService service = UpdateService.forTesting(
        isAndroidOverride: true,
        isWindowsOverride: false,
        workDirProvider: () async => Directory('${tempDir.path}/dialog_work'),
        androidEngine: AndroidUpdateEngine(
          bridge: bridge,
          downloader: ResumableDownloader(
            clientFactory: () => _FakeHttpClient((http.BaseRequest req) async {
              final StreamController<List<int>> controller =
                  StreamController<List<int>>();
              controller.add(patchBytes.sublist(0, 10));
              unawaited(allowFinish.future.then((_) async {
                controller.add(patchBytes.sublist(10));
                await controller.close();
              }));
              return http.StreamedResponse(
                controller.stream,
                200,
                contentLength: patchBytes.length,
              );
            }),
          ),
        ),
        manifestFetcher: (_) async => <String, dynamic>{
          'installedVersion': '1.0.30',
          'latestVersion': '9.9.9',
          'updateAvailable': true,
          'downloadUrl': 'https://moonstepdownload.voltz-01.workers.dev/mobile',
          'fileSize': newBytes.length,
          'sha256': newSha,
          'differential': <String, dynamic>{
            'engine': 'bsdiff4',
            'packageId': 'com.moonstomper.chat',
            'signingCertSha256': 'abcd',
            'full': <String, dynamic>{
              'url': 'https://moonstepdownload.voltz-01.workers.dev/android/apks/MoonStomper-9.9.9.apk',
              'size': newBytes.length,
              'sha256': newSha,
            },
            'patches': <Map<String, dynamic>>[
              <String, dynamic>{
                'fromVersion': '1.0.30',
                'toVersion': '9.9.9',
                'fileName': 'MoonStomper-1.0.30-to-9.9.9.bsdiff',
                'url': 'https://moonstepdownload.voltz-01.workers.dev/android/patches/MoonStomper-1.0.30-to-9.9.9.bsdiff',
                'size': patchBytes.length,
                'sha256': patchSha,
                'targetSha256': newSha,
              },
            ],
          },
        },
      );
      service.autoDownload = false;
      addTearDown(() async {
        service.autoDownload = true;
        service.dispose();
        await bridge.events.close();
      });

      await tester.runAsync(() => service.checkForUpdates(isManual: true));
      expect(service.status, UpdateStatus.updateAvailable);

      await tester.pumpWidget(
        MaterialApp(
          theme: AppTheme.darkTheme,
          home: Builder(
            builder: (BuildContext context) => Scaffold(
              body: ElevatedButton(
                onPressed: () => showDialog<void>(
                  context: context,
                  builder: (_) => Dialog(
                    child: SizedBox(
                      width: 700,
                      height: 600,
                      child: SettingsUpdatesTab(
                        updateService: service,
                        onAutoCheckChanged: (bool v) => service.autoCheck = v,
                        onAutoDownloadChanged: (bool v) => service.autoDownload = v,
                      ),
                    ),
                  ),
                ),
                child: const Text('Open Updates'),
              ),
            ),
          ),
        ),
      );

      await tester.tap(find.text('Open Updates'));
      await tester.pumpAndSettle();
      expect(find.text('UPDATE AVAILABLE'), findsOneWidget);

      // Trigger download while the dialog stays open; dialog must react without reopening.
      late Future<void> dlFuture;
      await tester.runAsync(() async {
        dlFuture = service.downloadUpdate();
        while (service.downloadedBytes == 0 &&
            service.status == UpdateStatus.downloading) {
          await Future<void>.delayed(const Duration(milliseconds: 5));
        }
      });
      await tester.pump();
      expect(find.text('DOWNLOADING'), findsOneWidget);

      await tester.runAsync(() async {
        allowFinish.complete();
        await dlFuture;
      });
      await tester.pumpAndSettle();

      expect(service.status, UpdateStatus.readyToInstall);
      expect(find.text('READY TO INSTALL'), findsOneWidget);
      expect(find.text('Update v9.9.9 Verified & Ready'), findsOneWidget);
      expect(find.text('Install Update'), findsOneWidget);

      // Manual check while readyToInstall must NOT discard the prepared APK.
      await tester.runAsync(() => service.checkForUpdates(isManual: true));
      await tester.pumpAndSettle();
      expect(service.status, UpdateStatus.readyToInstall);
      expect(find.text('Install Update'), findsOneWidget);
    });

    test('ResumableDownloader reuses already-verified destination file and UpdateService falls back to worker manifest', () async {
      final Uint8List payload = Uint8List.fromList(utf8.encode('ALREADY_VERIFIED_UPDATE_FILE'));
      final String expectedSha = crypto.sha256.convert(payload).toString();
      final File dest = File('${tempDir.path}/verified.apk')..writeAsBytesSync(payload);

      int httpCalls = 0;
      final ResumableDownloader dl = ResumableDownloader(
        clientFactory: () => _FakeHttpClient((_) async {
          httpCalls++;
          return http.StreamedResponse(const Stream<List<int>>.empty(), 500);
        }),
      );
      final ResumableDownloadResult reused = await dl.download(
        url: 'https://moonstepdownload.voltz-01.workers.dev/android/apks/MoonStomper-9.9.9.apk',
        destination: dest,
        allowedHosts: const <String>{'moonstepdownload.voltz-01.workers.dev'},
        expectedSize: payload.length,
        expectedSha256: expectedSha,
      );
      expect(httpCalls, 0);
      expect(reused.sha256, expectedSha);
      expect(reused.bytes, payload.length);

      // Worker fallback activates when primary Render manifest check throws.
      final UpdateService fallbackSvc = UpdateService.forTesting(
        isAndroidOverride: true,
        isWindowsOverride: false,
        manifestFetcher: (_) async => throw Exception('Render timed out'),
        workerManifestFetcher: (String platform, String currentVer) async => <String, dynamic>{
          'installedVersion': currentVer,
          'latestVersion': '9.9.9',
          'updateAvailable': true,
          'downloadUrl': 'https://moonstepdownload.voltz-01.workers.dev/mobile',
          'fileSize': payload.length,
          'sha256': expectedSha,
        },
      );
      fallbackSvc.autoDownload = false;
      addTearDown(() {
        fallbackSvc.autoDownload = true;
        fallbackSvc.dispose();
      });

      await fallbackSvc.checkForUpdates(isManual: true);
      expect(fallbackSvc.status, UpdateStatus.updateAvailable);
      expect(fallbackSvc.manifest?.latestVersion, '9.9.9');
    });
  });
}
