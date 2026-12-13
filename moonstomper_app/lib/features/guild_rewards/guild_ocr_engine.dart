import 'dart:async';
import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:flutter_inappwebview/flutter_inappwebview.dart';

import '../../core/api/api_client.dart';

/// Result of reading + submitting one screenshot on this device.
class OcrOutcome {
  const OcrOutcome.ok({required this.reportId, this.status = '', this.duplicate = false})
      : ok = true,
        code = '',
        message = '';
  const OcrOutcome.fail({required this.code, required this.message})
      : ok = false,
        reportId = '',
        status = '',
        duplicate = false;

  final bool ok;
  final String reportId;
  final String status;
  final bool duplicate;
  final String code;
  final String message;
}

/// Reads guild screenshots on the device, exactly like the website does.
///
/// A hidden WebView loads `/guild-ocr-worker.html` from the MoonStomper server.
/// That page runs Tesseract (WebAssembly) in the WebView, follows the server's
/// step protocol, flattens the unread parts of the image, compresses it to
/// WebP and posts it to `/api/guilds/:id/activity/reports/ocr`: the same
/// backend path as the website, so rules, anti-fake checks and storage match.
/// The bearer token is passed to the page in memory only.
class GuildOcrEngine {
  GuildOcrEngine._();
  static final GuildOcrEngine instance = GuildOcrEngine._();

  HeadlessInAppWebView? _web;
  InAppWebViewController? _controller;
  Completer<void>? _ready;
  void Function(OcrProgress)? _onProgress;
  bool _busy = false;
  Timer? _idleTimer;

  /// The hidden WebView (Tesseract engine, workers, image canvases) holds a lot of
  /// memory, so it is freed shortly after each read. A quick retake within this
  /// window reuses it; otherwise it is released and restarts on the next read.
  static const Duration idleRelease = Duration(seconds: 45);

  /// Test hooks only (the probe harness points the engine at a local server).
  String? baseUrlOverride;
  String? tokenOverride;

  bool get isBusy => _busy;

  Future<void> _ensure() async {
    if (_controller != null && _ready != null && _ready!.isCompleted) return;
    if (_ready != null && !_ready!.isCompleted) {
      await _ready!.future.timeout(const Duration(seconds: 45));
      return;
    }
    final ready = Completer<void>();
    _ready = ready;
    final base = (baseUrlOverride ?? ApiClient.instance.baseUrl).replaceAll(RegExp(r'/+$'), '');
    _web = HeadlessInAppWebView(
      initialUrlRequest: URLRequest(url: WebUri(kDebugMode ? '$base/guild-ocr-worker.html#ocrdebug' : '$base/guild-ocr-worker.html')),
      initialSettings: InAppWebViewSettings(
        javaScriptEnabled: true,
        cacheEnabled: true,
        isInspectable: kDebugMode,
        mediaPlaybackRequiresUserGesture: true,
      ),
      onConsoleMessage: (c, m) {
        if (kDebugMode) debugPrint('OCRJS ${m.messageLevel}: ${m.message}');
      },
      onWebViewCreated: (c) {
        _controller = c;
        c.addJavaScriptHandler(
          handlerName: 'ocrReady',
          callback: (_) {
            if (!ready.isCompleted) ready.complete();
            return null;
          },
        );
        c.addJavaScriptHandler(
          handlerName: 'ocrProgress',
          callback: (args) {
            if (args.isNotEmpty && args.first is Map) {
              _onProgress?.call(OcrProgress.fromJson(Map<String, dynamic>.from(args.first as Map)));
            }
            return null;
          },
        );
      },
      onReceivedError: (c, req, err) {
        if (req.isForMainFrame ?? false) {
          if (!ready.isCompleted) ready.completeError(StateError(err.description));
        }
      },
    );
    await _web!.run();
    try {
      await ready.future.timeout(const Duration(seconds: 45));
    } catch (e) {
      await dispose();
      rethrow;
    }
  }

  /// Reads [bytes] on this device and submits it. Never throws.
  Future<OcrOutcome> readAndSubmit({
    required String guildId,
    required List<int> bytes,
    required String filename,
    void Function(OcrProgress)? onProgress,
  }) async {
    if (_busy) {
      return const OcrOutcome.fail(code: 'BUSY', message: 'Another screenshot is still being read.');
    }
    _idleTimer?.cancel();
    _busy = true;
    _onProgress = onProgress;
    try {
      onProgress?.call(const OcrProgress(phase: 'loading'));
      try {
        await _ensure();
      } catch (_) {
        return const OcrOutcome.fail(
          code: 'ENGINE_UNAVAILABLE',
          message: "Couldn't start the screenshot reader. Check your connection and try again.",
        );
      }
      final token = tokenOverride ?? ApiClient.instance.authToken;
      if (token == null || token.isEmpty) {
        return const OcrOutcome.fail(code: 'NO_AUTH', message: 'Sign in again, then retry.');
      }
      final mime = filename.toLowerCase().endsWith('.jpg') || filename.toLowerCase().endsWith('.jpeg')
          ? 'image/jpeg'
          : filename.toLowerCase().endsWith('.webp')
              ? 'image/webp'
              : 'image/png';
      final res = await _controller!.callAsyncJavaScript(
        functionBody: 'return await window.__ocrRun({token, guildId, imageBase64, filename, mime});',
        arguments: <String, dynamic>{
          'token': token,
          'guildId': guildId,
          'imageBase64': base64Encode(bytes),
          'filename': filename,
          'mime': mime,
        },
      );
      if (res == null || res.error != null || res.value is! Map) {
        return const OcrOutcome.fail(code: 'READ_FAILED', message: 'Reading failed. Try again with the full screenshot.');
      }
      final m = Map<String, dynamic>.from(res.value as Map);
      if (m['ok'] == true) {
        return OcrOutcome.ok(
          reportId: '${m['reportId'] ?? ''}',
          status: '${m['status'] ?? ''}',
          duplicate: m['duplicate'] == true,
        );
      }
      return OcrOutcome.fail(
        code: '${m['code'] ?? 'READ_FAILED'}',
        message: '${m['message'] ?? 'Reading failed. Try again with the full screenshot.'}',
      );
    } catch (_) {
      return const OcrOutcome.fail(code: 'READ_FAILED', message: 'Reading failed. Try again with the full screenshot.');
    } finally {
      _onProgress = null;
      _busy = false;
      _idleTimer?.cancel();
      _idleTimer = Timer(idleRelease, () => unawaited(dispose()));
    }
  }

  /// Frees the hidden WebView (the engine restarts on the next screenshot).
  Future<void> dispose() async {
    if (_busy) return;
    _idleTimer?.cancel();
    _idleTimer = null;
    final web = _web;
    _web = null;
    _controller = null;
    _ready = null;
    try {
      await web?.dispose();
    } catch (_) {}
  }
}

/// Progress from the reader page: loading, reading (round/done/total), uploading.
class OcrProgress {
  const OcrProgress({required this.phase, this.round = 0, this.done = 0, this.total = 0});

  factory OcrProgress.fromJson(Map<String, dynamic> j) => OcrProgress(
        phase: '${j['phase'] ?? ''}',
        round: (j['round'] as num?)?.toInt() ?? 0,
        done: (j['done'] as num?)?.toInt() ?? 0,
        total: (j['total'] as num?)?.toInt() ?? 0,
      );

  final String phase;
  final int round;
  final int done;
  final int total;

  String get label {
    switch (phase) {
      case 'loading':
        return 'Getting ready…';
      case 'reading':
        return total > 0 ? 'Reading your screenshot… step $round, $done of $total' : 'Reading your screenshot…';
      case 'uploading':
        return 'Saving a small copy…';
      default:
        return 'Working…';
    }
  }
}
