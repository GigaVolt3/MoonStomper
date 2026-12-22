import 'package:flutter/material.dart';

import 'app_colors.dart';

/// Keeps [AppColors] in step with the active theme.
///
/// The tokens are plain getters, so widgets that read them do not depend on
/// [Theme] and would keep old colours after a switch. When the brightness
/// changes this marks everything below it for rebuild; state (scroll
/// positions, half-typed text, open chats) is kept.
class ThemeTokens extends StatefulWidget {
  final Widget child;

  const ThemeTokens({super.key, required this.child});

  @override
  State<ThemeTokens> createState() => _ThemeTokensState();
}

class _ThemeTokensState extends State<ThemeTokens> {
  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final Brightness next = Theme.of(context).brightness;
    if (AppColors.brightness == next) return;
    AppColors.brightness = next;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted) return;
      void rebuild(Element element) {
        element.markNeedsBuild();
        element.visitChildren(rebuild);
      }

      (context as Element).visitChildren(rebuild);
    });
  }

  @override
  Widget build(BuildContext context) => widget.child;
}
