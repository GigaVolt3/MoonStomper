import 'package:flutter/material.dart';

/// Shared spacing scale and [EdgeInsets] tokens.
///
/// PRJ-94: consolidates repeated padding/margin literals without changing
/// any pixel value or widget layout metrics.
class AppSpacing {
  AppSpacing._();

  // Spacing scale.
  static const double xxs = 2;
  static const double xs = 4;
  static const double sm = 8;
  static const double md = 12;
  static const double card = 14;
  static const double lg = 16;
  static const double xl = 20;
  static const double xxl = 24;
  static const double section = 32;

  // Uniform EdgeInsets.
  static const EdgeInsets all6 = EdgeInsets.all(6);
  static const EdgeInsets all8 = EdgeInsets.all(8);
  static const EdgeInsets all10 = EdgeInsets.all(10);
  static const EdgeInsets all12 = EdgeInsets.all(12);
  static const EdgeInsets all14 = EdgeInsets.all(14);
  static const EdgeInsets all16 = EdgeInsets.all(16);
  static const EdgeInsets all20 = EdgeInsets.all(20);
  static const EdgeInsets all24 = EdgeInsets.all(24);

  // Symmetric vertical/horizontal EdgeInsets.
  static const EdgeInsets v4 = EdgeInsets.symmetric(vertical: 4);
  static const EdgeInsets v6 = EdgeInsets.symmetric(vertical: 6);
  static const EdgeInsets v8 = EdgeInsets.symmetric(vertical: 8);
  static const EdgeInsets v10 = EdgeInsets.symmetric(vertical: 10);
  static const EdgeInsets v12 = EdgeInsets.symmetric(vertical: 12);

  static const EdgeInsets h2 = EdgeInsets.symmetric(horizontal: 2);
  static const EdgeInsets h12 = EdgeInsets.symmetric(horizontal: 12);
  static const EdgeInsets h16 = EdgeInsets.symmetric(horizontal: 16);
  static const EdgeInsets h20 = EdgeInsets.symmetric(horizontal: 20);

  static const EdgeInsets h6v2 = EdgeInsets.symmetric(horizontal: 6, vertical: 2);
  static const EdgeInsets h8v3 = EdgeInsets.symmetric(horizontal: 8, vertical: 3);
  static const EdgeInsets h8v4 = EdgeInsets.symmetric(horizontal: 8, vertical: 4);
  static const EdgeInsets h10v4 = EdgeInsets.symmetric(horizontal: 10, vertical: 4);
  static const EdgeInsets h10v6 = EdgeInsets.symmetric(horizontal: 10, vertical: 6);
  static const EdgeInsets h10v8 = EdgeInsets.symmetric(horizontal: 10, vertical: 8);
  static const EdgeInsets h12v8 = EdgeInsets.symmetric(horizontal: 12, vertical: 8);
  static const EdgeInsets h14v8 = EdgeInsets.symmetric(horizontal: 14, vertical: 8);
  static const EdgeInsets h14v10 = EdgeInsets.symmetric(horizontal: 14, vertical: 10);
  static const EdgeInsets h16v12 = EdgeInsets.symmetric(horizontal: 16, vertical: 12);
  static const EdgeInsets h24v20 = EdgeInsets.symmetric(horizontal: 24, vertical: 20);

  // Directional EdgeInsets.
  static const EdgeInsets bottom4 = EdgeInsets.only(bottom: 4);
  static const EdgeInsets bottom8 = EdgeInsets.only(bottom: 8);
  static const EdgeInsets bottom10 = EdgeInsets.only(bottom: 10);
  static const EdgeInsets bottom16 = EdgeInsets.only(bottom: 16);
  static const EdgeInsets bottom20 = EdgeInsets.only(bottom: 20);

  static const EdgeInsets pageHeader = EdgeInsets.fromLTRB(24, 16, 24, 0);
  static const EdgeInsets sectionHeader = EdgeInsets.fromLTRB(16, 20, 16, 8);
}
