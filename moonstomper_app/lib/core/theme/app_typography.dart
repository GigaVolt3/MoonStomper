import 'package:flutter/material.dart';
import 'app_colors.dart';


class AppTypography {
  AppTypography._();

  static const String fontSans = 'Segoe UI, Inter, Roboto, Arial, sans-serif';
  static const String fontMono = 'Consolas, JetBrains Mono, monospace';


  static const TextStyle displayLargeDark = TextStyle(
    fontSize: 28,
    fontWeight: FontWeight.w700,
    letterSpacing: -0.5,
    color: AppColors.textPrimaryDark,
    fontFamily: fontSans,
  );

  static const TextStyle titleLargeDark = TextStyle(
    fontSize: 20,
    fontWeight: FontWeight.w600,
    letterSpacing: -0.2,
    color: AppColors.textPrimaryDark,
    fontFamily: fontSans,
  );

  static const TextStyle titleMediumDark = TextStyle(
    fontSize: 16,
    fontWeight: FontWeight.w600,
    color: AppColors.textPrimaryDark,
    fontFamily: fontSans,
  );

  static const TextStyle bodyLargeDark = TextStyle(
    fontSize: 14,
    fontWeight: FontWeight.w400,
    height: 1.5,
    color: AppColors.textPrimaryDark,
    fontFamily: fontSans,
  );

  static const TextStyle bodyMediumDark = TextStyle(
    fontSize: 13,
    fontWeight: FontWeight.w400,
    color: AppColors.textSecondaryDark,
    fontFamily: fontSans,
  );

  static const TextStyle bodySmallDark = TextStyle(
    fontSize: 12,
    fontWeight: FontWeight.w400,
    color: AppColors.textMutedDark,
    fontFamily: fontSans,
  );

  static const TextStyle monoDark = TextStyle(
    fontSize: 13,
    fontWeight: FontWeight.w500,
    fontFamily: fontMono,
    color: AppColors.goldLight,
  );


  static const TextStyle displayLargeLight = TextStyle(
    fontSize: 28,
    fontWeight: FontWeight.w700,
    letterSpacing: -0.5,
    color: AppColors.textPrimaryLight,
    fontFamily: fontSans,
  );

  static const TextStyle titleLargeLight = TextStyle(
    fontSize: 20,
    fontWeight: FontWeight.w600,
    letterSpacing: -0.2,
    color: AppColors.textPrimaryLight,
    fontFamily: fontSans,
  );

  static const TextStyle titleMediumLight = TextStyle(
    fontSize: 16,
    fontWeight: FontWeight.w600,
    color: AppColors.textPrimaryLight,
    fontFamily: fontSans,
  );

  static const TextStyle bodyLargeLight = TextStyle(
    fontSize: 14,
    fontWeight: FontWeight.w400,
    height: 1.5,
    color: AppColors.textPrimaryLight,
    fontFamily: fontSans,
  );

  static const TextStyle bodyMediumLight = TextStyle(
    fontSize: 13,
    fontWeight: FontWeight.w400,
    color: AppColors.textSecondaryLight,
    fontFamily: fontSans,
  );

  static const TextStyle bodySmallLight = TextStyle(
    fontSize: 12,
    fontWeight: FontWeight.w400,
    color: AppColors.textMutedLight,
    fontFamily: fontSans,
  );

  static const TextStyle monoLight = TextStyle(
    fontSize: 13,
    fontWeight: FontWeight.w500,
    fontFamily: fontMono,
    color: AppColors.goldDark,
  );
}
