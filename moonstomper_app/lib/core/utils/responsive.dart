import 'package:flutter/material.dart';

enum DeviceType {
  compact,
  medium,
  expanded,
}

class Responsive {
  Responsive._();

  static const double compactBreakpoint = 600.0;
  static const double expandedBreakpoint = 1024.0;

  static DeviceType getDeviceType(BuildContext context) {
    final double width = MediaQuery.of(context).size.width;
    if (width < compactBreakpoint) {
      return DeviceType.compact;
    } else if (width < expandedBreakpoint) {
      return DeviceType.medium;
    } else {
      return DeviceType.expanded;
    }
  }

  static bool isCompact(BuildContext context) =>
      MediaQuery.of(context).size.width < compactBreakpoint;

  static bool isMedium(BuildContext context) {
    final double width = MediaQuery.of(context).size.width;
    return width >= compactBreakpoint && width < expandedBreakpoint;
  }

  static bool isExpanded(BuildContext context) =>
      MediaQuery.of(context).size.width >= expandedBreakpoint;

  static double contentMaxWidth(BuildContext context) {
    final double width = MediaQuery.of(context).size.width;
    if (width > 1400) return 1300;
    if (width > 1100) return 1050;
    return double.infinity;
  }
}


class ResponsiveLayout extends StatelessWidget {
  final Widget Function(BuildContext context) compact;
  final Widget Function(BuildContext context)? medium;
  final Widget Function(BuildContext context) expanded;

  const ResponsiveLayout({
    super.key,
    required this.compact,
    this.medium,
    required this.expanded,
  });

  @override
  Widget build(BuildContext context) {
    return LayoutBuilder(
      builder: (context, constraints) {
        if (constraints.maxWidth < Responsive.compactBreakpoint) {
          return compact(context);
        } else if (constraints.maxWidth < Responsive.expandedBreakpoint && medium != null) {
          return medium!(context);
        } else {
          return expanded(context);
        }
      },
    );
  }
}
