import 'package:flutter/material.dart';

import '../../core/theme/app_colors.dart';
import '../../models/tournament_model.dart';
import '../../widgets/app_button.dart';
import '../notifications/date_sort.dart';

/// ORG-1: role-only organizer tools sheet. Only the primary next action
/// (generate matches) is gold; every other action is secondary.
class OrganizerToolsSheet extends StatelessWidget {
  const OrganizerToolsSheet({
    super.key,
    required this.tourney,
    required this.onAction,
  });

  final TournamentModel tourney;
  final ValueChanged<String> onAction;

  @override
  Widget build(BuildContext context) {
    final bool hasMatches = tourney.matches.isNotEmpty;
    final bool is3v3 = tourney.format.toLowerCase() == '3v3';
    final List<Map<String, dynamic>> logs = sortMapRowsByDateDesc(
      tourney.actionLogs,
      keys: const <String>[
        'created_at',
        'createdAt',
        'timestamp',
        'action_at',
        'actionAt',
      ],
    );

    return ListView(
      shrinkWrap: true,
      padding: const EdgeInsets.fromLTRB(20, 4, 20, 24),
      children: <Widget>[
        const Text(
          'Only organisers and judges see this sheet. Destructive actions name '
          'what is lost, and every action is written to the audit log.',
          style: TextStyle(fontSize: 13, height: 19 / 13),
        ),
        const SizedBox(height: 16),
        _tool(context, 'Edit event', Icons.edit_calendar_outlined, 'edit'),
        AppButton(
          label: 'Generate matches',
          icon: Icons.play_arrow,
          onPressed: () => onAction('generate'),
        ),
        const SizedBox(height: 8),
        _tool(context, 'Declare match winner', Icons.emoji_events_outlined,
            'declare'),
        _tool(context, 'Change winner', Icons.swap_horiz, 'changeWinner'),
        _tool(context, 'Re-open match', Icons.restart_alt, 'reopen'),
        _tool(context, 'No contest', Icons.block, 'noContest'),
        _tool(context, 'Restart tournament', Icons.settings_backup_restore,
            'restart'),
        _tool(
            context, 'Skip cooldown', Icons.timer_off_outlined, 'skipCooldown'),
        _tool(context, 'End tournament', Icons.flag_outlined, 'endTournament'),
        _tool(context, 'Judges', Icons.gavel_outlined, 'manageJudges'),
        if (is3v3)
          _tool(context, '3v3 role confirm', Icons.groups_outlined,
              'confirmRoles'),
        if (is3v3 && hasMatches)
          _tool(context, 'Generate 3v3 teams', Icons.shuffle, 'generateTeams'),
        if (logs.isNotEmpty) ...<Widget>[
          const SizedBox(height: 16),
          ExpansionTile(
            tilePadding: EdgeInsets.zero,
            childrenPadding: EdgeInsets.zero,
            title: Text(
              'More: Audit log (${logs.length})',
              style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w700),
            ),
            children: logs.map<Widget>((Map<String, dynamic> log) {
              final dynamic created = log['created_at'];
              final String when = created is num
                  ? DateTime.fromMillisecondsSinceEpoch(created.toInt())
                      .toLocal()
                      .toString()
                  : '';
              return ListTile(
                dense: true,
                contentPadding: EdgeInsets.zero,
                title: Text(
                  '${log['actor_name'] ?? 'Organizer'} · ${log['action'] ?? ''}',
                  style: const TextStyle(fontSize: 13),
                ),
                subtitle: Text(
                  '${log['detail'] ?? ''}${when.isNotEmpty ? ' · $when' : ''}',
                  style: const TextStyle(fontSize: 12),
                ),
              );
            }).toList(),
          ),
        ],
      ],
    );
  }

  Widget _tool(
    BuildContext context,
    String label,
    IconData icon,
    String action,
  ) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: AppButton(
        label: label,
        icon: icon,
        variant: AppButtonVariant.secondary,
        onPressed: () => onAction(action),
      ),
    );
  }
}

/// Small read-only summary used by the 3v3 confirm sheet.
class ThreeVThreeRoleSummary extends StatelessWidget {
  const ThreeVThreeRoleSummary({
    super.key,
    required this.healers,
    required this.nonHealers,
    required this.checkedIn,
  });

  final int healers;
  final int nonHealers;
  final int checkedIn;

  @override
  Widget build(BuildContext context) {
    final int idealTeams = checkedIn ~/ 3;
    final bool imbalanced = healers != idealTeams;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: <Widget>[
        Wrap(
          spacing: 8,
          runSpacing: 8,
          children: <Widget>[
            _chip('Healers $healers', AppColors.gold),
            _chip('Non-healers $nonHealers', AppColors.azure),
            _chip('Checked-in $checkedIn', AppColors.emerald),
            _chip('Ideal teams $idealTeams', AppColors.darkBorderLight),
          ],
        ),
        const SizedBox(height: 8),
        Container(
          padding: const EdgeInsets.all(10),
          decoration: BoxDecoration(
            color: imbalanced
                ? AppColors.crimson.withValues(alpha: 0.14)
                : AppColors.emerald.withValues(alpha: 0.14),
            borderRadius: BorderRadius.circular(8),
          ),
          child: Text(
            imbalanced
                ? 'Roles are imbalanced. $checkedIn checked-in players make '
                    '$idealTeams full team(s), which need $idealTeams healer(s), '
                    'but $healers healer(s) are marked.'
                : 'Roles are balanced. $healers healer(s) for $idealTeams ideal team(s).',
            style: const TextStyle(fontSize: 12, height: 17 / 12),
          ),
        ),
      ],
    );
  }

  Widget _chip(String label, Color color) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
      decoration: BoxDecoration(
        color: color.withValues(alpha: 0.16),
        borderRadius: BorderRadius.circular(999),
      ),
      child: Text(
        label,
        style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w700),
      ),
    );
  }
}
