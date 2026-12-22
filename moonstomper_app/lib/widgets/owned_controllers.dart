import 'package:flutter/widgets.dart';

/// Wraps the content of a dialog or sheet and disposes its text controllers
/// when the content is really gone.
///
/// `showDialog` completes while the dialog still fades out. Disposing a
/// controller at that point breaks the fields that are still on screen, and
/// with them the page tree of the whole app.
class OwnedControllers extends StatefulWidget {
  const OwnedControllers({
    super.key,
    required this.controllers,
    required this.child,
  });

  final List<TextEditingController> controllers;
  final Widget child;

  @override
  State<OwnedControllers> createState() => _OwnedControllersState();
}

class _OwnedControllersState extends State<OwnedControllers> {
  @override
  void dispose() {
    for (final TextEditingController controller in widget.controllers) {
      controller.dispose();
    }
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => widget.child;
}
