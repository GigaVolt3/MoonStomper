import 'dart:async';
import 'dart:io';
import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:image_picker/image_picker.dart';
import 'package:intl/intl.dart';

import '../../core/api/api_client.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_spacing.dart';
import '../../core/theme/app_typography.dart';
import '../../core/storage/local_storage.dart';
import '../../core/utils/responsive.dart';
import '../../state/auth_controller.dart';
import '../../state/guild_controller.dart';
import '../../widgets/app_button.dart';
import '../../widgets/app_card.dart';
import '../../widgets/app_snackbar.dart';
import '../../widgets/app_stepper.dart';
import '../../widgets/skeleton_loader.dart';
import 'guild_ocr_engine.dart';
import 'guild_rewards_service.dart';
import 'rewards_upload_queue.dart';

final NumberFormat _num = NumberFormat('#,##0');

/// Plain-language reason + fix per server verification code (R3).
/// Mirror of REASON_FIXES in web rewardsFlow.js.
const Map<String, (String, String)> rewardReasonFixes =
    <String, (String, String)>{
  'wrong_week_tab': (
    'This looks like the wrong tab.',
    "Open Guild > Activity > Weekly activity (this week), take a full-screen screenshot, then upload again. Last Week's Activity is accepted only on Monday before 15:00 UTC.",
  ),
  'wrong_week_tab_monday': (
    "On Monday before the cutoff, upload 'Last Week's Activity'.",
    "The in-game Weekly Activity tab already reset for the new week, so Monday screenshots with today's points aren't accepted yet. Switch to Last Week's Activity and upload again.",
  ),
  'duplicate_content': (
    'This screenshot was already submitted this week.',
    'Upload a new screenshot after your numbers change.',
  ),
  'claimed_ign_not_in_screenshot': (
    "We couldn't find your name in this screenshot.",
    'Make sure your name is visible in the list and readable, then upload again. If the spelling differs, fix your name below.',
  ),
  'uid_mismatch_screenshot_owner': (
    'The UID at the bottom of this screenshot does not match your profile UID.',
    'Check your profile UID, then upload a screenshot taken on your own account.',
  ),
  'registered_to_different_user': (
    'This game name belongs to a different profile.',
    'Upload a screenshot showing your own row, or fix your player card name first.',
  ),
  'submitter_ign_missing': (
    'Add your game name first.',
    'Set your in-game name on your player card, then upload again.',
  ),
  'cropped_unreadable': (
    "We couldn't read the required details.",
    'Make sure your row shows your name, level, activity points and realm clears, then upload again.',
  ),
  'name_not_found': (
    "We couldn't find your game name in this screenshot.",
    'Take a full-screen screenshot of the Weekly activity tab with your name visible, then upload again.',
  ),
};

/// Score label from activity_kind when present, else the field heuristic (G7).
String pointsLabelForRow(Map<String, dynamic>? row) {
  if (row == null) return 'this week';
  final kind = '${row['activity_kind'] ?? ''}';
  if (kind == 'last_week') return 'last week';
  if (kind.isNotEmpty) return 'this week';
  return row['last_week_activity'] != null ? 'last week' : 'this week';
}

/// Problems for the result screen as (title, fix) records (R3).
/// Only the user's own rows are considered (privacy: server filters rows).
List<(String, String)> rewardProblemsFor(
  Map<String, dynamic> report,
  List<Map<String, dynamic>> rows,
  bool Function(Map<String, dynamic>) isOwnRow,
) {
  final problems = <(String, String)>[];
  final v = report['verification'] is Map
      ? Map<String, dynamic>.from(report['verification'] as Map)
      : <String, dynamic>{};
  final reasons = v['reasons'] is List ? v['reasons'] as List : const [];
  for (final code in reasons) {
    final fixed = rewardReasonFixes['$code'];
    if (fixed != null) problems.add(fixed);
  }
  final own = rows.where(isOwnRow).toList();
  const unreadable = <String>{
    'activity_missing',
    'level_missing',
    'hero_clears_missing',
    'name_missing'
  };
  if (own.any((r) =>
      r['flags'] is List &&
      (r['flags'] as List).map((e) => '$e').any(unreadable.contains))) {
    problems.add(rewardReasonFixes['cropped_unreadable']!);
  }
  if (own.isEmpty && problems.isEmpty) {
    problems.add(rewardReasonFixes['name_not_found']!);
  }
  final vStatus = '${v['status'] ?? ''}';
  if (vStatus.isNotEmpty &&
      vStatus != 'verified' &&
      vStatus != 'partial' &&
      problems.isEmpty) {
    problems.add((
      'We could not verify this screenshot against your profile.',
      'Make sure your name and activity points are readable in the Guild Roster list, or contact a guild admin.',
    ));
  }
  return problems;
}

class GuildRewardsUploadScreen extends StatefulWidget {
  const GuildRewardsUploadScreen({super.key});

  @override
  State<GuildRewardsUploadScreen> createState() =>
      _GuildRewardsUploadScreenState();
}

class _GuildRewardsUploadScreenState extends State<GuildRewardsUploadScreen>
    with WidgetsBindingObserver {
  final GuildRewardsService _svc = GuildRewardsService();
  final ImagePicker _picker = ImagePicker();

  String _guildId = '';
  String _guildName = '';
  bool _resolvingGuild = true;
  String? _guildError;
  bool _guildLoadFailed = false;
  bool _nameplateFailed = false;

  List<int>? _bytes;
  String? _filename;
  bool _picking = false;
  bool _working = false;
  bool _confirming = false;
  String? _error;
  String _progress = '';

  Map<String, dynamic>? _report;
  List<Map<String, dynamic>> _rows = <Map<String, dynamic>>[];
  final Map<int, TextEditingController> _correctCtrls =
      <int, TextEditingController>{};
  String _ownUserId = '';
  String _ownIgn = '';
  String _ownUid = '';
  bool _profileChecked = false;
  bool _disposed = false;
  bool _tipsSeen = false;
  bool _showTips = true;
  bool _cancelPoll = false;
  bool _resolving = false;
  // R4/G9/G11: resume + offline queue state.
  String _pendingReportId = '';
  bool _resumeError = false;
  QueuedUpload? _queued;
  bool _restoring = false;
  bool _retryingQueued = false;
  Timer? _queueTimer;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _tipsSeen = LocalStorage.instance.getBool('gr_rewards_tips_seen') ?? false;
    _showTips = !_tipsSeen;
    _resolveGuild();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) _retryQueuedIfOnline();
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _queueTimer?.cancel();
    _disposed = true;
    // Leaving the screen: free the hidden reader now (no-op while a read is running).
    unawaited(GuildOcrEngine.instance.dispose());
    for (final c in _correctCtrls.values) {
      c.dispose();
    }
    super.dispose();
  }

  Future<void> _resolveGuild() async {
    await _resolveOwnIdentity();
    final ctrl = GuildController.instance;
    if (ctrl.currentGuild == null && ctrl.guilds.isEmpty) {
      await ctrl.fetchGuilds();
    }
    // Prefer the guild the server has accepted this account into.
    String? pickId;
    String pickName = '';
    _guildLoadFailed = false;
    try {
      final mine = await GuildRewardsService().getMyGuilds();
      final pick = '${mine['resolvedMainGuildId'] ?? ''}';
      final list = mine['guilds'] is List
          ? (mine['guilds'] as List).whereType<Map>()
          : const <Map>[];
      for (final g in list) {
        if (pick.isNotEmpty ? '${g['id']}' == pick : g['approved'] == true) {
          pickId = '${g['id']}';
          pickName = '${g['name'] ?? ''}';
          break;
        }
      }
    } catch (_) {
      _guildLoadFailed = true;
    }
    if (_disposed || !mounted) return;
    final guild = ctrl.currentGuild;
    setState(() {
      _resolvingGuild = false;
      _guildId = pickId ?? guild?.id ?? '';
      _guildName = pickId != null ? pickName : (guild?.name ?? '');
      if (_guildId.isEmpty) {
        _guildError = _guildLoadFailed
            ? 'Could not load your guild. Try again.'
            : 'No guild selected. Choose a guild first, then come back.';
      }
    });
    if (_guildId.isNotEmpty) unawaited(_restoreUploadState());
  }

  /// The signed-in user's identity (used only to pick their row out of the
  /// server response; other rows are never shown in this screen).
  Future<void> _resolveOwnIdentity() async {
    _ownUserId = AuthController.instance.user?.userId ?? '';
    try {
      final res = await _svc.getNameplate();
      final plate = res['nameplate'] is Map
          ? Map<String, dynamic>.from(res['nameplate'] as Map)
          : res;
      _ownIgn = '${plate['ign'] ?? ''}'.trim();
      _ownUid = '${plate['uid'] ?? ''}'.trim();
      if (mounted) {
        setState(() {
          _profileChecked = true;
          _nameplateFailed = false;
        });
      }
    } catch (_) {
      // Do not block uploading: only show an inline retry note.
      if (mounted) setState(() => _nameplateFailed = true);
    }
  }

  bool _isOwnRow(Map<String, dynamic> row) {
    final uid = _ownUserId.trim();
    if (uid.isNotEmpty && '${row['matched_user_id'] ?? ''}'.trim() == uid)
      return true;
    final ign = _ownIgn.trim().toLowerCase();
    if (ign.isEmpty) return false;
    for (final field in const ['name_raw', 'matched_name']) {
      if ('${row[field] ?? ''}'.trim().toLowerCase() == ign) return true;
    }
    return false;
  }

  List<(Map<String, dynamic>, int)> _ownRows(List<Map<String, dynamic>> rows) {
    final out = <(Map<String, dynamic>, int)>[];
    for (var i = 0; i < rows.length; i++) {
      if (_isOwnRow(rows[i])) out.add((rows[i], i));
    }
    return out;
  }

  // R4/G9: restore an in-flight check or the last pick on entry.
  Future<void> _restoreUploadState() async {
    if (_guildId.isEmpty || _restoring) return;
    _restoring = true;
    try {
      final queued = await RewardsUploadQueue.instance.listQueued(_guildId);
      if (_disposed || !mounted) return;
      if (queued.isNotEmpty) {
        setState(() {
          _queued = queued.first;
          _report = null;
          _rows = <Map<String, dynamic>>[];
          _bytes = null;
          _filename = null;
          _error = null;
        });
        _watchQueue();
        unawaited(_retryQueuedIfOnline());
        return;
      }
      final pending = RewardsUploadQueue.instance.readPendingReport(_guildId);
      if (pending != null) {
        try {
          final data = await _svc.getReport(_guildId, pending.reportId);
          if (_disposed || !mounted) return;
          final report = data['report'] is Map
              ? Map<String, dynamic>.from(data['report'] as Map)
              : <String, dynamic>{};
          final rowsRaw = data['rows'];
          final rows = rowsRaw is List
              ? rowsRaw
                  .whereType<Map>()
                  .map((e) => Map<String, dynamic>.from(e))
                  .toList()
              : <Map<String, dynamic>>[];
          _pendingReportId = pending.reportId;
          setState(() {
            _report = report;
            _rows = rows;
            _working = false;
            _error = null;
            _syncCorrectionCtrls(rows);
          });
          if (const ['queued', 'processing']
              .contains('${report['status'] ?? ''}')) {
            unawaited(_poll(pending.reportId));
            return;
          }
          if (!_needsAnswer('${report['status'] ?? ''}')) {
            await RewardsUploadQueue.instance.clearPendingReport();
            await RewardsUploadQueue.instance.deleteDraft();
          }
          return;
        } on ApiException catch (e) {
          if (e.statusCode == 404 || e.statusCode == 403) {
            await RewardsUploadQueue.instance.clearPendingReport();
          } else {
            if (_disposed || !mounted) return;
            _pendingReportId = pending.reportId;
            setState(() {
              _report = <String, dynamic>{
                'id': pending.reportId,
                'status': 'processing'
              };
              _rows = <Map<String, dynamic>>[];
              _working = false;
              _resumeError = true;
            });
            return;
          }
        } catch (_) {
          if (_disposed || !mounted) return;
          _pendingReportId = pending.reportId;
          setState(() {
            _report = <String, dynamic>{
              'id': pending.reportId,
              'status': 'processing'
            };
            _rows = <Map<String, dynamic>>[];
            _working = false;
            _resumeError = true;
          });
          return;
        }
      }
      final draft = await RewardsUploadQueue.instance.readDraft(_guildId);
      if (_disposed || !mounted) return;
      if (draft != null && _bytes == null && _report == null) {
        setState(() {
          _bytes = draft.bytes;
          _filename = draft.filename;
        });
      }
    } finally {
      _restoring = false;
    }
  }

  Future<bool> _networkAvailable() async {
    try {
      final uri = Uri.parse(ApiClient.instance.baseUrl);
      if (uri.host.isEmpty) return true;
      final port = uri.hasPort ? uri.port : (uri.scheme == 'https' ? 443 : 80);
      final socket = await Socket.connect(
        uri.host,
        port,
        timeout: const Duration(seconds: 3),
      );
      socket.destroy();
      return true;
    } catch (_) {
      return false;
    }
  }

  // The uploader still has something to confirm or correct, so the result is
  // kept for the next visit. Every other end state is done.
  static bool _needsAnswer(String status) =>
      const ['awaiting_confirm', 'flagged'].contains(status);

  void _watchQueue() {
    _queueTimer?.cancel();
    if (_queued == null) return;
    _queueTimer = Timer.periodic(
      const Duration(seconds: 15),
      (_) => unawaited(_retryQueuedIfOnline()),
    );
  }

  // G11: send the saved file as soon as the network is back.
  Future<void> _retryQueuedIfOnline() async {
    if (_retryingQueued) return;
    final rec = _queued;
    if (rec == null || _working || _report != null || _guildId.isEmpty) return;
    _retryingQueued = true;
    try {
      if (!await _networkAvailable()) return;
      if (_disposed || !mounted || _queued?.id != rec.id) return;
      // Keep the bytes recoverable if this attempt is interrupted.
      await RewardsUploadQueue.instance.saveDraft(
        guildId: _guildId,
        bytes: rec.bytes,
        filename: rec.filename,
      );
      await RewardsUploadQueue.instance.removeQueued(rec.id);
      if (_disposed || !mounted) return;
      _queueTimer?.cancel();
      setState(() {
        _queued = null;
        _bytes = rec.bytes;
        _filename = rec.filename;
        _error = null;
      });
      await _submitBytes(rec.bytes, rec.filename);
    } finally {
      _retryingQueued = false;
    }
  }

  // G11: queue instead of failing Send while offline.
  Future<void> _queueOffline(List<int> bytes, String filename) async {
    if (_queued != null) {
      await RewardsUploadQueue.instance.removeQueued(_queued!.id);
    }
    final rec = await RewardsUploadQueue.instance.enqueue(
      guildId: _guildId,
      bytes: bytes,
      filename: filename,
    );
    if (_disposed || !mounted) return;
    if (rec == null) {
      setState(() {
        _working = false;
        _progress = '';
        _bytes = bytes;
        _filename = filename;
        _error =
            'This device could not save the screenshot. Try again when you are online.';
      });
      return;
    }
    await RewardsUploadQueue.instance.deleteDraft();
    if (_disposed || !mounted) return;
    setState(() {
      _queued = rec;
      _working = false;
      _progress = '';
      _error = null;
      _report = null;
      _rows = <Map<String, dynamic>>[];
      _bytes = null;
      _filename = null;
      _cancelPoll = false;
    });
    _watchQueue();
    showAppSnackBar(context,
        'Saved on this device. It will be checked when you are back online.');
  }

  bool _looksOffline(String message) {
    final m = message.toLowerCase();
    return m.contains('failed to fetch') ||
        m.contains('network') ||
        m.contains('connection') ||
        m.contains('timed out') ||
        m.contains('offline');
  }

  // R2/G2: picking only stores the bytes locally. Nothing is sent until
  // the user taps "Send for checking" (_submitBytes).
  Future<void> _pick([ImageSource source = ImageSource.gallery]) async {
    setState(() {
      _picking = true;
      _error = null;
    });
    try {
      final x = await _picker.pickImage(source: source);
      if (x == null) return;
      final bytes = await x.readAsBytes();
      if (!mounted) return;
      final fname = x.name.isNotEmpty ? x.name : 'screenshot.png';
      setState(() {
        _bytes = bytes;
        _filename = fname;
        _report = null;
        _rows = <Map<String, dynamic>>[];
        _clearCorrections();
      });
      // G9: the pick survives leaving the screen before Send.
      unawaited(RewardsUploadQueue.instance.saveDraft(
        guildId: _guildId,
        bytes: bytes,
        filename: fname,
      ));
    } catch (_) {
      if (!mounted) return;
      showAppSnackBar(context, 'Could not pick that image. Try again.',
          isError: true);
    } finally {
      if (mounted) setState(() => _picking = false);
    }
  }

  void _clearCorrections() {
    for (final c in _correctCtrls.values) {
      c.dispose();
    }
    _correctCtrls.clear();
  }

  Future<void> _submitBytes(List<int> bytes, String filename) async {
    if (_guildId.isEmpty) return;
    _cancelPoll = false;
    setState(() {
      _working = true;
      _error = null;
      _resumeError = false;
      _report = <String, dynamic>{'status': 'processing'};
      _rows = <Map<String, dynamic>>[];
    });
    // G11: do not start the reader when the device is already offline.
    if (!await _networkAvailable()) {
      if (_disposed || !mounted) return;
      await _queueOffline(bytes, filename);
      return;
    }
    // Read on this device (same engine and backend path as the website).
    final outcome = await GuildOcrEngine.instance.readAndSubmit(
      guildId: _guildId,
      bytes: bytes,
      filename: filename,
      onProgress: (p) {
        if (_disposed || !mounted) return;
        setState(() => _progress = p.label);
      },
    );
    if (_disposed || !mounted) return;
    if (_cancelPoll) {
      // Cancel during reading: keep the picked bytes, back to Ready.
      setState(() {
        _working = false;
        _report = null;
        _progress = '';
      });
      return;
    }
    if (!outcome.ok || outcome.reportId.isEmpty) {
      // G11: a network failure queues the file instead of losing the Send.
      if (_looksOffline(outcome.message)) {
        await _queueOffline(bytes, filename);
        return;
      }
      setState(() {
        _working = false;
        _report = null;
        _progress = '';
        _error = outcome.message.isNotEmpty
            ? outcome.message
            : 'Reading failed. Try again with the full, uncropped screenshot.';
      });
      return;
    }
    _pendingReportId = outcome.reportId;
    await RewardsUploadQueue.instance.savePendingReport(
      guildId: _guildId,
      reportId: outcome.reportId,
    );
    if (_disposed || !mounted) return;
    setState(() => _progress = '');
    await _poll(outcome.reportId);
  }

  void _resetToReady() {
    // Cancel stops polling; the picked screenshot stays for a re-send.
    unawaited(RewardsUploadQueue.instance.clearPendingReport());
    setState(() {
      _working = false;
      _report = null;
      _rows = <Map<String, dynamic>>[];
      _progress = '';
      _resumeError = false;
      _clearCorrections();
    });
  }

  Future<void> _poll(String reportId) async {
    for (var i = 0; i < 40; i++) {
      if (_disposed || !mounted) return;
      if (_cancelPoll) {
        _resetToReady();
        return;
      }
      try {
        final data = await _svc.getReport(_guildId, reportId);
        if (_disposed || !mounted) return;
        final report = data['report'] is Map
            ? Map<String, dynamic>.from(data['report'] as Map)
            : <String, dynamic>{};
        final rowsRaw = data['rows'];
        final rows = rowsRaw is List
            ? rowsRaw
                .whereType<Map>()
                .map((e) => Map<String, dynamic>.from(e))
                .toList()
            : <Map<String, dynamic>>[];
        // Fallback if the nameplate call was unavailable: the report carries
        // the identity this screenshot was submitted under.
        if (_ownIgn.isEmpty && report['verification'] is Map) {
          final claimed = (report['verification'] as Map)['claimed_ign'];
          if ('${claimed ?? ''}'.trim().isNotEmpty) _ownIgn = '$claimed'.trim();
        }
        if (_ownUserId.isEmpty)
          _ownUserId = '${report['submitted_by'] ?? ''}'.trim();
        setState(() {
          _report = report;
          _rows = rows;
          _working = false;
          _syncCorrectionCtrls(rows);
        });
        final status = '${report['status'] ?? ''}';
        if (!const ['queued', 'processing'].contains(status)) {
          if (!_needsAnswer(status)) {
            _pendingReportId = '';
            await RewardsUploadQueue.instance.clearPendingReport();
            await RewardsUploadQueue.instance.deleteDraft();
          }
          return;
        }
      } catch (e) {
        if (_disposed || !mounted) return;
        // R4/G9: keep the report id; Retry resumes the same check.
        setState(() {
          _working = false;
          _resumeError = true;
        });
        return;
      }
      setState(() => _working = true);
      await Future<void>.delayed(const Duration(seconds: 3));
    }
    if (!mounted) return;
    // R4/G9: a poll timeout is resumable, not a silent loss.
    setState(() {
      _working = false;
      _resumeError = true;
    });
  }

  void _syncCorrectionCtrls(List<Map<String, dynamic>> rows) {
    final unmatched = _unmatched(rows);
    final keep = unmatched.map((e) => e.$2).toSet();
    for (final idx in _correctCtrls.keys.toList()) {
      if (!keep.contains(idx)) _correctCtrls.remove(idx)?.dispose();
    }
    for (final entry in unmatched) {
      final i = entry.$2;
      _correctCtrls.putIfAbsent(
        i,
        () => TextEditingController(text: '${entry.$1['name_raw'] ?? ''}'),
      );
    }
  }

  List<(Map<String, dynamic>, int)> _unmatched(
      List<Map<String, dynamic>> rows) {
    final out = <(Map<String, dynamic>, int)>[];
    for (var i = 0; i < rows.length; i++) {
      final r = rows[i];
      if (!_isOwnRow(r)) continue;
      final flags = r['flags'] is List
          ? (r['flags'] as List).map((e) => '$e').toList()
          : <String>[];
      if (flags.contains('name_unmatched') || r['matched_user_id'] == null) {
        // Resolve by the stored row index, not the position in this list:
        // a player's response can contain only their own row.
        final rawIndex = r['row_index'];
        final rowIndex =
            rawIndex is int ? rawIndex : int.tryParse('$rawIndex') ?? i;
        out.add((r, rowIndex));
      }
    }
    return out;
  }

  List<String> _problems(
      Map<String, dynamic> report, List<Map<String, dynamic>> rows) {
    final lines = rewardProblemsFor(report, rows, _isOwnRow)
        .map((p) => '${p.$1} ${p.$2}')
        .toList();
    if (_unmatched(rows).isNotEmpty) {
      lines.add(
          'Your name could not be matched to a registered player. Correct it below.');
    }
    return lines;
  }

  /// R3 resolver: post the corrected name for one row, then refresh.
  Future<void> _resolveUnmatched((Map<String, dynamic>, int) entry) async {
    final report = _report;
    if (report == null || _guildId.isEmpty || _resolving) return;
    final name = _correctCtrls[entry.$2]?.text.trim() ?? '';
    if (name.isEmpty) {
      showAppSnackBar(
          context, 'Type your in-game name as shown in the screenshot.',
          isError: true);
      return;
    }
    setState(() => _resolving = true);
    try {
      await _svc.resolveRow(_guildId, '${report['id']}', entry.$2, name);
      final data = await _svc.getReport(_guildId, '${report['id']}');
      if (!mounted) return;
      final fresh = data['report'] is Map
          ? Map<String, dynamic>.from(data['report'] as Map)
          : report;
      final rowsRaw = data['rows'];
      final rows = rowsRaw is List
          ? rowsRaw
              .whereType<Map>()
              .map((e) => Map<String, dynamic>.from(e))
              .toList()
          : _rows;
      setState(() {
        _report = fresh;
        _rows = rows;
        _syncCorrectionCtrls(rows);
      });
      showAppSnackBar(context, 'Name fixed. Check your result again.');
    } catch (e) {
      if (!mounted) return;
      showAppSnackBar(context,
          e is ApiException ? e.message : 'Could not fix that name. Try again.',
          isError: true);
    } finally {
      if (mounted) setState(() => _resolving = false);
    }
  }

  Future<void> _confirm() async {
    final report = _report;
    if (report == null || _guildId.isEmpty) return;
    final reportId = '${report['id'] ?? ''}';
    if (reportId.isEmpty) return;
    // G6 gate (button disabled in build): problems/unmatched must be
    // resolved first via _resolveUnmatched. Server confirm is unchanged.
    if (_problems(report, _rows).isNotEmpty || _unmatched(_rows).isNotEmpty) {
      showAppSnackBar(context, 'Fix the problem above first.', isError: true);
      return;
    }
    setState(() => _confirming = true);
    try {
      await _svc.confirmReport(_guildId, reportId);
      if (!mounted) return;
      setState(() {
        _report = <String, dynamic>{...report, 'status': 'accepted'};
        _confirming = false;
      });
      _pendingReportId = '';
      await RewardsUploadQueue.instance.clearPendingReport();
      await RewardsUploadQueue.instance.deleteDraft();
      if (!mounted) return;
      showAppSnackBar(context, 'Done. Your screenshot is saved for this week.');
    } catch (e) {
      if (!mounted) return;
      setState(() => _confirming = false);
      showAppSnackBar(context,
          e is ApiException ? e.message : 'Could not submit. Try again.',
          isError: true);
    }
  }

  Widget _rowLine(Map<String, dynamic> r) {
    final pts = r['last_week_activity'] ?? r['weekly_activity_table'];
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 6),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text('${r['name_raw'] ?? ''}',
                    style: const TextStyle(
                        fontWeight: FontWeight.bold, fontSize: 14)),
                Text('Level ${r['level'] ?? '-'}',
                    style: AppTypography.bodyMediumDark),
              ],
            ),
          ),
          Column(
            crossAxisAlignment: CrossAxisAlignment.end,
            children: [
              Text(
                pts == null
                    ? '-'
                    : _num.format(pts is num ? pts : num.tryParse('$pts') ?? 0),
                style:
                    const TextStyle(fontWeight: FontWeight.bold, fontSize: 14),
              ),
              Text('points ${pointsLabelForRow(r)}',
                  style: AppTypography.bodyMediumDark),
            ],
          ),
        ],
      ),
    );
  }

  List<AppStepState> _stepStates(bool accepted) {
    if (_guildError != null) {
      return const [
        AppStepState.blocked,
        AppStepState.upcoming,
        AppStepState.upcoming,
        AppStepState.upcoming
      ];
    }
    if (accepted) {
      return const [
        AppStepState.done,
        AppStepState.done,
        AppStepState.done,
        AppStepState.current
      ];
    }
    if (!_tipsSeen && _bytes == null && _report == null && _queued == null) {
      return const [
        AppStepState.done,
        AppStepState.current,
        AppStepState.upcoming,
        AppStepState.upcoming
      ];
    }
    return const [
      AppStepState.done,
      AppStepState.done,
      AppStepState.current,
      AppStepState.upcoming
    ];
  }

  int _stageIndex() {
    if (_progress.contains('Saving')) return 3;
    if (_progress.contains('Reading')) return 1;
    if (_progress.isNotEmpty) return 0;
    return 2; // polling the server: finding your name
  }

  @override
  Widget build(BuildContext context) {
    final isPhone = Responsive.isCompact(context);
    final subtitle = isPhone
        ? 'Read on this phone. Nothing is sent until you tap Send for checking.'
        : 'Read on this PC. Nothing is sent until you tap Send for checking.';
    final status = '${_report?['status'] ?? ''}';
    final isChecking =
        _working || const ['queued', 'processing'].contains(status);
    final isAwaiting = const ['awaiting_confirm', 'flagged'].contains(status);
    final isAccepted = status == 'accepted';
    final problems = _report == null ? <String>[] : _problems(_report!, _rows);
    final ownRows = _ownRows(_rows);
    final unmatched = _unmatched(_rows);

    return ListView(
      padding: AppSpacing.all16,
      children: [
        Center(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 640),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                if (_guildName.isNotEmpty)
                  Text(_guildName, style: AppTypography.bodyMediumDark),
                const SizedBox(height: AppSpacing.xs),
                Text(subtitle, style: AppTypography.bodyMediumDark),
                const SizedBox(height: AppSpacing.md),
                AppStepper(steps: [
                  AppStep(
                      label: 'Join guild', state: _stepStates(isAccepted)[0]),
                  AppStep(label: 'Prepare', state: _stepStates(isAccepted)[1]),
                  AppStep(label: 'Upload', state: _stepStates(isAccepted)[2]),
                  AppStep(label: 'Claim', state: _stepStates(isAccepted)[3]),
                ]),
                const SizedBox(height: AppSpacing.lg),
                if (_nameplateFailed) ...[
                  AppCard(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        Text(
                          'Could not load your player card. You can still upload; your name will be checked from the screenshot.',
                          style: AppTypography.bodyMediumDark,
                        ),
                        const SizedBox(height: AppSpacing.sm),
                        AppButton(
                          label: 'Retry',
                          variant: AppButtonVariant.secondary,
                          onPressed: () => _resolveOwnIdentity(),
                        ),
                      ],
                    ),
                  ),
                  const SizedBox(height: AppSpacing.md),
                ],
                if (_resolvingGuild) ...const [
                  SkeletonLoader(width: double.infinity, height: 180),
                  SizedBox(height: 12),
                  SkeletonLoader(width: double.infinity, height: 48),
                ] else if (_guildError != null) ...[
                  AppCard(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        Text(_guildError!, style: AppTypography.bodyMediumDark),
                        if (_guildLoadFailed) ...[
                          const SizedBox(height: AppSpacing.sm),
                          AppButton(
                            label: 'Retry',
                            variant: AppButtonVariant.secondary,
                            onPressed: () {
                              setState(() {
                                _resolvingGuild = true;
                                _guildError = null;
                              });
                              _resolveGuild();
                            },
                          ),
                        ],
                      ],
                    ),
                  ),
                ] else if (_profileChecked &&
                    (_ownIgn.isEmpty || _ownUid.isEmpty)) ...[
                  // Profile lock: rewards need the game name and UID from the player card.
                  AppCard(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        Text('Complete your profile first',
                            style: AppTypography.titleMediumDark),
                        const SizedBox(height: AppSpacing.xs),
                        Text(
                          'Rewards are locked until your game name and UID are on your player card'
                          '${_ownIgn.isNotEmpty ? ' (the UID is missing)' : _ownUid.isNotEmpty ? ' (the game name is missing)' : ''}.',
                          style: AppTypography.bodyMediumDark,
                        ),
                        const SizedBox(height: AppSpacing.md),
                        AppButton(
                          label: 'Open my player card',
                          onPressed: () => context.go('/me/profile'),
                        ),
                      ],
                    ),
                  ),
                ] else ...[
                  if (_queued != null) ...[
                    AppCard(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          Text('Waiting for connection.',
                              style: AppTypography.titleMediumDark),
                          const SizedBox(height: AppSpacing.xs),
                          Text(
                            'Your screenshot is saved on this device and will be checked automatically when you are back online.',
                            style: AppTypography.bodyMediumDark,
                          ),
                          const SizedBox(height: AppSpacing.md),
                          Text('Queued · ${_queued!.filename}',
                              style: AppTypography.label13SemiBold),
                          const SizedBox(height: AppSpacing.md),
                          AppButton(
                            label: 'Try now',
                            variant: AppButtonVariant.primary,
                            onPressed: _retryQueuedIfOnline,
                          ),
                          const SizedBox(height: AppSpacing.sm),
                          AppButton(
                            label: 'Remove from queue',
                            variant: AppButtonVariant.secondary,
                            onPressed: () async {
                              final rec = _queued;
                              _queueTimer?.cancel();
                              setState(() => _queued = null);
                              if (rec != null) {
                                await RewardsUploadQueue.instance
                                    .removeQueued(rec.id);
                              }
                              if (context.mounted) {
                                showAppSnackBar(
                                    context, 'Removed from the queue.');
                              }
                            },
                          ),
                        ],
                      ),
                    ),
                  ] else if (_bytes == null) ...[
                    if (_showTips) ...[
                      AppCard(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.stretch,
                          children: [
                            Text('Prepare your screenshot',
                                style: AppTypography.titleMediumDark),
                            const SizedBox(height: AppSpacing.xs),
                            Text(
                                'Most rejected uploads break one of these. It takes 10 seconds to check.',
                                style: AppTypography.bodyMediumDark),
                            const SizedBox(height: AppSpacing.md),
                            Text('•  Full screen. Don\'t crop or zoom.',
                                style: AppTypography.bodyMediumDark),
                            const SizedBox(height: AppSpacing.xs),
                            Text(
                                '•  Open the in-game Guild Roster page — the list with activity points.',
                                style: AppTypography.bodyMediumDark),
                            const SizedBox(height: AppSpacing.xs),
                            Text(
                                '•  Use Weekly Activity (this week). On Monday before 15:00 UTC, Last Week\'s Activity is also accepted.',
                                style: AppTypography.bodyMediumDark),
                            const SizedBox(height: AppSpacing.xs),
                            Text('•  Your name must be visible in the list.',
                                style: AppTypography.bodyMediumDark),
                            const SizedBox(height: AppSpacing.xs),
                            Text('•  One screenshot per week is enough.',
                                style: AppTypography.bodyMediumDark),
                            const SizedBox(height: AppSpacing.md),
                            AppButton(
                              label: 'Got it, choose screenshot',
                              variant: AppButtonVariant.primary,
                              onPressed: () async {
                                _tipsSeen = true;
                                await LocalStorage.instance
                                    .setBool('gr_rewards_tips_seen', true);
                                if (!mounted) return;
                                setState(() => _showTips = false);
                              },
                            ),
                            const SizedBox(height: AppSpacing.xs),
                            Text(
                                'We\'ll remember this. Find tips again with Show tips on the next screen.',
                                style: AppTypography.bodyMediumDark),
                          ],
                        ),
                      ),
                    ] else ...[
                      AppCard(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.stretch,
                          children: [
                            Row(
                              children: [
                                Expanded(
                                    child: Text('Choose your screenshot',
                                        style: AppTypography.titleMediumDark)),
                                AppButton(
                                  label: 'Show tips',
                                  variant: AppButtonVariant.ghost,
                                  onPressed: () =>
                                      setState(() => _showTips = true),
                                ),
                              ],
                            ),
                            const SizedBox(height: AppSpacing.xs),
                            Text('Full screen · Guild Roster activity list',
                                style: AppTypography.bodyMediumDark),
                            const SizedBox(height: AppSpacing.md),
                            AppButton(
                              label: 'Choose from gallery',
                              variant: AppButtonVariant.secondary,
                              icon: Icons.image,
                              isLoading: _picking,
                              onPressed: _picking
                                  ? null
                                  : () => _pick(ImageSource.gallery),
                            ),
                            const SizedBox(height: AppSpacing.sm),
                            AppButton(
                              label: 'Take a photo',
                              variant: AppButtonVariant.secondary,
                              icon: Icons.photo_camera,
                              isLoading: _picking,
                              onPressed: _picking
                                  ? null
                                  : () => _pick(ImageSource.camera),
                            ),
                            const SizedBox(height: AppSpacing.sm),
                            Text(
                                'Nothing is sent until you press Send for checking.',
                                style: AppTypography.bodyMediumDark),
                          ],
                        ),
                      ),
                    ],
                  ] else ...[
                    AppCard(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          ClipRRect(
                            borderRadius: BorderRadius.circular(10),
                            child: Image.memory(
                              Uint8List.fromList(_bytes!),
                              fit: BoxFit.contain,
                              errorBuilder: (_, __, ___) => Padding(
                                padding: AppSpacing.all16,
                                child: Text('Your screenshot',
                                    style: AppTypography.bodyMediumDark),
                              ),
                            ),
                          ),
                          if (!_working && _report == null) ...[
                            const SizedBox(height: AppSpacing.lg),
                            Text('Check your screenshot',
                                style: AppTypography.titleMediumDark),
                            const SizedBox(height: AppSpacing.xs),
                            Text(
                              '${_filename ?? 'screenshot.png'}${_bytes!.isNotEmpty ? ' · ${(_bytes!.length / 1024 / 1024).toStringAsFixed(1)} MB' : ''}',
                              style: AppTypography.bodyMediumDark,
                            ),
                            const SizedBox(height: AppSpacing.xs),
                            Text(
                                'Is the whole screen visible, with the in-game Guild Roster activity list open?',
                                style: AppTypography.bodyMediumDark),
                            const SizedBox(height: AppSpacing.md),
                            SizedBox(
                              width: double.infinity,
                              child: AppButton(
                                label: 'Send for checking',
                                variant: AppButtonVariant.primary,
                                icon: Icons.upload,
                                onPressed: _guildId.isEmpty
                                    ? null
                                    : () => _submitBytes(
                                        _bytes!, _filename ?? 'screenshot.png'),
                              ),
                            ),
                            const SizedBox(height: AppSpacing.sm),
                            SizedBox(
                              width: double.infinity,
                              child: AppButton(
                                label: 'Choose a different one',
                                variant: AppButtonVariant.ghost,
                                onPressed: () {
                                  unawaited(RewardsUploadQueue.instance
                                      .deleteDraft());
                                  setState(() {
                                    _bytes = null;
                                    _filename = null;
                                    _report = null;
                                    _error = null;
                                  });
                                },
                              ),
                            ),
                          ] else if (_resumeError && isChecking) ...[
                            const SizedBox(height: AppSpacing.lg),
                            Text('We couldn\'t check your screenshot',
                                style: AppTypography.titleMediumDark),
                            const SizedBox(height: AppSpacing.xs),
                            Text(
                              'Something went wrong on our side. Your screenshot is still here, nothing was lost.',
                              style: AppTypography.bodyMediumDark,
                            ),
                            const SizedBox(height: AppSpacing.md),
                            SizedBox(
                              width: double.infinity,
                              child: AppButton(
                                label: 'Try again',
                                variant: AppButtonVariant.primary,
                                onPressed: () {
                                  final rid = _pendingReportId.isNotEmpty
                                      ? _pendingReportId
                                      : '${_report?['id'] ?? ''}';
                                  if (rid.isEmpty) return;
                                  setState(() {
                                    _resumeError = false;
                                    _working = true;
                                  });
                                  unawaited(_poll(rid));
                                },
                              ),
                            ),
                            const SizedBox(height: AppSpacing.sm),
                            SizedBox(
                              width: double.infinity,
                              child: AppButton(
                                label: 'Upload another',
                                variant: AppButtonVariant.secondary,
                                onPressed: () async {
                                  await RewardsUploadQueue.instance
                                      .clearPendingReport();
                                  _pendingReportId = '';
                                  if (!mounted) return;
                                  setState(() {
                                    _report = null;
                                    _rows = <Map<String, dynamic>>[];
                                    _resumeError = false;
                                    _bytes = null;
                                    _filename = null;
                                    _error = null;
                                  });
                                  _pick();
                                },
                              ),
                            ),
                          ] else if (isChecking) ...[
                            const SizedBox(height: AppSpacing.lg),
                            Text(
                                _progress.isNotEmpty
                                    ? _progress
                                    : 'Checking your screenshot…',
                                style: AppTypography.bodyMediumDark),
                            const SizedBox(height: AppSpacing.md),
                            for (var i = 0; i < 4; i++)
                              Padding(
                                padding: const EdgeInsets.only(bottom: 6),
                                child: Row(
                                  children: [
                                    Icon(
                                      i < _stageIndex()
                                          ? Icons.check_circle
                                          : i == _stageIndex()
                                              ? Icons.hourglass_top
                                              : Icons.radio_button_unchecked,
                                      size: 18,
                                      color: i < _stageIndex()
                                          ? AppColors.jade
                                          : (i == _stageIndex()
                                              ? AppColors.gold
                                              : Colors.grey),
                                    ),
                                    const SizedBox(width: AppSpacing.sm),
                                    Expanded(
                                      child: Text(
                                        const [
                                          'Opened screenshot',
                                          'Reading the list',
                                          'Finding your name',
                                          'Saving points'
                                        ][i],
                                        style: AppTypography.bodyMediumDark,
                                      ),
                                    ),
                                  ],
                                ),
                              ),
                            const SizedBox(height: AppSpacing.sm),
                            Text(
                                'This usually takes under a minute. You can leave this screen; we\'ll keep going.',
                                style: AppTypography.bodyMediumDark),
                            const SizedBox(height: AppSpacing.md),
                            SizedBox(
                              width: double.infinity,
                              child: AppButton(
                                label: 'Cancel',
                                variant: AppButtonVariant.secondary,
                                onPressed: () =>
                                    setState(() => _cancelPoll = true),
                              ),
                            ),
                          ] else if (isAccepted) ...[
                            const SizedBox(height: AppSpacing.lg),
                            Text('Screenshot confirmed.',
                                style: AppTypography.titleMediumDark),
                            const SizedBox(height: AppSpacing.md),
                            SizedBox(
                              width: double.infinity,
                              child: AppButton(
                                label: 'Choose rewards',
                                variant: AppButtonVariant.primary,
                                onPressed: () => context.go('/guild'),
                              ),
                            ),
                          ] else if (isAwaiting) ...[
                            const SizedBox(height: AppSpacing.lg),
                            Text('Check the rows below match your screenshot.',
                                style: AppTypography.bodyMediumDark),
                            if (problems.isNotEmpty) ...[
                              const SizedBox(height: AppSpacing.md),
                              for (final p in problems)
                                Padding(
                                  padding: const EdgeInsets.only(bottom: 4),
                                  child: Text(p,
                                      style: TextStyle(
                                          color: AppColors.gold,
                                          fontSize: 14,
                                          height: 1.4)),
                                ),
                            ],
                            const SizedBox(height: AppSpacing.md),
                            for (final entry in ownRows.take(3))
                              _rowLine(entry.$1),
                            if (ownRows.isNotEmpty)
                              Padding(
                                padding: const EdgeInsets.only(top: 4),
                                child: Text(
                                  ownRows.length > 3
                                      ? 'Showing 3 of ${ownRows.length} rows'
                                      : 'Your row',
                                  style: AppTypography.bodyMediumDark,
                                ),
                              ),
                            if (unmatched.isNotEmpty) ...[
                              const SizedBox(height: AppSpacing.lg),
                              for (final entry in unmatched) ...[
                                TextField(
                                  controller: _correctCtrls[entry.$2],
                                  decoration: InputDecoration(
                                    labelText:
                                        'Correct name for row "${entry.$1['name_raw'] ?? ''}"',
                                  ),
                                ),
                                const SizedBox(height: AppSpacing.sm),
                                AppButton(
                                  label: 'Fix my name',
                                  variant: AppButtonVariant.secondary,
                                  isLoading: _resolving,
                                  onPressed: _resolving
                                      ? null
                                      : () => _resolveUnmatched(entry),
                                ),
                                const SizedBox(height: AppSpacing.md),
                              ],
                            ],
                            const SizedBox(height: AppSpacing.lg),
                            SizedBox(
                              width: double.infinity,
                              child: AppButton(
                                label: 'Correct, submit',
                                variant: AppButtonVariant.primary,
                                isLoading: _confirming,
                                onPressed: (_confirming ||
                                        problems.isNotEmpty ||
                                        unmatched.isNotEmpty)
                                    ? null
                                    : _confirm,
                              ),
                            ),
                            if (problems.isNotEmpty ||
                                unmatched.isNotEmpty) ...[
                              const SizedBox(height: AppSpacing.sm),
                              Text(
                                  'Fix the problem above first — Confirm unlocks when your result is clean.',
                                  style: AppTypography.bodyMediumDark),
                            ],
                            const SizedBox(height: AppSpacing.md),
                            SizedBox(
                              width: double.infinity,
                              child: AppButton(
                                label: 'Choose another',
                                variant: AppButtonVariant.secondary,
                                onPressed: _confirming
                                    ? null
                                    : () {
                                        setState(() {
                                          _report = null;
                                          _rows = <Map<String, dynamic>>[];
                                          _bytes = null;
                                          _filename = null;
                                          _error = null;
                                          _clearCorrections();
                                        });
                                        _pick();
                                      },
                              ),
                            ),
                          ] else if (_report != null &&
                              _report!.isNotEmpty) ...[
                            const SizedBox(height: AppSpacing.lg),
                            Text('This screenshot could not be used.',
                                style: AppTypography.titleMediumDark),
                            if (problems.isNotEmpty) ...[
                              const SizedBox(height: AppSpacing.md),
                              for (final p in problems)
                                Padding(
                                  padding: const EdgeInsets.only(bottom: 4),
                                  child: Text(p,
                                      style: TextStyle(
                                          color: AppColors.gold,
                                          fontSize: 14,
                                          height: 1.4)),
                                ),
                            ],
                            if (ownRows.isNotEmpty) ...[
                              const SizedBox(height: AppSpacing.md),
                              for (final entry in ownRows.take(3))
                                _rowLine(entry.$1),
                            ],
                            const SizedBox(height: AppSpacing.lg),
                            SizedBox(
                              width: double.infinity,
                              child: AppButton(
                                label: 'Choose another',
                                variant: AppButtonVariant.secondary,
                                onPressed: _pick,
                              ),
                            ),
                          ] else ...[
                            const SizedBox(height: AppSpacing.lg),
                            SizedBox(
                              width: double.infinity,
                              child: AppButton(
                                label: 'Try again',
                                variant: AppButtonVariant.primary,
                                isLoading: _working,
                                onPressed: _working || _bytes == null
                                    ? null
                                    : () => _submitBytes(
                                        _bytes!, _filename ?? 'screenshot.png'),
                              ),
                            ),
                            const SizedBox(height: AppSpacing.md),
                            SizedBox(
                              width: double.infinity,
                              child: AppButton(
                                label: 'Choose another',
                                variant: AppButtonVariant.secondary,
                                onPressed: _picking ? null : _pick,
                              ),
                            ),
                          ],
                        ],
                      ),
                    ),
                  ],
                  if (_error != null) ...[
                    const SizedBox(height: AppSpacing.md),
                    Text(_error!, style: AppTypography.body13Crimson),
                  ],
                ],
                const SizedBox(height: AppSpacing.section),
              ],
            ),
          ),
        ),
      ],
    );
  }
}
