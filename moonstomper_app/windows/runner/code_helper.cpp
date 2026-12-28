#include "code_helper.h"

#include <winsock2.h>
#include <ws2tcpip.h>
#include <windows.h>
#include <shellapi.h>

#include <flutter/method_channel.h>
#include <flutter/standard_method_codec.h>

#include <algorithm>
#include <atomic>
#include <cctype>
#include <cwchar>
#include <iterator>
#include <memory>
#include <mutex>
#include <thread>

#include "game_vision.h"

namespace {

constexpr char kHelperArgument[] = "--code-helper=";
constexpr size_t kMostCodes = 1000;

// The game refuses codes that come faster than about one in three seconds.
constexpr int kLeastTimeBetweenCodes = 3500;
// How long to wait, one after the other, when it still says "too often".
constexpr int kTooOftenPauses[] = {6000, 15000, 30000, 60000};
constexpr char kTooOften[] = "tooOften";

// ---------------------------------------------------------------- the game

bool IsGameProcess(DWORD process_id) {
  HANDLE process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, process_id);
  if (!process) return false;
  wchar_t path[MAX_PATH] = L"";
  DWORD length = MAX_PATH;
  const BOOL ok = QueryFullProcessImageNameW(process, 0, path, &length);
  CloseHandle(process);
  if (!ok) return false;
  const wchar_t* slash = wcsrchr(path, L'\\');
  const wchar_t* name = slash ? slash + 1 : path;
  return _wcsicmp(name, L"wwm.exe") == 0 || _wcsicmp(name, L"yysls.exe") == 0;
}

HWND FindGameWindow() {
  struct Search {
    HWND window = nullptr;
    int64_t size = 0;
  } search;
  EnumWindows(
      [](HWND window, LPARAM data) -> BOOL {
        auto* found = reinterpret_cast<Search*>(data);
        if (!IsWindowVisible(window)) return TRUE;
        RECT rect = {};
        // A minimised window has no size, but it still counts.
        int64_t size = 1;
        if (!IsIconic(window) && GetClientRect(window, &rect)) {
          size = static_cast<int64_t>(rect.right) * rect.bottom;
        }
        if (size <= found->size) return TRUE;
        DWORD process_id = 0;
        GetWindowThreadProcessId(window, &process_id);
        if (IsGameProcess(process_id)) *found = {window, size};
        return TRUE;
      },
      reinterpret_cast<LPARAM>(&search));
  return search.window;
}

bool RunsAsAdministrator(HWND window) {
  DWORD process_id = 0;
  GetWindowThreadProcessId(window, &process_id);
  HANDLE process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, process_id);
  if (!process) return true;
  HANDLE token = nullptr;
  TOKEN_ELEVATION elevation = {};
  DWORD size = 0;
  // When Windows does not tell, assume yes: asking once too often does no harm.
  bool administrator = true;
  if (OpenProcessToken(process, TOKEN_QUERY, &token)) {
    if (GetTokenInformation(token, TokenElevation, &elevation, sizeof(elevation), &size)) {
      administrator = elevation.TokenIsElevated != 0;
    }
    CloseHandle(token);
  }
  CloseHandle(process);
  return administrator;
}

// ---------------------------------------------------------- the connection

class Connection {
 public:
  Connection() {
    WSADATA data;
    started_ = WSAStartup(MAKEWORD(2, 2), &data) == 0;
  }
  ~Connection() {
    if (socket_ != INVALID_SOCKET) closesocket(socket_);
    if (started_) WSACleanup();
  }
  Connection(const Connection&) = delete;
  Connection& operator=(const Connection&) = delete;

  bool Open(int port, const std::string& token) {
    socket_ = ::socket(AF_INET, SOCK_STREAM, IPPROTO_TCP);
    if (socket_ == INVALID_SOCKET) return false;
    sockaddr_in address = {};
    address.sin_family = AF_INET;
    address.sin_port = htons(static_cast<u_short>(port));
    address.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    if (connect(socket_, reinterpret_cast<sockaddr*>(&address), sizeof(address)) != 0) {
      return false;
    }
    return Send("hello " + token);
  }

  bool Send(const std::string& line) {
    std::lock_guard<std::mutex> lock(mutex_);
    const std::string text = line + "\n";
    size_t sent = 0;
    while (sent < text.size()) {
      const int count =
          ::send(socket_, text.data() + sent, static_cast<int>(text.size() - sent), 0);
      if (count <= 0) return false;
      sent += count;
    }
    return true;
  }

  // Ends everything that waits on this connection. Data already sent arrives.
  void Finish() { shutdown(socket_, SD_BOTH); }

  bool ReadLine(std::string* line) {
    for (;;) {
      const size_t end = buffer_.find('\n');
      if (end != std::string::npos) {
        *line = buffer_.substr(0, end);
        buffer_.erase(0, end + 1);
        if (!line->empty() && line->back() == '\r') line->pop_back();
        return true;
      }
      if (buffer_.size() > 4096) return false;
      char part[1024];
      const int count = recv(socket_, part, sizeof(part), 0);
      if (count <= 0) return false;
      buffer_.append(part, count);
    }
  }

 private:
  bool started_ = false;
  SOCKET socket_ = INVALID_SOCKET;
  std::mutex mutex_;
  std::string buffer_;
};

std::string Base64(const std::vector<uint8_t>& data) {
  static const char kLetters[] =
      "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  std::string out;
  for (size_t i = 0; i < data.size(); i += 3) {
    const size_t left = data.size() - i;
    const uint32_t bits = (data[i] << 16) | ((left > 1 ? data[i + 1] : 0) << 8) |
                          (left > 2 ? data[i + 2] : 0);
    out += kLetters[bits >> 18];
    out += kLetters[(bits >> 12) & 63];
    out += left > 1 ? kLetters[(bits >> 6) & 63] : '=';
    out += left > 2 ? kLetters[bits & 63] : '=';
  }
  return out;
}

std::vector<uint8_t> BitmapFile(const GrayImage& image) {
  const int row = (image.width + 3) / 4 * 4;
  const DWORD colours = 256 * sizeof(RGBQUAD);
  BITMAPFILEHEADER file = {};
  BITMAPINFOHEADER info = {};
  file.bfType = 0x4D42;
  file.bfOffBits = sizeof(file) + sizeof(info) + colours;
  file.bfSize = file.bfOffBits + row * image.height;
  info.biSize = sizeof(info);
  info.biWidth = image.width;
  info.biHeight = image.height;
  info.biPlanes = 1;
  info.biBitCount = 8;
  info.biClrUsed = 256;
  std::vector<uint8_t> out(file.bfSize, 0);
  memcpy(out.data(), &file, sizeof(file));
  memcpy(out.data() + sizeof(file), &info, sizeof(info));
  for (int i = 0; i < 256; ++i) {
    uint8_t* colour = out.data() + sizeof(file) + sizeof(info) + i * 4;
    colour[0] = colour[1] = colour[2] = static_cast<uint8_t>(i);
  }
  for (int y = 0; y < image.height; ++y) {
    // Bitmaps are stored from the bottom up.
    memcpy(out.data() + file.bfOffBits + static_cast<size_t>(image.height - 1 - y) * row,
           &image.pixels[static_cast<size_t>(y) * image.width], image.width);
  }
  return out;
}

// ----------------------------------------------------------- the clipboard

// Codes go in by paste: typing would depend on the keyboard language. The text
// that was on the clipboard comes back at the end.
class Clipboard {
 public:
  Clipboard() {
    owner_ = CreateWindowExW(0, L"STATIC", nullptr, 0, 0, 0, 0, 0, HWND_MESSAGE, nullptr,
                             nullptr, nullptr);
    if (!Open()) return;
    if (HANDLE data = GetClipboardData(CF_UNICODETEXT)) {
      if (const auto* text = static_cast<const wchar_t*>(GlobalLock(data))) {
        saved_ = text;
        GlobalUnlock(data);
      }
    }
    CloseClipboard();
  }
  ~Clipboard() {
    if (changed_) Set(saved_);
    if (owner_) DestroyWindow(owner_);
  }
  Clipboard(const Clipboard&) = delete;
  Clipboard& operator=(const Clipboard&) = delete;

  bool Set(const std::wstring& text) {
    if (!Open()) return false;
    changed_ = true;
    EmptyClipboard();
    bool ok = text.empty() || Put(CF_UNICODETEXT, text.c_str(), (text.size() + 1) * 2);
    // Keeps a hundred codes out of the Windows clipboard history.
    static const UINT private_format =
        RegisterClipboardFormatW(L"ExcludeClipboardContentFromMonitorProcessing");
    const DWORD yes = 1;
    Put(private_format, &yes, sizeof(yes));
    CloseClipboard();
    return ok;
  }

 private:
  bool Open() {
    for (int i = 0; i < 20; ++i) {
      if (OpenClipboard(owner_)) return true;
      Sleep(25);  // another program is using it
    }
    return false;
  }
  static bool Put(UINT format, const void* data, size_t size) {
    HGLOBAL memory = GlobalAlloc(GMEM_MOVEABLE, size);
    if (!memory) return false;
    void* target = GlobalLock(memory);
    if (target) {
      memcpy(target, data, size);
      GlobalUnlock(memory);
      if (SetClipboardData(format, memory)) return true;
    }
    GlobalFree(memory);
    return false;
  }

  HWND owner_ = nullptr;
  std::wstring saved_;
  bool changed_ = false;
};

// --------------------------------------------------------------- the helper

enum class End { kStopped, kCorner, kGameClosed };
struct NotInFront {};

class CodeHelper {
 public:
  int Run(int port, const std::string& token) {
    if (!connection_.Open(port, token)) return EXIT_FAILURE;
    std::string line;
    while (connection_.ReadLine(&line) && line != "start") {
      if (line.rfind("code ", 0) != 0) continue;
      const std::string code = line.substr(5);
      if (IsPlainCode(code) && codes_.size() < kMostCodes) codes_.push_back(code);
    }
    if (line != "start") return EXIT_SUCCESS;

    // Anything that arrives now, or a closed connection, means stop.
    std::thread listener([this] {
      std::string ignored;
      connection_.ReadLine(&ignored);
      stop_ = true;
    });
    game_ = FindGameWindow();
    if (!game_) {
      connection_.Send("error gameClosed");
    } else {
      try {
        EnterCodes();
      } catch (End end) {
        connection_.Send(end == End::kCorner       ? "error corner"
                         : end == End::kGameClosed ? "error gameClosed"
                                                   : "stopped");
      }
    }
    // The app may now bring its own window to the front.
    AllowSetForegroundWindow(ASFW_ANY);
    connection_.Send("done");
    connection_.Finish();
    listener.join();
    return EXIT_SUCCESS;
  }

 private:
  static bool IsPlainCode(const std::string& code) {
    return code.size() >= 4 && code.size() <= 32 &&
           std::all_of(code.begin(), code.end(),
                       [](unsigned char c) { return c < 128 && std::isalnum(c); });
  }

  void EnterCodes() {
    SetForegroundWindow(game_);
    Clipboard clipboard;
    int silent_codes = 0;
    for (const std::string& code : codes_) {
      std::string result;
      int attempts = 0;
      size_t pauses = 0;
      while (attempts < 2 && result.empty()) {
        try {
          WaitForGame();
          if (!GoToCodeWindow()) {
            connection_.Send("error lost");
            return;
          }
          connection_.Send("trying " + code);
          result = Enter(code, &clipboard);
          if (result == kTooOften) {
            // Nothing is wrong with the code, so it gets another turn.
            result.clear();
            if (pauses == std::size(kTooOftenPauses)) {
              connection_.Send("error tooOften");
              return;
            }
            connection_.Send("state waiting");
            Rest(kTooOftenPauses[pauses++]);
            continue;
          }
          ++attempts;
          // A key pressed by the player at the wrong moment spoils a good code,
          // so believe this only when the game says it twice.
          if (result == "notFound" && attempts == 1) result.clear();
        } catch (NotInFront) {
          // Look again from the start. If the code went through just before, the
          // game now says that it was already used.
        }
      }
      connection_.Send("result " + code + " " + (result.empty() ? "noAnswer" : result));
      silent_codes = result.empty() ? silent_codes + 1 : 0;
      if (silent_codes == 3) {
        connection_.Send("error noAnswers");
        return;
      }
    }
    try {
      WaitForGame();
      CloseMenus();
    } catch (NotInFront) {
      // The player is already somewhere else.
    }
  }

  // Empty when the game did not answer.
  std::string Enter(const std::string& code, Clipboard* clipboard) {
    for (int i = 0; i < 50 && !IsAnswerGone(Look()); ++i) Rest(80);
    Click(window_.target);
    Rest(120);
    Press({VK_CONTROL, 'A'});
    Rest(80);
    if (!clipboard->Set(std::wstring(code.begin(), code.end()))) return "";
    Press({VK_CONTROL, 'V'});
    Rest(180);
    while (GetTickCount64() - last_code_ < kLeastTimeBetweenCodes) Rest(20);
    const GrayImage before = Look();
    Click(window_.confirm);

    const ULONGLONG start = last_code_ = GetTickCount64();
    while (GetTickCount64() - start < 8000) {
      Rest(40);
      const GrayImage now = Look();
      if (IsCodeWindowOpen(now, window_)) {
        if (NewAnswerText(before, now).empty()) continue;
        Rest(250);  // let it fade in completely
        const GrayImage text = NewAnswerText(before, Look());
        if (!text.empty()) return DescribeRefusal(text);
      } else if (HasAnswerBar(now, window_.scale) &&
                 RecogniseScreen(now, window_.scale).screen == GameScreen::kCodeTab) {
        return "ok";
      }
    }
    return "";
  }

  std::string DescribeRefusal(const GrayImage& text) {
    switch (RecogniseAnswer(text)) {
      case KnownAnswer::kAlreadyUsed:
        return "used";
      case KnownAnswer::kNotFound:
        return "notFound";
      case KnownAnswer::kTooOften:
        return kTooOften;
      case KnownAnswer::kNone:
        break;
    }
    size_t id = 0;
    while (id < answers_.size() && AnswerLikeness(answers_[id].text, text) < 0.75) ++id;
    if (id == answers_.size()) {
      // A new text. It may mean "too often" in another language, so give the
      // code another turn after a pause. Only a second time makes it an answer.
      answers_.push_back({text, false});
      return kTooOften;
    }
    if (!answers_[id].reported) {
      answers_[id].reported = true;
      connection_.Send("message " + std::to_string(id) + " " +
                       Base64(BitmapFile(answers_[id].text)));
    }
    return "refused " + std::to_string(id);
  }

  // Finds the way from any screen, one look and one step at a time.
  bool GoToCodeWindow() {
    int unknown_screens = 0;
    int tab_searches = 0;
    bool in_settings = false;
    for (int step = 0; step < 40; ++step) {
      const GameView view = Recognise();
      switch (view.screen) {
        case GameScreen::kCodeWindow:
          window_ = view;
          return true;
        case GameScreen::kCodeTab:
          Click(view.target);
          WaitForScreen(GameScreen::kCodeWindow, 3000);
          break;
        case GameScreen::kMenu:
          connection_.Send("state finding");
          Click(view.target);
          in_settings = WaitForScreen(GameScreen::kFullPage, 3000);
          break;
        case GameScreen::kFullPage:
          // Other pages have a back arrow too. Tab keys could do anything there,
          // so only use them on the page that the gear opened.
          if (in_settings) {
            if (++tab_searches > 2) return false;
            FindCodeTab();
          } else {
            GoBack();
          }
          break;
        case GameScreen::kOther:
          connection_.Send("state finding");
          in_settings = false;
          if (++unknown_screens > 8) return false;
          GoBack();
          break;
      }
    }
    return false;
  }

  // The code button is on the last tab but one, but do not count on it.
  void FindCodeTab() {
    for (int i = 0; i < 14; ++i) {
      Press({'E'});
      Rest(130);
    }
    for (int i = 0; i < 14; ++i) {
      Rest(350);
      if (Recognise().screen == GameScreen::kCodeTab) return;
      Press({'Q'});
    }
  }

  // Esc closes a page, and opens the menu when no page is open.
  void GoBack() {
    Press({VK_ESCAPE});
    Rest(700);
    const ULONGLONG start = GetTickCount64();
    while (GetTickCount64() - start < 1500) {
      if (RecogniseScreen(Look(), scale_).screen != GameScreen::kOther) return;
      Rest(150);
    }
  }

  void CloseMenus() {
    for (int i = 0; i < 4; ++i) {
      if (RecogniseScreen(Look(), scale_).screen == GameScreen::kOther) return;
      Press({VK_ESCAPE});
      Rest(1300);
    }
  }

  GameView Recognise() {
    GameView view;
    if (scale_ > 0) view = RecogniseScreen(Look(), scale_);
    // The size can change while the tool runs, so look again at every size.
    if (view.screen == GameScreen::kOther) view = RecogniseScreen(Look(), 0);
    if (view.scale > 0) scale_ = view.scale;
    return view;
  }

  // A code tab is a settings page too.
  bool WaitForScreen(GameScreen wanted, int milliseconds) {
    const ULONGLONG start = GetTickCount64();
    while (GetTickCount64() - start < static_cast<ULONGLONG>(milliseconds)) {
      Rest(120);
      const GameScreen screen = RecogniseScreen(Look(), scale_).screen;
      if (screen == wanted) return true;
      if (wanted == GameScreen::kFullPage && screen == GameScreen::kCodeTab) return true;
    }
    return false;
  }

  // ------------------------------------------------ eyes, hands and brakes

  void CheckEnd() const {
    if (stop_) throw End::kStopped;
    POINT mouse = {};
    if (GetCursorPos(&mouse)) {
      const HMONITOR monitor = MonitorFromPoint(mouse, MONITOR_DEFAULTTONEAREST);
      MONITORINFO info = {};
      info.cbSize = sizeof(info);
      if (GetMonitorInfoW(monitor, &info) && mouse.x <= info.rcMonitor.left + 1 &&
          mouse.y <= info.rcMonitor.top + 1) {
        throw End::kCorner;
      }
    }
    if (!IsWindow(game_)) throw End::kGameClosed;
  }

  void Rest(int milliseconds) const {
    const ULONGLONG end = GetTickCount64() + milliseconds;
    do {
      CheckEnd();
      Sleep(20);
    } while (GetTickCount64() < end);
  }

  bool InFront() const { return GetForegroundWindow() == game_ && !IsIconic(game_); }

  void WaitForGame() {
    // Windows needs a moment to switch.
    for (int i = 0; i < 25 && !InFront(); ++i) Rest(40);
    if (InFront()) return;
    connection_.Send("state paused");
    while (!InFront()) Rest(150);
    Rest(500);
    connection_.Send("state finding");
  }

  // A picture of the game. Never of anything else: the check runs before and
  // after, so a window that comes to the front is not taken for the game.
  GrayImage Look() const {
    CheckEnd();
    if (!InFront()) throw NotInFront();
    RECT rect = {};
    POINT origin = {};
    GetClientRect(game_, &rect);
    ClientToScreen(game_, &origin);
    const int width = rect.right;
    const int height = rect.bottom;
    if (width < 320 || height < 200) throw NotInFront();

    GrayImage image;
    HDC screen = GetDC(nullptr);
    HDC memory = CreateCompatibleDC(screen);
    HBITMAP bitmap = CreateCompatibleBitmap(screen, width, height);
    HGDIOBJ previous = SelectObject(memory, bitmap);
    const BOOL copied = BitBlt(memory, 0, 0, width, height, screen, origin.x, origin.y,
                               SRCCOPY | CAPTUREBLT);
    SelectObject(memory, previous);
    BITMAPINFO info = {};
    info.bmiHeader.biSize = sizeof(info.bmiHeader);
    info.bmiHeader.biWidth = width;
    info.bmiHeader.biHeight = -height;
    info.bmiHeader.biPlanes = 1;
    info.bmiHeader.biBitCount = 32;
    std::vector<uint8_t> colours(static_cast<size_t>(width) * height * 4);
    if (copied && GetDIBits(memory, bitmap, 0, height, colours.data(), &info, DIB_RGB_COLORS)) {
      image.width = width;
      image.height = height;
      image.pixels.resize(static_cast<size_t>(width) * height);
      for (size_t i = 0; i < image.pixels.size(); ++i) {
        const uint8_t* p = &colours[i * 4];
        image.pixels[i] = static_cast<uint8_t>((p[0] + p[1] + p[2]) / 3);
      }
    }
    DeleteObject(bitmap);
    DeleteDC(memory);
    ReleaseDC(nullptr, screen);
    if (!InFront() || image.empty()) throw NotInFront();
    return image;
  }

  void Click(const Spot& spot) const {
    CheckEnd();
    POINT point = {spot.x, spot.y};
    ClientToScreen(game_, &point);
    // Something may lie on top of the game without being in front.
    if (!InFront() || GetAncestor(WindowFromPoint(point), GA_ROOT) != game_) {
      throw NotInFront();
    }
    SetCursorPos(point.x, point.y);
    Sleep(80);
    INPUT input = {};
    input.type = INPUT_MOUSE;
    input.mi.dwFlags = MOUSEEVENTF_LEFTDOWN;
    SendInput(1, &input, sizeof(input));
    Sleep(50);
    input.mi.dwFlags = MOUSEEVENTF_LEFTUP;
    SendInput(1, &input, sizeof(input));
  }

  void Press(const std::vector<int>& keys) const {
    CheckEnd();
    if (!InFront()) throw NotInFront();
    for (int key : keys) SendKey(key, false);
    Sleep(50);
    for (auto key = keys.rbegin(); key != keys.rend(); ++key) SendKey(*key, true);
  }

  void SendKey(int key, bool up) const {
    // Games read the place of a key, which depends on the keyboard language.
    const HKL layout = GetKeyboardLayout(GetWindowThreadProcessId(game_, nullptr));
    INPUT input = {};
    input.type = INPUT_KEYBOARD;
    input.ki.wScan = static_cast<WORD>(MapVirtualKeyExW(key, MAPVK_VK_TO_VSC, layout));
    input.ki.dwFlags = KEYEVENTF_SCANCODE | (up ? KEYEVENTF_KEYUP : 0);
    SendInput(1, &input, sizeof(input));
  }

  Connection connection_;
  std::vector<std::string> codes_;
  struct Answer {
    GrayImage text;
    bool reported;
  };
  std::vector<Answer> answers_;  // answers with an unknown text
  std::atomic<bool> stop_{false};
  HWND game_ = nullptr;
  double scale_ = 0;
  GameView window_;
  ULONGLONG last_code_ = 0;
};

bool IsToken(const std::string& token) {
  return token.size() >= 16 && token.size() <= 128 &&
         std::all_of(token.begin(), token.end(),
                     [](unsigned char c) { return c < 128 && std::isalnum(c); });
}

// Runs on its own thread: Windows shows its question for as long as it takes.
void LaunchHelper(int port, const std::string& token) {
  wchar_t path[MAX_PATH] = L"";
  GetModuleFileNameW(nullptr, path, MAX_PATH);
  const std::string argument = kHelperArgument + std::to_string(port) + ":" + token;
  const std::wstring parameters(argument.begin(), argument.end());
  const HWND game = FindGameWindow();

  CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE);
  SHELLEXECUTEINFOW info = {};
  info.cbSize = sizeof(info);
  info.fMask = SEE_MASK_NOASYNC | SEE_MASK_FLAG_NO_UI;
  info.lpVerb = !game || RunsAsAdministrator(game) ? L"runas" : L"open";
  info.lpFile = path;
  info.lpParameters = parameters.c_str();
  info.nShow = SW_HIDE;
  const BOOL started = ShellExecuteExW(&info);
  const DWORD error = started ? 0 : GetLastError();
  CoUninitialize();
  if (started) return;

  // No helper will ever call, so tell the app from here.
  Connection connection;
  if (connection.Open(port, token)) {
    connection.Send(error == ERROR_CANCELLED ? "error notAllowed" : "error notStarted");
    connection.Send("done");
  }
}

}  // namespace

bool RunCodeHelperIfAsked(const std::vector<std::string>& arguments) {
  for (const std::string& argument : arguments) {
    if (argument.rfind(kHelperArgument, 0) != 0) continue;
    const std::string value = argument.substr(sizeof(kHelperArgument) - 1);
    const size_t colon = value.find(':');
    const int port = std::atoi(value.c_str());
    if (colon != std::string::npos && port > 0 && port < 65536 &&
        IsToken(value.substr(colon + 1))) {
      CodeHelper().Run(port, value.substr(colon + 1));
    }
    return true;
  }
  return false;
}

void RegisterCodeHelperChannel(flutter::BinaryMessenger* messenger) {
  static std::unique_ptr<flutter::MethodChannel<flutter::EncodableValue>> channel;
  channel = std::make_unique<flutter::MethodChannel<flutter::EncodableValue>>(
      messenger, "com.moonstomper.chat/code_helper",
      &flutter::StandardMethodCodec::GetInstance());
  channel->SetMethodCallHandler(
      [](const flutter::MethodCall<flutter::EncodableValue>& call,
         std::unique_ptr<flutter::MethodResult<flutter::EncodableValue>> result) {
        if (call.method_name() == "gameRunning") {
          result->Success(flutter::EncodableValue(FindGameWindow() != nullptr));
          return;
        }
        if (call.method_name() != "launch") {
          result->NotImplemented();
          return;
        }
        int port = 0;
        std::string token;
        if (const auto* arguments = std::get_if<flutter::EncodableMap>(call.arguments())) {
          const auto port_value = arguments->find(flutter::EncodableValue("port"));
          const auto token_value = arguments->find(flutter::EncodableValue("token"));
          if (port_value != arguments->end()) {
            if (const auto* number = std::get_if<int32_t>(&port_value->second)) port = *number;
          }
          if (token_value != arguments->end()) {
            if (const auto* text = std::get_if<std::string>(&token_value->second)) token = *text;
          }
        }
        if (port <= 0 || port > 65535 || !IsToken(token)) {
          result->Error("bad_arguments", "A port and a token are needed.");
          return;
        }
        std::thread(LaunchHelper, port, token).detach();
        result->Success();
      });
}
