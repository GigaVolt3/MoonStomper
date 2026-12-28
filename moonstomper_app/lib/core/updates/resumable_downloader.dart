import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:crypto/crypto.dart' as crypto;
import 'package:http/http.dart' as http;

import '../security/url_policy.dart';

class CancellationToken {
  bool _cancelled = false;
  final List<void Function()> _listeners = <void Function()>[];

  bool get isCancelled => _cancelled;

  void cancel() {
    if (_cancelled) return;
    _cancelled = true;
    for (final void Function() fn in List<void Function()>.from(_listeners)) {
      try {
        fn();
      } catch (_) {}
    }
    _listeners.clear();
  }

  void addListener(void Function() fn) {
    if (_cancelled) {
      fn();
    } else {
      _listeners.add(fn);
    }
  }

  void removeListener(void Function() fn) {
    _listeners.remove(fn);
  }
}

class ResumableDownloadException implements Exception {
  final String message;
  final bool isCancelled;
  final bool isRetryable;
  final int? statusCode;
  final Duration? retryAfter;

  const ResumableDownloadException(
    this.message, {
    this.isCancelled = false,
    this.isRetryable = false,
    this.statusCode,
    this.retryAfter,
  });

  @override
  String toString() => message;
}

class ResumableDownloadResult {
  final File file;
  final int bytes;
  final String sha256;
  final bool resumed;

  const ResumableDownloadResult({
    required this.file,
    required this.bytes,
    required this.sha256,
    required this.resumed,
  });
}

/// Streams files to disk with HTTP Range resume, exponential backoff retries,
/// URL allowlist enforcement (including redirects), size limits, and SHA-256 verification.
class ResumableDownloader {
  ResumableDownloader({
    http.Client Function()? clientFactory,
    Duration Function(int attempt, Duration? retryAfter)? backoffDelay,
    this.maxRetries = 3,
    this.maxDownloadBytes = 512 * 1024 * 1024,
    this.requestTimeout = const Duration(seconds: 20),
  })  : _clientFactory = clientFactory ?? http.Client.new,
        _backoffDelay = backoffDelay ?? _defaultBackoff;

  final http.Client Function() _clientFactory;
  final Duration Function(int attempt, Duration? retryAfter) _backoffDelay;
  final int maxRetries;
  final int maxDownloadBytes;
  final Duration requestTimeout;

  static Duration _defaultBackoff(int attempt, Duration? retryAfter) {
    if (retryAfter != null && retryAfter.inMilliseconds > 0) {
      final int cappedMs = retryAfter.inMilliseconds.clamp(500, 30000);
      return Duration(milliseconds: cappedMs);
    }
    final int ms = 600 * (1 << (attempt - 1));
    return Duration(milliseconds: ms.clamp(500, 8000));
  }

  static bool isValidSha256(String? value) {
    if (value == null) return false;
    final String normalized = value.trim().toLowerCase();
    return RegExp(r'^[0-9a-f]{64}$').hasMatch(normalized);
  }

  Future<ResumableDownloadResult> download({
    required String url,
    required File destination,
    required Set<String> allowedHosts,
    int? expectedSize,
    String? expectedSha256,
    bool requireSha256 = false,
    void Function(int receivedBytes, int totalBytes)? onProgress,
    CancellationToken? cancelToken,
  }) async {
    if (!UrlPolicy.isAllowedUpdateUrl(url, allowedHosts: allowedHosts)) {
      throw const ResumableDownloadException(
        'Refusing update download from an untrusted URL; https on an allowlisted host is required.',
      );
    }
    if (requireSha256 && !isValidSha256(expectedSha256)) {
      throw const ResumableDownloadException(
        'This update could not be checked because it is missing a valid SHA-256 checksum, so it was not installed.',
      );
    }
    if (expectedSize != null && expectedSize > maxDownloadBytes) {
      throw const ResumableDownloadException(
        'Update artifact exceeds maximum allowed download size.',
      );
    }

    if (!destination.parent.existsSync()) {
      await destination.parent.create(recursive: true);
    }

    final File partFile = File('${destination.path}.part');
    final File metaFile = File('${destination.path}.part.meta');

    // Reuse an already-downloaded file when a cryptographic SHA-256 is given and matches.
    final String? normalizedExpectedSha =
        expectedSha256 != null && expectedSha256.trim().isNotEmpty
            ? expectedSha256.trim().toLowerCase()
            : null;
    if (normalizedExpectedSha != null && await destination.exists()) {
      final int existingDestSize = await destination.length();
      if (existingDestSize > 0 &&
          (expectedSize == null || expectedSize <= 0 || existingDestSize == expectedSize)) {
        final String existingSha = await computeFileSha256(destination);
        if (existingSha == normalizedExpectedSha) {
          onProgress?.call(existingDestSize, existingDestSize);
          await _safeDelete(partFile);
          await _safeDelete(metaFile);
          return ResumableDownloadResult(
            file: destination,
            bytes: existingDestSize,
            sha256: existingSha,
            resumed: false,
          );
        }
      }
    }

    // Reset partial file if metadata does not match this target URL/size/digest.
    if (await partFile.exists()) {
      final bool matchesMeta =
          await _metaMatches(metaFile, url, expectedSha256, expectedSize);
      if (!matchesMeta) {
        await _safeDelete(partFile);
        await _safeDelete(metaFile);
      }
    }

    int attempt = 0;
    bool didResume = false;

    while (true) {
      if (cancelToken?.isCancelled == true) {
        throw const ResumableDownloadException('Download cancelled', isCancelled: true);
      }

      attempt++;
      final http.Client client = _clientFactory();
      void closeClientOnCancel() {
        try {
          client.close();
        } catch (_) {}
      }
      cancelToken?.addListener(closeClientOnCancel);

      try {
        int existingBytes = await partFile.exists() ? await partFile.length() : 0;
        if (expectedSize != null && expectedSize > 0 && existingBytes > expectedSize) {
          await _safeDelete(partFile);
          existingBytes = 0;
        }
        if (existingBytes > 0 && expectedSize != null && existingBytes == expectedSize) {
          // Partial file already matches expected byte count — verify hash below.
          onProgress?.call(existingBytes, existingBytes);
          break;
        }

        final Uri uri = Uri.parse(url);
        final http.Request req = http.Request('GET', uri);
        if (existingBytes > 0) {
          req.headers['Range'] = 'bytes=$existingBytes-';
        }

        final http.StreamedResponse res =
            await client.send(req).timeout(requestTimeout);

        final Uri servedUrl = res.request?.url ?? uri;
        if (!UrlPolicy.isAllowedUpdateUrl(servedUrl.toString(), allowedHosts: allowedHosts)) {
          throw const ResumableDownloadException(
            'Refusing update download redirected to an untrusted URL.',
          );
        }

        if (res.statusCode == 416) {
          await _safeDelete(partFile);
          await _safeDelete(metaFile);
          if (attempt <= maxRetries) continue;
          throw const ResumableDownloadException(
            'Range request failed (HTTP 416) after resetting partial file.',
            statusCode: 416,
          );
        }

        if (res.statusCode == 429 || (res.statusCode >= 500 && res.statusCode < 600)) {
          final Duration? retryAfter = _parseRetryAfter(res.headers['retry-after']);
          throw ResumableDownloadException(
            'Upstream server returned HTTP ${res.statusCode}',
            isRetryable: true,
            statusCode: res.statusCode,
            retryAfter: retryAfter,
          );
        }

        if (res.statusCode != 200 && res.statusCode != 206) {
          throw ResumableDownloadException(
            'Download failed with HTTP ${res.statusCode}',
            statusCode: res.statusCode,
          );
        }

        bool appendMode = false;
        int startOffset = 0;
        int totalBytes = expectedSize ?? 0;

        if (res.statusCode == 206 && existingBytes > 0) {
          final ({int start, int? total})? range =
              _parseContentRange(res.headers['content-range']);
          if (range != null && range.start == existingBytes) {
            appendMode = true;
            startOffset = existingBytes;
            didResume = true;
            if (range.total != null && range.total! > 0) {
              totalBytes = range.total!;
            }
          } else {
            await _safeDelete(partFile);
            existingBytes = 0;
          }
        } else if (res.statusCode == 200) {
          if (existingBytes > 0) {
            await _safeDelete(partFile);
          }
          if (res.contentLength != null && res.contentLength! > 0) {
            totalBytes = res.contentLength!;
          }
        }

        if (totalBytes > maxDownloadBytes) {
          throw const ResumableDownloadException(
            'Update artifact is larger than the allowed size.',
          );
        }

        await _writeMeta(metaFile, url, expectedSha256, totalBytes);

        final IOSink sink = partFile.openWrite(
          mode: appendMode ? FileMode.append : FileMode.write,
        );
        int receivedBytes = startOffset;
        try {
          await for (final List<int> chunk in res.stream.timeout(requestTimeout)) {
            if (cancelToken?.isCancelled == true) {
              throw const ResumableDownloadException(
                'Download cancelled',
                isCancelled: true,
              );
            }
            receivedBytes += chunk.length;
            if (receivedBytes > maxDownloadBytes) {
              await _safeDelete(partFile);
              await _safeDelete(metaFile);
              throw const ResumableDownloadException(
                'Update artifact is larger than the allowed size.',
              );
            }
            sink.add(chunk);
            onProgress?.call(receivedBytes, totalBytes > 0 ? totalBytes : receivedBytes);
          }
          await sink.flush();
        } finally {
          await sink.close();
        }

        final int expectedCheckSize =
            (expectedSize != null && expectedSize > 0) ? expectedSize : totalBytes;
        if (expectedCheckSize > 0 && receivedBytes < expectedCheckSize) {
          throw ResumableDownloadException(
            'Download ended prematurely ($receivedBytes / $expectedCheckSize bytes)',
            isRetryable: true,
          );
        }
        break;
      } on ResumableDownloadException catch (e) {
        if (e.isCancelled || !e.isRetryable || attempt > maxRetries) {
          rethrow;
        }
        await Future<void>.delayed(_backoffDelay(attempt, e.retryAfter));
      } on TimeoutException catch (e) {
        if (cancelToken?.isCancelled == true) {
          throw const ResumableDownloadException('Download cancelled', isCancelled: true);
        }
        if (attempt > maxRetries) {
          throw ResumableDownloadException('Download timed out: $e');
        }
        await Future<void>.delayed(_backoffDelay(attempt, null));
      } on SocketException catch (e) {
        if (cancelToken?.isCancelled == true) {
          throw const ResumableDownloadException('Download cancelled', isCancelled: true);
        }
        if (attempt > maxRetries) {
          throw ResumableDownloadException('Network error: ${e.message}');
        }
        await Future<void>.delayed(_backoffDelay(attempt, null));
      } on http.ClientException catch (e) {
        if (cancelToken?.isCancelled == true) {
          throw const ResumableDownloadException('Download cancelled', isCancelled: true);
        }
        if (attempt > maxRetries) {
          throw ResumableDownloadException('HTTP client error: ${e.message}');
        }
        await Future<void>.delayed(_backoffDelay(attempt, null));
      } finally {
        cancelToken?.removeListener(closeClientOnCancel);
        client.close();
      }
    }

    if (cancelToken?.isCancelled == true) {
      throw const ResumableDownloadException('Download cancelled', isCancelled: true);
    }

    final int actualSize = await partFile.length();
    if (expectedSize != null && expectedSize > 0 && actualSize != expectedSize) {
      await _safeDelete(partFile);
      await _safeDelete(metaFile);
      throw ResumableDownloadException(
        'Downloaded file size mismatch: expected $expectedSize bytes, got $actualSize',
      );
    }

    final String actualSha256 = await computeFileSha256(partFile);
    if (expectedSha256 != null && expectedSha256.trim().isNotEmpty) {
      final String normalized = expectedSha256.trim().toLowerCase();
      if (actualSha256 != normalized) {
        await _safeDelete(partFile);
        await _safeDelete(metaFile);
        throw ResumableDownloadException(
          'SHA-256 integrity check failed. Expected $normalized, got $actualSha256',
        );
      }
    }

    if (await destination.exists()) {
      await destination.delete();
    }
    await partFile.rename(destination.path);
    await _safeDelete(metaFile);

    return ResumableDownloadResult(
      file: destination,
      bytes: actualSize,
      sha256: actualSha256,
      resumed: didResume,
    );
  }

  static Future<String> computeFileSha256(File file) async {
    final _DigestAccumulator sink = _DigestAccumulator();
    final ByteConversionSink hasher = crypto.sha256.startChunkedConversion(sink);
    await for (final List<int> chunk in file.openRead()) {
      hasher.add(chunk);
    }
    hasher.close();
    return sink.digest!.toString().toLowerCase();
  }

  static ({int start, int? total})? _parseContentRange(String? header) {
    if (header == null || header.isEmpty) return null;
    final RegExpMatch? m =
        RegExp(r'^bytes\s+(\d+)-(\d+)/(\d+|\*)$', caseSensitive: false)
            .firstMatch(header.trim());
    if (m == null) return null;
    final int? start = int.tryParse(m.group(1)!);
    final int? total = m.group(3) == '*' ? null : int.tryParse(m.group(3)!);
    if (start == null) return null;
    return (start: start, total: total);
  }

  static Duration? _parseRetryAfter(String? header) {
    if (header == null || header.isEmpty) return null;
    final int? secs = int.tryParse(header.trim());
    if (secs != null && secs > 0) {
      return Duration(seconds: secs);
    }
    return null;
  }

  static Future<bool> _metaMatches(
    File metaFile,
    String url,
    String? sha256,
    int? expectedSize,
  ) async {
    try {
      if (!await metaFile.exists()) return false;
      final dynamic raw = jsonDecode(await metaFile.readAsString());
      if (raw is! Map<String, dynamic>) return false;
      if (raw['url']?.toString() != url) return false;
      final String metaSha = raw['sha256']?.toString().toLowerCase() ?? '';
      final String wantSha = sha256?.trim().toLowerCase() ?? '';
      if (wantSha.isNotEmpty && metaSha != wantSha) {
        return false;
      }
      final int metaTotal = (raw['totalBytes'] as num?)?.toInt() ?? 0;
      if (expectedSize != null &&
          expectedSize > 0 &&
          metaTotal > 0 &&
          metaTotal != expectedSize) {
        return false;
      }
      return true;
    } catch (_) {
      return false;
    }
  }

  static Future<void> _writeMeta(
    File metaFile,
    String url,
    String? sha256,
    int totalBytes,
  ) async {
    try {
      await metaFile.writeAsString(
        jsonEncode(<String, dynamic>{
          'url': url,
          'sha256': sha256?.trim().toLowerCase() ?? '',
          'totalBytes': totalBytes,
          'updatedAt': DateTime.now().toIso8601String(),
        }),
        flush: true,
      );
    } catch (_) {}
  }

  static Future<void> _safeDelete(File file) async {
    try {
      if (await file.exists()) await file.delete();
    } catch (_) {}
  }
}

class _DigestAccumulator implements Sink<crypto.Digest> {
  crypto.Digest? digest;

  @override
  void add(crypto.Digest data) {
    digest = data;
  }

  @override
  void close() {}
}
