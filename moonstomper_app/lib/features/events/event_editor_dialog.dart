import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import '../../widgets/owned_controllers.dart';
import '../../core/api/api_client.dart';
import '../../core/api/api_endpoints.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_spacing.dart';
import '../../models/event_model.dart';
import '../../state/guild_controller.dart';
import '../../widgets/app_button.dart';
import '../../widgets/app_text_field.dart';
import '../../core/theme/app_typography.dart';

/// Loads the full server event detail (including roles) so the editor can
/// show every current value instead of starting from blank create defaults.
Future<EventModel> loadEventForEditing(
  String guildId,
  String eventId, {
  EventModel? fallback,
}) async {
  try {
    final dynamic res = await ApiClient.instance.get(
      ApiEndpoints.guildEvent(guildId, eventId),
      useCache: false,
    );
    if (res is Map) {
      final dynamic rawEvent = res['event'];
      if (rawEvent is Map) {
        final Map<String, dynamic> raw = Map<String, dynamic>.from(rawEvent);
        if ((raw['guild_id']?.toString() ?? '').isEmpty) {
          raw['guild_id'] = guildId;
        }
        if ((raw['id']?.toString() ?? '').isEmpty) raw['id'] = eventId;
        final dynamic roles = res['eventRoles'] ?? res['event_roles'];
        if (roles is List) raw['event_roles'] = roles;
        return EventModel.fromJson(raw);
      }
    }
  } catch (e) {
    debugPrint('[EventEditor] detail load failed: $e');
  }
  if (fallback != null) return fallback;
  throw Exception('Could not load event details.');
}

/// Roles payload sent on save. An empty list is meaningful: it clears all
/// roles and must still be sent.
Map<String, dynamic> rolesPayloadFor(List<Map<String, dynamic>> roles) =>
    <String, dynamic>{'roles': roles};

/// Roles are synced when they changed, even when the new list is empty.
bool shouldSyncRoles(String savedEventId, bool rolesChanged) =>
    savedEventId.isNotEmpty && rolesChanged;

/// The picked time in UTC. Without a zone the server reads the hour as UTC, so
/// the event would move by the person's own time difference, on every edit.
String eventTimeForServer(DateTime picked) => picked.toUtc().toIso8601String();

class EventEditorDialog extends StatefulWidget {
  final EventModel? editEvent;
  final String? initialType;

  const EventEditorDialog({super.key, this.editEvent, this.initialType});

  @override
  State<EventEditorDialog> createState() => _EventEditorDialogState();
}

class _EventEditorDialogState extends State<EventEditorDialog> {
  final GuildController _guildCtrl = GuildController.instance;

  late TextEditingController _titleCtrl;
  late TextEditingController _descCtrl;
  late TextEditingController _rewardCtrl;
  late TextEditingController _winnerCountCtrl;
  late TextEditingController _capacityCtrl;
  late TextEditingController _bannerCtrl;

  String _selectedGuildId = '';
  String _eventType = 'standard';
  String _tournamentFormat = '1v1';
  int _maxLives = 1;

  DateTime _startDate = DateTime.now().add(const Duration(hours: 2));
  TimeOfDay _startTime = const TimeOfDay(hour: 20, minute: 0);

  DateTime? _endDate;
  TimeOfDay? _endTime;

  bool _settingsTouched = false;
  bool _allowWaitlist = true;
  bool _requireApproval = false;
  bool _pingEveryone = false;
  String _recurrenceType = 'none';

  List<Map<String, dynamic>> _guildChannels = <Map<String, dynamic>>[];
  List<Map<String, dynamic>> _guildRoles = <Map<String, dynamic>>[];
  String? _selectedChannelId;
  String? _selectedAutoRoleId;

  List<Map<String, dynamic>> _eventRoles = <Map<String, dynamic>>[];
  String _initialRolesSignature = '';

  bool _isLoading = false;
  bool _isSaving = false;
  String? _errorMessage;

  String _rolesSignature(List<Map<String, dynamic>> roles) => roles
      .map((Map<String, dynamic> r) =>
          "${r['id'] ?? ''}|${r['name'] ?? ''}|${r['emoji'] ?? ''}|"
          "${r['max_slots'] ?? ''}|${r['guild_role_id'] ?? ''}")
      .join(';');

  @override
  void initState() {
    super.initState();
    final EventModel? ev = widget.editEvent;

    _titleCtrl = TextEditingController(text: ev?.title ?? '');
    _descCtrl = TextEditingController(text: ev?.description ?? '');
    _rewardCtrl = TextEditingController(text: ev?.reward ?? '');
    _winnerCountCtrl =
        TextEditingController(text: (ev?.winnerCount ?? 1).toString());
    _capacityCtrl =
        TextEditingController(text: (ev?.maxParticipants ?? 10).toString());
    _bannerCtrl = TextEditingController(text: ev?.bannerUrl ?? '');

    if (ev != null) {
      _selectedGuildId = ev.guildId;
      _eventType = ev.eventType;
      _tournamentFormat = ev.tournamentFormat ?? '1v1';
      _maxLives = ev.maxLives;
      if (ev.startTime != null) {
        final DateTime start = ev.startTime!.toLocal();
        _startDate = start;
        _startTime = TimeOfDay(hour: start.hour, minute: start.minute);
      }
      if (ev.endTime != null) {
        final DateTime end = ev.endTime!.toLocal();
        _endDate = end;
        _endTime = TimeOfDay(hour: end.hour, minute: end.minute);
      }
      _recurrenceType = ev.recurrenceType ?? 'none';
      _selectedChannelId = (ev.channelId ?? '').isEmpty ? null : ev.channelId;
      _selectedAutoRoleId =
          (ev.autoRoleId ?? '').isEmpty ? null : ev.autoRoleId;
      _allowWaitlist = ev.allowWaitlist;
      _requireApproval = ev.requireApproval;
      _pingEveryone = ev.pingEveryone;
      if (ev.eventRoles.isNotEmpty) {
        _eventRoles = ev.eventRoles
            .map((r) => <String, dynamic>{
                  if (r.id.isNotEmpty) 'id': r.id,
                  'name': r.name,
                  'emoji': r.emoji ?? '',
                  'max_slots': r.maxSlots,
                  if (r.guildRoleId != null && r.guildRoleId!.isNotEmpty)
                    'guild_role_id': r.guildRoleId,
                })
            .toList();
      }
    } else {
      _eventType = widget.initialType ?? 'standard';
      if (_guildCtrl.currentGuild != null) {
        _selectedGuildId = _guildCtrl.currentGuild!.id;
      } else if (_guildCtrl.guilds.isNotEmpty) {
        _selectedGuildId = _guildCtrl.guilds.first.id;
      }

      _eventRoles = <Map<String, dynamic>>[
        <String, dynamic>{'name': 'Tank', 'emoji': '🛡️', 'max_slots': 2},
        <String, dynamic>{'name': 'DPS', 'emoji': '⚔️', 'max_slots': 6},
        <String, dynamic>{'name': 'Healer', 'emoji': '🌿', 'max_slots': 2},
      ];
    }
    _initialRolesSignature = _rolesSignature(_eventRoles);

    _loadGuildMeta();
  }

  @override
  void dispose() {
    _titleCtrl.dispose();
    _descCtrl.dispose();
    _rewardCtrl.dispose();
    _winnerCountCtrl.dispose();
    _capacityCtrl.dispose();
    _bannerCtrl.dispose();
    super.dispose();
  }

  Future<void> _loadGuildMeta() async {
    if (_selectedGuildId.isEmpty) return;
    setState(() => _isLoading = true);
    try {
      final dynamic res = await ApiClient.instance.get(
        '/api/guild/$_selectedGuildId/channels-and-roles',
        useCache: false,
      );
      if (res is Map<String, dynamic> && mounted) {
        setState(() {
          if (res['channels'] is List) {
            _guildChannels = (res['channels'] as List)
                .whereType<Map<String, dynamic>>()
                .toList();
          }
          if (res['roles'] is List) {
            _guildRoles = (res['roles'] as List)
                .whereType<Map<String, dynamic>>()
                .toList();
          }
          _isLoading = false;
        });
        return;
      }
    } catch (_) {}
    if (mounted) setState(() => _isLoading = false);
  }

  DateTime _combineDateTime(DateTime date, TimeOfDay time) {
    return DateTime(date.year, date.month, date.day, time.hour, time.minute);
  }

  Future<void> _pickDate(bool isStart) async {
    final DateTime initial = isStart
        ? _startDate
        : (_endDate ?? _startDate.add(const Duration(hours: 2)));
    final DateTime? picked = await showDatePicker(
      context: context,
      initialDate: initial,
      firstDate: DateTime.now().subtract(const Duration(days: 1)),
      lastDate: DateTime.now().add(const Duration(days: 365)),
      builder: (context, child) => Theme(
        data: Theme.of(context).copyWith(
          colorScheme: ColorScheme.dark(
            primary: AppColors.gold,
            surface: AppColors.card,
            onSurface: AppColors.text,
          ),
        ),
        child: child!,
      ),
    );
    if (picked != null && mounted) {
      setState(() {
        if (isStart) {
          _startDate = picked;
        } else {
          _endDate = picked;
        }
      });
    }
  }

  Future<void> _pickTime(bool isStart) async {
    final TimeOfDay initial = isStart
        ? _startTime
        : (_endTime ?? const TimeOfDay(hour: 22, minute: 0));
    final TimeOfDay? picked = await showTimePicker(
      context: context,
      initialTime: initial,
      builder: (context, child) => Theme(
        data: Theme.of(context).copyWith(
          colorScheme: ColorScheme.dark(
            primary: AppColors.gold,
            surface: AppColors.card,
            onSurface: AppColors.text,
          ),
        ),
        child: child!,
      ),
    );
    if (picked != null && mounted) {
      setState(() {
        if (isStart) {
          _startTime = picked;
        } else {
          _endTime = picked;
        }
      });
    }
  }

  void _addRoleSlot() {
    final TextEditingController nameCtrl = TextEditingController();
    final TextEditingController emojiCtrl = TextEditingController(text: '⚔️');
    final TextEditingController slotsCtrl = TextEditingController(text: '2');

    showDialog(
      context: context,
      builder: (ctx) => OwnedControllers(
        controllers: <TextEditingController>[nameCtrl, emojiCtrl, slotsCtrl],
        child: AlertDialog(
        backgroundColor: AppColors.card,
        title: const Text('Add registration role slot',
            style: AppTypography.heading16Bold),
        content: SizedBox(
          width: double.maxFinite,
          child: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                AppTextField(
                    label: 'Role name (e.g. Tank / striker)',
                    controller: nameCtrl),
                const SizedBox(height: 10),
                AppTextField(label: 'Emoji or icon URL', controller: emojiCtrl),
                const SizedBox(height: 10),
                AppTextField(
                    label: 'Max slot capacity',
                    controller: slotsCtrl,
                    keyboardType: TextInputType.number),
              ],
            ),
          ),
        ),
        actions: [
          TextButton(
              onPressed: () => Navigator.pop(ctx), child: const Text('Cancel')),
          ElevatedButton(
            style: ElevatedButton.styleFrom(
                backgroundColor: AppColors.gold,
                foregroundColor: AppColors.onAccent),
            onPressed: () {
              final String name = nameCtrl.text.trim();
              if (name.isNotEmpty) {
                setState(() {
                  _eventRoles.add(<String, dynamic>{
                    'name': name,
                    'emoji': emojiCtrl.text.trim(),
                    'max_slots': int.tryParse(slotsCtrl.text.trim()) ?? 2,
                  });
                });
                Navigator.pop(ctx);
              }
            },
            child: const Text('Add role'),
          ),
        ],
      ),
      ),
    );
  }

  Future<void> _submit() async {
    final String title = _titleCtrl.text.trim();
    if (title.isEmpty) {
      setState(() => _errorMessage = 'Event Title is required.');
      return;
    }
    if (_eventType == 'giveaway' && _rewardCtrl.text.trim().isEmpty) {
      setState(() => _errorMessage = 'Enter what people can win.');
      return;
    }
    if (_selectedGuildId.isEmpty) {
      setState(() =>
          _errorMessage = 'Please select a Server / Guild for this event.');
      return;
    }

    setState(() {
      _isSaving = true;
      _errorMessage = null;
    });

    final DateTime startDt = _combineDateTime(_startDate, _startTime);
    final DateTime? endDt = (_endDate != null && _endTime != null)
        ? _combineDateTime(_endDate!, _endTime!)
        : null;

    final Map<String, dynamic> payload = <String, dynamic>{
      'title': title,
      'description': _descCtrl.text.trim(),
      'event_type': _eventType,
      'start_time': eventTimeForServer(startDt),
      'end_time': endDt == null ? null : eventTimeForServer(endDt),
      'max_participants': int.tryParse(_capacityCtrl.text.trim()) ?? 10,
      'banner_url':
          _bannerCtrl.text.trim().isNotEmpty ? _bannerCtrl.text.trim() : null,
      'recurrence_type': _recurrenceType,
    };

    // On edit the model does not carry these settings, so only send them when
    // the user changed them; otherwise the server keeps the stored values.
    if (widget.editEvent == null || _settingsTouched) {
      payload['channel_id'] = _selectedChannelId ?? '';
      payload['auto_role_id'] = _selectedAutoRoleId ?? '';
      payload['allow_waitlist'] = _allowWaitlist;
      payload['require_approval'] = _requireApproval;
      payload['ping_everyone'] = _pingEveryone ? 1 : 0;
    }

    if (_eventType == 'giveaway') {
      payload['reward'] = _rewardCtrl.text.trim();
      payload['winner_count'] = int.tryParse(_winnerCountCtrl.text.trim()) ?? 1;
    } else if (_eventType == 'tournament') {
      payload['tournament_format'] = _tournamentFormat;
      payload['max_lives'] = _maxLives;
      payload['reward'] =
          _rewardCtrl.text.trim().isEmpty ? null : _rewardCtrl.text.trim();
    }

    try {
      String savedEventId = widget.editEvent?.id ?? '';
      if (widget.editEvent != null) {
        final dynamic res = await ApiClient.instance.put(
          '/api/guild/$_selectedGuildId/events/$savedEventId',
          body: payload,
        );
        if (res is Map && res['error'] != null) {
          throw Exception(res['error']);
        }
      } else {
        final dynamic res = await ApiClient.instance.post(
          '/api/guild/$_selectedGuildId/events',
          body: payload,
        );
        if (res is Map && res['error'] != null) {
          throw Exception(res['error']);
        }
        if (res is Map && res['id'] != null) {
          savedEventId = res['id'].toString();
        }
      }

      final bool rolesChanged = widget.editEvent == null ||
          _rolesSignature(_eventRoles) != _initialRolesSignature;
      if (shouldSyncRoles(savedEventId, rolesChanged)) {
        final dynamic roleRes = await ApiClient.instance.put(
          '/api/guild/$_selectedGuildId/events/$savedEventId/roles',
          body: rolesPayloadFor(_eventRoles),
        );

        if (roleRes is Map && roleRes['error'] != null) {
          throw Exception('Roles were not saved: ${roleRes['error']}');
        }
      }

      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(widget.editEvent != null
                ? 'Event saved.'
                : 'Event created & published!'),
            backgroundColor: AppColors.jade,
          ),
        );
        Navigator.pop(context, true);
      }
    } catch (e) {
      if (mounted) {
        setState(() {
          _errorMessage = e.toString().replaceAll('Exception: ', '');
          _isSaving = false;
        });
      }
    }
  }

  static String _dateLabel(DateTime d) => DateFormat('d MMM y').format(d);

  @override
  Widget build(BuildContext context) {
    final bool isEdit = widget.editEvent != null;
    final String typeLabel = _eventType == 'giveaway'
        ? 'giveaway'
        : (_eventType == 'tournament' ? 'tournament' : 'event');
    final String dialogTitle = '${isEdit ? 'Edit' : 'Create'} $typeLabel';
    final String titleHint = _eventType == 'giveaway'
        ? 'Weekend Gold Giveaway'
        : (_eventType == 'tournament'
            ? 'Weekly 3v3 Cup'
            : 'e.g. Weekly Server Raid / Community Night');

    final bool phone = MediaQuery.sizeOf(context).width < 600;
    return Dialog(
      // On a phone the form uses almost the whole screen.
      insetPadding: phone ? const EdgeInsets.all(8) : null,
      backgroundColor: AppColors.canvas,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(16),
        side: BorderSide(color: AppColors.border),
      ),
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 820, maxHeight: 860),
        child: Padding(
          padding: phone ? AppSpacing.all16 : AppSpacing.all24,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Row(
                children: [
                  Icon(isEdit ? Icons.edit_calendar : Icons.add_circle,
                      color: AppColors.gold, size: 24),
                  const SizedBox(width: 10),
                  Expanded(
                    child: Text(
                      dialogTitle,
                      style: TextStyle(
                          fontSize: 18,
                          fontWeight: FontWeight.bold,
                          color: AppColors.text),
                    ),
                  ),
                  IconButton(
                    icon: const Icon(Icons.close, size: 20),
                    onPressed: () => Navigator.pop(context),
                  ),
                ],
              ),
              const SizedBox(height: 16),
              if (_errorMessage != null) ...[
                Container(
                  padding: AppSpacing.all12,
                  margin: const EdgeInsets.only(bottom: 14),
                  decoration: BoxDecoration(
                    color: AppColors.crimson.withValues(alpha: 0.15),
                    borderRadius: BorderRadius.circular(8),
                    border: Border.all(
                        color: AppColors.crimson.withValues(alpha: 0.4)),
                  ),
                  child: Row(
                    children: [
                      Icon(Icons.error_outline,
                          size: 18, color: AppColors.crimson),
                      const SizedBox(width: 8),
                      Expanded(
                        child: Text(_errorMessage!,
                            style: AppTypography.body13Crimson),
                      ),
                    ],
                  ),
                ),
              ],
              Expanded(
                child: SingleChildScrollView(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      if (_guildCtrl.guilds.length > 1) ...[
                        Text('Target server *',
                            style: TextStyle(
                                fontSize: 12,
                                fontWeight: FontWeight.w600,
                                color: AppColors.textSecondary)),
                        const SizedBox(height: 6),
                        DropdownButtonFormField<String>(
                          isExpanded: true,
                          initialValue: _selectedGuildId.isNotEmpty
                              ? _selectedGuildId
                              : _guildCtrl.guilds.first.id,
                          decoration: InputDecoration(
                            filled: true,
                            fillColor: AppColors.panelInk,
                            border: OutlineInputBorder(
                                borderRadius: BorderRadius.circular(8)),
                          ),
                          dropdownColor: AppColors.card,
                          items: _guildCtrl.guilds.map((g) {
                            return DropdownMenuItem<String>(
                              value: g.id,
                              child: Text(g.name),
                            );
                          }).toList(),
                          onChanged: (val) {
                            if (val != null) {
                              setState(() => _selectedGuildId = val);
                              _loadGuildMeta();
                            }
                          },
                        ),
                        if (_isLoading) ...[
                          const SizedBox(height: 6),
                          LinearProgressIndicator(
                              minHeight: 2, color: AppColors.gold),
                        ],
                        const SizedBox(height: 16),
                      ],
                      AppTextField(
                        label: 'Event title *',
                        hint: titleHint,
                        controller: _titleCtrl,
                      ),
                      const SizedBox(height: 14),
                      AppTextField(
                        label: 'Description',
                        hint:
                            'Provide details, rules, requirements, or voice instructions...',
                        controller: _descCtrl,
                        maxLines: 3,
                      ),
                      const SizedBox(height: 16),
                      Text('Event type *',
                          style: TextStyle(
                              fontSize: 12,
                              fontWeight: FontWeight.w600,
                              color: AppColors.textSecondary)),
                      const SizedBox(height: 6),
                      DropdownButtonFormField<String>(
                        isExpanded: true,
                        initialValue: _eventType,
                        decoration: InputDecoration(
                          filled: true,
                          fillColor: AppColors.panelInk,
                          border: OutlineInputBorder(
                              borderRadius: BorderRadius.circular(8)),
                        ),
                        dropdownColor: AppColors.card,
                        items: const [
                          DropdownMenuItem(
                              value: 'standard',
                              child: Text('Standard guild event / raid')),
                          DropdownMenuItem(
                              value: 'giveaway',
                              child: Text('Giveaway (random winner)')),
                          DropdownMenuItem(
                              value: 'tournament',
                              child: Text('Tournament (PvP matchmaking)')),
                        ],
                        onChanged: (val) {
                          if (val != null) setState(() => _eventType = val);
                        },
                      ),
                      const SizedBox(height: 16),
                      if (_eventType == 'giveaway') ...[
                        Container(
                          padding: AppSpacing.all14,
                          decoration: BoxDecoration(
                            color: AppColors.gold.withValues(alpha: 0.08),
                            borderRadius: BorderRadius.circular(10),
                            border: Border.all(
                                color: AppColors.gold.withValues(alpha: 0.3)),
                          ),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text('Giveaway settings',
                                  style: TextStyle(
                                      fontWeight: FontWeight.bold,
                                      color: AppColors.gold)),
                              const SizedBox(height: 10),
                              AppTextField(
                                  label: 'Prize / reward description',
                                  hint: 'e.g. 500 Gold / Discord Nitro',
                                  controller: _rewardCtrl),
                              const SizedBox(height: 10),
                              AppTextField(
                                  label: 'Number of winners',
                                  controller: _winnerCountCtrl,
                                  keyboardType: TextInputType.number),
                            ],
                          ),
                        ),
                        const SizedBox(height: 16),
                      ] else if (_eventType == 'tournament') ...[
                        Container(
                          padding: AppSpacing.all14,
                          decoration: BoxDecoration(
                            color: AppColors.alizarin.withValues(alpha: 0.08),
                            borderRadius: BorderRadius.circular(10),
                            border: Border.all(
                                color:
                                    AppColors.alizarin.withValues(alpha: 0.3)),
                          ),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text('Tournament settings',
                                  style: TextStyle(
                                      fontWeight: FontWeight.bold,
                                      color: AppColors.coral)),
                              const SizedBox(height: 10),
                              DropdownButtonFormField<String>(
                                isExpanded: true,
                                initialValue: _tournamentFormat,
                                decoration: const InputDecoration(
                                    labelText: 'Tournament format (PvP)'),
                                dropdownColor: AppColors.card,
                                items: const [
                                  DropdownMenuItem(
                                      value: '1v1',
                                      child: Text('1v1 (Single Duel)')),
                                  DropdownMenuItem(
                                      value: '1v1v1',
                                      child:
                                          Text('1v1v1 (3-way Free-For-All)')),
                                  DropdownMenuItem(
                                      value: '3v3',
                                      child: Text('3v3 (Squad Match)')),
                                ],
                                onChanged: (val) {
                                  if (val != null) {
                                    setState(() => _tournamentFormat = val);
                                  }
                                },
                              ),
                              const SizedBox(height: 10),
                              DropdownButtonFormField<int>(
                                isExpanded: true,
                                initialValue: _maxLives,
                                decoration: const InputDecoration(
                                    labelText: 'Lives & elimination mode'),
                                dropdownColor: AppColors.card,
                                items: const [
                                  DropdownMenuItem(
                                      value: 1,
                                      child: Text(
                                          '1 Life (Single Elimination — Knockout on 1st Loss)')),
                                  DropdownMenuItem(
                                      value: 2,
                                      child:
                                          Text('2 Lives (Double Elimination)')),
                                  DropdownMenuItem(
                                      value: 3,
                                      child:
                                          Text('3 Lives (Triple Elimination)')),
                                ],
                                onChanged: (val) {
                                  if (val != null) {
                                    setState(() => _maxLives = val);
                                  }
                                },
                              ),
                              const SizedBox(height: 10),
                              AppTextField(
                                  label: 'Championship reward',
                                  hint: 'e.g. 3k echo bead + Champion Title',
                                  controller: _rewardCtrl),
                            ],
                          ),
                        ),
                        const SizedBox(height: 16),
                      ],
                      Container(
                        padding: AppSpacing.all14,
                        decoration: BoxDecoration(
                          color: AppColors.panelInk,
                          borderRadius: BorderRadius.circular(10),
                          border: Border.all(color: AppColors.border),
                        ),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            const Text('Schedule and timing',
                                style: AppTypography.bold),
                            const SizedBox(height: 12),
                            Row(
                              children: [
                                Expanded(
                                  flex: 3,
                                  child: OutlinedButton.icon(
                                    icon: const Icon(Icons.calendar_today,
                                        size: 16),
                                    label: Text(
                                        _dateLabel(_startDate)),
                                    onPressed: () => _pickDate(true),
                                  ),
                                ),
                                const SizedBox(width: 12),
                                Expanded(
                                  flex: 2,
                                  child: OutlinedButton.icon(
                                    icon:
                                        const Icon(Icons.access_time, size: 16),
                                    label: Text(
                                        '${_startTime.hour.toString().padLeft(2, '0')}:${_startTime.minute.toString().padLeft(2, '0')}'),
                                    onPressed: () => _pickTime(true),
                                  ),
                                ),
                              ],
                            ),
                            const SizedBox(height: 10),
                            Row(
                              children: [
                                Expanded(
                                  flex: 3,
                                  child: OutlinedButton.icon(
                                    icon: const Icon(
                                        Icons.event_available_outlined,
                                        size: 16),
                                    label: Text(_endDate == null
                                        ? 'End date'
                                        : _dateLabel(_endDate!)),
                                    onPressed: () => _pickDate(false),
                                  ),
                                ),
                                const SizedBox(width: 12),
                                Expanded(
                                  flex: 2,
                                  child: OutlinedButton.icon(
                                    icon: const Icon(Icons.timer_outlined,
                                        size: 16),
                                    label: Text(_endTime == null
                                        ? 'End time'
                                        : '${_endTime!.hour.toString().padLeft(2, '0')}:${_endTime!.minute.toString().padLeft(2, '0')}'),
                                    onPressed: () => _pickTime(false),
                                  ),
                                ),
                                if (_endDate != null || _endTime != null) ...[
                                  const SizedBox(width: 4),
                                  IconButton(
                                    tooltip: 'Clear end time',
                                    icon: const Icon(Icons.close, size: 16),
                                    onPressed: () => setState(() {
                                      _endDate = null;
                                      _endTime = null;
                                    }),
                                  ),
                                ],
                              ],
                            ),
                            const SizedBox(height: 10),
                            Row(
                              mainAxisAlignment: MainAxisAlignment.spaceBetween,
                              children: [
                                Text('Recurrence:',
                                    style: AppTypography.body13Secondary),
                                const SizedBox(width: 12),
                                Expanded(
                                  child: DropdownButton<String>(
                                    isExpanded: true,
                                    value: _recurrenceType,
                                    dropdownColor: AppColors.card,
                                    items: const [
                                      DropdownMenuItem(
                                          value: 'none',
                                          child: Text('One-time event')),
                                      DropdownMenuItem(
                                          value: 'daily',
                                          child: Text('Daily recurrence')),
                                      DropdownMenuItem(
                                          value: 'weekly',
                                          child: Text('Weekly recurrence')),
                                      DropdownMenuItem(
                                          value: 'biweekly',
                                          child: Text('Bi-weekly recurrence')),
                                    ],
                                    onChanged: (val) {
                                      if (val != null) {
                                        setState(() => _recurrenceType = val);
                                      }
                                    },
                                  ),
                                ),
                              ],
                            ),
                          ],
                        ),
                      ),
                      const SizedBox(height: 16),
                      Row(
                        children: [
                          Expanded(
                            child: AppTextField(
                              label: 'Max participants (0 = ∞)',
                              controller: _capacityCtrl,
                              keyboardType: TextInputType.number,
                            ),
                          ),
                          const SizedBox(width: 12),
                          Expanded(
                            child: AppTextField(
                              label: 'Banner image URL',
                              hint: 'https://...',
                              controller: _bannerCtrl,
                            ),
                          ),
                        ],
                      ),
                      const SizedBox(height: 16),
                      if (_guildChannels.isNotEmpty) ...[
                        DropdownButtonFormField<String>(
                          isExpanded: true,
                          initialValue: _selectedChannelId,
                          decoration: const InputDecoration(
                              labelText: 'Discord announcement channel'),
                          dropdownColor: AppColors.card,
                          items: [
                            const DropdownMenuItem(
                                value: null,
                                child: Text('(Default or No Discord Sync)')),
                            ..._guildChannels.map((c) => DropdownMenuItem(
                                  value: c['id']?.toString(),
                                  child: Text('#${c['name']}'),
                                )),
                          ],
                          onChanged: (val) => setState(() {
                            _settingsTouched = true;
                            _selectedChannelId = val;
                          }),
                        ),
                        const SizedBox(height: 14),
                      ],
                      if (_guildRoles.isNotEmpty) ...[
                        DropdownButtonFormField<String>(
                          isExpanded: true,
                          initialValue: _selectedAutoRoleId,
                          decoration: const InputDecoration(
                              labelText: 'Discord auto-role on registration'),
                          dropdownColor: AppColors.card,
                          items: [
                            const DropdownMenuItem(
                                value: null, child: Text('(None)')),
                            ..._guildRoles.map((r) => DropdownMenuItem(
                                  value: r['id']?.toString(),
                                  child: Text('@${r['name']}'),
                                )),
                          ],
                          onChanged: (val) => setState(() {
                            _settingsTouched = true;
                            _selectedAutoRoleId = val;
                          }),
                        ),
                        const SizedBox(height: 14),
                      ],
                      CheckboxListTile(
                        contentPadding: EdgeInsets.zero,
                        title: const Text('Allow waitlist when full',
                            style: AppTypography.body13),
                        value: _allowWaitlist,
                        onChanged: (v) => setState(() {
                          _settingsTouched = true;
                          _allowWaitlist = v ?? true;
                        }),
                      ),
                      CheckboxListTile(
                        contentPadding: EdgeInsets.zero,
                        title: const Text('Require host approval for signups',
                            style: AppTypography.body13),
                        value: _requireApproval,
                        onChanged: (v) => setState(() {
                          _settingsTouched = true;
                          _requireApproval = v ?? false;
                        }),
                      ),
                      CheckboxListTile(
                        contentPadding: EdgeInsets.zero,
                        title: const Text('Ping @everyone on Discord',
                            style: AppTypography.body13),
                        value: _pingEveryone,
                        onChanged: (v) => setState(() {
                          _settingsTouched = true;
                          _pingEveryone = v ?? false;
                        }),
                      ),
                      const SizedBox(height: 16),
                      Row(
                        mainAxisAlignment: MainAxisAlignment.spaceBetween,
                        children: [
                          const Expanded(
                            child: Text('Role slots and squad composition',
                              style: TextStyle(
                                  fontWeight: FontWeight.bold, fontSize: 14))),
                          TextButton.icon(
                            icon: Icon(Icons.add,
                                size: 16, color: AppColors.gold),
                            label: Text('Add role slot',
                                style: TextStyle(
                                    color: AppColors.gold, fontSize: 12)),
                            onPressed: _addRoleSlot,
                          ),
                        ],
                      ),
                      const SizedBox(height: 8),
                      if (_eventRoles.isEmpty)
                        Text(
                            'No specific roles configured (open registration).',
                            style: AppTypography.caption12Muted)
                      else
                        Column(
                          children: _eventRoles.asMap().entries.map((entry) {
                            final int idx = entry.key;
                            final Map<String, dynamic> r = entry.value;
                            return Container(
                              margin: AppSpacing.bottom8,
                              padding: AppSpacing.h12v8,
                              decoration: BoxDecoration(
                                color: AppColors.panelInk,
                                borderRadius: BorderRadius.circular(8),
                                border: Border.all(color: AppColors.border),
                              ),
                              child: Row(
                                children: [
                                  Text(r['emoji']?.toString() ?? '🛡️',
                                      style: const TextStyle(fontSize: 18)),
                                  const SizedBox(width: 10),
                                  Expanded(
                                    child: Text(
                                      '${r['name']} • Max ${r['max_slots']} slots',
                                      style: AppTypography.label13SemiBold,
                                    ),
                                  ),
                                  IconButton(
                                    icon: Icon(Icons.delete_outline,
                                        size: 18, color: AppColors.crimson),
                                    onPressed: () {
                                      setState(() => _eventRoles.removeAt(idx));
                                    },
                                  ),
                                ],
                              ),
                            );
                          }).toList(),
                        ),
                    ],
                  ),
                ),
              ),
              const SizedBox(height: 20),
              OverflowBar(
                alignment: MainAxisAlignment.end,
                spacing: 12,
                overflowSpacing: 8,
                overflowAlignment: OverflowBarAlignment.end,
                children: [
                  OutlinedButton(
                    onPressed: _isSaving ? null : () => Navigator.pop(context),
                    child: const Text('Cancel'),
                  ),
                  AppButton(
                    label: _isSaving
                        ? 'Saving...'
                        : (isEdit ? 'Save changes' : 'Publish'),
                    icon: isEdit ? Icons.save : Icons.send,
                    isLoading: _isSaving,
                    variant: AppButtonVariant.primary,
                    onPressed: _isSaving ? null : _submit,
                  ),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }
}
