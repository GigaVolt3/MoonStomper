import 'dart:async';
import 'dart:io';
import 'dart:isolate';
import 'dart:typed_data';

import 'bzip2_decoder.dart';

/// Exception thrown when a BSDIFF40 patch file is invalid or incompatible.
class BsdiffException implements Exception {
  final String message;
  const BsdiffException(this.message);

  @override
  String toString() => 'BsdiffException: $message';
}

/// Applies standard BSDIFF40 binary patches (`bsdiff 4.3` / `bsdiff4` compatible)
/// using streaming bzip2 decompression and buffered file I/O in a background isolate.
class BsdiffPatcher {
  BsdiffPatcher._();

  static const String magicHeader = 'BSDIFF40';
  static const int headerSize = 32;
  static const int _chunkSize = 262144; // 256 KB streaming chunks

  /// Decodes a BSDIFF40 8-byte sign-magnitude little-endian 64-bit integer.
  static int decodeOfft(Uint8List buf, [int offset = 0]) {
    int y = buf[offset + 7] & 0x7F;
    for (int i = 6; i >= 0; i--) {
      y = (y * 256) + buf[offset + i];
    }
    if ((buf[offset + 7] & 0x80) != 0) {
      y = -y;
    }
    return y;
  }

  /// Encodes a signed integer into BSDIFF40 8-byte sign-magnitude little-endian format.
  static Uint8List encodeOfft(int value) {
    final Uint8List out = Uint8List(8);
    int y = value < 0 ? -value : value;
    for (int i = 0; i < 8; i++) {
      out[i] = y & 0xFF;
      y >>= 8;
    }
    if (value < 0) {
      out[7] |= 0x80;
    }
    return out;
  }

  /// Reads and validates the 32-byte BSDIFF40 header.
  static ({int ctrlLen, int diffLen, int newSize}) readHeader(
    Uint8List header,
    int totalPatchSize,
  ) {
    if (header.length < headerSize) {
      throw const BsdiffException('Patch file is smaller than 32-byte BSDIFF40 header');
    }
    final String magic = String.fromCharCodes(header.sublist(0, 8));
    if (magic != magicHeader) {
      throw BsdiffException('Invalid patch header magic "$magic"; expected $magicHeader');
    }
    final int ctrlLen = decodeOfft(header, 8);
    final int diffLen = decodeOfft(header, 16);
    final int newSize = decodeOfft(header, 24);

    if (ctrlLen < 0 || diffLen < 0 || newSize < 0) {
      throw const BsdiffException('Corrupt BSDIFF40 header: negative section length');
    }
    if (headerSize + ctrlLen + diffLen > totalPatchSize) {
      throw const BsdiffException('Truncated BSDIFF40 patch file');
    }
    return (ctrlLen: ctrlLen, diffLen: diffLen, newSize: newSize);
  }

  /// Applies [patchFile] on top of [oldFile] to produce [newFile] in a background isolate.
  /// Reports progress in `[0.0, 1.0]` via [onProgress] and supports cooperative cancellation
  /// via [isCancelled].
  static Future<void> applyPatch({
    required File oldFile,
    required File patchFile,
    required File newFile,
    void Function(double progress, int writtenBytes, int totalBytes)? onProgress,
    bool Function()? isCancelled,
  }) async {
    if (isCancelled != null && isCancelled()) {
      throw const BsdiffException('Patch reconstruction cancelled');
    }
    if (!await oldFile.exists()) {
      throw BsdiffException('Base file does not exist: ${oldFile.path}');
    }
    if (!await patchFile.exists()) {
      throw BsdiffException('Patch file does not exist: ${patchFile.path}');
    }

    if (newFile.parent.existsSync() == false) {
      await newFile.parent.create(recursive: true);
    }

    final ReceivePort progressPort = ReceivePort();
    SendPort? cancelSendPort;
    Timer? cancelPoller;

    final Completer<void> completer = Completer<void>();

    final StreamSubscription<dynamic> sub = progressPort.listen((dynamic msg) {
      if (msg is SendPort) {
        cancelSendPort = msg;
        if (isCancelled != null) {
          if (isCancelled()) {
            cancelSendPort?.send('cancel');
          } else {
            cancelPoller = Timer.periodic(const Duration(milliseconds: 50), (_) {
              if (isCancelled()) {
                cancelSendPort?.send('cancel');
                cancelPoller?.cancel();
              }
            });
          }
        }
      } else if (msg is List<dynamic> && msg.length == 3 && msg[0] == 'progress') {
        final int written = msg[1] as int;
        final int total = msg[2] as int;
        final double pct = total > 0 ? (written / total).clamp(0.0, 1.0) : 0.0;
        onProgress?.call(pct, written, total);
      } else if (msg == 'done') {
        if (!completer.isCompleted) completer.complete();
      } else if (msg is List<dynamic> && msg.length == 2 && msg[0] == 'error') {
        if (!completer.isCompleted) {
          completer.completeError(BsdiffException(msg[1].toString()));
        }
      }
    });

    try {
      await Isolate.spawn(
        _patchIsolateEntry,
        <Object>[
          oldFile.path,
          patchFile.path,
          newFile.path,
          progressPort.sendPort,
        ],
      );
      await completer.future;
    } finally {
      cancelPoller?.cancel();
      await sub.cancel();
      progressPort.close();
    }
  }

  /// Synchronous patch application helper (used inside the worker isolate and unit tests).
  static void applyPatchSync({
    required File oldFile,
    required File patchFile,
    required File newFile,
    void Function(int writtenBytes, int totalBytes)? onProgress,
    bool Function()? isCancelled,
  }) {
    final int patchSize = patchFile.lengthSync();
    final RandomAccessFile patchRaf = patchFile.openSync(mode: FileMode.read);
    final RandomAccessFile oldRaf = oldFile.openSync(mode: FileMode.read);
    final int oldSize = oldFile.lengthSync();

    final File tmpOutput = File('${newFile.path}.reconstruct.tmp');
    if (tmpOutput.existsSync()) {
      tmpOutput.deleteSync();
    }
    final RandomAccessFile outRaf = tmpOutput.openSync(mode: FileMode.write);

    bool success = false;
    try {
      final Uint8List header = Uint8List(headerSize);
      if (patchRaf.readIntoSync(header) != headerSize) {
        throw const BsdiffException('Failed to read 32-byte BSDIFF40 header');
      }
      final ({int ctrlLen, int diffLen, int newSize}) hdr =
          readHeader(header, patchSize);

      final int ctrlStart = headerSize;
      final int diffStart = ctrlStart + hdr.ctrlLen;
      final int extraStart = diffStart + hdr.diffLen;

      final RandomAccessFile ctrlRaf = patchFile.openSync(mode: FileMode.read);
      final RandomAccessFile diffRaf = patchFile.openSync(mode: FileMode.read);
      final RandomAccessFile extraRaf = patchFile.openSync(mode: FileMode.read);

      try {
        final StreamingBZip2Reader ctrlStream =
            StreamingBZip2Reader(ctrlRaf, ctrlStart, diffStart);
        final StreamingBZip2Reader diffStream =
            StreamingBZip2Reader(diffRaf, diffStart, extraStart);
        final StreamingBZip2Reader extraStream =
            StreamingBZip2Reader(extraRaf, extraStart, patchSize);

        final Uint8List diffBuf = Uint8List(_chunkSize);
        final Uint8List oldBuf = Uint8List(_chunkSize);
        final Uint8List extraBuf = Uint8List(_chunkSize);

        int oldPos = 0;
        int newPos = 0;
        int lastReportedBytes = 0;

        while (newPos < hdr.newSize) {
          if (isCancelled != null && isCancelled()) {
            throw const BsdiffException('Patch reconstruction cancelled');
          }

          final Uint8List ctrlRaw = ctrlStream.readExact(24);
          final int addLen = decodeOfft(ctrlRaw, 0);
          final int copyLen = decodeOfft(ctrlRaw, 8);
          final int seekOff = decodeOfft(ctrlRaw, 16);

          if (addLen < 0 || copyLen < 0) {
            throw const BsdiffException('Corrupt BSDIFF40 control block: negative length');
          }
          if (newPos + addLen > hdr.newSize) {
            throw const BsdiffException('Corrupt BSDIFF40 patch: addLen exceeds target size');
          }

          int remainingAdd = addLen;
          while (remainingAdd > 0) {
            if (isCancelled != null && isCancelled()) {
              throw const BsdiffException('Patch reconstruction cancelled');
            }
            final int step = remainingAdd < _chunkSize ? remainingAdd : _chunkSize;
            int gotDiff = 0;
            while (gotDiff < step) {
              final int n = diffStream.readInto(diffBuf, gotDiff, step - gotDiff);
              if (n <= 0) {
                throw const BsdiffException('Truncated BSDIFF40 diff stream');
              }
              gotDiff += n;
            }

            if (oldPos >= 0 && oldPos < oldSize) {
              final int availOld = oldSize - oldPos;
              final int toReadOld = step < availOld ? step : availOld;
              oldRaf.setPositionSync(oldPos);
              int readOld = 0;
              while (readOld < toReadOld) {
                final int r = oldRaf.readIntoSync(oldBuf, readOld, toReadOld - readOld);
                if (r <= 0) break;
                readOld += r;
              }
              for (int i = 0; i < readOld; i++) {
                diffBuf[i] = (diffBuf[i] + oldBuf[i]) & 0xFF;
              }
            } else if (oldPos < 0 && oldPos + step > 0) {
              for (int i = 0; i < step; i++) {
                final int idx = oldPos + i;
                if (idx >= 0 && idx < oldSize) {
                  oldRaf.setPositionSync(idx);
                  final int b = oldRaf.readByteSync();
                  if (b >= 0) {
                    diffBuf[i] = (diffBuf[i] + b) & 0xFF;
                  }
                }
              }
            }

            outRaf.writeFromSync(diffBuf, 0, step);
            newPos += step;
            oldPos += step;
            remainingAdd -= step;

            if (newPos - lastReportedBytes >= _chunkSize || newPos == hdr.newSize) {
              lastReportedBytes = newPos;
              onProgress?.call(newPos, hdr.newSize);
            }
          }

          if (newPos + copyLen > hdr.newSize) {
            throw const BsdiffException('Corrupt BSDIFF40 patch: copyLen exceeds target size');
          }

          int remainingCopy = copyLen;
          while (remainingCopy > 0) {
            if (isCancelled != null && isCancelled()) {
              throw const BsdiffException('Patch reconstruction cancelled');
            }
            final int step = remainingCopy < _chunkSize ? remainingCopy : _chunkSize;
            int gotExtra = 0;
            while (gotExtra < step) {
              final int n = extraStream.readInto(extraBuf, gotExtra, step - gotExtra);
              if (n <= 0) {
                throw const BsdiffException('Truncated BSDIFF40 extra stream');
              }
              gotExtra += n;
            }
            outRaf.writeFromSync(extraBuf, 0, step);
            newPos += step;
            remainingCopy -= step;

            if (newPos - lastReportedBytes >= _chunkSize || newPos == hdr.newSize) {
              lastReportedBytes = newPos;
              onProgress?.call(newPos, hdr.newSize);
            }
          }

          oldPos += seekOff;
        }

        ctrlStream.verifyEndOfStream();
        diffStream.verifyEndOfStream();
        extraStream.verifyEndOfStream();
        outRaf.flushSync();
        success = true;
      } finally {
        try { ctrlRaf.closeSync(); } catch (_) {}
        try { diffRaf.closeSync(); } catch (_) {}
        try { extraRaf.closeSync(); } catch (_) {}
      }
    } finally {
      try { patchRaf.closeSync(); } catch (_) {}
      try { oldRaf.closeSync(); } catch (_) {}
      try { outRaf.closeSync(); } catch (_) {}
      if (!success) {
        try {
          if (tmpOutput.existsSync()) tmpOutput.deleteSync();
        } catch (_) {}
      }
    }

    if (newFile.existsSync()) {
      newFile.deleteSync();
    }
    tmpOutput.renameSync(newFile.path);
  }

  static void _patchIsolateEntry(List<Object> args) {
    final String oldPath = args[0] as String;
    final String patchPath = args[1] as String;
    final String newPath = args[2] as String;
    final SendPort mainPort = args[3] as SendPort;

    bool cancelled = false;
    final ReceivePort cancelRx = ReceivePort();
    cancelRx.listen((dynamic msg) {
      if (msg == 'cancel') cancelled = true;
    });
    mainPort.send(cancelRx.sendPort);

    try {
      applyPatchSync(
        oldFile: File(oldPath),
        patchFile: File(patchPath),
        newFile: File(newPath),
        onProgress: (int written, int total) {
          mainPort.send(<Object>['progress', written, total]);
        },
        isCancelled: () => cancelled,
      );
      mainPort.send('done');
    } catch (e) {
      mainPort.send(<Object>['error', e.toString()]);
    } finally {
      cancelRx.close();
    }
  }
}
