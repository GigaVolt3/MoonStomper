import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import '../../core/api/api_client.dart';
import '../../core/api/api_endpoints.dart';
import '../../core/services/user_resolver_service.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_spacing.dart';
import '../../core/utils/formatters.dart';
import '../../models/event_model.dart';
import '../../models/user_model.dart';
import '../../state/auth_controller.dart';
import '../../widgets/app_badge.dart';
import '../../widgets/app_button.dart';
import '../../widgets/app_overlay.dart';
import '../../widgets/app_text_field.dart';
import '../../widgets/markdown_viewer.dart';
import '../../widgets/media_view.dart';
import 'events_logic.dart';
import 'events_widgets.dart';
import '../../core/theme/app_typography.dart';

/// EVT-3: one sheet for event details, sign-up and roster (web parity).
/// The legacy show*Dialog entry points below stay as wrappers.
Future<void> showEventSheet(
  BuildContext context,
  EventModel ev, {
  String initialTab = 'details',
  required Future<void> Function() onRegistered,
  Future<void> Function(EventModel ev)? onCancelRegistration,
}) async {
  if (initialTab != 'roster' && !ev.isPaused) {
    final String? ign = await _fetchIgn();
    if (!context.mounted) return;
    if (ignGateBlocks(ign)) {
      await showAppOverlay<void>(
        context,
        title: 'Set your in-game name first',
        child: Padding(
          padding: const EdgeInsets.fromLTRB(20, 8, 20, 20),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              const Text(
                'Set your in-game name on your profile before registering for events.',
              ),
              const SizedBox(height: 16),
              AppButton(
                label: 'Go to my profile',
                onPressed: () {
                  Navigator.of(context).maybePop();
                  GoRouter.maybeOf(context)?.push('/me');
                },
              ),
            ],
          ),
        ),
      );
      return;
    }
  }

  if (!context.mounted) return;
  await showAppOverlay<void>(
    context,
    title: ev.title,
    child: _EventSheet(
      ev: ev,
      initialTab: initialTab,
      onRegistered: onRegistered,
      onCancelRegistration: onCancelRegistration,
    ),
  );
}

bool _isHealerRoleName(String? name) {
  if (name == null || name.isEmpty) return false;
  return RegExp(r'\bheal(?:er|ers|ing)?\b', caseSensitive: false)
      .hasMatch(name);
}

/// Opens the signup sheet for a tournament/event id using the member's
/// `/api/user-events` payload (same entry point as web `/user-events?signup=`).
Future<void> openEventRegistrationById(
  BuildContext context,
  String eventId, {
  Future<void> Function()? onRegistered,
}) async {
  try {
    final dynamic res = await ApiClient.instance.get(ApiEndpoints.userEvents);
    EventModel? target;
    if (res is List<dynamic>) {
      for (final dynamic item in res) {
        if (item is Map &&
            (item['id'] ?? item['event_id'])?.toString() == eventId) {
          target = EventModel.fromJson(Map<String, dynamic>.from(item));
          break;
        }
      }
    }
    if (!context.mounted) return;
    if (target == null) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
            content: Text('Could not find this event for your account.')),
      );
      return;
    }
    await showEventSheet(
      context,
      target,
      onRegistered: onRegistered ?? () async {},
    );
  } catch (e) {
    debugPrint(e.toString());
    if (context.mounted) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Could not open registration.')),
      );
    }
  }
}

/// Null means the fetch failed; callers show details with fallback names
/// instead of blocking the whole dialog.
Future<String?> _fetchIgn() async {
  try {
    final dynamic res = await ApiClient.instance.get(ApiEndpoints.userProfile);
    if (res is Map<String, dynamic>) {
      final dynamic profile = res['profile'];
      if (profile is Map<String, dynamic>) {
        return (profile['game_username'] ?? profile['gameUsername'] ?? '')
            .toString();
      }
      return (res['game_username'] ?? res['gameUsername'] ?? '').toString();
    }
  } catch (_) {
    // Fetch failed: do not block details (see ignGateBlocks).
  }
  return null;
}

class _EventSheet extends StatefulWidget {
  const _EventSheet({
    required this.ev,
    required this.initialTab,
    required this.onRegistered,
    this.onCancelRegistration,
  });

  final EventModel ev;
  final String initialTab;
  final Future<void> Function() onRegistered;
  final Future<void> Function(EventModel ev)? onCancelRegistration;

  @override
  State<_EventSheet> createState() => _EventSheetState();
}

class _EventSheetState extends State<_EventSheet> {
  late String _selectedRole;
  late String _selectedStatus;
  bool _isSubmitting = false;
  bool _isDrawing = false;
  List<String>? _drawnWinners;
  bool _showRoster = false;
  final Map<String, TextEditingController> _fieldControllers =
      <String, TextEditingController>{};
  final Map<String, String> _selectValues = <String, String>{};
  late final TextEditingController _noteController;
  late final TextEditingController _teamController;
  bool _isHealer = false;
  String? _submitError;

  EventModel get ev => widget.ev;

  bool get _is3v3 =>
      ev.eventType.toLowerCase() == 'tournament' &&
      (ev.tournamentFormat ?? '').toLowerCase() == '3v3';

  bool get _isFixedTeams =>
      _is3v3 && (ev.teamMode ?? 'random').toLowerCase() == 'fixed';

  @override
  void initState() {
    super.initState();
    _showRoster = widget.initialTab == 'roster';
    final EventRoleModel? firstOpenRole =
        ev.eventRoles.where((r) => !r.isFull).firstOrNull;
    _selectedRole = ev.myRole ??
        firstOpenRole?.name ??
        (ev.eventRoles.isNotEmpty ? ev.eventRoles.first.name : 'DPS');
    _selectedStatus = ev.myStatus == 'tentative' || ev.myStatus == 'declined'
        ? ev.myStatus!
        : 'accepted';
    _noteController = TextEditingController(text: ev.myNote);
    _teamController = TextEditingController(text: ev.myTeamId ?? '');
    _isHealer = ev.myIsHealer ?? _isHealerRoleName(_selectedRole);
    for (final EventCustomFieldModel f in ev.customFields) {
      final String initial = ev.myResponses[f.id] ?? '';
      if (f.fieldType == 'select') {
        _selectValues[f.id] = initial;
      } else {
        _fieldControllers[f.id] = TextEditingController(text: initial);
      }
    }
  }

  @override
  void dispose() {
    _noteController.dispose();
    _teamController.dispose();
    for (final TextEditingController c in _fieldControllers.values) {
      c.dispose();
    }
    super.dispose();
  }

  void _selectRole(String role) {
    setState(() {
      _selectedRole = role;
      if (_is3v3) _isHealer = _isHealerRoleName(role);
    });
  }

  bool get _canDrawGiveaway {
    if (!ev.isGiveaway) return false;
    final UserModel? user = AuthController.instance.user;
    if (user == null) return false;
    if (user.userId == ev.leaderId || user.isOwner) return true;
    return user.isAdmin &&
        (user.managedGuilds.isEmpty || user.managedGuilds.contains(ev.guildId));
  }

  Future<void> _drawGiveaway() async {
    if (_isDrawing) return;
    final int winnerCount = ev.winnerCount > 0 ? ev.winnerCount : 1;
    final bool? approved = await showAppDialog<bool>(
      context,
      title: 'Draw giveaway winners?',
      child: Padding(
        padding: const EdgeInsets.fromLTRB(20, 8, 20, 20),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: <Widget>[
            Text(
              'Picks $winnerCount winner(s) from ${ev.participantCount} entries. '
              'The giveaway closes, any previous winners are replaced, and the '
              'event card updates for everyone.',
            ),
            const SizedBox(height: 16),
            AppButton(
              label: 'Draw winners',
              onPressed: () => Navigator.of(context).pop(true),
            ),
            const SizedBox(height: 8),
            AppButton(
              label: 'Cancel',
              variant: AppButtonVariant.ghost,
              onPressed: () => Navigator.of(context).pop(false),
            ),
          ],
        ),
      ),
    );
    if (approved != true || !mounted) return;

    setState(() => _isDrawing = true);
    final ScaffoldMessengerState messenger = ScaffoldMessenger.of(context);
    try {
      final dynamic res =
          await ApiClient.instance.post(ApiEndpoints.eventGiveawayDraw(ev.id));
      final List<String> winners = <String>[];
      if (res is Map<String, dynamic> && res['winners'] is List) {
        for (final dynamic w in res['winners'] as List<dynamic>) {
          if (w is Map) {
            final String label =
                (w['username'] ?? w['user_id'] ?? 'Winner').toString();
            winners.add(label);
          } else if (w != null) {
            winners.add(w.toString());
          }
        }
      }
      if (!mounted) return;
      setState(() {
        _isDrawing = false;
        _drawnWinners = winners;
      });
      messenger.showSnackBar(
        SnackBar(
          content: Text(winners.isEmpty
              ? 'Winners drawn.'
              : 'Winners: ${winners.join(', ')}'),
        ),
      );
      await widget.onRegistered();
    } catch (e) {
      debugPrint(e.toString());
      if (mounted) setState(() => _isDrawing = false);
      messenger.showSnackBar(
        const SnackBar(content: Text('Failed to draw winners. Try again.')),
      );
    }
  }

  Widget _buildGiveawayOrganizerCard() {
    final List<String> winners = _drawnWinners ?? ev.winners;
    return Container(
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        border: Border.all(color: AppColors.border),
        borderRadius: BorderRadius.circular(12),
        color: AppColors.panelInk,
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: <Widget>[
          const Text(
            'Organizer tools',
            style: TextStyle(fontSize: 14, fontWeight: FontWeight.w700),
          ),
          const SizedBox(height: 6),
          Text(
            'Draw ${ev.winnerCount > 0 ? ev.winnerCount : 1} winner(s) from '
            '${ev.participantCount} entries. Drawing closes the giveaway and '
            'posts the winners.',
            style: const TextStyle(fontSize: 12, height: 18 / 12),
          ),
          if (winners.isNotEmpty) ...<Widget>[
            const SizedBox(height: 8),
            Text(
              'Drawn winners: ${winners.join(', ')}',
              style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w600),
            ),
          ],
          const SizedBox(height: 10),
          AppButton(
            label: winners.isEmpty ? 'Draw winners' : 'Draw again',
            variant: AppButtonVariant.secondary,
            isLoading: _isDrawing,
            onPressed: _isDrawing ? null : _drawGiveaway,
          ),
        ],
      ),
    );
  }

  Future<void> _submit() async {
    if (_isSubmitting) return;
    final Map<String, String> formResponses = <String, String>{};
    for (final EventCustomFieldModel f in ev.customFields) {
      final String value = f.fieldType == 'select'
          ? (_selectValues[f.id] ?? '')
          : (_fieldControllers[f.id]?.text.trim() ?? '');
      formResponses[f.id] = value;
    }
    final String? missing =
        missingRequiredFieldLabel(ev.customFields, formResponses);
    if (missing != null) {
      setState(() => _submitError = 'Please fill in: $missing');
      return;
    }

    final BuildContext sheetContext = context;
    setState(() {
      _isSubmitting = true;
      _submitError = null;
    });
    final ScaffoldMessengerState messenger = ScaffoldMessenger.of(sheetContext);
    final NavigatorState navigator = Navigator.of(sheetContext);
    try {
      final dynamic res = await ApiClient.instance.post(
        ApiEndpoints.eventRegister(ev.id),
        body: registrationBodyFor(
          status: _selectedStatus,
          roleSelected: _selectedRole.isEmpty ? null : _selectedRole,
          formResponses: formResponses,
          note: _noteController.text.trim(),
          teamId: _isFixedTeams
              ? (_teamController.text.trim().isEmpty
                  ? null
                  : _teamController.text.trim())
              : null,
          isHealer: _is3v3 ? _isHealer : null,
        ),
      );
      // The sheet may have been closed while the answer was on its way.
      if (mounted) navigator.pop();
      String message = 'Registration updated';
      if (res is Map<String, dynamic>) {
        if (res['status'] == 'waitlist') {
          message = 'Event full — you have been placed on the waitlist.';
        } else if (res['approval_status'] == 'pending') {
          message = 'Registration submitted! Pending host approval.';
        }
      }
      if (_selectedStatus == 'declined') {
        message = 'Marked as declined.';
      } else if (_selectedStatus == 'tentative') {
        message = 'Marked as tentative.';
      }
      messenger.showSnackBar(SnackBar(content: Text(message)));
      await widget.onRegistered();
    } catch (e) {
      debugPrint(e.toString());
      if (mounted) {
        setState(() {
          _isSubmitting = false;
          _submitError = 'Registration failed. Try again.';
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    return ConstrainedBox(
      constraints: BoxConstraints(
        maxHeight: MediaQuery.of(context).size.height * 0.85,
      ),
      child: Padding(
        padding: const EdgeInsets.fromLTRB(20, 4, 20, 20),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            SegmentedButton<String>(
              segments: const <ButtonSegment<String>>[
                ButtonSegment<String>(value: 'details', label: Text('Details')),
                ButtonSegment<String>(value: 'roster', label: Text('Roster')),
              ],
              selected: <String>{_showRoster ? 'roster' : 'details'},
              onSelectionChanged: (Set<String> selection) {
                setState(() => _showRoster = selection.first == 'roster');
              },
            ),
            const SizedBox(height: 16),
            Flexible(
              child: _showRoster
                  ? _EventRosterBody(ev: ev)
                  : SingleChildScrollView(child: _buildDetailsForm()),
            ),
          ],
        ),
      ),
    );
  }

  Widget _buildDetailsForm() {
    final bool hasRegistration = ev.myStatus != null;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      mainAxisSize: MainAxisSize.min,
      children: [
        if (ev.bannerUrl != null && ev.bannerUrl!.isNotEmpty) ...[
          ClipRRect(
            borderRadius: BorderRadius.circular(10),
            child: MediaImageView(imageUrl: ev.bannerUrl!, maxHeight: 160),
          ),
          const SizedBox(height: 16),
        ],
        Row(
          children: [
            Icon(Icons.castle, size: 16, color: AppColors.azure),
            const SizedBox(width: 4),
            Expanded(
              child: Text(
                ev.guildName,
                style: TextStyle(
                    fontSize: 14,
                    color: AppColors.azure,
                    fontWeight: FontWeight.w600),
              ),
            ),
            AppBadge(
              label: Formatters.sentence(eventTypeLabelFor(ev)),
              variant: ev.isTournament
                  ? AppBadgeVariant.crimson
                  : AppBadgeVariant.gold,
            ),
          ],
        ),
        const SizedBox(height: 10),
        Text(
          'When: ${ev.startTime != null ? Formatters.formatEventDate(ev.startTime!) : 'Date TBA'}',
          style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w600),
        ),
        const SizedBox(height: 4),
        Text(
          'Signed up: ${ev.participantCount}${ev.maxParticipants > 0 ? " of ${ev.maxParticipants}" : ""}${ev.isFull ? " (full)" : ""}',
          style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w600),
        ),
        if (ev.recurrenceType != null && ev.recurrenceType != 'none') ...[
          const SizedBox(height: 4),
          Text(
            'Repeats ${ev.recurrenceType}${ev.recurrenceWeeks > 0 ? " for ${ev.recurrenceWeeks} weeks" : ""}',
            style: TextStyle(
                fontSize: 14,
                color: AppColors.azure,
                fontWeight: FontWeight.w500),
          ),
        ],
        if (ev.description.isNotEmpty) ...[
          const SizedBox(height: 12),
          MarkdownViewer(markdown: ev.description),
        ],
        if (_canDrawGiveaway) ...[
          const SizedBox(height: 12),
          _buildGiveawayOrganizerCard(),
        ],
        if (ev.isFull && !hasRegistration) ...[
          const SizedBox(height: 12),
          const Text(
            'This event is full — signing up joins the waitlist.',
            style: TextStyle(fontSize: 14, fontWeight: FontWeight.w600),
          ),
        ],
        const SizedBox(height: 20),
        if (ev.isPaused) ...[
          const Text(
            'Signups are on hold for this event.',
            style: TextStyle(fontSize: 14, fontWeight: FontWeight.w600),
          ),
        ] else ...[
          const Text('Attendance',
              style: TextStyle(fontSize: 14, fontWeight: FontWeight.w700)),
          const SizedBox(height: 8),
          _buildStatusRadio(
            label: 'Attending',
            value: 'accepted',
            selectedValue: _selectedStatus,
            onTap: () => setState(() => _selectedStatus = 'accepted'),
          ),
          const SizedBox(height: 8),
          _buildStatusRadio(
            label: 'Maybe',
            value: 'tentative',
            selectedValue: _selectedStatus,
            onTap: () => setState(() => _selectedStatus = 'tentative'),
          ),
          const SizedBox(height: 8),
          _buildStatusRadio(
            label: 'Not attending',
            value: 'declined',
            selectedValue: _selectedStatus,
            onTap: () => setState(() => _selectedStatus = 'declined'),
          ),
          const SizedBox(height: 16),
          const Text('Role',
              style: TextStyle(fontSize: 14, fontWeight: FontWeight.w700)),
          const SizedBox(height: 8),
          if (ev.eventRoles.isNotEmpty)
            ...ev.eventRoles.map((r) => _buildRoleOption(r))
          else ...[
            _buildDefaultRoleOption('Tank', 'Tank (defense and crowd control)',
                _selectedRole == 'Tank', () => _selectRole('Tank')),
            const SizedBox(height: 8),
            _buildDefaultRoleOption('Healer', 'Healer (support)',
                _selectedRole == 'Healer', () => _selectRole('Healer')),
            const SizedBox(height: 8),
            _buildDefaultRoleOption('DPS', 'DPS (offense)',
                _selectedRole == 'DPS', () => _selectRole('DPS')),
          ],
          if (_isFixedTeams) ...[
            const SizedBox(height: 16),
            AppTextField(
              label: 'Team name',
              hint: 'All 3 players enter the exact same name',
              controller: _teamController,
            ),
          ],
          if (_is3v3) ...[
            const SizedBox(height: 14),
            Row(
              children: <Widget>[
                Checkbox(
                  value: _isHealer,
                  onChanged: (bool? value) =>
                      setState(() => _isHealer = value ?? false),
                ),
                const Expanded(
                  child: Text(
                    'I play as healer (at most 1 healer per team)',
                    style: TextStyle(fontSize: 14),
                  ),
                ),
              ],
            ),
          ],
          if (ev.customFields.isNotEmpty) ...[
            const SizedBox(height: 16),
            const Text('Event registration form',
                style: TextStyle(fontSize: 14, fontWeight: FontWeight.w700)),
            const SizedBox(height: 8),
            ...ev.customFields.map((f) => Padding(
                  padding: const EdgeInsets.only(bottom: 12),
                  child: _buildCustomField(f),
                )),
          ],
          const SizedBox(height: 4),
          AppTextField(
            label: 'Note for the leader (optional)',
            hint: 'e.g. I can swap to Tank if needed',
            controller: _noteController,
          ),
          const SizedBox(height: 20),
          if (_submitError != null) ...<Widget>[
            Text(
              _submitError!,
              style: TextStyle(
                fontSize: 14,
                fontWeight: FontWeight.w600,
                color: AppColors.crimson,
              ),
            ),
            const SizedBox(height: 12),
          ],
          Row(
            children: [
              if (hasRegistration && widget.onCancelRegistration != null) ...[
                Expanded(
                  child: AppButton(
                    label: 'Cancel signup',
                    variant: AppButtonVariant.danger,
                    onPressed: _isSubmitting
                        ? null
                        : () async {
                            final NavigatorState navigator =
                                Navigator.of(context);
                            navigator.pop();
                            await widget.onCancelRegistration!(ev);
                          },
                  ),
                ),
                const SizedBox(width: 12),
              ],
              Expanded(
                child: AppButton(
                  label:
                      hasRegistration ? 'Save registration' : 'Confirm signup',
                  isLoading: _isSubmitting,
                  onPressed: _isSubmitting ? null : _submit,
                ),
              ),
            ],
          ),
        ],
      ],
    );
  }

  Widget _buildRoleOption(EventRoleModel r) {
    final bool isSelected = _selectedRole == r.name;
    final bool isDisabled = r.isFull && !isSelected;
    return Padding(
      padding: AppSpacing.bottom8,
      child: InkWell(
        onTap: isDisabled ? null : () => _selectRole(r.name),
        borderRadius: BorderRadius.circular(8),
        child: Container(
          padding: AppSpacing.h14v10,
          decoration: BoxDecoration(
            color: isSelected
                ? AppColors.gold.withValues(alpha: 0.15)
                : AppColors.card,
            borderRadius: BorderRadius.circular(8),
            border: Border.all(
              color: isSelected ? AppColors.gold : AppColors.border,
              width: isSelected ? 1.5 : 1,
            ),
          ),
          child: Row(
            children: [
              buildRoleEmoji(r, size: 18),
              const SizedBox(width: 10),
              Expanded(
                child: Text(
                  r.name,
                  style: TextStyle(
                    fontWeight: isSelected ? FontWeight.w700 : FontWeight.w500,
                    color:
                        isDisabled ? AppColors.textSecondary : AppColors.text,
                  ),
                ),
              ),
              Text(
                r.maxSlots > 0
                    ? '${r.currentSlots}/${r.maxSlots} taken${r.isFull ? " · Full — waitlist" : ""}'
                    : '${r.currentSlots} signed up',
                style: TextStyle(
                  fontSize: 12,
                  color: r.isFull ? AppColors.crimson : AppColors.textSecondary,
                  fontWeight: FontWeight.w600,
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _buildCustomField(EventCustomFieldModel f) {
    final String label = f.required ? '${f.label} *' : f.label;
    if (f.fieldType == 'select' && f.options.isNotEmpty) {
      final String current = _selectValues[f.id] ?? '';
      return Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(label,
              style:
                  const TextStyle(fontSize: 14, fontWeight: FontWeight.w500)),
          const SizedBox(height: 6),
          DropdownButtonFormField<String>(isExpanded: true, 
            initialValue: f.options.contains(current) ? current : null,
            hint: const Text('Select…'),
            items: f.options
                .map((o) => DropdownMenuItem<String>(value: o, child: Text(o)))
                .toList(),
            onChanged: (String? v) =>
                setState(() => _selectValues[f.id] = v ?? ''),
          ),
        ],
      );
    }
    return AppTextField(
      label: label,
      controller: _fieldControllers[f.id],
      maxLines: f.fieldType == 'textarea' ? 3 : 1,
      keyboardType:
          f.fieldType == 'number' ? TextInputType.number : TextInputType.text,
    );
  }

  Widget _buildDefaultRoleOption(
      String role, String label, bool isSelected, VoidCallback onTap) {
    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(8),
      child: Container(
        padding: AppSpacing.h14v10,
        decoration: BoxDecoration(
          color: isSelected
              ? AppColors.gold.withValues(alpha: 0.15)
              : AppColors.card,
          borderRadius: BorderRadius.circular(8),
          border: Border.all(
            color: isSelected ? AppColors.gold : AppColors.border,
            width: isSelected ? 1.5 : 1,
          ),
        ),
        child: Row(
          children: [
            Icon(
              isSelected ? Icons.radio_button_checked : Icons.radio_button_off,
              color: isSelected ? AppColors.gold : AppColors.textSecondary,
              size: 18,
            ),
            const SizedBox(width: 10),
            Expanded(
              child: Text(
              label,
              style: TextStyle(
                fontWeight: isSelected ? FontWeight.w700 : FontWeight.w500,
                color: AppColors.text,
              ),
            ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _buildStatusRadio({
    required String label,
    required String value,
    required String selectedValue,
    required VoidCallback onTap,
  }) {
    final bool isSelected = value == selectedValue;
    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(8),
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 9),
        decoration: BoxDecoration(
          color: isSelected
              ? AppColors.azure.withValues(alpha: 0.15)
              : AppColors.card,
          borderRadius: BorderRadius.circular(8),
          border: Border.all(
            color: isSelected ? AppColors.azure : AppColors.border,
            width: isSelected ? 1.5 : 1,
          ),
        ),
        child: Row(
          children: [
            Icon(
              isSelected ? Icons.radio_button_checked : Icons.radio_button_off,
              color: isSelected ? AppColors.azure : AppColors.textSecondary,
              size: 16,
            ),
            const SizedBox(width: 8),
            Text(
              label,
              style: TextStyle(
                fontSize: 14,
                fontWeight: isSelected ? FontWeight.w700 : FontWeight.w500,
                color: AppColors.text,
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _EventRosterBody extends StatefulWidget {
  const _EventRosterBody({required this.ev});

  final EventModel ev;

  @override
  State<_EventRosterBody> createState() => _EventRosterBodyState();
}

class _EventRosterBodyState extends State<_EventRosterBody> {
  late final Future<dynamic> _rosterFuture;

  EventModel get ev => widget.ev;

  @override
  void initState() {
    super.initState();
    _rosterFuture = ApiClient.instance.get(ApiEndpoints.eventRoster(ev.id));
  }

  @override
  Widget build(BuildContext context) {
    return FutureBuilder<dynamic>(
      future: _rosterFuture,
      builder: (context, snapshot) {
        final Map<String, dynamic>? data = snapshot.data is Map<String, dynamic>
            ? snapshot.data as Map<String, dynamic>
            : null;
        final List<dynamic> participants =
            (data?['participants'] as List<dynamic>?) ??
                ev.participants
                    .map((p) => <String, dynamic>{
                          'username': p.username,
                          'role': p.role,
                          'status': 'accepted',
                        })
                    .toList();

        final int accepted =
            participants.where((p) => p['status'] == 'accepted').length;
        final int waitlist =
            participants.where((p) => p['status'] == 'waitlist').length;
        final int tentative =
            participants.where((p) => p['status'] == 'tentative').length;

        return Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(
              ev.guildName,
              style: AppTypography.body13Secondary,
            ),
            const SizedBox(height: 16),
            Row(
              children: [
                Expanded(
                  child: EventRosterStatCard(
                    label: 'Attending',
                    count: accepted,
                    color: AppColors.jade,
                    bg: AppColors.eventAcceptedBg,
                  ),
                ),
                const SizedBox(width: 10),
                Expanded(
                  child: EventRosterStatCard(
                    label: 'Waitlist',
                    count: waitlist,
                    color: AppColors.gold,
                    bg: AppColors.eventOngoingBg,
                  ),
                ),
                const SizedBox(width: 10),
                Expanded(
                  child: EventRosterStatCard(
                    label: 'Maybe',
                    count: tentative,
                    color: AppColors.cyan,
                    bg: AppColors.eventScheduledBg,
                  ),
                ),
              ],
            ),
            const SizedBox(height: 16),
            SizedBox(
              height: 320,
              child: snapshot.connectionState == ConnectionState.waiting
                  ? const Center(child: CircularProgressIndicator())
                  : participants.isEmpty
                      ? Center(
                          child: Text(
                            'Nobody has signed up yet.',
                            style: TextStyle(
                                color: AppColors.textMuted,
                                fontStyle: FontStyle.italic),
                          ),
                        )
                      : ListView.separated(
                          itemCount: participants.length,
                          separatorBuilder: (_, __) => const Divider(height: 1),
                          itemBuilder: (context, idx) {
                            final dynamic p = participants[idx];
                            final String rawName =
                                p['game_username']?.toString() ??
                                    p['username']?.toString() ??
                                    p['user_id']?.toString() ??
                                    'Wanderer';
                            final String name = UserResolverService.resolve(
                                rawName,
                                fallback: 'Wanderer');
                            final String role = p['role']?.toString() ??
                                p['role_selected']?.toString() ??
                                'DPS';
                            final String status =
                                p['status']?.toString() ?? 'accepted';

                            Color roleColor = AppColors.azure;
                            if (role.toLowerCase() == 'tank') {
                              roleColor = AppColors.azure;
                            } else if (role.toLowerCase() == 'healer') {
                              roleColor = AppColors.jade;
                            } else if (role.toLowerCase() == 'dps') {
                              roleColor = AppColors.crimson;
                            } else if (role.toLowerCase() == 'sub') {
                              roleColor = AppColors.violet;
                            }

                            return ListTile(
                              contentPadding: const EdgeInsets.symmetric(
                                  horizontal: 4, vertical: 2),
                              leading: CircleAvatar(
                                radius: 16,
                                backgroundColor:
                                    roleColor.withValues(alpha: 0.2),
                                child: Text(
                                  name.isNotEmpty ? name[0].toUpperCase() : 'W',
                                  style: TextStyle(
                                      fontWeight: FontWeight.bold,
                                      color: roleColor),
                                ),
                              ),
                              title: Text(
                                name,
                                style: const TextStyle(
                                    fontWeight: FontWeight.w600, fontSize: 14),
                              ),
                              subtitle: Text(
                                Formatters.sentence(status),
                                style: TextStyle(
                                  fontSize: 12,
                                  fontWeight: FontWeight.w700,
                                  color: status == 'accepted'
                                      ? AppColors.jade
                                      : (status == 'waitlist'
                                          ? AppColors.gold
                                          : AppColors.cyan),
                                ),
                              ),
                              trailing: Container(
                                padding: AppSpacing.h8v3,
                                decoration: BoxDecoration(
                                  color: roleColor.withValues(alpha: 0.15),
                                  borderRadius: BorderRadius.circular(6),
                                  border: Border.all(
                                      color: roleColor.withValues(alpha: 0.3)),
                                ),
                                child: Text(
                                  Formatters.sentence(role),
                                  style: TextStyle(
                                      fontSize: 12,
                                      fontWeight: FontWeight.w700,
                                      color: roleColor),
                                ),
                              ),
                            );
                          },
                        ),
            ),
          ],
        );
      },
    );
  }
}

// Legacy wrappers (kept during migration): all open the one sheet.
void showEventDetailsDialog(
  BuildContext context,
  EventModel ev, {
  required VoidCallback onViewRoster,
  required VoidCallback onRegister,
}) {
  showEventSheet(context, ev, onRegistered: () async {});
}

void showEventRegistrationDialog(
  BuildContext context,
  EventModel ev, {
  required Future<void> Function() onRegistered,
  Future<void> Function(EventModel ev)? onCancelRegistration,
}) {
  showEventSheet(
    context,
    ev,
    onRegistered: onRegistered,
    onCancelRegistration: onCancelRegistration,
  );
}

void showEventRosterDialog(BuildContext context, EventModel ev) {
  showEventSheet(context, ev, initialTab: 'roster', onRegistered: () async {});
}
