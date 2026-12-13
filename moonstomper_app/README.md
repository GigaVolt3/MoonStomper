# moonstomper_app

A new Flutter project.

## Getting Started

This project is a starting point for a Flutter application.

A few resources to get you started if this is your first Flutter project:

- [Learn Flutter](https://docs.flutter.dev/get-started/learn-flutter)
- [Write your first Flutter app](https://docs.flutter.dev/get-started/codelab)
- [Flutter learning resources](https://docs.flutter.dev/reference/learning-resources)

For help getting started with Flutter development, view the
[online documentation](https://docs.flutter.dev/), which offers tutorials,
samples, guidance on mobile development, and a full API reference.

## Guild rewards screenshot reader (in-app OCR)

The app reads guild screenshots on the device with a hidden WebView
(`flutter_inappwebview`) that loads `/guild-ocr-worker.html` from the MoonStomper server.
It runs the same Tesseract flow as the website and posts to the same
`/api/guilds/:id/activity/reports/ocr` endpoint (masked, compressed copy).

- Windows builds need `nuget.exe` on PATH (the webview plugin downloads WebView2 with it)
  and the Microsoft Edge WebView2 runtime on the target PC (preinstalled on Windows 11).
- Tesseract engine and language data load from jsDelivr, so the first read needs internet.
