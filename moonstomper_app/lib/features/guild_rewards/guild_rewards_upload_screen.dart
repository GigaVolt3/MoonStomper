import 'dart:async';
import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:image_picker/image_picker.dart';
import 'package:intl/intl.dart';

import '../../core/api/api_client.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_spacing.dart';
import '../../core/theme/app_typography.dart';
import '../../core/utils/responsive.dart';
import '../../state/guild_controller.dart';
import '../../widgets/app_button.dart';
import '../../widgets/app_card.dart';
import '../../widgets/app_snackbar.dart';
import '../../widgets/skeleton_loader.dart';
import 'guild_ocr_engine.dart';
import 'guild_rewards_service.dart';

final NumberFormat _num = NumberFormat('#,##0');

class GuildRewardsUploadScreen extends StatefulWidget {
  const GuildRewardsUploadScreen({super.key});

  @override
  State<GuildRewardsUploadScreen> createState() => _GuildRewardsUploadScreenState();
}

class _GuildRewardsUploadScreenState extends State<GuildRewardsUploadScreen> {
  final GuildRewardsService _svc = GuildRewardsService();
  final ImagePicker _picker = ImagePicker();

  String _guildId = '';
  String _guildName = '';
  bool _resolvingGuild = true;
  String? _guildError;

  List<int>? _bytes;
  String? _filename;
  bool _picking = false;
  bool _working = false;
  bool _confirming = false;
  String? _error;
  String _progress = '';

  Map<String, dynamic>? _report;
  List<Map<String, dynamic>> _rows = <Map<String, dynamic>>[];
  final Map<int, TextEditingController> _correctCtrls = <int, TextEditingController>{};
  bool _disposed = false;

  @override
  void initState() {
    super.initState();
    _resolveGuild();
  }

  @override
  void dispose() {
    _disposed = true;
    // Leaving the screen: free the hidden reader now (no-op while a read is running).
    unawaited(GuildOcrEngine.instance.dispose());
    for (final c in _correctCtrls.values) {
      c.dispose();
    }
    super.dispose();
  }

  Future<void> _resolveGuild() async {
    final ctrl = GuildController.instance;
    if (ctrl.currentGuild == null && ctrl.guilds.isEmpty) {
      await ctrl.fetchGuilds();
    }
    // Prefer the guild the server has accepted this account into.
    String? pickId;
    String pickName = '';
    try {
      final mine = await GuildRewardsService().getMyGuilds();
      final pick = '${mine['resolvedMainGuildId'] ?? ''}';
      final list = mine['guilds'] is List ? (mine['guilds'] as List).whereType<Map>() : const <Map>[];
      for (final g in list) {
        if (pick.isNotEmpty ? '${g['id']}' == pick : g['approved'] == true) {
          pickId = '${g['id']}';
          pickName = '${g['name'] ?? ''}';
          break;
        }
      }
    } catch (_) {}
    if (_disposed || !mounted) return;
    final guild = ctrl.currentGuild;
    setState(() {
      _resolvingGuild = false;
      _guildId = pickId ?? guild?.id ?? '';
      _guildName = pickId != null ? pickName : (guild?.name ?? '');
      if (_guildId.isEmpty) _guildError = 'No guild selected. Choose a guild first, then come back.';
    });
  }

  Future<void> _pick() async {
    setState(() {
      _picking = true;
      _error = null;
    });
    try {
      final x = await _picker.pickImage(source: ImageSource.gallery);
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
      if (_guildId.isNotEmpty) unawaited(_submitBytes(bytes, fname));
    } catch (_) {
      if (!mounted) return;
      showAppSnackBar(context, 'Could not pick that image. Try again.', isError: true);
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
    setState(() {
      _working = true;
      _error = null;
      _report = <String, dynamic>{'status': 'processing'};
      _rows = <Map<String, dynamic>>[];
    });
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
    if (!outcome.ok || outcome.reportId.isEmpty) {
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
    setState(() => _progress = '');
    await _poll(outcome.reportId);
  }

  Future<void> _poll(String reportId) async {
    for (var i = 0; i < 40; i++) {
      if (_disposed || !mounted) return;
      try {
        final data = await _svc.getReport(_guildId, reportId);
        if (_disposed || !mounted) return;
        final report = data['report'] is Map ? Map<String, dynamic>.from(data['report'] as Map) : <String, dynamic>{};
        final rowsRaw = data['rows'];
        final rows = rowsRaw is List
            ? rowsRaw.whereType<Map>().map((e) => Map<String, dynamic>.from(e)).toList()
            : <Map<String, dynamic>>[];
        setState(() {
          _report = report;
          _rows = rows;
          _working = false;
          _syncCorrectionCtrls(rows);
        });
        final status = '${report['status'] ?? ''}';
        if (!const ['queued', 'processing'].contains(status)) return;
      } catch (e) {
        if (_disposed || !mounted) return;
        setState(() {
          _working = false;
          _error = e is ApiException ? e.message : 'Couldn\'t check your screenshot. Try again.';
        });
        return;
      }
      setState(() => _working = true);
      await Future<void>.delayed(const Duration(seconds: 3));
    }
    if (mounted) setState(() => _working = false);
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

  List<(Map<String, dynamic>, int)> _unmatched(List<Map<String, dynamic>> rows) {
    final out = <(Map<String, dynamic>, int)>[];
    for (var i = 0; i < rows.length; i++) {
      final r = rows[i];
      final flags = r['flags'] is List ? (r['flags'] as List).map((e) => '$e').toList() : <String>[];
      if (flags.contains('name_unmatched') || r['matched_user_id'] == null) {
        out.add((r, i));
      }
    }
    return out;
  }

  List<String> _problems(Map<String, dynamic> report, List<Map<String, dynamic>> rows) {
    final lines = <String>[];
    final v = report['verification'] is Map ? Map<String, dynamic>.from(report['verification'] as Map) : <String, dynamic>{};
    const reasonText = <String, String>{
      'uid_mismatch_screenshot_owner': 'The UID in this screenshot does not match your profile UID.',
      'claimed_ign_not_in_screenshot': 'Your profile name was not found in this screenshot.',
      'uid_not_readable_in_screenshot': 'We could not read the UID at the bottom of this screenshot.',
      'registered_to_different_user': 'This game name belongs to a different profile.',
      'submitter_ign_missing': 'No game name was linked to this upload.',
    };
    final reasons = v['reasons'] is List ? v['reasons'] as List : const [];
    for (final code in reasons) {
      final t = reasonText['$code'];
      if (t != null) lines.add(t);
    }
    final vStatus = '${v['status'] ?? ''}';
    if (vStatus.isNotEmpty && vStatus != 'verified' && vStatus != 'partial' && lines.isEmpty) {
      lines.add('We could not verify this screenshot against your profile.');
    }
    final unmatched = _unmatched(rows).length;
    if (unmatched > 0) {
      lines.add('$unmatched name(s) could not be matched to registered players. Wrong numbers? Upload again.');
    }
    return lines;
  }

  Future<void> _confirm() async {
    final report = _report;
    if (report == null || _guildId.isEmpty) return;
    final reportId = '${report['id'] ?? ''}';
    if (reportId.isEmpty) return;
    setState(() => _confirming = true);
    try {
      final unmatched = _unmatched(_rows);
      if (unmatched.isNotEmpty) {
        var savedAny = false;
        for (final entry in unmatched) {
          final ctrl = _correctCtrls[entry.$2];
          final name = ctrl?.text.trim() ?? '';
          if (name.isEmpty) continue;
          await _svc.resolveRow(_guildId, reportId, entry.$2, name);
          savedAny = true;
        }
        if (!savedAny) {
          if (!mounted) return;
          showAppSnackBar(context, 'Correct the highlighted names first.', isError: true);
          setState(() => _confirming = false);
          return;
        }
      }
      await _svc.confirmReport(_guildId, reportId);
      if (!mounted) return;
      setState(() {
        _report = <String, dynamic>{...report, 'status': 'accepted'};
        _confirming = false;
      });
      showAppSnackBar(context, 'Done. Your screenshot is saved for this week.');
    } catch (e) {
      if (!mounted) return;
      setState(() => _confirming = false);
      showAppSnackBar(context, e is ApiException ? e.message : 'Could not submit. Try again.', isError: true);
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
                Text('${r['name_raw'] ?? ''}', style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 14)),
                Text('Level ${r['level'] ?? '-'}', style: AppTypography.bodyMediumDark),
              ],
            ),
          ),
          Text(
            pts == null ? '-' : _num.format(pts is num ? pts : num.tryParse('$pts') ?? 0),
            style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 14),
          ),
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final isPhone = Responsive.isCompact(context);
    final subtitle = isPhone
        ? 'Read on this phone. Nothing is submitted until you confirm.'
        : 'Read on this PC. Nothing is submitted until you confirm.';
    final status = '${_report?['status'] ?? ''}';
    final isChecking = _working || const ['queued', 'processing'].contains(status);
    final isAwaiting = const ['awaiting_confirm', 'flagged'].contains(status);
    final isAccepted = status == 'accepted';
    final problems = _report == null ? <String>[] : _problems(_report!, _rows);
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
                if (_guildName.isNotEmpty) Text(_guildName, style: AppTypography.bodyMediumDark),
                const Text('Check your screenshot', style: AppTypography.displayLargeDark),
                const SizedBox(height: AppSpacing.xs),
                Text(subtitle, style: AppTypography.bodyMediumDark),
                const SizedBox(height: AppSpacing.lg),
                if (_resolvingGuild) ...const [
                  SkeletonLoader(width: double.infinity, height: 180),
                  SizedBox(height: 12),
                  SkeletonLoader(width: double.infinity, height: 48),
                ] else if (_guildError != null) ...[
                  AppCard(
                    child: Text(_guildError!, style: AppTypography.bodyMediumDark),
                  ),
                ] else ...[
                  if (_bytes == null) ...[
                    AppCard(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          const Text('Choose a screenshot of the guild activity list.', style: AppTypography.bodyMediumDark),
                          const SizedBox(height: AppSpacing.md),
                          AppButton(
                            label: 'Choose a screenshot',
                            variant: AppButtonVariant.primary,
                            isLoading: _picking,
                            onPressed: _picking ? null : _pick,
                          ),
                        ],
                      ),
                    ),
                  ] else ...[
                    AppCard(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          ClipRRect(
                            borderRadius: BorderRadius.circular(10),
                            child: Image.memory(
                              Uint8List.fromList(_bytes!),
                              fit: BoxFit.cover,
                              errorBuilder: (_, __, ___) => const Padding(
                                padding: AppSpacing.all16,
                                child: Text('Your screenshot', style: AppTypography.bodyMediumDark),
                              ),
                            ),
                          ),
                          if (isChecking) ...[
                            const SizedBox(height: AppSpacing.lg),
                            Text(_progress.isNotEmpty ? _progress : 'Reading your screenshot…', style: AppTypography.bodyMediumDark),
                            const SizedBox(height: AppSpacing.md),
                            const SkeletonLoader(width: double.infinity, height: 14),
                            const SizedBox(height: 8),
                            const SkeletonLoader(width: double.infinity, height: 14),
                            const SizedBox(height: 8),
                            const SkeletonLoader(width: double.infinity, height: 14),
                          ] else if (isAccepted) ...[
                            const SizedBox(height: AppSpacing.lg),
                            const Text('Screenshot confirmed.', style: AppTypography.titleMediumDark),
                            const SizedBox(height: AppSpacing.md),
                            SizedBox(
                              width: double.infinity,
                              child: AppButton(
                                label: 'Back to rewards',
                                variant: AppButtonVariant.primary,
                                onPressed: () => context.canPop() ? context.pop() : context.go('/guild-rewards'),
                              ),
                            ),
                          ] else if (isAwaiting) ...[
                            const SizedBox(height: AppSpacing.lg),
                            const Text('Check the rows below match your screenshot.', style: AppTypography.bodyMediumDark),
                            if (problems.isNotEmpty) ...[
                              const SizedBox(height: AppSpacing.md),
                              for (final p in problems)
                                Padding(
                                  padding: const EdgeInsets.only(bottom: 4),
                                  child: Text(p, style: const TextStyle(color: AppColors.gold, fontSize: 13, height: 1.4)),
                                ),
                            ],
                            const SizedBox(height: AppSpacing.md),
                            for (final r in _rows.take(3)) _rowLine(r),
                            if (_rows.isNotEmpty)
                              Padding(
                                padding: const EdgeInsets.only(top: 4),
                                child: Text(
                                  'Showing ${_rows.length > 3 ? 3 : _rows.length} of ${_rows.length} rows',
                                  style: AppTypography.bodyMediumDark,
                                ),
                              ),
                            if (unmatched.isNotEmpty) ...[
                              const SizedBox(height: AppSpacing.lg),
                              for (final entry in unmatched) ...[
                                TextField(
                                  controller: _correctCtrls[entry.$2],
                                  decoration: InputDecoration(
                                    labelText: 'Correct name for row "${entry.$1['name_raw'] ?? ''}"',
                                  ),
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
                                onPressed: _confirming ? null : _confirm,
                              ),
                            ),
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
                          ] else if (_report != null && _report!.isNotEmpty) ...[
                            const SizedBox(height: AppSpacing.lg),
                            const Text('This screenshot could not be used.', style: AppTypography.titleMediumDark),
                            if (problems.isNotEmpty) ...[
                              const SizedBox(height: AppSpacing.md),
                              for (final p in problems)
                                Padding(
                                  padding: const EdgeInsets.only(bottom: 4),
                                  child: Text(p, style: const TextStyle(color: AppColors.gold, fontSize: 13, height: 1.4)),
                                ),
                            ],
                            if (_rows.isNotEmpty) ...[
                              const SizedBox(height: AppSpacing.md),
                              for (final r in _rows.take(3)) _rowLine(r),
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
                                    : () => _submitBytes(_bytes!, _filename ?? 'screenshot.png'),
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
