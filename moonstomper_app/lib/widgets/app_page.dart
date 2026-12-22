import 'package:flutter/gestures.dart';
import 'package:flutter/material.dart';

/// Keeps a page readable on a wide window. Lists stop at [listWidth], forms
/// and settings at [formWidth], so a label never ends up a whole screen away
/// from its switch. On phones it changes nothing.
class AppPage extends StatelessWidget {
  static const double listWidth = 1100;
  static const double formWidth = 760;

  final Widget child;
  final double maxWidth;

  const AppPage({super.key, required this.child, this.maxWidth = listWidth});

  const AppPage.form({super.key, required this.child}) : maxWidth = formWidth;

  @override
  Widget build(BuildContext context) => Listener(
        behavior: HitTestBehavior.translucent,
        onPointerSignal: (PointerSignalEvent event) =>
            _scrollFromMargin(context, event),
        child: Align(
          alignment: Alignment.topCenter,
          child: ConstrainedBox(
            constraints: BoxConstraints(maxWidth: maxWidth),
            child: child,
          ),
        ),
      );

  /// The mouse wheel also works over the empty space beside the column. A
  /// list under the pointer registers first and wins.
  void _scrollFromMargin(BuildContext context, PointerSignalEvent event) {
    if (event is! PointerScrollEvent) return;
    ScrollableState? target;
    void find(Element element) {
      if (target != null) return;
      if (element is StatefulElement && element.state is ScrollableState) {
        final ScrollableState state = element.state as ScrollableState;
        if (axisDirectionToAxis(state.axisDirection) == Axis.vertical) {
          target = state;
          return;
        }
      }
      element.visitChildren(find);
    }

    (context as Element).visitChildren(find);
    final ScrollableState? found = target;
    if (found == null) return;
    GestureBinding.instance.pointerSignalResolver.register(
      event,
      (PointerSignalEvent _) =>
          found.position.pointerScroll(event.scrollDelta.dy),
    );
  }
}
