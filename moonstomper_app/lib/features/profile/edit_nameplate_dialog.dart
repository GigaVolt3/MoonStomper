import 'package:flutter/material.dart';
import '../../core/api/api_client.dart';
import '../../core/api/api_endpoints.dart';
import '../../core/theme/app_colors.dart';
import '../../models/profile_model.dart';
import '../../widgets/app_button.dart';
import '../../widgets/app_text_field.dart';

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

  List<String> _weaponsList = <String>[
    'None',
    'Sword',
    'Spear',
    'Dual Blades',
    'Umbrella',
    'Fan',
    'Mo Blade'
  ];
  List<String> _innerWaysList = <String>[
    'None',
    'Nine Mortal Ways',
    'Silver Needle Flow',
    'Iron Mountain Guard',
    'Dragon Breath Art',
    'Moon Reflection'
  ];
  List<Map<String, dynamic>> _registeredUsers = <Map<String, dynamic>>[];

  static const List<String> _tiers = <String>[
    'T0',
    'T1',
    'T2',
    'T3',
    'T4',
    'T5',
    'T6'
  ];
  static const List<String> _sects = <String>[
    'Sectless Wanderer',
    'Wudang',
    'Shaolin',
    'Tang Clan',
    'Beggars',
    'Emei',
    'Nine Mortal Sect'
  ];

  bool _isLoadingMeta = true;
  bool _isSaving = false;
  String? _dialogError;

  @override
  void initState() {
    super.initState();
    final ProfileModel p = widget.profile;

    _ignCtrl = TextEditingController(text: p.gameUsername);
    _uidCtrl = TextEditingController(text: p.gameUid);
    _bioCtrl = TextEditingController(text: p.bio);

    _selectedSect = _sects.contains(p.sect) ? p.sect : _sects.first;
    _selectedPrimary = p.primaryWeapon.isNotEmpty ? p.primaryWeapon : 'Sword';
    _selectedSecondary =
        p.secondaryWeapon.isNotEmpty ? p.secondaryWeapon : 'Spear';

    _slot1Name = p.innerWaysMap['slot_1']?.name ?? 'None';
    _slot1Tier = p.innerWaysMap['slot_1']?.tier ?? 'T0';
    _slot2Name = p.innerWaysMap['slot_2']?.name ?? 'None';
    _slot2Tier = p.innerWaysMap['slot_2']?.tier ?? 'T0';
    _slot3Name = p.innerWaysMap['slot_3']?.name ?? 'None';
    _slot3Tier = p.innerWaysMap['slot_3']?.tier ?? 'T0';
    _slot4Name = p.innerWaysMap['slot_4']?.name ?? 'None';
    _slot4Tier = p.innerWaysMap['slot_4']?.tier ?? 'T0';

    _partners = List<String>.from(p.partners);
    _disciples = List<String>.from(p.disciples);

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
            final List<String> w =
                (res['weapons'] as List).map((e) => e.toString()).toList();
            if (!w.contains('None')) w.insert(0, 'None');
            _weaponsList = w;
          }
          if (res['inner_ways'] is List) {
            final List<String> iw =
                (res['inner_ways'] as List).map((e) => e.toString()).toList();
            if (!iw.contains('None')) iw.insert(0, 'None');
            _innerWaysList = iw;
          }
          if (res['users'] is List) {
            _registeredUsers = (res['users'] as List)
                .whereType<Map>()
                .map((u) => Map<String, dynamic>.from(u))
                .toList();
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

  String _getUserDisplayName(String userId) {
    for (final Map<String, dynamic> u in _registeredUsers) {
      if (u['id'] == userId) {
        final String ign = u['game_username']?.toString() ?? '';
        final String name = u['username']?.toString() ?? '';
        return ign.isNotEmpty ? '$ign (@$name)' : '@$name';
      }
    }
    return userId;
  }

  Future<void> _handleSave() async {
    final String ign = _ignCtrl.text.trim();
    final String uid = _uidCtrl.text.trim();
    final String bio = _bioCtrl.text.trim();

    if (ign.isEmpty) {
      setState(() => _dialogError = 'In-Game Name (IGN) cannot be empty');
      return;
    }
    if (ign.length > 30) {
      setState(() => _dialogError = 'IGN cannot exceed 30 characters');
      return;
    }
    if (uid.isNotEmpty && !RegExp(r'^\d{10}$').hasMatch(uid)) {
      setState(() => _dialogError = 'In-Game UID must be exactly 10 digits');
      return;
    }

    setState(() {
      _isSaving = true;
      _dialogError = null;
    });

    try {
      final dynamic res = await ApiClient.instance.post(
        ApiEndpoints.userProfileUpdate,
        body: <String, dynamic>{
          'game_username': ign,
          'game_uid': uid,
          'bio': bio,
          'sect': _selectedSect,
          'loadout': <String, dynamic>{
            'primary': _selectedPrimary,
            'secondary': _selectedSecondary,
          },
          'inner_ways': <String, dynamic>{
            'slot_1': <String, dynamic>{'name': _slot1Name, 'tier': _slot1Tier},
            'slot_2': <String, dynamic>{'name': _slot2Name, 'tier': _slot2Tier},
            'slot_3': <String, dynamic>{'name': _slot3Name, 'tier': _slot3Tier},
            'slot_4': <String, dynamic>{'name': _slot4Name, 'tier': _slot4Tier},
          },
          'partners': _partners,
          'disciples': _disciples,
        },
      );

      if (mounted) {
        if (res is Map && res['error'] != null) {
          setState(() {
            _dialogError = res['error'].toString();
            _isSaving = false;
          });
        } else {
          ScaffoldMessenger.of(context).showSnackBar(
            const SnackBar(
                content: Text('Wanderer nameplate saved successfully!'),
                backgroundColor: AppColors.jade),
          );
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

  @override
  Widget build(BuildContext context) {

    final double screenHeight = MediaQuery.sizeOf(context).height -
        MediaQuery.viewInsetsOf(context).bottom;
    return Dialog(
      backgroundColor: AppColors.darkBackground,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(16),
        side: const BorderSide(color: AppColors.darkBorder),
      ),
      child: ConstrainedBox(
        constraints:
            BoxConstraints(maxWidth: 780, maxHeight: screenHeight * 0.9),
        child: Padding(
          padding: const EdgeInsets.all(24.0),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [

              Row(
                children: [
                  const Icon(Icons.edit_note, color: AppColors.gold, size: 24),
                  const SizedBox(width: 10),
                  const Expanded(
                    child: Text(
                      'Edit Wanderer Nameplate',
                      style:
                          TextStyle(fontSize: 18, fontWeight: FontWeight.bold),
                    ),
                  ),
                  IconButton(
                    icon: const Icon(Icons.close, size: 20),
                    onPressed: () => Navigator.pop(context),
                  ),
                ],
              ),
              const SizedBox(height: 12),

              if (_dialogError != null) ...[
                Container(
                  padding: const EdgeInsets.all(10),
                  margin: const EdgeInsets.only(bottom: 12),
                  decoration: BoxDecoration(
                    color: AppColors.crimson.withValues(alpha: 0.15),
                    borderRadius: BorderRadius.circular(8),
                    border: Border.all(color: AppColors.crimson),
                  ),
                  child: Row(
                    children: [
                      const Icon(Icons.error_outline,
                          color: AppColors.crimson, size: 18),
                      const SizedBox(width: 8),
                      Expanded(
                        child: Text(_dialogError!,
                            style: const TextStyle(
                                color: AppColors.crimson, fontSize: 13)),
                      ),
                    ],
                  ),
                ),
              ],


              Expanded(
                child: _isLoadingMeta
                    ? const Center(
                        child: CircularProgressIndicator(color: AppColors.gold))
                    : LayoutBuilder(
                        builder: (context, constraints) {
                          final bool isNarrow = constraints.maxWidth < 580;
                          return SingleChildScrollView(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.stretch,
                              children: [

                                if (isNarrow) ...[
                                  AppTextField(
                                    label: 'In-Game Name (IGN) *',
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
                                      const Text('Sect Alignment',
                                          style: TextStyle(
                                              fontSize: 12,
                                              fontWeight: FontWeight.bold,
                                              color:
                                                  AppColors.textSecondaryDark)),
                                      const SizedBox(height: 6),
                                      DropdownButtonFormField<String>(
                                        initialValue: _selectedSect,
                                        dropdownColor: AppColors.darkSurface,
                                        decoration: InputDecoration(
                                          contentPadding:
                                              const EdgeInsets.symmetric(
                                                  horizontal: 10, vertical: 8),
                                          border: OutlineInputBorder(
                                              borderRadius:
                                                  BorderRadius.circular(8)),
                                          filled: true,
                                          fillColor: AppColors.darkSurface,
                                        ),
                                        items: _sects
                                            .map((s) => DropdownMenuItem(
                                                value: s,
                                                child: Text(s,
                                                    style: const TextStyle(
                                                        fontSize: 12.5))))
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
                                          label: 'In-Game Name (IGN) *',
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
                                            const Text('Sect Alignment',
                                                style: TextStyle(
                                                    fontSize: 12,
                                                    fontWeight: FontWeight.bold,
                                                    color: AppColors
                                                        .textSecondaryDark)),
                                            const SizedBox(height: 6),
                                            DropdownButtonFormField<String>(
                                              initialValue: _selectedSect,
                                              dropdownColor:
                                                  AppColors.darkSurface,
                                              decoration: InputDecoration(
                                                contentPadding:
                                                    const EdgeInsets.symmetric(
                                                        horizontal: 10,
                                                        vertical: 8),
                                                border: OutlineInputBorder(
                                                    borderRadius:
                                                        BorderRadius.circular(
                                                            8)),
                                                filled: true,
                                                fillColor:
                                                    AppColors.darkSurface,
                                              ),
                                              items: _sects
                                                  .map((s) => DropdownMenuItem(
                                                      value: s,
                                                      child: Text(s,
                                                          style:
                                                              const TextStyle(
                                                                  fontSize:
                                                                      12.5))))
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
                                  label: 'Biography / Cultivator Creed',
                                  controller: _bioCtrl,
                                  maxLines: 2,
                                  hint:
                                      'Write your martial creed, motto, or playstyle...',
                                ),
                                const SizedBox(height: 14),


                                const Text('Martial Loadout Weapons',
                                    style: TextStyle(
                                        fontSize: 13,
                                        fontWeight: FontWeight.bold,
                                        color: AppColors.cyan)),
                                const SizedBox(height: 6),
                                if (isNarrow) ...[
                                  Column(
                                    crossAxisAlignment:
                                        CrossAxisAlignment.start,
                                    children: [
                                      const Text('Primary Weapon',
                                          style: TextStyle(
                                              fontSize: 11,
                                              color:
                                                  AppColors.textSecondaryDark)),
                                      const SizedBox(height: 4),
                                      DropdownButtonFormField<String>(
                                        initialValue: _weaponsList
                                                .contains(_selectedPrimary)
                                            ? _selectedPrimary
                                            : _weaponsList.first,
                                        dropdownColor: AppColors.darkSurface,
                                        decoration: InputDecoration(
                                          contentPadding:
                                              const EdgeInsets.symmetric(
                                                  horizontal: 10, vertical: 8),
                                          border: OutlineInputBorder(
                                              borderRadius:
                                                  BorderRadius.circular(8)),
                                          filled: true,
                                          fillColor: AppColors.darkSurface,
                                        ),
                                        items: _weaponsList
                                            .map((w) => DropdownMenuItem(
                                                value: w,
                                                child: Text(w,
                                                    style: const TextStyle(
                                                        fontSize: 12.5))))
                                            .toList(),
                                        onChanged: (val) {
                                          if (val != null)
                                            setState(
                                                () => _selectedPrimary = val);
                                        },
                                      ),
                                      const SizedBox(height: 10),
                                      const Text('Secondary Weapon',
                                          style: TextStyle(
                                              fontSize: 11,
                                              color:
                                                  AppColors.textSecondaryDark)),
                                      const SizedBox(height: 4),
                                      DropdownButtonFormField<String>(
                                        initialValue: _weaponsList
                                                .contains(_selectedSecondary)
                                            ? _selectedSecondary
                                            : _weaponsList.first,
                                        dropdownColor: AppColors.darkSurface,
                                        decoration: InputDecoration(
                                          contentPadding:
                                              const EdgeInsets.symmetric(
                                                  horizontal: 10, vertical: 8),
                                          border: OutlineInputBorder(
                                              borderRadius:
                                                  BorderRadius.circular(8)),
                                          filled: true,
                                          fillColor: AppColors.darkSurface,
                                        ),
                                        items: _weaponsList
                                            .map((w) => DropdownMenuItem(
                                                value: w,
                                                child: Text(w,
                                                    style: const TextStyle(
                                                        fontSize: 12.5))))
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
                                            const Text('Primary Weapon',
                                                style: TextStyle(
                                                    fontSize: 11,
                                                    color: AppColors
                                                        .textSecondaryDark)),
                                            const SizedBox(height: 4),
                                            DropdownButtonFormField<String>(
                                              initialValue:
                                                  _weaponsList.contains(
                                                          _selectedPrimary)
                                                      ? _selectedPrimary
                                                      : _weaponsList.first,
                                              dropdownColor:
                                                  AppColors.darkSurface,
                                              decoration: InputDecoration(
                                                contentPadding:
                                                    const EdgeInsets.symmetric(
                                                        horizontal: 10,
                                                        vertical: 8),
                                                border: OutlineInputBorder(
                                                    borderRadius:
                                                        BorderRadius.circular(
                                                            8)),
                                                filled: true,
                                                fillColor:
                                                    AppColors.darkSurface,
                                              ),
                                              items: _weaponsList
                                                  .map((w) => DropdownMenuItem(
                                                      value: w,
                                                      child: Text(w,
                                                          style:
                                                              const TextStyle(
                                                                  fontSize:
                                                                      12.5))))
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
                                            const Text('Secondary Weapon',
                                                style: TextStyle(
                                                    fontSize: 11,
                                                    color: AppColors
                                                        .textSecondaryDark)),
                                            const SizedBox(height: 4),
                                            DropdownButtonFormField<String>(
                                              initialValue:
                                                  _weaponsList.contains(
                                                          _selectedSecondary)
                                                      ? _selectedSecondary
                                                      : _weaponsList.first,
                                              dropdownColor:
                                                  AppColors.darkSurface,
                                              decoration: InputDecoration(
                                                contentPadding:
                                                    const EdgeInsets.symmetric(
                                                        horizontal: 10,
                                                        vertical: 8),
                                                border: OutlineInputBorder(
                                                    borderRadius:
                                                        BorderRadius.circular(
                                                            8)),
                                                filled: true,
                                                fillColor:
                                                    AppColors.darkSurface,
                                              ),
                                              items: _weaponsList
                                                  .map((w) => DropdownMenuItem(
                                                      value: w,
                                                      child: Text(w,
                                                          style:
                                                              const TextStyle(
                                                                  fontSize:
                                                                      12.5))))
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


                                const Text('Active Inner Ways (Internal Arts)',
                                    style: TextStyle(
                                        fontSize: 13,
                                        fontWeight: FontWeight.bold,
                                        color: AppColors.violet)),
                                const SizedBox(height: 6),
                                Container(
                                  padding: const EdgeInsets.all(12),
                                  decoration: BoxDecoration(
                                    color: AppColors.darkSurface,
                                    borderRadius: BorderRadius.circular(8),
                                    border:
                                        Border.all(color: AppColors.darkBorder),
                                  ),
                                  child: Column(
                                    children: [
                                      _buildInnerWayRow(
                                          'Slot 1 (Primary Art)',
                                          _slot1Name,
                                          _slot1Tier,
                                          (n) => setState(() => _slot1Name = n),
                                          (t) =>
                                              setState(() => _slot1Tier = t)),
                                      const SizedBox(height: 8),
                                      _buildInnerWayRow(
                                          'Slot 2 (Secondary Art)',
                                          _slot2Name,
                                          _slot2Tier,
                                          (n) => setState(() => _slot2Name = n),
                                          (t) =>
                                              setState(() => _slot2Tier = t)),
                                      const SizedBox(height: 8),
                                      _buildInnerWayRow(
                                          'Slot 3 (Auxiliary Art)',
                                          _slot3Name,
                                          _slot3Tier,
                                          (n) => setState(() => _slot3Name = n),
                                          (t) =>
                                              setState(() => _slot3Tier = t)),
                                      const SizedBox(height: 8),
                                      _buildInnerWayRow(
                                          'Slot 4 (Cultivation Art)',
                                          _slot4Name,
                                          _slot4Tier,
                                          (n) => setState(() => _slot4Name = n),
                                          (t) =>
                                              setState(() => _slot4Tier = t)),
                                    ],
                                  ),
                                ),
                                const SizedBox(height: 16),


                                if (isNarrow) ...[
                                  _buildTagPicker(
                                    title: 'Daoist Partners',
                                    icon: Icons.favorite_border,
                                    color: AppColors.crimson,
                                    tags: _partners,
                                    searchCtrl: _partnerSearchCtrl,
                                    onAdd: (id) =>
                                        setState(() => _partners.add(id)),
                                    onRemove: (id) =>
                                        setState(() => _partners.remove(id)),
                                  ),
                                  const SizedBox(height: 12),
                                  _buildTagPicker(
                                    title: 'Disciples',
                                    icon: Icons.school_outlined,
                                    color: AppColors.azure,
                                    tags: _disciples,
                                    searchCtrl: _discipleSearchCtrl,
                                    onAdd: (id) =>
                                        setState(() => _disciples.add(id)),
                                    onRemove: (id) =>
                                        setState(() => _disciples.remove(id)),
                                  ),
                                ] else ...[
                                  Row(
                                    crossAxisAlignment:
                                        CrossAxisAlignment.start,
                                    children: [

                                      Expanded(
                                        child: _buildTagPicker(
                                          title: 'Daoist Partners',
                                          icon: Icons.favorite_border,
                                          color: AppColors.crimson,
                                          tags: _partners,
                                          searchCtrl: _partnerSearchCtrl,
                                          onAdd: (id) =>
                                              setState(() => _partners.add(id)),
                                          onRemove: (id) => setState(
                                              () => _partners.remove(id)),
                                        ),
                                      ),
                                      const SizedBox(width: 12),

                                      Expanded(
                                        child: _buildTagPicker(
                                          title: 'Disciples',
                                          icon: Icons.school_outlined,
                                          color: AppColors.azure,
                                          tags: _disciples,
                                          searchCtrl: _discipleSearchCtrl,
                                          onAdd: (id) => setState(
                                              () => _disciples.add(id)),
                                          onRemove: (id) => setState(
                                              () => _disciples.remove(id)),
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
              const Divider(height: 1, color: AppColors.darkBorder),
              const SizedBox(height: 12),


              Row(
                mainAxisAlignment: MainAxisAlignment.end,
                children: [
                  TextButton(
                    onPressed: _isSaving ? null : () => Navigator.pop(context),
                    child: const Text('Cancel'),
                  ),
                  const SizedBox(width: 12),
                  AppButton(
                    label: _isSaving ? 'Saving Nameplate...' : 'Save Nameplate',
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
    );
  }

  Widget _buildInnerWayRow(
    String label,
    String currentName,
    String currentTier,
    ValueChanged<String> onNameChanged,
    ValueChanged<String> onTierChanged,
  ) {
    return LayoutBuilder(
      builder: (context, constraints) {
        final bool isNarrowRow = constraints.maxWidth < 450;
        if (isNarrowRow) {
          return Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(label,
                  style: const TextStyle(
                      fontSize: 11.5,
                      fontWeight: FontWeight.bold,
                      color: AppColors.textSecondaryDark)),
              const SizedBox(height: 4),
              Row(
                children: [
                  Expanded(
                    flex: 3,
                    child: DropdownButtonFormField<String>(
                      initialValue: _innerWaysList.contains(currentName)
                          ? currentName
                          : _innerWaysList.first,
                      dropdownColor: AppColors.darkSurface,
                      decoration: InputDecoration(
                        isDense: true,
                        contentPadding: const EdgeInsets.symmetric(
                            horizontal: 10, vertical: 8),
                        border: OutlineInputBorder(
                            borderRadius: BorderRadius.circular(6)),
                        filled: true,
                        fillColor: AppColors.darkCard,
                      ),
                      items: _innerWaysList
                          .map((iw) => DropdownMenuItem(
                              value: iw,
                              child: Text(iw,
                                  style: const TextStyle(fontSize: 12))))
                          .toList(),
                      onChanged: (val) {
                        if (val != null) onNameChanged(val);
                      },
                    ),
                  ),
                  const SizedBox(width: 8),
                  SizedBox(
                    width: 75,
                    child: DropdownButtonFormField<String>(
                      initialValue:
                          _tiers.contains(currentTier) ? currentTier : 'T0',
                      dropdownColor: AppColors.darkSurface,
                      decoration: InputDecoration(
                        isDense: true,
                        contentPadding: const EdgeInsets.symmetric(
                            horizontal: 8, vertical: 8),
                        border: OutlineInputBorder(
                            borderRadius: BorderRadius.circular(6)),
                        filled: true,
                        fillColor: AppColors.darkCard,
                      ),
                      items: _tiers
                          .map((t) => DropdownMenuItem(
                              value: t,
                              child: Text(t,
                                  style: const TextStyle(
                                      fontSize: 12,
                                      fontWeight: FontWeight.bold))))
                          .toList(),
                      onChanged: (val) {
                        if (val != null) onTierChanged(val);
                      },
                    ),
                  ),
                ],
              ),
            ],
          );
        }
        return Row(
          children: [
            SizedBox(
              width: 160,
              child: Text(label,
                  style: const TextStyle(
                      fontSize: 11.5,
                      fontWeight: FontWeight.bold,
                      color: AppColors.textSecondaryDark)),
            ),
            Expanded(
              flex: 3,
              child: DropdownButtonFormField<String>(
                initialValue: _innerWaysList.contains(currentName)
                    ? currentName
                    : _innerWaysList.first,
                dropdownColor: AppColors.darkSurface,
                decoration: InputDecoration(
                  isDense: true,
                  contentPadding:
                      const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
                  border: OutlineInputBorder(
                      borderRadius: BorderRadius.circular(6)),
                  filled: true,
                  fillColor: AppColors.darkCard,
                ),
                items: _innerWaysList
                    .map((iw) => DropdownMenuItem(
                        value: iw,
                        child: Text(iw, style: const TextStyle(fontSize: 12))))
                    .toList(),
                onChanged: (val) {
                  if (val != null) onNameChanged(val);
                },
              ),
            ),
            const SizedBox(width: 8),
            SizedBox(
              width: 80,
              child: DropdownButtonFormField<String>(
                initialValue: _tiers.contains(currentTier) ? currentTier : 'T0',
                dropdownColor: AppColors.darkSurface,
                decoration: InputDecoration(
                  isDense: true,
                  contentPadding:
                      const EdgeInsets.symmetric(horizontal: 8, vertical: 8),
                  border: OutlineInputBorder(
                      borderRadius: BorderRadius.circular(6)),
                  filled: true,
                  fillColor: AppColors.darkCard,
                ),
                items: _tiers
                    .map((t) => DropdownMenuItem(
                        value: t,
                        child: Text(t,
                            style: const TextStyle(
                                fontSize: 12, fontWeight: FontWeight.bold))))
                    .toList(),
                onChanged: (val) {
                  if (val != null) onTierChanged(val);
                },
              ),
            ),
          ],
        );
      },
    );
  }

  Widget _buildTagPicker({
    required String title,
    required IconData icon,
    required Color color,
    required List<String> tags,
    required TextEditingController searchCtrl,
    required ValueChanged<String> onAdd,
    required ValueChanged<String> onRemove,
  }) {
    return Container(
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: AppColors.darkSurface,
        borderRadius: BorderRadius.circular(8),
        border: Border.all(color: AppColors.darkBorder),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Icon(icon, size: 14, color: color),
              const SizedBox(width: 6),
              Text(title,
                  style: TextStyle(
                      fontSize: 12, fontWeight: FontWeight.bold, color: color)),
            ],
          ),
          const SizedBox(height: 8),
          if (tags.isNotEmpty) ...[
            Wrap(
              spacing: 6,
              runSpacing: 6,
              children: tags.map((id) {
                return Chip(
                  backgroundColor: color.withValues(alpha: 0.15),
                  side: BorderSide(color: color.withValues(alpha: 0.4)),
                  label: Text(_getUserDisplayName(id),
                      style: TextStyle(fontSize: 11, color: color)),
                  deleteIcon: const Icon(Icons.close, size: 12),
                  deleteIconColor: color,
                  onDeleted: () => onRemove(id),
                );
              }).toList(),
            ),
            const SizedBox(height: 8),
          ],

          Autocomplete<Map<String, dynamic>>(
            optionsBuilder: (TextEditingValue textEditingValue) {
              final String q = textEditingValue.text.trim().toLowerCase();
              if (q.isEmpty)
                return const Iterable<Map<String, dynamic>>.empty();
              return _registeredUsers.where((u) {
                final String id = u['id']?.toString() ?? '';
                if (tags.contains(id)) return false;
                final String ign =
                    (u['game_username'] ?? '').toString().toLowerCase();
                final String username =
                    (u['username'] ?? '').toString().toLowerCase();
                return ign.contains(q) || username.contains(q);
              });
            },
            displayStringForOption: (option) =>
                _getUserDisplayName(option['id']?.toString() ?? ''),
            onSelected: (option) {
              final String? id = option['id']?.toString();
              if (id != null && id.isNotEmpty && !tags.contains(id)) {
                onAdd(id);
              }
              searchCtrl.clear();
            },
            fieldViewBuilder:
                (context, controller, focusNode, onFieldSubmitted) {
              return TextField(
                controller: controller,
                focusNode: focusNode,
                decoration: InputDecoration(
                  hintText: 'Search player to add...',
                  isDense: true,
                  contentPadding:
                      const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
                  border: OutlineInputBorder(
                      borderRadius: BorderRadius.circular(6)),
                  filled: true,
                  fillColor: AppColors.darkCard,
                  prefixIcon: const Icon(Icons.search, size: 16),
                ),
              );
            },
          ),
        ],
      ),
    );
  }
}
