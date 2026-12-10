// Hand-written Firebase options derived from android/app/google-services.json
// (project moonstep-c8169). Regenerate with `flutterfire configure` if the
// Firebase project changes; there is no iOS app target yet, so only Android
// carries real values.
import 'package:firebase_core/firebase_core.dart' show FirebaseOptions;
import 'package:flutter/foundation.dart' show defaultTargetPlatform, TargetPlatform;

class DefaultFirebaseOptions {
  static FirebaseOptions get currentPlatform {
    switch (defaultTargetPlatform) {
      case TargetPlatform.android:
        return android;
      default:
        throw UnsupportedError(
          'DefaultFirebaseOptions are not configured for this platform; '
          'push notifications are Android-only in this build.',
        );
    }
  }

  static const FirebaseOptions android = FirebaseOptions(
    apiKey: 'AIzaSyDI7bgD3SDWCKAv830A4vylUQKH8avV1FA',
    appId: '1:1035777365736:android:28079e86807c408789db5d',
    messagingSenderId: '1035777365736',
    projectId: 'moonstep-c8169',
    storageBucket: 'moonstep-c8169.firebasestorage.app',
  );
}
