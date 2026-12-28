#ifndef RUNNER_GAME_VISION_H_
#define RUNNER_GAME_VISION_H_

#include <cstdint>
#include <string>
#include <vector>

// Finds the screens of Where Winds Meet in a picture of the game window.
// It looks for icons, not words, so it works in every game language.

struct GrayImage {
  int width = 0;
  int height = 0;
  std::vector<uint8_t> pixels;
  uint8_t At(int x, int y) const { return pixels[static_cast<size_t>(y) * width + x]; }
  bool empty() const { return pixels.empty(); }
};

struct Spot {
  int x = 0;
  int y = 0;
};

enum class GameScreen {
  kOther,       // the world, a loading screen, anything unknown
  kMenu,        // the Esc menu
  kFullPage,    // a page with a back arrow: settings, but maybe also another one
  kCodeTab,     // settings, on the tab with the code button
  kCodeWindow,  // the window that takes a code
};

struct GameView {
  GameScreen screen = GameScreen::kOther;
  double scale = 0;  // size of the game's interface, 1 at 1920x1200
  Spot icon;         // the icon that was recognised
  Spot target;       // where to click to get one step further
  Spot confirm;      // only for kCodeWindow
};

// `known_scale` is the scale of an earlier view, or 0.
GameView RecogniseScreen(const GrayImage& image, double known_scale);

// Quick checks for a screen that was recognised before.
bool IsCodeWindowOpen(const GrayImage& image, const GameView& code_window);
bool IsCodeTabOpen(const GrayImage& image, const GameView& code_tab);

// The dark bar with the game's answer over the bright settings page.
bool HasAnswerBar(const GrayImage& image, double scale);

// With the code window open: true once an earlier answer has faded away.
bool IsAnswerGone(const GrayImage& image);

// The text that appeared since `before` while the code window stayed open.
// Empty when there is none.
GrayImage NewAnswerText(const GrayImage& before, const GrayImage& now);

// 0 to 1: how much two answers look the same.
double AnswerLikeness(const GrayImage& a, const GrayImage& b);

enum class KnownAnswer { kNone, kAlreadyUsed, kNotFound, kTooOften };
// Only knows the English texts. Other languages give kNone.
KnownAnswer RecogniseAnswer(const GrayImage& answer);

GrayImage CropImage(const GrayImage& image, int left, int top, int right, int bottom);

#endif  // RUNNER_GAME_VISION_H_
