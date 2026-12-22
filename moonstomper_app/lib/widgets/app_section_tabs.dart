import 'package:flutter/material.dart';

import '../core/theme/app_colors.dart';

class AppSectionTab {
  final String label;
  final String path;

  const AppSectionTab(this.label, this.path);
}

/// The one tab row used under the title of a section (Events, Guild).
/// Tabs share the width on phones and are 48 dp high; long labels shrink
/// before they are cut.
class AppSectionTabs extends StatelessWidget {
  final List<AppSectionTab> tabs;
  final String currentPath;
  final ValueChanged<String> onSelected;

  const AppSectionTabs({
    super.key,
    required this.tabs,
    required this.currentPath,
    required this.onSelected,
  });

  @override
  Widget build(BuildContext context) {
    final bool wide = MediaQuery.sizeOf(context).width >= 600;
    return DecoratedBox(
      decoration: BoxDecoration(
        color: AppColors.surface,
        border: Border(bottom: BorderSide(color: AppColors.border)),
      ),
      child: Padding(
        padding: EdgeInsets.symmetric(horizontal: wide ? 16 : 0),
        child: Row(
          children: <Widget>[
            for (final AppSectionTab tab in tabs)
              if (wide)
                _tab(tab, const EdgeInsets.symmetric(horizontal: 16))
              else
                Expanded(
                  child: _tab(tab, const EdgeInsets.symmetric(horizontal: 4)),
                ),
          ],
        ),
      ),
    );
  }

  Widget _tab(AppSectionTab tab, EdgeInsets padding) {
    final bool selected = tab.path == currentPath;
    return Semantics(
      button: true,
      selected: selected,
      child: InkWell(
        key: ValueKey<String>('section-tab-${tab.path}'),
        onTap: selected ? null : () => onSelected(tab.path),
        child: Container(
          height: 48,
          padding: padding,
          alignment: Alignment.center,
          decoration: BoxDecoration(
            border: Border(
              bottom: BorderSide(
                color: selected ? AppColors.gold : Colors.transparent,
                width: 2,
              ),
            ),
          ),
          child: FittedBox(
            fit: BoxFit.scaleDown,
            child: Text(
              tab.label,
              style: TextStyle(
                fontSize: 14,
                fontWeight: selected ? FontWeight.w600 : FontWeight.w500,
                color: selected ? AppColors.text : AppColors.textSecondary,
              ),
            ),
          ),
        ),
      ),
    );
  }
}
