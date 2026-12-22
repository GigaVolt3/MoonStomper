import '../../widgets/owned_controllers.dart';
import '../../models/event_model.dart';
import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:image_picker/image_picker.dart';

import '../../core/api/api_client.dart';
import '../../core/api/api_endpoints.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_spacing.dart';
import '../../state/guild_controller.dart';
import '../../widgets/app_snackbar.dart';
import '../../widgets/app_button.dart';
import '../../core/utils/formatters.dart';
import '../../widgets/app_badge.dart';
import '../../widgets/app_card.dart';
import '../../widgets/app_error_state.dart';
import 'event_admin_parsers.dart';
import 'event_editor_dialog.dart';
import '../../core/theme/app_typography.dart';

class EventAdminScreen extends StatefulWidget {
  const EventAdminScreen({super.key});

  @override
  State<EventAdminScreen> createState() => _EventAdminScreenState();
}

class _EventAdminScreenState extends State<EventAdminScreen>
    with SingleTickerProviderStateMixin {
  late TabController _tabController;
  final GuildController _guildCtrl = GuildController.instance;
  final TextEditingController _judgeController = TextEditingController();
  final TextEditingController _templateNameController = TextEditingController();
  final TextEditingController _emojiNameController = TextEditingController();

  String? _guildId;
  List<Map<String, dynamic>> _stickers = <Map<String, dynamic>>[];
  List<Map<String, dynamic>> _emojis = <Map<String, dynamic>>[];
  bool _loadingAssets = false;
  List<Map<String, dynamic>> _events = <Map<String, dynamic>>[];
  List<Map<String, dynamic>> _templates = <Map<String, dynamic>>[];
  final Map<String, List<Map<String, dynamic>>> _participants =
      <String, List<Map<String, dynamic>>>{};
  final Map<String, List<String>> _judges = <String, List<String>>{};
  final Set<String> _expanded = <String>{};
  final Set<String> _detailsLoaded = <String>{};
  final Set<String> _loadingDetails = <String>{};
  final Map<String, String> _detailErrors = <String, String>{};
  final Set<String> _showAllParticipants = <String>{};
  bool _loading = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    _tabController = TabController(length: 3, vsync: this);
    _initGuild();
  }

  @override
  void dispose() {
    _tabController.dispose();
    _judgeController.dispose();
    _templateNameController.dispose();
    _emojiNameController.dispose();
    super.dispose();
  }

  Future<void> _initGuild() async {
    if (_guildCtrl.guilds.isEmpty) await _guildCtrl.fetchGuilds();
    if (!mounted) return;
    final String? first = _guildCtrl.currentGuild?.id ??
        (_guildCtrl.guilds.isEmpty ? null : _guildCtrl.guilds.first.id);
    if (first == null) {
      setState(() => _loading = false);
      return;
    }
    setState(() => _guildId = first);
    unawaited(_loadAssets());
    await _loadAll();
  }

  Future<void> _loadAll() async {
    final String? guildId = _guildId;
    if (guildId == null) return;
    if (!mounted) return;
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final List<dynamic> results =
          await Future.wait<dynamic>(<Future<dynamic>>[
        ApiClient.instance
            .get(ApiEndpoints.guildEvents(guildId), useCache: false),
        ApiClient.instance
            .get(ApiEndpoints.guildEventTemplates(guildId), useCache: false),
      ]);
      if (!mounted) return;
      setState(() {
        _events = EventAdminParsers.sortedEvents(
          EventAdminParsers.rows(results[0]),
        );
        _templates = EventAdminParsers.rows(results[1]);
        _loading = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _error = e.toString().replaceFirst('Exception: ', '');
        _loading = false;
      });
    }
  }

  Future<void> _ensureEventDetails(String guildId, String eventId) async {
    if (eventId.isEmpty ||
        _detailsLoaded.contains(eventId) ||
        _loadingDetails.contains(eventId)) {
      return;
    }
    await _loadEventDetails(guildId, eventId);
  }

  Future<void> _loadEventDetails(String guildId, String eventId) async {
    if (eventId.isEmpty) return;
    _loadingDetails.add(eventId);
    try {
      final List<dynamic> results =
          await Future.wait<dynamic>(<Future<dynamic>>[
        ApiClient.instance.get(
          ApiEndpoints.guildEvent(guildId, eventId),
          useCache: false,
        ),
        ApiClient.instance.get(
          ApiEndpoints.guildEventJudges(guildId, eventId),
          useCache: false,
        ),
      ]);
      if (!mounted) return;
      final dynamic detail = results[0];
      final List<dynamic> rawParticipants = detail is Map<dynamic, dynamic>
          ? (detail['participants'] as List<dynamic>? ?? <dynamic>[])
          : <dynamic>[];
      final List<Map<String, dynamic>> participants =
          EventAdminParsers.rows(rawParticipants);
      // The server sends a bare list of user ids; accept objects too.
      final dynamic rawJudges =
          results[1] is Map ? (results[1] as Map)['judges'] : results[1];
      final List<String> judges =
          (rawJudges is List<dynamic> ? rawJudges : <dynamic>[])
              .map((dynamic j) => j is Map ? EventAdminParsers.userId(j) : '$j')
              .where((String id) => id.isNotEmpty)
              .toList();
      setState(() {
        _participants[eventId] = participants;
        _judges[eventId] = judges;
        _detailsLoaded.add(eventId);
        _detailErrors.remove(eventId);
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _detailErrors[eventId] = e.toString().replaceFirst('Exception: ', '');
      });
    } finally {
      _loadingDetails.remove(eventId);
    }
  }

  void _toast(String message, {bool isError = false}) {
    if (!mounted) return;
    showAppSnackBar(context, message, isError: isError);
  }

  Future<bool> _confirm(String title, String message) async {
    final bool? result = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(title),
        content: Text(message),
        actions: <Widget>[
          TextButton(
            onPressed: () => Navigator.of(ctx).pop(false),
            child: const Text('Cancel'),
          ),
          TextButton(
            onPressed: () => Navigator.of(ctx).pop(true),
            child: const Text('Confirm'),
          ),
        ],
      ),
    );
    return result ?? false;
  }

  Future<String?> _prompt(String title, String label) async {
    final TextEditingController controller = TextEditingController();
      return await showDialog<String>(
        context: context,
        builder: (ctx) => OwnedControllers(
          controllers: <TextEditingController>[controller],
          child: AlertDialog(
          title: Text(title),
          content: TextField(
            controller: controller,
            autofocus: true,
            keyboardType: TextInputType.number,
            decoration: InputDecoration(labelText: label),
          ),
          actions: <Widget>[
            TextButton(
              onPressed: () => Navigator.of(ctx).pop(),
              child: const Text('Cancel'),
            ),
            TextButton(
              onPressed: () => Navigator.of(ctx).pop(controller.text),
              child: const Text('Continue'),
            ),
          ],
        ),
        ),
      );
  }

  Future<void> _toggleStatus(Map<String, dynamic> event) async {
    final String? guildId = _guildId;
    final String eventId = EventAdminParsers.id(event);
    if (guildId == null || eventId.isEmpty) return;
    final String status =
        EventAdminParsers.text(event, 'status', 'published') == 'paused'
            ? 'published'
            : 'paused';
    if (!await _confirm('${status == 'paused' ? 'Pause' : 'Resume'} event?',
        '${EventAdminParsers.text(event, 'title')} will be $status.')) {
      return;
    }
    try {
      await ApiClient.instance.put(
        ApiEndpoints.guildEvent(guildId, eventId),
        body: <String, dynamic>{'status': status},
      );
      _toast('Event $status.');
      await _loadAll();
    } catch (e) {
      debugPrint(e.toString());
      _toast('Failed to update event. Try again.', isError: true);
    }
  }

  Future<void> _participantAction(
    Map<String, dynamic> event,
    Map<String, dynamic> participant, {
    required bool approve,
    required bool checkIn,
  }) async {
    final String? guildId = _guildId;
    final String eventId = EventAdminParsers.id(event);
    final String userId = EventAdminParsers.userId(participant);
    if (guildId == null || eventId.isEmpty || userId.isEmpty) return;
    final Map<String, dynamic> body = <String, dynamic>{};
    if (approve) body['approval_status'] = 'approved';
    if (checkIn) {
      body['check_in_time'] = DateTime.now().millisecondsSinceEpoch;
      // The route needs an approval_status with every update; keep the current one.
      body.putIfAbsent('approval_status', () {
        final String current = '${participant['approval_status'] ?? ''}';
        return current.isEmpty ? 'approved' : current;
      });
    }
    try {
      await ApiClient.instance.put(
        ApiEndpoints.guildEventParticipant(guildId, eventId, userId),
        body: body,
      );
      _toast('Participant updated.');
      await _loadEventDetails(guildId, eventId);
    } catch (e) {
      debugPrint(e.toString());
      _toast('Failed to update participant. Try again.', isError: true);
    }
  }

  Future<void> _announceEvent(Map<String, dynamic> event) async {
    final String? guildId = _guildId;
    final String eventId = EventAdminParsers.id(event);
    if (guildId == null || guildId.isEmpty || eventId.isEmpty) return;
    final bool confirmed = await _confirm(
      'Announce event in Discord?',
      'Posts the full embed and signup buttons for '
          '"${EventAdminParsers.text(event, 'title')}" in its configured channel.',
    );
    if (!confirmed) return;
    try {
      await ApiClient.instance.post(
        ApiEndpoints.eventAnnounce(guildId, eventId),
        body: <String, dynamic>{},
      );
      _toast('Announcement posted in Discord.');
    } catch (e) {
      debugPrint(e.toString());
      _toast('Could not post the announcement in Discord.', isError: true);
    }
  }

  Future<void> _editEvent(Map<String, dynamic> event) async {
    final String? guildId = _guildId;
    final String eventId = EventAdminParsers.id(event);
    if (guildId == null || guildId.isEmpty || eventId.isEmpty) return;
    final Map<String, dynamic> fallbackRaw = Map<String, dynamic>.from(event);
    fallbackRaw['guild_id'] ??= guildId;
    final EventModel fallback = EventModel.fromJson(fallbackRaw);
    EventModel model = fallback;
    try {
      model = await loadEventForEditing(guildId, eventId, fallback: fallback);
    } catch (e) {
      debugPrint(e.toString());
    }
    if (!mounted) return;
    final bool? saved = await showDialog<bool>(
      context: context,
      barrierDismissible: false,
      builder: (BuildContext ctx) => EventEditorDialog(editEvent: model),
    );
    if (saved == true && mounted) {
      _toast('Event saved.');
      await _loadAll();
    }
  }

  Future<void> _judgeAction(
    Map<String, dynamic> event, {
    bool remove = false,
  }) async {
    final String? guildId = _guildId;
    final String eventId = EventAdminParsers.id(event);
    if (guildId == null || eventId.isEmpty) return;
    final String? userId = remove
        ? await _prompt('Remove judge', 'Judge user ID')
        : await _prompt('Add judge', 'Judge user ID');
    if (userId == null || userId.trim().isEmpty) return;
    try {
      if (remove) {
        await ApiClient.instance.delete(
          ApiEndpoints.guildEventJudge(guildId, eventId, userId.trim()),
        );
      } else {
        await ApiClient.instance.post(
          ApiEndpoints.guildEventJudges(guildId, eventId),
          body: <String, dynamic>{'userId': userId.trim()},
        );
      }
      _toast(remove ? 'Judge removed.' : 'Judge added.');
      await _loadEventDetails(guildId, eventId);
    } catch (e) {
      debugPrint(e.toString());
      _toast('Judge action failed. Try again.', isError: true);
    }
  }

  Future<void> _exportRoster(Map<String, dynamic> event, String format) async {
    final String? guildId = _guildId;
    final String eventId = EventAdminParsers.id(event);
    if (guildId == null || eventId.isEmpty) return;
    try {
      final dynamic res = await ApiClient.instance.get(
        ApiEndpoints.guildEventExport(guildId, eventId, format),
        useCache: false,
      );
      if (!mounted) return;
      final String text = res?.toString() ?? '';
      await showDialog<void>(
        context: context,
        builder: (ctx) => AlertDialog(
          title: Text('Roster export ($format)'),
          content: SizedBox(
            width: 460,
            height: 380,
            child: SingleChildScrollView(
              child: SelectableText(
                text,
                style: const TextStyle(fontFamily: 'monospace', fontSize: 12),
              ),
            ),
          ),
          actions: <Widget>[
            TextButton(
              onPressed: () {
                Clipboard.setData(ClipboardData(text: text));
                Navigator.of(ctx).pop();
              },
              child: const Text('Copy & close'),
            ),
            TextButton(
              onPressed: () => Navigator.of(ctx).pop(),
              child: const Text('Close'),
            ),
          ],
        ),
      );
    } catch (e) {
      debugPrint(e.toString());
      _toast('Export failed. Try again.', isError: true);
    }
  }

  Future<void> _saveTemplate({Map<String, dynamic>? existing}) async {
    final String? guildId = _guildId;
    if (guildId == null) return;
    _templateNameController.text =
        existing == null ? '' : EventAdminParsers.text(existing, 'name', '');
    String? nameError;
    final bool? submitted = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setDialogState) => AlertDialog(
          title: Text(existing == null ? 'Create template' : 'Edit template'),
          content: TextField(
            controller: _templateNameController,
            autofocus: true,
            decoration: InputDecoration(
              labelText: 'Template name',
              errorText: nameError,
            ),
            onChanged: (_) => setDialogState(() => nameError = null),
          ),
          actions: <Widget>[
            TextButton(
              onPressed: () => Navigator.of(ctx).pop(false),
              child: const Text('Cancel'),
            ),
            TextButton(
              onPressed: () {
                final String? error = EventAdminParsers.templateNameError(
                    _templateNameController.text);
                if (error != null) {
                  setDialogState(() => nameError = error);
                  return;
                }
                Navigator.of(ctx).pop(true);
              },
              child: const Text('Save'),
            ),
          ],
        ),
      ),
    );
    if (submitted != true || !mounted) return;
    final String name = _templateNameController.text.trim();
    if (EventAdminParsers.templateNameError(name) != null) return;
    final String path = existing == null
        ? ApiEndpoints.guildEventTemplates(guildId)
        : ApiEndpoints.guildEventTemplate(
            guildId, EventAdminParsers.id(existing));
    try {
      if (existing == null) {
        await ApiClient.instance.post(
          path,
          body: <String, dynamic>{
            'name': name,
            'roles': <dynamic>[],
            'layout_config': <String, dynamic>{},
          },
        );
      } else {
        await ApiClient.instance.put(
          path,
          body: <String, dynamic>{
            'name': name,
            'roles': existing['roles'] ?? <dynamic>[],
            'layout_config': existing['layout_config'] ?? <String, dynamic>{},
          },
        );
      }
      _toast('Template saved.');
      await _loadAll();
    } catch (e) {
      debugPrint(e.toString());
      _toast('Failed to save template. Try again.', isError: true);
    }
  }

  Future<void> _deleteTemplate(Map<String, dynamic> template) async {
    final String? guildId = _guildId;
    final String id = EventAdminParsers.id(template);
    if (guildId == null || id.isEmpty) return;
    if (!await _confirm('Delete template?',
        '${EventAdminParsers.text(template, 'name')} will be removed.')) {
      return;
    }
    try {
      await ApiClient.instance
          .delete(ApiEndpoints.guildEventTemplate(guildId, id));
      _toast('Template deleted.');
      await _loadAll();
    } catch (e) {
      debugPrint(e.toString());
      _toast('Failed to delete template. Try again.', isError: true);
    }
  }

  Future<void> _loadAssets() async {
    final String? guildId = _guildId;
    if (guildId == null) return;
    if (!mounted) return;
    setState(() => _loadingAssets = true);
    try {
      final List<dynamic> results =
          await Future.wait<dynamic>(<Future<dynamic>>[
        ApiClient.instance.get(ApiEndpoints.stickers, useCache: false),
        ApiClient.instance.get(
          ApiEndpoints.emojiList(guildId),
          useCache: false,
        ),
      ]);
      if (!mounted) return;
      setState(() {
        _stickers = EventAdminParsers.rows(results[0]);
        _emojis = EventAdminParsers.rows(results[1], key: 'emojis');
        _loadingAssets = false;
      });
    } catch (e) {
      debugPrint(e.toString());
      if (!mounted) return;
      setState(() => _loadingAssets = false);
      if (_tabController.index == 2) {
        _toast('Asset library unavailable. Try again.', isError: true);
      }
    }
  }

  Future<void> _uploadEmoji() async {
    final String? guildId = _guildId;
    if (guildId == null) return;
    final XFile? picked = await ImagePicker().pickImage(
      source: ImageSource.gallery,
      maxWidth: 256,
      maxHeight: 256,
    );
    if (picked == null || !mounted) return;
    final List<int> bytes = await picked.readAsBytes();
    if (!mounted) return;
    if (bytes.length > 8 * 1024 * 1024) {
      _toast('Emoji images are limited to 8 MB.', isError: true);
      return;
    }
    final String baseName = picked.name
        .replaceAll(RegExp(r'\.[^.]+$'), '')
        .replaceAll(RegExp(r'[^a-zA-Z0-9_]'), '_');
    _emojiNameController.text =
        baseName.length >= 2 ? baseName : 'custom_emoji';
    final bool? submitted = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Name this emoji'),
        content: TextField(
          controller: _emojiNameController,
          autofocus: true,
          decoration: const InputDecoration(
            labelText: 'Emoji name',
            hintText: '2-32 letters, numbers, underscores',
          ),
        ),
        actions: <Widget>[
          TextButton(
            onPressed: () => Navigator.of(ctx).pop(false),
            child: const Text('Cancel'),
          ),
          TextButton(
            onPressed: () => Navigator.of(ctx).pop(true),
            child: const Text('Upload'),
          ),
        ],
      ),
    );
    if (submitted != true || !mounted) return;
    final String name = _emojiNameController.text.trim();
    if (name.length < 2) {
      _toast('Emoji name must be at least 2 characters.', isError: true);
      return;
    }
    try {
      await ApiClient.instance.uploadMultipart(
        ApiEndpoints.emojiUpload,
        fieldName: 'file',
        fileBytes: bytes,
        filename: picked.name,
        fields: <String, String>{'guild_id': guildId, 'name': name},
      );
      _toast('Emoji uploaded.');
      await _loadAssets();
    } catch (e) {
      debugPrint(e.toString());
      _toast('Emoji upload failed. Try again.', isError: true);
    }
  }

  Future<void> _deleteAsset(String id, {required bool sticker}) async {
    final String? guildId = _guildId;
    if (guildId == null || id.isEmpty) return;
    final bool confirmed =
        await _confirm('Delete this asset?', 'This cannot be undone.');
    if (!confirmed) return;
    try {
      if (sticker) {
        await ApiClient.instance.delete(ApiEndpoints.stickerDelete(id));
      } else {
        await ApiClient.instance.delete(ApiEndpoints.emojiDelete(id, guildId));
      }
      _toast('Asset deleted.');
      await _loadAssets();
    } catch (e) {
      debugPrint(e.toString());
      _toast('Delete failed. Try again.', isError: true);
    }
  }

  @override
  Widget build(BuildContext context) {
    final List<dynamic> guilds = _guildCtrl.guilds;
    return SafeArea(
      child: Column(
        children: <Widget>[
          Padding(
            padding: AppSpacing.sectionHeader,
            child: Wrap(
              alignment: WrapAlignment.start,
              crossAxisAlignment: WrapCrossAlignment.center,
              spacing: 12,
              runSpacing: 8,
              children: <Widget>[
                if (guilds.isNotEmpty)
                  DropdownButtonHideUnderline(
                    child: DropdownButton<String>(
                      value: _guildId,
                      items: guilds.map((dynamic g) {
                        final String id = (g.id ?? '').toString();
                        return DropdownMenuItem<String>(
                          value: id,
                          child: SizedBox(
                            width: 180,
                            child: Text(
                              (g.name ?? id).toString(),
                              overflow: TextOverflow.ellipsis,
                            ),
                          ),
                        );
                      }).toList(),
                      onChanged: (String? value) {
                        if (value == null) return;
                        setState(() {
                          _guildId = value;
                          _participants.clear();
                          _judges.clear();
                          _detailsLoaded.clear();
                          _detailErrors.clear();
                          _expanded.clear();
                          _showAllParticipants.clear();
                        });
                        _loadAll();
                        _loadAssets();
                      },
                    ),
                  ),
              ],
            ),
          ),
          TabBar(
            controller: _tabController,
            isScrollable: true,
            tabs: const <Widget>[
              Tab(text: 'Events'),
              Tab(text: 'Templates'),
              Tab(text: 'Emoji & stickers'),
            ],
          ),
          Expanded(
            child: _loading
                ? const Center(child: CircularProgressIndicator())
                : TabBarView(
                    controller: _tabController,
                    children: <Widget>[
                      _eventsTab(),
                      _templatesTab(),
                      _assetsTab(),
                    ],
                  ),
          ),
        ],
      ),
    );
  }

  Widget _eventsTab() {
    if (_error != null) {
      return AppErrorState(
        title: 'Unable to load events',
        message: _error!,
        onRetry: _loadAll,
      );
    }
    if (_events.isEmpty) {
      return const Center(child: Text('No guild events found.'));
    }
    return ListView.builder(
      padding: AppSpacing.all16,
      itemCount: _events.length,
      itemBuilder: (BuildContext context, int index) {
        final Map<String, dynamic> event = _events[index];
        final String eventId = EventAdminParsers.id(event);
        final bool expanded = _expanded.contains(eventId);
        final List<Map<String, dynamic>> participants =
            _participants[eventId] ?? <Map<String, dynamic>>[];
        final List<String> judges = _judges[eventId] ?? <String>[];
        final String status = normalizeEventStatus(
            EventAdminParsers.text(event, 'status', 'published'), 'published');
        return Padding(
          padding: AppSpacing.bottom10,
          child: AppCard(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: <Widget>[
                Row(
                  children: <Widget>[
                    Expanded(
                      child: Wrap(
                        alignment: WrapAlignment.spaceBetween,
                        crossAxisAlignment: WrapCrossAlignment.center,
                        spacing: 8,
                        runSpacing: 4,
                        children: <Widget>[
                          Text(
                            EventAdminParsers.text(event, 'title'),
                            style: AppTypography.bold,
                          ),
                          AppBadge(
                            label: Formatters.sentence(status),
                            variant: status.toLowerCase() == 'paused'
                                ? AppBadgeVariant.crimson
                                : (status.toLowerCase() == 'cancelled'
                                    ? AppBadgeVariant.muted
                                    : AppBadgeVariant.jade),
                          ),
                        ],
                      ),
                    ),
                    const SizedBox(width: 8),
                    IconButton(
                      icon: Icon(
                          expanded ? Icons.expand_less : Icons.expand_more),
                      onPressed: () {
                        setState(() {
                          if (expanded) {
                            _expanded.remove(eventId);
                          } else {
                            _expanded.add(eventId);
                          }
                        });
                        if (!expanded) {
                          final String? guildId = _guildId;
                          if (guildId != null) {
                            unawaited(_ensureEventDetails(guildId, eventId));
                          }
                        }
                      },
                    ),
                  ],
                ),
                const SizedBox(height: 8),
                Wrap(
                  spacing: 8,
                  runSpacing: 8,
                  children: <Widget>[
                    AppButton(
                      label: 'Edit event',
                      icon: Icons.edit_outlined,
                      variant: AppButtonVariant.secondary,
                      onPressed: () => _editEvent(event),
                    ),
                    AppButton(
                      label: 'Announce in Discord',
                      icon: Icons.campaign_outlined,
                      variant: AppButtonVariant.secondary,
                      onPressed: () => _announceEvent(event),
                    ),
                    ConstrainedBox(
                      constraints: const BoxConstraints(minHeight: 48),
                      child: PopupMenuButton<String>(
                        tooltip: 'More',
                        onSelected: (String action) {
                          switch (action) {
                            case 'toggle-status':
                              _toggleStatus(event);
                            case 'add-judge':
                              _judgeAction(event);
                            case 'remove-judge':
                              _judgeAction(event, remove: true);
                            case 'export-csv':
                              _exportRoster(event, 'csv');
                            case 'export-json':
                              _exportRoster(event, 'json');
                          }
                        },
                        itemBuilder: (BuildContext context) =>
                            <PopupMenuEntry<String>>[
                          PopupMenuItem<String>(
                            value: 'toggle-status',
                            child: Text(
                                EventAdminParsers.text(event, 'status', '') ==
                                        'paused'
                                    ? 'Resume'
                                    : 'Pause'),
                          ),
                          const PopupMenuItem<String>(
                            value: 'add-judge',
                            child: Text('Add judge'),
                          ),
                          const PopupMenuItem<String>(
                            value: 'remove-judge',
                            child: Text('Remove judge'),
                          ),
                          const PopupMenuItem<String>(
                            value: 'export-csv',
                            child: Text('Export as CSV'),
                          ),
                          const PopupMenuItem<String>(
                            value: 'export-json',
                            child: Text('Export as JSON'),
                          ),
                        ],
                        child: const Padding(
                          padding: EdgeInsets.symmetric(horizontal: 12),
                          child: Row(
                            mainAxisSize: MainAxisSize.min,
                            children: <Widget>[
                              Icon(Icons.more_horiz),
                              SizedBox(width: 8),
                              Text('More'),
                            ],
                          ),
                        ),
                      ),
                    ),
                  ],
                ),
                if (expanded) ...<Widget>[
                  const SizedBox(height: 12),
                  if (_detailErrors.containsKey(eventId)) ...<Widget>[
                    Text(
                      _detailErrors[eventId]!,
                      style: TextStyle(
                        fontSize: 14,
                        fontWeight: FontWeight.w600,
                        color: AppColors.crimson,
                      ),
                    ),
                    const SizedBox(height: 8),
                    AppButton(
                      label: 'Retry',
                      icon: Icons.refresh,
                      variant: AppButtonVariant.secondary,
                      onPressed: () {
                        final String? guildId = _guildId;
                        if (guildId != null) {
                          unawaited(_loadEventDetails(guildId, eventId));
                        }
                      },
                    ),
                    const SizedBox(height: 12),
                  ],
                  const Text('Judges',
                      style: TextStyle(fontWeight: FontWeight.w600)),
                  Text(judges.isEmpty ? 'None' : judges.join(', ')),
                  const SizedBox(height: 12),
                  const Text('Participants',
                      style: TextStyle(fontWeight: FontWeight.w600)),
                  if (participants.isEmpty)
                    const Text('No participants yet.')
                  else
                    ...participants
                        .take(_showAllParticipants.contains(eventId)
                            ? participants.length
                            : 20)
                        .map(
                          (Map<String, dynamic> p) => ListTile(
                            title: Text(EventAdminParsers.text(
                                p, 'username', EventAdminParsers.userId(p))),
                            subtitle: Text(
                              'Status: ${EventAdminParsers.text(p, 'status', 'pending')} • '
                              'Check-in: ${EventAdminParsers.checkedIn(p) ? 'yes' : 'no'}',
                            ),
                            trailing: Row(
                              mainAxisSize: MainAxisSize.min,
                              children: <Widget>[
                                TextButton(
                                  onPressed: () => _participantAction(
                                    event,
                                    p,
                                    approve: true,
                                    checkIn: false,
                                  ),
                                  child: const Text('Approve'),
                                ),
                                TextButton(
                                  onPressed: () => _participantAction(
                                    event,
                                    p,
                                    approve: false,
                                    checkIn: true,
                                  ),
                                  child: const Text('Check in'),
                                ),
                              ],
                            ),
                          ),
                        ),
                  if (participants.length > 20 &&
                      !_showAllParticipants.contains(eventId))
                    Padding(
                      padding: const EdgeInsets.only(top: 8),
                      child: AppButton(
                        label: 'Show all',
                        variant: AppButtonVariant.secondary,
                        onPressed: () =>
                            setState(() => _showAllParticipants.add(eventId)),
                      ),
                    ),
                ],
              ],
            ),
          ),
        );
      },
    );
  }

  Widget _templatesTab() {
    return Column(
      children: <Widget>[
        Align(
          alignment: Alignment.centerRight,
          child: Padding(
            padding: AppSpacing.all16,
            child: AppButton(
              label: 'New template',
              icon: Icons.add,
              onPressed: () => _saveTemplate(),
            ),
          ),
        ),
        Expanded(
          child: _templates.isEmpty
              ? const Center(child: Text('No event templates yet.'))
              : ListView.builder(
                  padding: AppSpacing.h16,
                  itemCount: _templates.length,
                  itemBuilder: (BuildContext context, int index) {
                    final Map<String, dynamic> template = _templates[index];
                    return Padding(
                      padding: AppSpacing.bottom8,
                      child: AppCard(
                        child: Row(
                          children: <Widget>[
                            Expanded(
                              child: Text(
                                EventAdminParsers.text(template, 'name'),
                                style: const TextStyle(
                                    fontWeight: FontWeight.w600),
                              ),
                            ),
                            IconButton(
                              icon: const Icon(Icons.edit),
                              onPressed: () =>
                                  _saveTemplate(existing: template),
                            ),
                            IconButton(
                              icon: Icon(Icons.delete_outline,
                                  color: AppColors.crimson),
                              onPressed: () => _deleteTemplate(template),
                            ),
                          ],
                        ),
                      ),
                    );
                  },
                ),
        ),
      ],
    );
  }

  Widget _assetsTab() {
    if (_loadingAssets) {
      return const Center(child: CircularProgressIndicator());
    }
    return RefreshIndicator(
      onRefresh: _loadAssets,
      child: ListView(
        padding: AppSpacing.all16,
        children: <Widget>[
          AppCard(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: <Widget>[
                Row(
                  children: <Widget>[
                    Icon(Icons.emoji_emotions, color: AppColors.gold),
                    const SizedBox(width: 8),
                    Text('Server Emoji (${_emojis.length})',
                        style: Theme.of(context).textTheme.titleMedium),
                    const Spacer(),
                    AppButton(
                      label: 'Upload emoji',
                      icon: Icons.upload,
                      variant: AppButtonVariant.secondary,
                      onPressed: _uploadEmoji,
                    ),
                  ],
                ),
                const SizedBox(height: 8),
                if (_emojis.isEmpty)
                  const Text('No managed emoji in this server.')
                else
                  ..._emojis.take(30).map(
                        (Map<String, dynamic> emoji) => ListTile(
                          title: Text(
                              EventAdminParsers.text(emoji, 'name', 'emoji')),
                          subtitle: Text('ID: ${EventAdminParsers.id(emoji)}'),
                          trailing: IconButton(
                            icon: Icon(Icons.delete_outline,
                                color: AppColors.crimson),
                            onPressed: () => _deleteAsset(
                                EventAdminParsers.id(emoji),
                                sticker: false),
                          ),
                        ),
                      ),
              ],
            ),
          ),
          const SizedBox(height: 16),
          AppCard(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: <Widget>[
                Row(
                  children: <Widget>[
                    Icon(Icons.emoji_objects, color: AppColors.violet),
                    const SizedBox(width: 8),
                    Text('Custom Stickers (${_stickers.length})',
                        style: Theme.of(context).textTheme.titleMedium),
                  ],
                ),
                const SizedBox(height: 8),
                if (_stickers.isEmpty)
                  const Text('No custom stickers uploaded.')
                else
                  ..._stickers.take(30).map(
                        (Map<String, dynamic> sticker) => ListTile(
                          title: Text(EventAdminParsers.text(
                              sticker, 'name', 'Sticker')),
                          subtitle:
                              Text('ID: ${EventAdminParsers.id(sticker)}'),
                          trailing: IconButton(
                            icon: Icon(Icons.delete_outline,
                                color: AppColors.crimson),
                            onPressed: () => _deleteAsset(
                                EventAdminParsers.id(sticker),
                                sticker: true),
                          ),
                        ),
                      ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}
