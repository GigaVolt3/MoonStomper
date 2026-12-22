import 'package:flutter/material.dart';
import 'app_colors.dart';
import 'app_typography.dart';

class AppTheme {
  AppTheme._();

  /// Smallest comfortable control: 48 for a finger.
  static const double minTap = 48;

  static ThemeData get darkTheme => _build(
        brightness: Brightness.dark,
        canvas: AppColors.darkCanvas,
        surface: AppColors.darkSurface,
        card: AppColors.darkCard,
        cardHover: AppColors.darkCardHover,
        border: AppColors.darkBorder,
        borderStrong: AppColors.darkBorderLight,
        text: AppColors.textPrimaryDark,
        textSecondary: AppColors.textSecondaryDark,
        textMuted: AppColors.textMutedDark,
        accent: AppColors.goldOnDark,
        onAccent: AppColors.darkCanvas,
        danger: AppColors.dangerOnDark,
      );

  static ThemeData get lightTheme => _build(
        brightness: Brightness.light,
        canvas: AppColors.lightCanvas,
        surface: AppColors.lightSurface,
        card: AppColors.lightCard,
        cardHover: AppColors.lightCardHover,
        border: AppColors.lightBorder,
        borderStrong: AppColors.lightBorderLight,
        text: AppColors.textPrimaryLight,
        textSecondary: AppColors.textSecondaryLight,
        textMuted: AppColors.textMutedLight,
        accent: AppColors.goldOnLight,
        onAccent: AppColors.onAccentLight,
        danger: AppColors.dangerOnLight,
      );

  static ThemeData _build({
    required Brightness brightness,
    required Color canvas,
    required Color surface,
    required Color card,
    required Color cardHover,
    required Color border,
    required Color borderStrong,
    required Color text,
    required Color textSecondary,
    required Color textMuted,
    required Color accent,
    required Color onAccent,
    required Color danger,
  }) {
    final bool dark = brightness == Brightness.dark;
    final Color tint = accent.withValues(alpha: dark ? 0.18 : 0.12);
    final RoundedRectangleBorder control =
        RoundedRectangleBorder(borderRadius: BorderRadius.circular(8));
    final RoundedRectangleBorder panel =
        RoundedRectangleBorder(borderRadius: BorderRadius.circular(12));
    const Size tap = Size(minTap, minTap);
    const EdgeInsets buttonPadding =
        EdgeInsets.symmetric(horizontal: 16, vertical: 12);
    const TextStyle buttonText = TextStyle(
        fontFamily: AppTypography.fontSans,
        fontWeight: FontWeight.w600,
        fontSize: 14);
    OutlineInputBorder field(Color color, [double width = 1]) =>
        OutlineInputBorder(
          borderRadius: BorderRadius.circular(8),
          borderSide: BorderSide(color: color, width: width),
        );
    WidgetStateProperty<Color?> selected(Color on, [Color? off]) =>
        WidgetStateProperty.resolveWith((Set<WidgetState> s) =>
            s.contains(WidgetState.disabled)
                ? null
                : s.contains(WidgetState.selected)
                    ? on
                    : off);

    return ThemeData(
      brightness: brightness,
      fontFamily: AppTypography.fontSans,
      scaffoldBackgroundColor: canvas,
      primaryColor: accent,
      colorScheme: (dark
              ? const ColorScheme.dark()
              : const ColorScheme.light())
          .copyWith(
        primary: accent,
        onPrimary: onAccent,
        secondary: accent,
        onSecondary: onAccent,
        secondaryContainer: tint,
        onSecondaryContainer: text,
        surface: surface,
        onSurface: text,
        onSurfaceVariant: textSecondary,
        surfaceContainerLowest: canvas,
        surfaceContainerLow: surface,
        surfaceContainer: surface,
        surfaceContainerHigh: card,
        surfaceContainerHighest: cardHover,
        surfaceTint: Colors.transparent,
        outline: borderStrong,
        outlineVariant: border,
        error: danger,
        onError: dark ? AppColors.darkCanvas : AppColors.onAccentLight,
      ),
      appBarTheme: AppBarTheme(
        backgroundColor: surface,
        foregroundColor: text,
        surfaceTintColor: Colors.transparent,
        elevation: 0,
        scrolledUnderElevation: 0,
        centerTitle: false,
        titleTextStyle: TextStyle(
            fontFamily: AppTypography.fontDisplay,
            fontSize: 20,
            fontWeight: FontWeight.w600,
            color: text),
        iconTheme: IconThemeData(color: text),
      ),
      cardTheme: CardThemeData(
        color: card,
        surfaceTintColor: Colors.transparent,
        elevation: 0,
        shape: panel.copyWith(side: BorderSide(color: border)),
        margin: EdgeInsets.zero,
      ),
      dividerTheme: DividerThemeData(color: border, thickness: 1, space: 1),
      inputDecorationTheme: InputDecorationTheme(
        filled: true,
        fillColor: dark ? card : surface,
        hintStyle: TextStyle(fontSize: 14, color: textMuted),
        labelStyle: TextStyle(fontSize: 14, color: textSecondary),
        helperStyle: TextStyle(fontSize: 12, color: textSecondary),
        helperMaxLines: 3,
        errorMaxLines: 3,
        contentPadding:
            const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
        border: field(borderStrong),
        enabledBorder: field(borderStrong),
        focusedBorder: field(accent, 2),
        errorBorder: field(danger),
        focusedErrorBorder: field(danger, 2),
      ),
      elevatedButtonTheme: ElevatedButtonThemeData(
        style: ElevatedButton.styleFrom(
          backgroundColor: accent,
          foregroundColor: onAccent,
          elevation: 0,
          minimumSize: tap,
          padding: buttonPadding,
          textStyle: buttonText,
          shape: control,
        ),
      ),
      filledButtonTheme: FilledButtonThemeData(
        style: FilledButton.styleFrom(
          minimumSize: tap,
          padding: buttonPadding,
          textStyle: buttonText,
          shape: control,
        ),
      ),
      outlinedButtonTheme: OutlinedButtonThemeData(
        style: OutlinedButton.styleFrom(
          foregroundColor: text,
          side: BorderSide(color: borderStrong),
          minimumSize: tap,
          padding: buttonPadding,
          textStyle: buttonText,
          shape: control,
        ),
      ),
      textButtonTheme: TextButtonThemeData(
        style: TextButton.styleFrom(
          foregroundColor: accent,
          minimumSize: tap,
          textStyle: buttonText,
          shape: control,
        ),
      ),
      iconButtonTheme: IconButtonThemeData(
        style: IconButton.styleFrom(minimumSize: tap),
      ),
      chipTheme: ChipThemeData(
        backgroundColor: surface,
        selectedColor: tint,
        checkmarkColor: accent,
        side: BorderSide(color: borderStrong),
        labelStyle: TextStyle(
            fontFamily: AppTypography.fontSans,
            fontSize: 14,
            fontWeight: FontWeight.w500,
            color: text),
        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 8),
        shape: control,
      ),
      segmentedButtonTheme: SegmentedButtonThemeData(
        style: ButtonStyle(
          backgroundColor: selected(tint, Colors.transparent),
          foregroundColor: selected(text, textSecondary),
          iconColor: selected(accent, textSecondary),
          side: WidgetStatePropertyAll<BorderSide>(
              BorderSide(color: borderStrong)),
          shape: WidgetStatePropertyAll<OutlinedBorder>(control),
          minimumSize: const WidgetStatePropertyAll<Size>(tap),
        ),
      ),
      tabBarTheme: TabBarThemeData(
        labelColor: accent,
        unselectedLabelColor: textSecondary,
        indicatorColor: accent,
        dividerColor: border,
        labelStyle: buttonText,
        unselectedLabelStyle:
            buttonText.copyWith(fontWeight: FontWeight.w500),
      ),
      switchTheme: SwitchThemeData(
        thumbColor: selected(onAccent, textSecondary),
        trackColor: selected(accent, cardHover),
        trackOutlineColor: selected(accent, borderStrong),
      ),
      checkboxTheme: CheckboxThemeData(
        fillColor: selected(accent, Colors.transparent),
        checkColor: WidgetStatePropertyAll<Color>(onAccent),
        side: BorderSide(color: textSecondary, width: 2),
      ),
      listTileTheme: ListTileThemeData(
        iconColor: textSecondary,
        textColor: text,
        titleTextStyle: TextStyle(
            fontFamily: AppTypography.fontSans,
            fontSize: 16,
            fontWeight: FontWeight.w500,
            color: text),
        subtitleTextStyle: TextStyle(
            fontFamily: AppTypography.fontSans,
            fontSize: 14,
            color: textSecondary),
      ),
      dialogTheme: DialogThemeData(
        backgroundColor: card,
        surfaceTintColor: Colors.transparent,
        shape: panel.copyWith(side: BorderSide(color: border)),
        titleTextStyle: TextStyle(
            fontFamily: AppTypography.fontDisplay,
            fontSize: 20,
            fontWeight: FontWeight.w600,
            color: text),
      ),
      bottomSheetTheme: BottomSheetThemeData(
        backgroundColor: card,
        surfaceTintColor: Colors.transparent,
        constraints: const BoxConstraints(maxWidth: 640),
      ),
      popupMenuTheme: PopupMenuThemeData(
        color: card,
        surfaceTintColor: Colors.transparent,
        shape: control.copyWith(side: BorderSide(color: border)),
      ),
      snackBarTheme: SnackBarThemeData(
        behavior: SnackBarBehavior.floating,
        backgroundColor: dark ? cardHover : text,
        contentTextStyle: TextStyle(
            fontFamily: AppTypography.fontSans,
            fontSize: 14,
            color: dark ? text : surface),
        actionTextColor: AppColors.goldOnDark,
        shape: control,
      ),
      tooltipTheme: const TooltipThemeData(
        waitDuration: Duration(milliseconds: 400),
      ),
      navigationBarTheme: NavigationBarThemeData(
        backgroundColor: surface,
        surfaceTintColor: Colors.transparent,
        indicatorColor: tint,
        height: 64,
        iconTheme: WidgetStateProperty.resolveWith((Set<WidgetState> s) =>
            IconThemeData(
                color: s.contains(WidgetState.selected)
                    ? accent
                    : textSecondary)),
        labelTextStyle: WidgetStateProperty.resolveWith(
            (Set<WidgetState> s) => TextStyle(
                  fontFamily: AppTypography.fontSans,
                  fontSize: 12,
                  fontWeight: s.contains(WidgetState.selected)
                      ? FontWeight.w600
                      : FontWeight.w500,
                  color: s.contains(WidgetState.selected)
                      ? text
                      : textSecondary,
                )),
      ),
      navigationRailTheme: NavigationRailThemeData(
        backgroundColor: surface,
        indicatorColor: tint,
        selectedIconTheme: IconThemeData(color: accent),
        unselectedIconTheme: IconThemeData(color: textSecondary),
        selectedLabelTextStyle: TextStyle(
            fontFamily: AppTypography.fontSans,
            fontSize: 12,
            fontWeight: FontWeight.w600,
            color: text),
        unselectedLabelTextStyle: TextStyle(
            fontFamily: AppTypography.fontSans,
            fontSize: 12,
            fontWeight: FontWeight.w500,
            color: textSecondary),
      ),
    );
  }
}
