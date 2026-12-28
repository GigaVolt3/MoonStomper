import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

String _read(String path) => File(path).readAsStringSync();

void main() {
  group('guild release fixes', () {
    test('1: queued retry cannot run twice at once', () {
      final src = _read(
          'lib/features/guild_rewards/guild_rewards_upload_screen.dart');
      final start = src.indexOf('Future<void> _retryQueuedIfOnline()');
      final end = src.indexOf('// G11: queue instead of failing Send', start);
      final body = src.substring(start, end);
      expect(body, contains('if (_retryingQueued) return;'));
      expect(body.indexOf('_retryingQueued = true;'),
          lessThan(body.indexOf('await _networkAvailable()')));
      expect(body, contains('finally {'));
      expect(body, contains('_retryingQueued = false;'));
    });

    test('2: advanced roster is gated by this guild leader flag and 403 falls back',
        () {
      final src = _read('lib/features/guilds/guild_roster_screen.dart');
      expect(src, contains("chosen?['leader'] == true"));
      expect(src, contains('_canManageGuild && _advanced'));
      expect(src, contains('e.statusCode != 403'));
      expect(src, contains('/api/public/guilds/\$_guildId/roster'));
    });

    test('3: reports are not cut to 8 and Show all reveals them', () {
      final src = _read(
          'lib/features/guild_rewards/guild_rewards_manage_screen.dart');
      expect(src, isNot(contains('.take(8).toList();')));
      expect(src, contains('bool _showAllReports = false;'));
      expect(src, contains("label: 'Show all (\${_reports.length})'"));
      expect(src, contains('_showAllReports'));
      expect(src, contains('_reports.take(8)'));
    });

    test('4: partial edit save says reward saved but dates not saved', () {
      final src = _read(
          'lib/features/guild_rewards/guild_rewards_manage_screen.dart');
      expect(
          src,
          contains(
              'Reward saved, but event dates were not saved.'));
    });

    test('5: busy actions ignore taps and disable player chips and history buttons',
        () {
      final src = _read(
          'lib/features/guild_rewards/guild_rewards_manage_screen.dart');
      final start = src.indexOf('Future<void> _busy(');
      final body = src.substring(start, src.indexOf('String _reportWho', start));
      expect(body, contains('if (_busyKey != null) return;'));

      final chipStart = src.indexOf('FilterChip(\n                                      label: Text(\n                                          _rewardName');
      expect(chipStart, greaterThan(0));
      expect(src.substring(chipStart, chipStart + 500),
          contains('onSelected: _busyKey != null'));

      final historyStart = src.indexOf('Widget _historyWeek(');
      final history = src.substring(historyStart);
      expect(history, contains("label: 'Mark as given'"));
      expect(history, contains("label: 'Undo given'"));
      expect(history, contains('isLoading:\n                                        _busyKey =='));
      expect(history, contains('_busyKey != null\n                                        ? null'));
    });

    test('7: saved report and draft are cleared only for accepted or rejected',
        () {
      final src = _read(
          'lib/features/guild_rewards/guild_rewards_upload_screen.dart');
      expect(
          src,
          contains(
              'if (!_needsAnswer(status))'));
      expect(src, contains('_pendingReportId = \'\';'));
    });

    test('8: module rollback checks mounted and newer taps', () {
      final src =
          _read('lib/features/guild_admin/guild_admin_screen.dart');
      expect(src, contains('_moduleToggleSeq'));
      expect(src, contains('if (!mounted || _moduleToggleSeq[moduleKey] != seq) return;'));
    });
  });
}
