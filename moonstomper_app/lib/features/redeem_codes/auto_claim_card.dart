import 'dart:typed_data';

import 'package:flutter/material.dart';

import '../../core/theme/app_colors.dart';
import '../../core/theme/app_spacing.dart';
import '../../core/theme/app_typography.dart';
import '../../widgets/app_button.dart';
import '../../widgets/app_card.dart';
import '../../widgets/app_overlay.dart';
import '../../widgets/app_progress.dart';
import 'auto_claim.dart';
import 'redeem_codes_logic.dart';

String codeCount(int count) => count == 1 ? '1 code' : '$count codes';

Widget _note(BuildContext context, String text) => Text(
      text,
      style: AppTypography.body13.copyWith(
        color: Theme.of(context).brightness == Brightness.dark
            ? AppColors.textSecondaryDark
            : AppColors.textSecondaryLight,
      ),
    );

/// Windows only: lets the app enter all codes in the running game.
class AutoClaimCard extends StatefulWidget {
  final AutoClaimController claim;
  final RedeemCodesController book;

  const AutoClaimCard({super.key, required this.claim, required this.book});

  @override
  State<AutoClaimCard> createState() => _AutoClaimCardState();
}

class _AutoClaimCardState extends State<AutoClaimCard> {
  @override
  Widget build(BuildContext context) {
    if (!widget.claim.isSupported) return const SizedBox.shrink();
    return ListenableBuilder(
      listenable: widget.claim,
      builder: (BuildContext context, _) {
        final AutoClaimController claim = widget.claim;
        return Padding(
          padding: const EdgeInsets.only(bottom: AppSpacing.md),
          child: AppCard(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: <Widget>[
                if (claim.isRunning)
                  ..._running(context, claim)
                else ...<Widget>[
                  _offer(context, claim),
                  if (claim.phase == AutoClaimPhase.finished)
                    ..._summary(context, claim),
                ],
              ],
            ),
          ),
        );
      },
    );
  }

  Widget _offer(BuildContext context, AutoClaimController claim) {
    final int count = AutoClaimController.codesToClaim(widget.book).length;
    return Row(
      children: <Widget>[
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: <Widget>[
              const Text('Auto claim', style: AppTypography.heading16Bold),
              _note(
                context,
                count == 0
                    ? 'You have used every active code.'
                    : 'Let the app enter ${codeCount(count)} in the game for you.',
              ),
            ],
          ),
        ),
        const SizedBox(width: AppSpacing.md),
        AppButton(
          label: 'Auto claim',
          icon: Icons.bolt,
          onPressed: () => _ask(context, claim),
        ),
      ],
    );
  }

  Future<void> _ask(BuildContext context, AutoClaimController claim) async {
    final bool? includeUsed = await showAppOverlay<bool>(
      context,
      title: 'Auto claim',
      child: _AutoClaimDialog(book: widget.book),
    );
    if (includeUsed == null || !mounted) return;
    await claim.start(widget.book, includeUsed: includeUsed);
  }

  List<Widget> _running(BuildContext context, AutoClaimController claim) {
    final String status = switch (claim.phase) {
      AutoClaimPhase.starting =>
        'Press Yes when Windows asks for permission.',
      AutoClaimPhase.paused => 'Paused. Go back to the game to continue.',
      AutoClaimPhase.waiting =>
        'The game wants a short break. It continues by itself.',
      AutoClaimPhase.trying => 'Entering ${claim.currentCode}',
      _ => 'Opening the code window in the game',
    };
    return <Widget>[
      const Text('Auto claim', style: AppTypography.heading16Bold),
      Semantics(liveRegion: true, child: _note(context, status)),
      const SizedBox(height: AppSpacing.md),
      AppProgress(
        value: claim.phase == AutoClaimPhase.starting
            ? null
            : claim.done / claim.total,
        label: '${claim.done} of ${claim.total} codes',
      ),
      const SizedBox(height: AppSpacing.md),
      Align(
        alignment: AlignmentDirectional.centerStart,
        child: AppButton(
          label: 'Stop',
          icon: Icons.stop,
          variant: AppButtonVariant.outline,
          onPressed: claim.stop,
        ),
      ),
    ];
  }

  List<Widget> _summary(BuildContext context, AutoClaimController claim) {
    final int claimed = claim.count(ClaimOutcome.claimed);
    final int used = claim.count(ClaimOutcome.alreadyUsed);
    final int silent = claim.count(ClaimOutcome.noAnswer);
    final List<String> missing = claim.codesWith(ClaimOutcome.notFound);
    final int left = claim.total - claim.done;
    return <Widget>[
      const SizedBox(height: AppSpacing.md),
      if (claim.problem != null)
        Padding(
          padding: AppSpacing.bottom8,
          child: Text(
            claim.problem!,
            style: AppTypography.body13.copyWith(color: AppColors.crimson),
          ),
        ),
      if (claimed > 0)
        Text(
          'Claimed ${codeCount(claimed)}. The rewards are in your in-game mail.',
          style: AppTypography.label13SemiBold,
        ),
      if (used > 0) _note(context, '${codeCount(used)} had already been used.'),
      if (missing.isNotEmpty)
        SelectionArea(
          child: _note(context, 'The game does not know: ${missing.join(', ')}'),
        ),
      if (silent > 0) _note(context, '${codeCount(silent)} got no answer.'),
      if (left > 0 && claim.done > 0) _note(context, '${codeCount(left)} not tried.'),
      for (final MapEntry<Uint8List, List<String>> answer
          in claim.unreadAnswers.entries)
        _unreadAnswer(context, claim, answer.key, answer.value),
    ];
  }

  /// The game's own words, for example in another language.
  Widget _unreadAnswer(BuildContext context, AutoClaimController claim,
      Uint8List picture, List<String> codes) {
    return Padding(
      padding: const EdgeInsets.only(top: AppSpacing.sm),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: <Widget>[
          _note(context, 'For ${codeCount(codes.length)} the game said:'),
          const SizedBox(height: AppSpacing.xs),
          ConstrainedBox(
            constraints: const BoxConstraints(maxHeight: 28),
            child: Image.memory(
              picture,
              semanticLabel: 'Message from the game',
              fit: BoxFit.contain,
            ),
          ),
          const SizedBox(height: AppSpacing.xs),
          AppButton(
            label: 'Mark ${codeCount(codes.length)} as used',
            variant: AppButtonVariant.outline,
            onPressed: () => claim.markAsUsed(widget.book, codes),
          ),
        ],
      ),
    );
  }
}

/// Says what will happen before Windows asks for permission. Gives back
/// whether to try used codes too, or nothing when the player changes their mind.
class _AutoClaimDialog extends StatefulWidget {
  final RedeemCodesController book;

  const _AutoClaimDialog({required this.book});

  @override
  State<_AutoClaimDialog> createState() => _AutoClaimDialogState();
}

class _AutoClaimDialogState extends State<_AutoClaimDialog> {
  bool _includeUsed = false;

  /// Measured in the game: about four seconds for a code, ten to get there.
  static String _duration(int codes) {
    final int minutes = ((codes * 4 + 10) / 60).ceil();
    return minutes == 1 ? 'about a minute' : 'about $minutes minutes';
  }

  @override
  Widget build(BuildContext context) {
    final int count = AutoClaimController.codesToClaim(widget.book,
            includeUsed: _includeUsed)
        .length;
    return Padding(
      padding: const EdgeInsets.fromLTRB(20, 8, 20, 20),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: <Widget>[
          const Text(
            'Start Where Winds Meet and enter the game first. The app then opens the '
            'code window in the game, enters every code and marks it as used.',
          ),
          const SizedBox(height: AppSpacing.md),
          const Text(
            'Windows asks for permission once, because the game runs as administrator. '
            'Leave the mouse and keyboard alone while it works. Switch to another '
            'window to pause it.',
          ),
          const SizedBox(height: AppSpacing.md),
          _note(
            context,
            'The game\'s rules may not allow automatic input. Use it at your own risk.',
          ),
          SwitchListTile.adaptive(
            contentPadding: EdgeInsets.zero,
            title: const Text('Also try codes marked as used'),
            subtitle: const Text('For a second character'),
            value: _includeUsed,
            onChanged: (bool value) => setState(() => _includeUsed = value),
          ),
          const SizedBox(height: AppSpacing.sm),
          AppButton(
            label: count == 0 ? 'Nothing to claim' : 'Claim ${codeCount(count)}',
            onPressed:
                count == 0 ? null : () => Navigator.of(context).pop(_includeUsed),
          ),
          if (count > 0) ...<Widget>[
            const SizedBox(height: AppSpacing.sm),
            _note(context, 'Takes ${_duration(count)}.'),
          ],
        ],
      ),
    );
  }
}
