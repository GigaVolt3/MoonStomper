#include <flutter/dart_project.h>
#include <flutter/flutter_view_controller.h>
#include <windows.h>

#include <string>
#include <vector>

#include "code_helper.h"
#include "flutter_window.h"
#include "utils.h"

namespace {

// Velopack invokes the application executable synchronously during install,
// update, obsolete cleanup, and uninstall with --veloapp-* flags and expects
// a fast exit without launching UI.
bool HandleVelopackLifecycleHook(const std::vector<std::string>& args) {
  for (const auto& arg : args) {
    if (arg == "--veloapp-install" || arg == "--veloapp-updated" ||
        arg == "--veloapp-obsolete" || arg == "--veloapp-uninstall") {
      return true;
    }
  }
  return false;
}

}  // namespace

int APIENTRY wWinMain(_In_ HINSTANCE instance, _In_opt_ HINSTANCE prev,
                      _In_ wchar_t *command_line, _In_ int show_command) {
  std::vector<std::string> command_line_arguments =
      GetCommandLineArguments();

  if (HandleVelopackLifecycleHook(command_line_arguments)) {
    return EXIT_SUCCESS;
  }
  if (RunCodeHelperIfAsked(command_line_arguments)) {
    return EXIT_SUCCESS;
  }

  if (!::AttachConsole(ATTACH_PARENT_PROCESS) && ::IsDebuggerPresent()) {
    CreateAndAttachConsole();
  }



  ::CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED);

  flutter::DartProject project(L"data");

  project.set_dart_entrypoint_arguments(std::move(command_line_arguments));

  FlutterWindow window(project);
  Win32Window::Point origin(10, 10);
  Win32Window::Size size(1280, 720);
  if (!window.Create(L"MoonStomper", origin, size)) {
    return EXIT_FAILURE;
  }
  window.SetQuitOnClose(true);

  ::MSG msg;
  while (::GetMessage(&msg, nullptr, 0, 0)) {
    ::TranslateMessage(&msg);
    ::DispatchMessage(&msg);
  }

  ::CoUninitialize();
  return EXIT_SUCCESS;
}
