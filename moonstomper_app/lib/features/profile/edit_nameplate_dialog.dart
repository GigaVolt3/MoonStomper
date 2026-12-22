import 'package:flutter/material.dart';
import '../../core/api/api_client.dart';
import '../../core/api/api_endpoints.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_spacing.dart';
import '../../models/profile_model.dart';
import '../../widgets/app_button.dart';
import '../../widgets/app_text_field.dart';
import 'edit_nameplate_constants.dart';
import 'edit_nameplate_validation.dart';
import 'edit_nameplate_widgets.dart';
import '../../core/theme/app_typography.dart';

class EditNameplateDialog extends StatefulWidget {
  final ProfileModel profile;
  final VoidCallback onSaved;

  const EditNameplateDialog({
    super.key,
    required this.profile,
    required this.onSaved,
  });

  @override
  State<EditNameplateDialog> createState() => _EditNameplateDialogState();
}

class _EditNameplateDialogState extends State<EditNameplateDialog> {
  late final TextEditingController _ignCtrl;
  late final TextEditingController _uidCtrl;
  late final TextEditingController _bioCtrl;
  final TextEditingController _partnerSearchCtrl = TextEditingController();
  final TextEditingController _discipleSearchCtrl = TextEditingController();

  late String _selectedSect;
  late String _selectedPrimary;
  late String _selectedSecondary;
  late String _avatarSource;

  late String _slot1Name;
  late String _slot1Tier;
  late String _slot2Name;
  late String _slot2Tier;
  late String _slot3Name;
  late String _slot3Tier;
  late String _slot4Name;
  late String _slot4Tier;

  late List<String> _partners;
  late List<String> _disciples;

  List<String> _sectsList = List<String>.from(nameplateSects);
  List<String> _weaponsList = List<String>.from(defaultNameplateWeapons);
  // Bumped when server lists arrive so the pickers rebuild with them.
  int _metaVersion = 0;
  List<String> _innerWaysList = List<String>.from(defaultNameplateInnerWays);
  List<Map<String, dynamic>> _registeredUsers = <Map<String, dynamic>>[];

  bool _isLoadingMeta = true;
  bool _isSaving = false;
  String? _dialogError;
  bool _allowPop = false;

  late String _initIgn;
  late String _initUid;
  late String _initBio;
  late String _initSect;
  late String _initPrimary;
  late String _initSecondary;
  late String _initAvatar;
  late List<String> _initSlots;
  late List<String> _initPartners;
  late List<String> _initDisciples;

  void _takeSnapshot() {
    _initIgn = _ignCtrl.text;
    _initUid = _uidCtrl.text;
    _initBio = _bioCtrl.text;
    _initSect = _selectedSect;
    _initPrimary = _selectedPrimary;
    _initSecondary = _selectedSecondary;
    _initAvatar = _avatarSource;
    _initSlots = <String>[_slot1Name, _slot1Tier, _slot2Name, _slot2Tier, _slot3Name, _slot3Tier, _slot4Name, _slot4Tier];
    _initPartners = List<String>.from(_partners);
    _initDisciples = List<String>.from(_disciples);
  }

  bool get _isDirty {
    bool eq(List<String> a, List<String> b) {
      if (a.length != b.length) return false;
      for (int i = 0; i < a.length; i++) {
        if (a[i] != b[i]) return false;
      }
      return true;
    }

    return _ignCtrl.text != _initIgn ||
        _uidCtrl.text != _initUid ||
        _bioCtrl.text != _initBio ||
        _selectedSect != _initSect ||
        _selectedPrimary != _initPrimary ||
        _selectedSecondary != _initSecondary ||
        _avatarSource != _initAvatar ||
        !eq(<String>[_slot1Name, _slot1Tier, _slot2Name, _slot2Tier, _slot3Name, _slot3Tier, _slot4Name, _slot4Tier], _initSlots) ||
        !eq(_partners, _initPartners) ||
        !eq(_disciples, _initDisciples);
  }

  Future<void> _requestClose() async {
    if (!_isDirty) {
      Navigator.pop(context);
      return;
    }
    final bool discard = await showDialog<bool>(
          context: context,
          builder: (BuildContext ctx) => AlertDialog(
            title: const Text('Discard changes?'),
            content: const Text('You have unsaved changes. Discard them?'),
            actions: <Widget>[
              TextButton(
                onPressed: () => Navigator.pop(ctx, false),
                child: const Text('Keep editing'),
              ),
              TextButton(
                onPressed: () => Navigator.pop(ctx, true),
                child: const Text('Discard'),
              ),
            ],
          ),
        ) ??
        false;
    if (discard && mounted) Navigator.pop(context);
  }

  @override
  void initState() {
    super.initState();
    final ProfileModel p = widget.profile;

    _ignCtrl = TextEditingController(text: p.gameUsername);
    _uidCtrl = TextEditingController(text: p.gameUid);
    _bioCtrl = TextEditingController(text: p.bio);

    // Keep the user's saved picks. Only their spelling is matched to the
    // official name when the list knows it; unknown values stay selectable.
    _selectedSect = p.sect.trim().isEmpty
        ? _sectsList.first
        : (nameplateMatchOption(_sectsList, p.sect.trim(),
                aliases: nameplateSectAliases) ??
            p.sect.trim());
    _selectedPrimary = _nameOrNone(p.primaryWeapon);
    _selectedSecondary = _nameOrNone(p.secondaryWeapon);
    _avatarSource = p.avatarSource == 'discord' || p.avatarSource == 'wwm'
        ? p.avatarSource
        : 'auto';

    _slot1Name = _nameOrNone(p.innerWaysMap['slot_1']?.name);
    _slot1Tier = p.innerWaysMap['slot_1']?.tier ?? 'T0';
    _slot2Name = _nameOrNone(p.innerWaysMap['slot_2']?.name);
    _slot2Tier = p.innerWaysMap['slot_2']?.tier ?? 'T0';
    _slot3Name = _nameOrNone(p.innerWaysMap['slot_3']?.name);
    _slot3Tier = p.innerWaysMap['slot_3']?.tier ?? 'T0';
    _slot4Name = _nameOrNone(p.innerWaysMap['slot_4']?.name);
    _slot4Tier = p.innerWaysMap['slot_4']?.tier ?? 'T0';

    _matchSelectionsToLists();

    _partners = List<String>.from(p.partners);
    _disciples = List<String>.from(p.disciples);

    _takeSnapshot();
    _fetchMetadata();
  }

  @override
  void dispose() {
    _ignCtrl.dispose();
    _uidCtrl.dispose();
    _bioCtrl.dispose();
    _partnerSearchCtrl.dispose();
    _discipleSearchCtrl.dispose();
    super.dispose();
  }

  Future<void> _fetchMetadata() async {
    try {
      final dynamic res =
          await ApiClient.instance.get(ApiEndpoints.botMetadata);
      if (res is Map && mounted) {
        setState(() {
          if (res['weapons'] is List) {
            _weaponsList = parseNameplateMetadataList(res['weapons'] as List);
          }
          if (res['inner_ways'] is List) {
            _innerWaysList =
                parseNameplateMetadataList(res['inner_ways'] as List);
          }
          if (res['sects'] is List && (res['sects'] as List).isNotEmpty) {
            _sectsList =
                (res['sects'] as List).map((e) => e.toString()).toList();
          }
          final bool wasClean = !_isDirty;
          _matchSelectionsToLists();
          if (wasClean) _takeSnapshot();
          _metaVersion++;
          if (res['users'] is List) {
            _registeredUsers = parseRegisteredUsers(res['users'] as List);
          }
          _isLoadingMeta = false;
        });
      } else {
        if (mounted) setState(() => _isLoadingMeta = false);
      }
    } catch (_) {
      if (mounted) setState(() => _isLoadingMeta = false);
    }
  }

  static String _nameOrNone(String? name) =>
      (name == null || name.trim().isEmpty) ? 'None' : name.trim();

  String _match(List<String> options, String value,
          {Map<String, String> aliases = const <String, String>{}}) =>
      nameplateMatchOption(options, value, aliases: aliases) ?? value;

  void _matchSelectionsToLists() {
    _selectedSect =
        _match(_sectsList, _selectedSect, aliases: nameplateSectAliases);
    _selectedPrimary = _match(_weaponsList, _selectedPrimary);
    _selectedSecondary = _match(_weaponsList, _selectedSecondary);
    _slot1Name = _match(_innerWaysList, _slot1Name);
    _slot2Name = _match(_innerWaysList, _slot2Name);
    _slot3Name = _match(_innerWaysList, _slot3Name);
    _slot4Name = _match(_innerWaysList, _slot4Name);
  }

  String _getUserDisplayName(String userId) =>
      nameplateUserDisplayName(userId, _registeredUsers);

  Future<void> _handleSave() async {
    final String ign = _ignCtrl.text.trim();
    final String uid = _uidCtrl.text.trim();
    final String bio = _bioCtrl.text.trim();

    final String? inputError = validateNameplateInput(ign: ign, uid: uid);
    if (inputError != null) {
      setState(() => _dialogError = inputError);
      return;
    }

    setState(() {
      _isSaving = true;
      _dialogError = null;
    });

    try {
      final dynamic res = await ApiClient.instance.post(
        ApiEndpoints.userProfileUpdate,
        body: buildNameplateUpdatePayload(
          ign: ign,
          uid: uid,
          bio: bio,
          sect: _selectedSect,
          primaryWeapon: _selectedPrimary,
          secondaryWeapon: _selectedSecondary,
          slot1Name: _slot1Name,
          slot1Tier: _slot1Tier,
          slot2Name: _slot2Name,
          slot2Tier: _slot2Tier,
          slot3Name: _slot3Name,
          slot3Tier: _slot3Tier,
          slot4Name: _slot4Name,
          slot4Tier: _slot4Tier,
          partners: _partners,
          disciples: _disciples,
          avatarSource: _avatarSource,
        ),
      );

      if (mounted) {
        if (res is Map && res['error'] != null) {
          setState(() {
            _dialogError = res['error'].toString();
            _isSaving = false;
          });
        } else {
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(
                content: Text('Profile saved.'),
                backgroundColor: AppColors.jade),
          );
          _allowPop = true;
          widget.onSaved();
          Navigator.pop(context);
        }
      }
    } catch (e) {
      if (mounted) {
        setState(() {
          _dialogError = 'Failed to save nameplate: $e';
          _isSaving = false;
        });
      }
    }
  }

  Widget _avatarPicker() {
    final ProfileModel p = widget.profile;
    final String effective =
        _avatarSource == 'discord' || _avatarSource == 'wwm'
            ? _avatarSource
            : (p.avatarResolvedSource == 'wwm' ? 'wwm' : 'discord');
    Widget option(String value, String label, String url, String hint) {
      final bool selected = effective == value;
      final bool hasImage = url.trim().isNotEmpty;
      return InkWell(
          borderRadius: BorderRadius.circular(10),
          onTap: () => setState(() => _avatarSource = value),
          child: Container(
            padding: const EdgeInsets.all(9),
            decoration: BoxDecoration(
              color: selected
                  ? AppColors.gold.withValues(alpha: 0.12)
                  : AppColors.surface,
              borderRadius: BorderRadius.circular(10),
              border: Border.all(
                color: selected ? AppColors.gold : AppColors.border,
              ),
            ),
            child: Row(
              children: <Widget>[
                CircleAvatar(
                  radius: 17,
                  backgroundColor: AppColors.cardHover,
                  backgroundImage: hasImage ? NetworkImage(url) : null,
                  child: hasImage
                      ? null
                      : Icon(Icons.person,
                          size: 17, color: AppColors.gold),
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: <Widget>[
                      Text(
                        label,
                        style: TextStyle(
                          fontSize: 14,
                          fontWeight: FontWeight.w700,
                          color: selected
                              ? AppColors.goldLight
                              : AppColors.text,
                        ),
                      ),
                      const SizedBox(height: 2),
                      Text(
                        hint,
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(
                          fontSize: 12,
                          color: AppColors.textMuted,
                        ),
                      ),
                    ],
                  ),
                ),
                if (selected)
                  Icon(Icons.check_circle,
                      size: 17, color: AppColors.gold),
              ],
            ),
          ),
        );
    }

    final Widget discord = option(
      'discord',
      'Discord',
      p.discordAvatar,
      p.discordAvatar.isNotEmpty ? 'Use Discord picture' : 'No Discord picture',
    );
    final Widget inGame = option(
      'wwm',
      'In-game',
      p.wwmAvatar,
      p.wwmLinked
          ? (p.wwmAvatar.isNotEmpty
              ? 'Use linked game picture'
              : 'No game picture')
          : 'Link WWM to use',
    );
    // Side by side, large text would split inside words.
    final bool largeText = MediaQuery.textScalerOf(context).scale(10) > 13;

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: <Widget>[
        Text(
          'Profile picture',
          style: TextStyle(
            fontSize: 14,
            fontWeight: FontWeight.bold,
            color: AppColors.cyan,
          ),
        ),
        const SizedBox(height: 6),
        if (largeText)
          Column(children: <Widget>[
            discord,
            const SizedBox(height: 8),
            inGame,
          ])
        else
          Row(children: <Widget>[
            Expanded(child: discord),
            const SizedBox(width: 8),
            Expanded(child: inGame),
          ]),
        const SizedBox(height: 5),
        Text(
          'Default uses your Discord picture first; if none, your linked in-game picture.',
          style: TextStyle(fontSize: 12, color: AppColors.textMuted),
        ),
      ],
    );
  }

  @override
  Widget build(BuildContext context) {
    final double screenHeight = MediaQuery.sizeOf(context).height -
        MediaQuery.viewInsetsOf(context).bottom;
    return PopScope(
      canPop: _allowPop,
      onPopInvokedWithResult: (bool didPop, Object? result) async {
        if (didPop) return;
        await _requestClose();
      },
      child: Dialog(
        insetPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 24),
      backgroundColor: AppColors.canvas,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(16),
        side: BorderSide(color: AppColors.border),
      ),
      child: ConstrainedBox(
        constraints:
            BoxConstraints(maxWidth: 780, maxHeight: screenHeight * 0.9),
        child: Padding(
          padding: AppSpacing.all24,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Row(
                children: [
                  Icon(Icons.edit_note, color: AppColors.gold, size: 24),
                  const SizedBox(width: 10),
                  const Expanded(
                    child: Text(
                      'Edit profile',
                      style: AppTypography.heading18Bold,
                    ),
                  ),
                  IconButton(
                    icon: const Icon(Icons.close, size: 20),
                    onPressed: _requestClose,
                  ),
                ],
              ),
              const SizedBox(height: 12),
              if (_dialogError != null) ...[
                Container(
                  padding: AppSpacing.all10,
                  margin: const EdgeInsets.only(bottom: 12),
                  decoration: BoxDecoration(
                    color: AppColors.crimson.withValues(alpha: 0.15),
                    borderRadius: BorderRadius.circular(8),
                    border: Border.all(color: AppColors.crimson),
                  ),
                  child: Row(
                    children: [
                      Icon(Icons.error_outline,
                          color: AppColors.crimson, size: 18),
                      const SizedBox(width: 8),
                      Expanded(
                        child: Text(_dialogError!,
                            style: AppTypography.body13Crimson),
                      ),
                    ],
                  ),
                ),
              ],
              Expanded(
                child: _isLoadingMeta
                    ? Center(
                        child: CircularProgressIndicator(color: AppColors.gold))
                    : LayoutBuilder(
                        builder: (context, constraints) {
                          final bool isNarrow = constraints.maxWidth < 580;
                          return SingleChildScrollView(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.stretch,
                              children: [
                                _avatarPicker(),
                                const SizedBox(height: 14),
                                if (isNarrow) ...[
                                  AppTextField(
                                    label: 'In-game name (IGN) *',
                                    controller: _ignCtrl,
                                    hint: 'Enter your game username',
                                  ),
                                  const SizedBox(height: 10),
                                  AppTextField(
                                    label: 'In-Game UID (10 digits)',
                                    controller: _uidCtrl,
                                    keyboardType: TextInputType.number,
                                    hint: 'e.g. 1029384756',
                                  ),
                                  const SizedBox(height: 10),
                                  Column(
                                    crossAxisAlignment:
                                        CrossAxisAlignment.start,
                                    children: [
                                      Text('Sect',
                                          style: TextStyle(
                                              fontSize: 12,
                                              fontWeight: FontWeight.bold,
                                              color:
                                                  AppColors.textSecondary)),
                                      const SizedBox(height: 6),
                                      DropdownButtonFormField<String>(isExpanded: true, 
                                        key: ValueKey<String>(
                                            'sect_$_metaVersion'),
                                        initialValue: _selectedSect,
                                        dropdownColor: AppColors.surface,
                                        decoration: InputDecoration(
                                          contentPadding: AppSpacing.h10v8,
                                          border: OutlineInputBorder(
                                              borderRadius:
                                                  BorderRadius.circular(8)),
                                          filled: true,
                                          fillColor: AppColors.surface,
                                        ),
                                        items: nameplateOptionsWith(
                                                _sectsList, _selectedSect)
                                            .map((s) => DropdownMenuItem(
                                                value: s,
                                                child: Text(s,
                                                    style:
                                                        AppTypography.body125)))
                                            .toList(),
                                        onChanged: (val) {
                                          if (val != null)
                                            setState(() => _selectedSect = val);
                                        },
                                      ),
                                    ],
                                  ),
                                ] else ...[
                                  Row(
                                    children: [
                                      Expanded(
                                        flex: 3,
                                        child: AppTextField(
                                          label: 'In-game name (IGN) *',
                                          controller: _ignCtrl,
                                          hint: 'Enter your game username',
                                        ),
                                      ),
                                      const SizedBox(width: 10),
                                      Expanded(
                                        flex: 2,
                                        child: AppTextField(
                                          label: 'In-Game UID (10 digits)',
                                          controller: _uidCtrl,
                                          keyboardType: TextInputType.number,
                                          hint: 'e.g. 1029384756',
                                        ),
                                      ),
                                      const SizedBox(width: 10),
                                      Expanded(
                                        flex: 2,
                                        child: Column(
                                          crossAxisAlignment:
                                              CrossAxisAlignment.start,
                                          children: [
                                            const Text('Sect',
                                                style: TextStyle(
                                                    fontSize: 12,
                                                    fontWeight: FontWeight.bold,
                                                    color: AppColors
                                                        .textSecondaryDark)),
                                            const SizedBox(height: 6),
                                            DropdownButtonFormField<String>(isExpanded: true, 
                                              key: ValueKey<String>(
                                                  'sect_$_metaVersion'),
                                              initialValue: _selectedSect,
                                              dropdownColor:
                                                  AppColors.surface,
                                              decoration: InputDecoration(
                                                contentPadding:
                                                    AppSpacing.h10v8,
                                                border: OutlineInputBorder(
                                                    borderRadius:
                                                        BorderRadius.circular(
                                                            8)),
                                                filled: true,
                                                fillColor:
                                                    AppColors.surface,
                                              ),
                                              items: nameplateOptionsWith(
                                                      _sectsList, _selectedSect)
                                                  .map((s) => DropdownMenuItem(
                                                      value: s,
                                                      child: Text(s,
                                                          style: AppTypography
                                                              .body125)))
                                                  .toList(),
                                              onChanged: (val) {
                                                if (val != null)
                                                  setState(() =>
                                                      _selectedSect = val);
                                              },
                                            ),
                                          ],
                                        ),
                                      ),
                                    ],
                                  ),
                                ],
                                const SizedBox(height: 14),
                                AppTextField(
                                  label: 'About',
                                  controller: _bioCtrl,
                                  maxLines: 2,
                                  hint:
                                      'Write your martial creed, motto, or playstyle...',
                                ),
                                const SizedBox(height: 14),
                                Text('Weapons',
                                    style: TextStyle(
                                        fontSize: 14,
                                        fontWeight: FontWeight.bold,
                                        color: AppColors.cyan)),
                                const SizedBox(height: 6),
                                if (isNarrow) ...[
                                  Column(
                                    crossAxisAlignment:
                                        CrossAxisAlignment.start,
                                    children: [
                                      Text('Primary weapon',
                                          style: TextStyle(
                                              fontSize: 12,
                                              color:
                                                  AppColors.textSecondary)),
                                      const SizedBox(height: 4),
                                      DropdownButtonFormField<String>(isExpanded: true, 
                                        key: ValueKey<String>(
                                            'primary_$_metaVersion'),
                                        initialValue: _selectedPrimary,
                                        dropdownColor: AppColors.surface,
                                        decoration: InputDecoration(
                                          contentPadding: AppSpacing.h10v8,
                                          border: OutlineInputBorder(
                                              borderRadius:
                                                  BorderRadius.circular(8)),
                                          filled: true,
                                          fillColor: AppColors.surface,
                                        ),
                                        items: nameplateOptionsWith(
                                                _weaponsList, _selectedPrimary)
                                            .map((w) => DropdownMenuItem(
                                                value: w,
                                                child: Text(w,
                                                    style:
                                                        AppTypography.body125)))
                                            .toList(),
                                        onChanged: (val) {
                                          if (val != null)
                                            setState(
                                                () => _selectedPrimary = val);
                                        },
                                      ),
                                      const SizedBox(height: 10),
                                      Text('Secondary weapon',
                                          style: TextStyle(
                                              fontSize: 12,
                                              color:
                                                  AppColors.textSecondary)),
                                      const SizedBox(height: 4),
                                      DropdownButtonFormField<String>(isExpanded: true, 
                                        key: ValueKey<String>(
                                            'secondary_$_metaVersion'),
                                        initialValue: _selectedSecondary,
                                        dropdownColor: AppColors.surface,
                                        decoration: InputDecoration(
                                          contentPadding: AppSpacing.h10v8,
                                          border: OutlineInputBorder(
                                              borderRadius:
                                                  BorderRadius.circular(8)),
                                          filled: true,
                                          fillColor: AppColors.surface,
                                        ),
                                        items: nameplateOptionsWith(
                                                _weaponsList,
                                                _selectedSecondary)
                                            .map((w) => DropdownMenuItem(
                                                value: w,
                                                child: Text(w,
                                                    style:
                                                        AppTypography.body125)))
                                            .toList(),
                                        onChanged: (val) {
                                          if (val != null)
                                            setState(
                                                () => _selectedSecondary = val);
                                        },
                                      ),
                                    ],
                                  ),
                                ] else ...[
                                  Row(
                                    children: [
                                      Expanded(
                                        child: Column(
                                          crossAxisAlignment:
                                              CrossAxisAlignment.start,
                                          children: [
                                            const Text('Primary weapon',
                                                style: TextStyle(
                                                    fontSize: 12,
                                                    color: AppColors
                                                        .textSecondaryDark)),
                                            const SizedBox(height: 4),
                                            DropdownButtonFormField<String>(isExpanded: true, 
                                              key: ValueKey<String>(
                                                  'primary_$_metaVersion'),
                                              initialValue: _selectedPrimary,
                                              dropdownColor:
                                                  AppColors.surface,
                                              decoration: InputDecoration(
                                                contentPadding:
                                                    AppSpacing.h10v8,
                                                border: OutlineInputBorder(
                                                    borderRadius:
                                                        BorderRadius.circular(
                                                            8)),
                                                filled: true,
                                                fillColor:
                                                    AppColors.surface,
                                              ),
                                              items: nameplateOptionsWith(
                                                      _weaponsList,
                                                      _selectedPrimary)
                                                  .map((w) => DropdownMenuItem(
                                                      value: w,
                                                      child: Text(w,
                                                          style: AppTypography
                                                              .body125)))
                                                  .toList(),
                                              onChanged: (val) {
                                                if (val != null)
                                                  setState(() =>
                                                      _selectedPrimary = val);
                                              },
                                            ),
                                          ],
                                        ),
                                      ),
                                      const SizedBox(width: 10),
                                      Expanded(
                                        child: Column(
                                          crossAxisAlignment:
                                              CrossAxisAlignment.start,
                                          children: [
                                            const Text('Secondary weapon',
                                                style: TextStyle(
                                                    fontSize: 12,
                                                    color: AppColors
                                                        .textSecondaryDark)),
                                            const SizedBox(height: 4),
                                            DropdownButtonFormField<String>(isExpanded: true, 
                                              key: ValueKey<String>(
                                                  'secondary_$_metaVersion'),
                                              initialValue: _selectedSecondary,
                                              dropdownColor:
                                                  AppColors.surface,
                                              decoration: InputDecoration(
                                                contentPadding:
                                                    AppSpacing.h10v8,
                                                border: OutlineInputBorder(
                                                    borderRadius:
                                                        BorderRadius.circular(
                                                            8)),
                                                filled: true,
                                                fillColor:
                                                    AppColors.surface,
                                              ),
                                              items: nameplateOptionsWith(
                                                      _weaponsList,
                                                      _selectedSecondary)
                                                  .map((w) => DropdownMenuItem(
                                                      value: w,
                                                      child: Text(w,
                                                          style: AppTypography
                                                              .body125)))
                                                  .toList(),
                                              onChanged: (val) {
                                                if (val != null)
                                                  setState(() =>
                                                      _selectedSecondary = val);
                                              },
                                            ),
                                          ],
                                        ),
                                      ),
                                    ],
                                  ),
                                ],
                                const SizedBox(height: 16),
                                Text('Inner ways',
                                    style: TextStyle(
                                        fontSize: 14,
                                        fontWeight: FontWeight.bold,
                                        color: AppColors.violet)),
                                const SizedBox(height: 6),
                                Container(
                                  padding: AppSpacing.all12,
                                  decoration: BoxDecoration(
                                    color: AppColors.surface,
                                    borderRadius: BorderRadius.circular(8),
                                    border:
                                        Border.all(color: AppColors.border),
                                  ),
                                  child: Column(
                                    children: [
                                      EditNameplateInnerWayRow(
                                        key: ValueKey<String>(
                                            'slot1_$_metaVersion'),
                                        label: 'Slot 1 (primary art)',
                                        currentName: _slot1Name,
                                        currentTier: _slot1Tier,
                                        onNameChanged: (n) =>
                                            setState(() => _slot1Name = n),
                                        onTierChanged: (t) =>
                                            setState(() => _slot1Tier = t),
                                        innerWays: _innerWaysList,
                                      ),
                                      const SizedBox(height: 8),
                                      EditNameplateInnerWayRow(
                                        key: ValueKey<String>(
                                            'slot2_$_metaVersion'),
                                        label: 'Slot 2 (secondary art)',
                                        currentName: _slot2Name,
                                        currentTier: _slot2Tier,
                                        onNameChanged: (n) =>
                                            setState(() => _slot2Name = n),
                                        onTierChanged: (t) =>
                                            setState(() => _slot2Tier = t),
                                        innerWays: _innerWaysList,
                                      ),
                                      const SizedBox(height: 8),
                                      EditNameplateInnerWayRow(
                                        key: ValueKey<String>(
                                            'slot3_$_metaVersion'),
                                        label: 'Slot 3 (auxiliary art)',
                                        currentName: _slot3Name,
                                        currentTier: _slot3Tier,
                                        onNameChanged: (n) =>
                                            setState(() => _slot3Name = n),
                                        onTierChanged: (t) =>
                                            setState(() => _slot3Tier = t),
                                        innerWays: _innerWaysList,
                                      ),
                                      const SizedBox(height: 8),
                                      EditNameplateInnerWayRow(
                                        key: ValueKey<String>(
                                            'slot4_$_metaVersion'),
                                        label: 'Slot 4 (cultivation art)',
                                        currentName: _slot4Name,
                                        currentTier: _slot4Tier,
                                        onNameChanged: (n) =>
                                            setState(() => _slot4Name = n),
                                        onTierChanged: (t) =>
                                            setState(() => _slot4Tier = t),
                                        innerWays: _innerWaysList,
                                      ),
                                    ],
                                  ),
                                ),
                                const SizedBox(height: 16),
                                if (isNarrow) ...[
                                  EditNameplateTagPicker(
                                    title: 'Daoist partners',
                                    icon: Icons.favorite_border,
                                    color: AppColors.crimson,
                                    tags: _partners,
                                    searchCtrl: _partnerSearchCtrl,
                                    onAdd: (id) =>
                                        setState(() => _partners.add(id)),
                                    onRemove: (id) =>
                                        setState(() => _partners.remove(id)),
                                    registeredUsers: _registeredUsers,
                                    displayNameFor: _getUserDisplayName,
                                  ),
                                  const SizedBox(height: 12),
                                  EditNameplateTagPicker(
                                    title: 'Disciples',
                                    icon: Icons.school_outlined,
                                    color: AppColors.azure,
                                    tags: _disciples,
                                    searchCtrl: _discipleSearchCtrl,
                                    onAdd: (id) =>
                                        setState(() => _disciples.add(id)),
                                    onRemove: (id) =>
                                        setState(() => _disciples.remove(id)),
                                    registeredUsers: _registeredUsers,
                                    displayNameFor: _getUserDisplayName,
                                  ),
                                ] else ...[
                                  Row(
                                    crossAxisAlignment:
                                        CrossAxisAlignment.start,
                                    children: [
                                      Expanded(
                                        child: EditNameplateTagPicker(
                                          title: 'Daoist partners',
                                          icon: Icons.favorite_border,
                                          color: AppColors.crimson,
                                          tags: _partners,
                                          searchCtrl: _partnerSearchCtrl,
                                          onAdd: (id) =>
                                              setState(() => _partners.add(id)),
                                          onRemove: (id) => setState(
                                              () => _partners.remove(id)),
                                          registeredUsers: _registeredUsers,
                                          displayNameFor: _getUserDisplayName,
                                        ),
                                      ),
                                      const SizedBox(width: 12),
                                      Expanded(
                                        child: EditNameplateTagPicker(
                                          title: 'Disciples',
                                          icon: Icons.school_outlined,
                                          color: AppColors.azure,
                                          tags: _disciples,
                                          searchCtrl: _discipleSearchCtrl,
                                          onAdd: (id) => setState(
                                              () => _disciples.add(id)),
                                          onRemove: (id) => setState(
                                              () => _disciples.remove(id)),
                                          registeredUsers: _registeredUsers,
                                          displayNameFor: _getUserDisplayName,
                                        ),
                                      ),
                                    ],
                                  ),
                                ],
                              ],
                            ),
                          );
                        },
                      ),
              ),
              const SizedBox(height: 14),
              Divider(height: 1, color: AppColors.border),
              const SizedBox(height: 12),
              OverflowBar(
                alignment: MainAxisAlignment.end,
                spacing: 12,
                overflowSpacing: 8,
                overflowAlignment: OverflowBarAlignment.end,
                children: [
                  TextButton(
                    onPressed: _isSaving ? null : _requestClose,
                    child: const Text('Cancel'),
                  ),
                  AppButton(
                    label: _isSaving ? 'Saving...' : 'Save profile',
                    icon: Icons.check,
                    variant: AppButtonVariant.primary,
                    isLoading: _isSaving,
                    onPressed: _isSaving ? null : _handleSave,
                  ),
                ],
              ),
            ],
          ),
        ),
      ),
      ),
    );
  }
}
