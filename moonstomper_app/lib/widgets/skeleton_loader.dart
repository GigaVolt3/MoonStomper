import 'dart:async';

import 'package:flutter/material.dart';
import '../core/theme/app_colors.dart';
import 'app_error_state.dart';

class SkeletonLoader extends StatefulWidget {
  final double width;
  final double height;
  final double borderRadius;

  const SkeletonLoader({
    super.key,
    required this.width,
    required this.height,
    this.borderRadius = 8,
  });

  @override
  State<SkeletonLoader> createState() => _SkeletonLoaderState();
}

class _SkeletonLoaderState extends State<SkeletonLoader>
    with SingleTickerProviderStateMixin {
  late AnimationController _controller;
  late Animation<double> _animation;

  @override
  void initState() {
    super.initState();
    _controller = AnimationController(
      vsync: this,
      duration: const Duration(milliseconds: 1200),
    );
    _animation = Tween<double>(begin: 0.3, end: 0.7).animate(
      CurvedAnimation(parent: _controller, curve: Curves.easeInOut),
    );
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (MediaQuery.of(context).disableAnimations) {
      _controller.stop();
    } else if (!_controller.isAnimating) {
      _controller.repeat(reverse: true);
    }
  }

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final bool isDark = Theme.of(context).brightness == Brightness.dark;
    final Color base = isDark ? AppColors.darkCardHover : AppColors.lightBorder;

    if (MediaQuery.of(context).disableAnimations) {
      return Container(
        width: widget.width,
        height: widget.height,
        decoration: BoxDecoration(
          color: base.withValues(alpha: 0.5),
          borderRadius: BorderRadius.circular(widget.borderRadius),
        ),
      );
    }

    return AnimatedBuilder(
      animation: _animation,
      builder: (context, child) {
        return Container(
          width: widget.width,
          height: widget.height,
          decoration: BoxDecoration(
            color: base.withValues(alpha: _animation.value),
            borderRadius: BorderRadius.circular(widget.borderRadius),
          ),
        );
      },
    );
  }
}

/// Shows [skeleton] while [isLoading], then falls back to an error state
/// with Retry after [timeout] (default 15s, DS6). Once loading finishes
/// the timer resets.
class SkeletonWithTimeout extends StatefulWidget {
  final bool isLoading;
  final Widget skeleton;
  final Widget child;
  final VoidCallback? onRetry;
  final Duration timeout;
  final String errorTitle;
  final String errorMessage;

  const SkeletonWithTimeout({
    super.key,
    required this.isLoading,
    required this.skeleton,
    required this.child,
    this.onRetry,
    this.timeout = const Duration(seconds: 15),
    this.errorTitle = 'Slow to load',
    this.errorMessage =
        'This is taking longer than usual. Check your connection and try again.',
  });

  @override
  State<SkeletonWithTimeout> createState() => _SkeletonWithTimeoutState();
}

class _SkeletonWithTimeoutState extends State<SkeletonWithTimeout> {
  Timer? _timer;
  bool _timedOut = false;

  void _armTimer() {
    _timer?.cancel();
    _timedOut = false;
    if (!widget.isLoading) return;
    _timer = Timer(widget.timeout, () {
      if (mounted) setState(() => _timedOut = true);
    });
  }

  @override
  void initState() {
    super.initState();
    _armTimer();
  }

  @override
  void didUpdateWidget(SkeletonWithTimeout oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.isLoading != widget.isLoading ||
        oldWidget.timeout != widget.timeout) {
      _armTimer();
    }
  }

  @override
  void dispose() {
    _timer?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    if (!widget.isLoading) return widget.child;
    if (_timedOut) {
      return AppErrorState(
        title: widget.errorTitle,
        message: widget.errorMessage,
        onRetry: widget.onRetry,
      );
    }
    return widget.skeleton;
  }
}
