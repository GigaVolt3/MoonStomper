import 'package:flutter/material.dart';
import '../../core/theme/app_colors.dart';
import 'edit_nameplate_constants.dart';

/// Inner Ways slot row: name and tier dropdowns, responsive at 450px.
///
/// PRJ-87 slice 1: widget tree moved verbatim from
/// _EditNameplateDialogState._buildInnerWayRow. The option lists are passed
/// in so no dialog state is referenced from here.
class EditNameplateInnerWayRow extends StatelessWidget {
  const EditNameplateInnerWayRow({
    super.key,
    required this.label,
    required this.currentName,
    required this.currentTier,
    required this.onNameChanged,
    required this.onTierChanged,
    required this.innerWays,
  });

  final String label;
  final String currentName;
  final String currentTier;
  final ValueChanged<String> onNameChanged;
  final ValueChanged<String> onTierChanged;
  final List<String> innerWays;

  @override
  Widget build(BuildContext context) {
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
                      initialValue: innerWays.contains(currentName)
                          ? currentName
                          : innerWays.first,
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
                      items: innerWays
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
                          nameplateTiers.contains(currentTier) ? currentTier : 'T0',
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
                      items: nameplateTiers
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
                initialValue: innerWays.contains(currentName)
                    ? currentName
                    : innerWays.first,
                dropdownColor: AppColors.darkSurface,
                decoration: InputDecoration(
                  isDense: true,
                  contentPadding:
                      const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
                  border:
                      OutlineInputBorder(borderRadius: BorderRadius.circular(6)),
                  filled: true,
                  fillColor: AppColors.darkCard,
                ),
                items: innerWays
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
                initialValue:
                    nameplateTiers.contains(currentTier) ? currentTier : 'T0',
                dropdownColor: AppColors.darkSurface,
                decoration: InputDecoration(
                  isDense: true,
                  contentPadding:
                      const EdgeInsets.symmetric(horizontal: 8, vertical: 8),
                  border:
                      OutlineInputBorder(borderRadius: BorderRadius.circular(6)),
                  filled: true,
                  fillColor: AppColors.darkCard,
                ),
                items: nameplateTiers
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
}

/// Tag picker with chips and an autocomplete user search.
///
/// PRJ-87 slice 1: widget tree moved verbatim from
/// _EditNameplateDialogState._buildTagPicker. Registered users and the
/// display-name resolver are passed in so no dialog state is referenced
/// from here.
class EditNameplateTagPicker extends StatelessWidget {
  const EditNameplateTagPicker({
    super.key,
    required this.title,
    required this.icon,
    required this.color,
    required this.tags,
    required this.searchCtrl,
    required this.onAdd,
    required this.onRemove,
    required this.registeredUsers,
    required this.displayNameFor,
  });

  final String title;
  final IconData icon;
  final Color color;
  final List<String> tags;
  final TextEditingController searchCtrl;
  final ValueChanged<String> onAdd;
  final ValueChanged<String> onRemove;
  final List<Map<String, dynamic>> registeredUsers;
  final String Function(String userId) displayNameFor;

  @override
  Widget build(BuildContext context) {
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
                  label: Text(displayNameFor(id),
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
              return registeredUsers.where((u) {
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
                displayNameFor(option['id']?.toString() ?? ''),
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
