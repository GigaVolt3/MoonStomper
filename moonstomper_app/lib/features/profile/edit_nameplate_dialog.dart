import 'package:flutter/material.dart';
import '../../core/api/api_client.dart';
import '../../core/api/api_endpoints.dart';
import '../../core/theme/app_colors.dart';
import '../../models/profile_model.dart';
import '../../widgets/app_button.dart';
import '../../widgets/app_text_field.dart';
import 'edit_nameplate_constants.dart';
import 'edit_nameplate_validation.dart';
import 'edit_nameplate_widgets.dart';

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

  List<String> _weaponsList = List<String>.from(defaultNameplateWeapons);
  List<String> _innerWaysList = List<String>.from(defaultNameplateInnerWays);
  List<Map<String, dynamic>> _registeredUsers = <Map<String, dynamic>>[];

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

    _selectedSect =
        nameplateSects.contains(p.sect) ? p.sect : nameplateSects.first;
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
            _weaponsList = parseNameplateMetadataList(res['weapons'] as List);
          }
          if (res['inner_ways'] is List) {
            _innerWaysList =
                parseNameplateMetadataList(res['inner_ways'] as List);
          }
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
                                        items: nameplateSects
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
                                              items: nameplateSects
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
                                      EditNameplateInnerWayRow(
                                        label: 'Slot 1 (Primary Art)',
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
                                        label: 'Slot 2 (Secondary Art)',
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
                                        label: 'Slot 3 (Auxiliary Art)',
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
                                        label: 'Slot 4 (Cultivation Art)',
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
                                    title: 'Daoist Partners',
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
                                          title: 'Daoist Partners',
                                          icon: Icons.favorite_border,
                                          color: AppColors.crimson,
                                          tags: _partners,
                                          searchCtrl: _partnerSearchCtrl,
                                          onAdd: (id) => setState(
                                              () => _partners.add(id)),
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
}
