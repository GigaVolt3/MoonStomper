import 'dart:io';
import 'dart:typed_data';

/// Error thrown when a bzip2 compressed stream is malformed or corrupt.
class BZip2FormatException implements Exception {
  final String message;
  const BZip2FormatException(this.message);

  @override
  String toString() => 'BZip2FormatException: $message';
}

/// Buffered bit reader backed by a bounded slice of a [RandomAccessFile].
class _SliceBitReader {
  _SliceBitReader(this._raf, this._startOffset, this._endOffset)
      : _pos = _startOffset;

  final RandomAccessFile _raf;
  final int _startOffset;
  final int _endOffset;
  final Uint8List _buf = Uint8List(65536);

  int _pos;
  int _bufOffset = 0;
  int _bufLen = 0;
  int _bitBuffer = 0;
  int _bitCount = 0;

  int get bytesConsumed =>
      (_pos - _startOffset) - (_bufLen - _bufOffset) - (_bitCount >> 3);

  bool get isAtSliceEnd =>
      _pos >= _endOffset && _bufOffset >= _bufLen && _bitCount == 0;

  int _readByteSync() {
    if (_bufOffset >= _bufLen) {
      final int remaining = _endOffset - _pos;
      if (remaining <= 0) {
        throw const BZip2FormatException('Unexpected end of bzip2 stream');
      }
      final int toRead = remaining < _buf.length ? remaining : _buf.length;
      _raf.setPositionSync(_pos);
      final int read = _raf.readIntoSync(_buf, 0, toRead);
      if (read <= 0) {
        throw const BZip2FormatException('Failed to read bzip2 input slice');
      }
      _pos += read;
      _bufOffset = 0;
      _bufLen = read;
    }
    return _buf[_bufOffset++];
  }

  static const int _u32Mask = 0xffffffff;

  int readBits(int n) {
    while (_bitCount < n) {
      _bitBuffer = ((_bitBuffer << 8) | _readByteSync()) & _u32Mask;
      _bitCount += 8;
    }
    final int shift = _bitCount - n;
    final int val = (_bitBuffer >> shift) & ((1 << n) - 1);
    _bitCount = shift;
    _bitBuffer &= (1 << shift) - 1;
    return val;
  }

  int readBit() => readBits(1);

  int readUInt32() {
    final int b3 = readBits(8);
    final int b2 = readBits(8);
    final int b1 = readBits(8);
    final int b0 = readBits(8);
    return ((b3 << 24) | (b2 << 16) | (b1 << 8) | b0) & _u32Mask;
  }
}

/// Streaming block-by-block bzip2 decoder that keeps memory usage under ~5 MB
/// regardless of stream size.
class StreamingBZip2Reader {
  StreamingBZip2Reader(
    RandomAccessFile raf,
    int startOffset,
    int endOffset,
  ) : _bits = _SliceBitReader(raf, startOffset, endOffset) {
    _initStream();
  }

  static const int _maxAlphaSize = 258;
  static const int _maxCodeLen = 20;
  static const int _groupSize = 50;
  static const int _u32Mask = 0xffffffff;

  static final Uint32List _crc32Table = _buildCrc32Table();
  static const List<int> _rNums = <int>[
    619, 720, 127, 481, 931, 816, 813, 233, 566, 247, 985, 724, 205, 454,
    863, 491, 741, 242, 949, 214, 733, 859, 335, 708, 621, 574, 73, 654,
    730, 472, 419, 436, 278, 496, 867, 210, 399, 680, 480, 51, 878, 465,
    811, 169, 869, 675, 611, 697, 867, 561, 862, 687, 507, 283, 482, 129,
    807, 591, 733, 623, 150, 238, 59, 379, 684, 877, 218, 195, 518, 117,
    497, 943, 839, 902, 143, 35, 62, 863, 197, 246, 829, 326, 736, 613,
    493, 644, 526, 405, 194, 460, 722, 650, 747, 544, 710, 888, 608, 297,
    181, 491, 671, 618, 867, 742, 745, 703, 986, 515, 763, 954, 712, 756,
    604, 875, 515, 741, 402, 99, 711, 875, 950, 419, 496, 879, 986, 845,
    162, 867, 839, 747, 451, 922, 906, 535, 924, 532, 804, 422, 906, 540,
    592, 672, 190, 990, 502, 576, 409, 985, 811, 795, 848, 882, 884, 805,
    696, 859, 605, 439, 250, 629, 670, 803, 102, 659, 200, 947, 942, 902,
    883, 916, 421, 903, 746, 369, 369, 958, 932, 675, 754, 470, 942, 829,
    700, 319, 899, 558, 996, 719, 847, 770, 508, 806, 821, 615, 912, 534,
    241, 806, 433, 686, 720, 624, 756, 727, 402, 976, 946, 265, 565, 977,
    622, 578, 842, 344, 678, 709, 275, 852, 831, 471, 869, 757, 702, 863,
    401, 567, 751, 761, 655, 898, 921, 532, 764, 564, 539, 817, 659, 727,
    681, 419, 892, 929, 639, 646, 859, 972, 978, 795, 995, 844, 684, 862,
    785, 710, 569, 617, 503, 853, 854, 804, 735, 963, 756, 610, 747, 434,
    747, 657, 611, 588, 727, 813, 644, 888, 694, 739, 712, 414, 753, 707,
    562, 612, 839, 725, 456, 780, 955, 520, 610, 782, 598, 960, 444, 860,
    538, 942, 655, 739, 673, 557, 610, 412, 973, 860, 715, 709, 608, 652,
    626, 600, 907, 488, 822, 796, 707, 771, 623, 869, 818, 694, 540, 815,
    442, 748, 881, 902, 421, 941, 764, 875, 464, 556, 647, 678, 987, 940,
    565, 506, 621, 795, 485, 756, 469, 925, 804, 439, 743, 836, 746, 629,
    788, 745, 718, 692, 815, 654, 494, 540, 819, 800, 904, 422, 935, 829,
    561, 838, 772, 930, 524, 963, 474, 862, 715, 729, 715, 839, 708, 594,
    604, 709, 922, 567, 813, 936, 705, 886, 513, 893, 639, 949, 700, 899,
    747, 759, 510, 879, 947, 774, 674, 695, 804, 916, 423, 864, 805, 764,
    514, 942, 780, 961, 419, 859, 638, 971, 763, 749, 643, 738, 540, 723,
    808, 520, 731, 894, 503, 963, 775, 927, 781, 867, 541, 646, 569, 678,
    798, 724, 709, 883, 552, 854, 611, 768, 880, 926, 475, 931, 735, 934,
    702, 796, 865, 796, 478, 867, 739, 789, 819, 535, 720, 825, 633, 659,
    622, 893, 681, 903, 872, 715, 654, 810, 620, 835, 534, 835, 646, 755,
    600, 708, 880, 644, 679, 836, 792, 608, 635, 873, 787, 870, 560, 729,
    683, 879, 756, 856, 745, 790, 987, 463, 769, 706, 845, 783, 644, 887,
    820, 883, 645, 885, 734, 749, 783, 898, 744, 802, 700, 885, 549, 985,
  ];

  final _SliceBitReader _bits;
  late final Uint32List _tt;
  int _maxBlockSize = 0;
  int _combinedCrc = 0;
  bool _eos = false;

  // Active block decode state
  int _nBlock = 0;
  int _tPos = 0;
  int _decodedCount = 0;
  int _expectedBlockCrc = 0;
  int _blockCrc = _u32Mask;
  bool _blockRandomised = false;
  int _rNToGo = 0;
  int _rTPos = 0;
  int _rlePrevByte = -1;
  int _rleRunCount = 0;
  int _rlePendingRepeats = 0;
  int _rleRepeatByte = 0;
  bool _hasActiveBlock = false;

  static Uint32List _buildCrc32Table() {
    final Uint32List table = Uint32List(256);
    for (int i = 0; i < 256; i++) {
      int crc = (i << 24) & _u32Mask;
      for (int j = 0; j < 8; j++) {
        if ((crc & 0x80000000) != 0) {
          crc = ((crc << 1) ^ 0x04C11DB7) & _u32Mask;
        } else {
          crc = (crc << 1) & _u32Mask;
        }
      }
      table[i] = crc;
    }
    return table;
  }

  void _initStream() {
    final int b0 = _bits.readBits(8);
    final int b1 = _bits.readBits(8);
    final int b2 = _bits.readBits(8);
    final int level = _bits.readBits(8);
    if (b0 != 0x42 || b1 != 0x5A || b2 != 0x68 || level < 0x31 || level > 0x39) {
      throw const BZip2FormatException('Invalid bzip2 header magic');
    }
    final int blockSize100k = level - 0x30;
    _maxBlockSize = blockSize100k * 100000;
    _tt = Uint32List(_maxBlockSize);
    _combinedCrc = 0;
  }

  void _updateBlockCrc(int b) {
    _blockCrc = ((_blockCrc << 8) ^
            _crc32Table[((_blockCrc >> 24) ^ b) & 0xFF]) &
        _u32Mask;
  }

  void _finalizeActiveBlockIfComplete() {
    if (!_hasActiveBlock || _decodedCount < _nBlock || _rlePendingRepeats > 0) {
      return;
    }
    final int finalCrc = (~_blockCrc) & _u32Mask;
    if (finalCrc != _expectedBlockCrc) {
      throw BZip2FormatException(
        'Block CRC mismatch: expected 0x${_expectedBlockCrc.toRadixString(16)}, '
        'got 0x${finalCrc.toRadixString(16)}',
      );
    }
    _combinedCrc =
        (((_combinedCrc << 1) | (_combinedCrc >> 31)) ^ finalCrc) & _u32Mask;
    _hasActiveBlock = false;
  }

  /// Reads up to [length] uncompressed bytes into [dst] starting at [offset].
  /// Returns the number of bytes actually read (0 on EOF).
  int readInto(Uint8List dst, int offset, int length) {
    int totalRead = 0;
    while (totalRead < length) {
      if (_rlePendingRepeats > 0) {
        final int take = _rlePendingRepeats < (length - totalRead)
            ? _rlePendingRepeats
            : (length - totalRead);
        for (int i = 0; i < take; i++) {
          dst[offset + totalRead + i] = _rleRepeatByte;
          _updateBlockCrc(_rleRepeatByte);
        }
        _rlePendingRepeats -= take;
        totalRead += take;
        _finalizeActiveBlockIfComplete();
        continue;
      }

      if (!_hasActiveBlock) {
        if (_eos) break;
        if (!_loadNextBlock()) {
          _eos = true;
          break;
        }
      }

      while (totalRead < length && _decodedCount < _nBlock) {
        _tPos = _tt[_tPos];
        int k0 = _tPos & 0xFF;
        _tPos >>= 8;
        _decodedCount++;

        if (_blockRandomised) {
          if (_rNToGo == 0) {
            _rNToGo = _rNums[_rTPos];
            _rTPos++;
            if (_rTPos == 512) _rTPos = 0;
          }
          _rNToGo--;
          k0 ^= (_rNToGo == 1) ? 1 : 0;
        }

        if (_rleRunCount == 4) {
          _rleRunCount = 0;
          _rlePrevByte = -1;
          if (k0 > 0) {
            _rlePendingRepeats = k0;
            final int take = _rlePendingRepeats < (length - totalRead)
                ? _rlePendingRepeats
                : (length - totalRead);
            for (int i = 0; i < take; i++) {
              dst[offset + totalRead + i] = _rleRepeatByte;
              _updateBlockCrc(_rleRepeatByte);
            }
            _rlePendingRepeats -= take;
            totalRead += take;
          }
        } else {
          if (k0 == _rlePrevByte) {
            _rleRunCount++;
          } else {
            _rlePrevByte = k0;
            _rleRunCount = 1;
          }
          if (_rleRunCount == 4) {
            _rleRepeatByte = k0;
          }
          _updateBlockCrc(k0);
          dst[offset + totalRead] = k0;
          totalRead++;
        }
      }

      _finalizeActiveBlockIfComplete();
    }
    return totalRead;
  }

  /// Ensures all remaining bytes in the bzip2 stream (including the end-of-stream
  /// combined CRC32 trailer) are consumed and valid.
  ///
  /// Callers stop reading exactly when they have consumed the expected
  /// uncompressed size, which can leave BWT symbols unwalked that produce
  /// zero output bytes (e.g. a trailing RLE count byte of 0). So instead of
  /// treating leftover symbols as corruption, drain the decoder: walking
  /// those symbols also finalizes the last block (CRC check) and reads the
  /// end-of-stream combined CRC. Any further *output* byte is a real error.
  void verifyEndOfStream() {
    final Uint8List probe = Uint8List(1);
    while (!_eos) {
      final int extra = readInto(probe, 0, 1);
      if (extra > 0) {
        throw const BZip2FormatException('Unexpected trailing payload in bzip2 stream');
      }
    }
    _finalizeActiveBlockIfComplete();
  }

  /// Reads exact [length] bytes, throwing if EOF is reached early.
  Uint8List readExact(int length) {
    final Uint8List out = Uint8List(length);
    int offset = 0;
    while (offset < length) {
      final int n = readInto(out, offset, length - offset);
      if (n <= 0) {
        throw BZip2FormatException(
          'Unexpected EOF in bzip2 stream (wanted $length bytes, got $offset)',
        );
      }
      offset += n;
    }
    return out;
  }

  bool _loadNextBlock() {
    final int m1 = _bits.readBits(24);
    final int m2 = _bits.readBits(24);

    if (m1 == 0x177245 && m2 == 0x385090) {
      final int storedCombinedCrc = _bits.readUInt32();
      if (storedCombinedCrc != _combinedCrc) {
        throw BZip2FormatException(
          'Stream combined CRC mismatch: expected 0x${storedCombinedCrc.toRadixString(16)}, '
          'got 0x${_combinedCrc.toRadixString(16)}',
        );
      }
      return false;
    }

    if (m1 != 0x314159 || m2 != 0x265359) {
      throw const BZip2FormatException('Invalid bzip2 block magic');
    }

    _expectedBlockCrc = _bits.readUInt32();
    _blockRandomised = _bits.readBit() == 1;
    final int origPtr = _bits.readBits(24);
    if (origPtr < 0 || origPtr >= _maxBlockSize) {
      throw const BZip2FormatException('Invalid BWT origPtr');
    }

    // Receive mapping table
    final int inUse16 = _bits.readBits(16);
    final Uint8List seqToUnseq = Uint8List(256);
    int nInUse = 0;
    for (int i = 0; i < 16; i++) {
      if ((inUse16 & (1 << (15 - i))) != 0) {
        final int groupMap = _bits.readBits(16);
        for (int j = 0; j < 16; j++) {
          if ((groupMap & (1 << (15 - j))) != 0) {
            seqToUnseq[nInUse++] = (i << 4) + j;
          }
        }
      }
    }
    if (nInUse == 0) {
      throw const BZip2FormatException('Empty symbol map in bzip2 block');
    }
    final int alphaSize = nInUse + 2;

    // Selectors
    final int nGroups = _bits.readBits(3);
    final int nSelectors = _bits.readBits(15);
    if (nGroups < 2 || nGroups > 6 || nSelectors < 1) {
      throw const BZip2FormatException('Invalid Huffman group/selector count');
    }

    final Uint8List selectors = Uint8List(nSelectors);
    final Uint8List pos = Uint8List(nGroups);
    for (int i = 0; i < nGroups; i++) {
      pos[i] = i;
    }
    for (int i = 0; i < nSelectors; i++) {
      int j = 0;
      while (_bits.readBit() == 1) {
        j++;
        if (j >= nGroups) {
          throw const BZip2FormatException('Selector MTF index overflow');
        }
      }
      final int tmp = pos[j];
      for (int k = j; k > 0; k--) {
        pos[k] = pos[k - 1];
      }
      pos[0] = tmp;
      selectors[i] = tmp;
    }

    // Huffman code lengths -> decode tables
    final List<_HuffmanTable> tables = <_HuffmanTable>[];
    for (int t = 0; t < nGroups; t++) {
      final Uint8List lengths = Uint8List(_maxAlphaSize);
      int curr = _bits.readBits(5);
      for (int i = 0; i < alphaSize; i++) {
        while (true) {
          if (curr < 1 || curr > _maxCodeLen) {
            throw const BZip2FormatException('Invalid Huffman code length');
          }
          if (_bits.readBit() == 0) break;
          if (_bits.readBit() == 0) {
            curr++;
          } else {
            curr--;
          }
        }
        lengths[i] = curr;
      }
      tables.add(_HuffmanTable.build(lengths, alphaSize));
    }

    // Decode MTF + RLE2 symbols into _tt[0..nBlock-1]
    final Uint8List yy = Uint8List(256);
    for (int i = 0; i < nInUse; i++) {
      yy[i] = i;
    }
    final Int32List unzftab = Int32List(256);

    int groupNo = -1;
    int groupPos = 0;
    late _HuffmanTable currentTable;

    int nextSym() {
      if (groupPos == 0) {
        groupNo++;
        if (groupNo >= nSelectors) {
          throw const BZip2FormatException('Exceeded bzip2 selector count');
        }
        groupPos = _groupSize;
        currentTable = tables[selectors[groupNo]];
      }
      groupPos--;
      int zn = currentTable.minLen;
      int zvec = _bits.readBits(zn);
      while (zvec > currentTable.limit[zn]) {
        zn++;
        if (zn > _maxCodeLen) {
          throw const BZip2FormatException('Huffman code length overflow');
        }
        zvec = (zvec << 1) | _bits.readBit();
      }
      final int idx = zvec - currentTable.base[zn];
      if (idx < 0 || idx >= _maxAlphaSize) {
        throw const BZip2FormatException('Huffman decode index out of bounds');
      }
      return currentTable.perm[idx];
    }

    int nBlock = 0;
    final int eob = nInUse + 1;
    int sym = nextSym();

    while (sym != eob) {
      if (sym == 0 || sym == 1) {
        int s = -1;
        int power = 1;
        while (sym == 0 || sym == 1) {
          if (sym == 0) {
            s += power;
          } else {
            s += 2 * power;
          }
          power *= 2;
          sym = nextSym();
        }
        s++;
        final int uc = seqToUnseq[yy[0]];
        unzftab[uc] += s;
        if (nBlock + s > _maxBlockSize) {
          throw const BZip2FormatException('BWT block overflow during RLE2');
        }
        for (int k = 0; k < s; k++) {
          _tt[nBlock++] = uc;
        }
      } else {
        if (nBlock >= _maxBlockSize) {
          throw const BZip2FormatException('BWT block overflow');
        }
        int nn = sym - 1;
        if (nn >= nInUse) {
          throw const BZip2FormatException('MTF index out of range');
        }
        final int tmp = yy[nn];
        for (int k = nn; k > 0; k--) {
          yy[k] = yy[k - 1];
        }
        yy[0] = tmp;
        final int uc = seqToUnseq[tmp];
        unzftab[uc]++;
        _tt[nBlock++] = uc;
        sym = nextSym();
      }
    }

    if (origPtr >= nBlock) {
      throw const BZip2FormatException('BWT origPtr >= block length');
    }

    // Build inverse BWT permutation table
    final Int32List cftab = Int32List(257);
    int accum = 0;
    for (int i = 0; i < 256; i++) {
      cftab[i] = accum;
      accum += unzftab[i];
    }
    cftab[256] = accum;

    for (int i = 0; i < nBlock; i++) {
      final int uc = _tt[i] & 0xFF;
      _tt[cftab[uc]] |= (i << 8);
      cftab[uc]++;
    }

    _nBlock = nBlock;
    _tPos = _tt[origPtr] >> 8;
    _decodedCount = 0;
    _blockCrc = _u32Mask;
    _rNToGo = 0;
    _rTPos = 0;
    _rlePrevByte = -1;
    _rleRunCount = 0;
    _rlePendingRepeats = 0;
    _hasActiveBlock = true;
    return true;
  }
}

class _HuffmanTable {
  _HuffmanTable({
    required this.minLen,
    required this.limit,
    required this.base,
    required this.perm,
  });

  final int minLen;
  final Int32List limit;
  final Int32List base;
  final Int32List perm;

  static _HuffmanTable build(Uint8List lengths, int alphaSize) {
    int minLen = 32;
    int maxLen = 0;
    for (int i = 0; i < alphaSize; i++) {
      final int len = lengths[i];
      if (len < minLen) minLen = len;
      if (len > maxLen) maxLen = len;
    }

    final Int32List perm = Int32List(258);
    int pp = 0;
    for (int i = minLen; i <= maxLen; i++) {
      for (int j = 0; j < alphaSize; j++) {
        if (lengths[j] == i) {
          perm[pp++] = j;
        }
      }
    }

    final Int32List limit = Int32List(24);
    final Int32List base = Int32List(24);
    for (int i = 0; i < alphaSize; i++) {
      base[lengths[i] + 1]++;
    }
    for (int i = 1; i < 23; i++) {
      base[i] += base[i - 1];
    }

    int vec = 0;
    for (int i = minLen; i <= maxLen; i++) {
      vec += base[i + 1] - base[i];
      limit[i] = vec - 1;
      vec <<= 1;
    }
    for (int i = minLen + 1; i <= maxLen; i++) {
      base[i] = ((limit[i - 1] + 1) << 1) - base[i];
    }

    return _HuffmanTable(
      minLen: minLen,
      limit: limit,
      base: base,
      perm: perm,
    );
  }
}
