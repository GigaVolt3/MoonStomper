#include "game_vision.h"

#include <algorithm>
#include <cmath>

#include "game_icons.h"

namespace {

// Icons are compared at half size: fast, and small shifts do not matter.
constexpr double kWorkSize = 0.5;
constexpr double kGoodScore = 0.80;
constexpr double kSureScore = 0.92;
constexpr double kMenuVoiceSize = 0.9;

struct Area {
  double left, top, right, bottom;  // parts of the picture, 0 to 1
};

struct Match {
  double score = 0;
  double x = 0;
  double y = 0;
  double scale = 0;
  bool good() const { return score >= kGoodScore; }
};

// Shrinks or grows part of an image. Averages when it shrinks.
GrayImage Resample(const GrayImage& source, double left, double top, double factor,
                   int width, int height) {
  GrayImage out;
  if (width <= 0 || height <= 0) return out;
  out.width = width;
  out.height = height;
  out.pixels.resize(static_cast<size_t>(width) * height);
  const double step = 1.0 / factor;
  for (int y = 0; y < height; ++y) {
    const double from_y = top + y * step;
    const int y0 = std::clamp(static_cast<int>(from_y), 0, source.height - 1);
    const int y1 = std::clamp(static_cast<int>(std::ceil(from_y + step)), y0 + 1, source.height);
    for (int x = 0; x < width; ++x) {
      const double from_x = left + x * step;
      const int x0 = std::clamp(static_cast<int>(from_x), 0, source.width - 1);
      const int x1 = std::clamp(static_cast<int>(std::ceil(from_x + step)), x0 + 1, source.width);
      double sum = 0;
      double weight = 0;
      for (int sy = y0; sy < y1; ++sy) {
        const double wy = std::min(sy + 1.0, from_y + step) - std::max<double>(sy, from_y);
        if (wy <= 0) continue;
        for (int sx = x0; sx < x1; ++sx) {
          const double wx = std::min(sx + 1.0, from_x + step) - std::max<double>(sx, from_x);
          if (wx <= 0) continue;
          sum += source.At(sx, sy) * wx * wy;
          weight += wx * wy;
        }
      }
      out.pixels[static_cast<size_t>(y) * width + x] =
          static_cast<uint8_t>(weight > 0 ? sum / weight + 0.5 : source.At(x0, y0));
    }
  }
  return out;
}

GrayImage IconImage(const IconData& icon) {
  GrayImage full;
  full.width = icon.width;
  full.height = icon.height;
  full.pixels.assign(icon.pixels, icon.pixels + static_cast<size_t>(icon.width) * icon.height);
  return full;
}

GrayImage SmallIcon(const IconData& icon) {
  return Resample(IconImage(icon), 0, 0, kWorkSize, static_cast<int>(icon.width * kWorkSize),
                  static_cast<int>(icon.height * kWorkSize));
}

// Normalised cross correlation of `icon` with every place in `image`.
Match BestPlace(const GrayImage& image, const GrayImage& icon) {
  Match best;
  const int w = icon.width;
  const int h = icon.height;
  const int count = w * h;
  if (image.width < w || image.height < h) return best;

  double icon_mean = 0;
  for (uint8_t p : icon.pixels) icon_mean += p;
  icon_mean /= count;
  std::vector<float> icon_part(count);
  double icon_energy = 0;
  for (int i = 0; i < count; ++i) {
    icon_part[i] = static_cast<float>(icon.pixels[i] - icon_mean);
    icon_energy += icon_part[i] * icon_part[i];
  }
  if (icon_energy <= 0) return best;

  // Running sums give the mean and spread of any rectangle at once.
  const int stride = image.width + 1;
  std::vector<int64_t> sum(static_cast<size_t>(stride) * (image.height + 1), 0);
  std::vector<int64_t> squares(sum.size(), 0);
  for (int y = 0; y < image.height; ++y) {
    int64_t row = 0;
    int64_t row_squares = 0;
    for (int x = 0; x < image.width; ++x) {
      const int p = image.At(x, y);
      row += p;
      row_squares += p * p;
      const size_t at = static_cast<size_t>(y + 1) * stride + x + 1;
      sum[at] = sum[at - stride] + row;
      squares[at] = squares[at - stride] + row_squares;
    }
  }
  const auto rect = [&](const std::vector<int64_t>& t, int x, int y) {
    const size_t a = static_cast<size_t>(y) * stride + x;
    const size_t b = static_cast<size_t>(y + h) * stride + x;
    return static_cast<double>(t[b + w] - t[b] - t[a + w] + t[a]);
  };

  // A flat area can only match by accident.
  const double least_energy = 36.0 * count;
  for (int y = 0; y + h <= image.height; ++y) {
    for (int x = 0; x + w <= image.width; ++x) {
      const double total = rect(sum, x, y);
      const double energy = rect(squares, x, y) - total * total / count;
      if (energy < least_energy) continue;
      float cross = 0;
      for (int iy = 0; iy < h; ++iy) {
        const uint8_t* line = &image.pixels[static_cast<size_t>(y + iy) * image.width + x];
        const float* part = &icon_part[static_cast<size_t>(iy) * w];
        for (int ix = 0; ix < w; ++ix) cross += part[ix] * line[ix];
      }
      const double score = cross / std::sqrt(energy * icon_energy);
      if (score > best.score) {
        best.score = score;
        best.x = x;
        best.y = y;
      }
    }
  }
  return best;
}

Match FindAtScale(const GrayImage& image, const IconData& icon, const Area& area, double scale) {
  const double factor = kWorkSize / scale;
  const double left = area.left * image.width;
  const double top = area.top * image.height;
  const GrayImage part =
      Resample(image, left, top, factor,
               static_cast<int>((area.right - area.left) * image.width * factor),
               static_cast<int>((area.bottom - area.top) * image.height * factor));
  const GrayImage small_icon = SmallIcon(icon);
  Match match = BestPlace(part, small_icon);
  match.x = left + (match.x + small_icon.width / 2.0) / factor;
  match.y = top + (match.y + small_icon.height / 2.0) / factor;
  match.scale = scale;
  return match;
}

// The interface size is not the same on every screen, so try the likely ones
// first and then the whole range.
std::vector<double> ScalesToTry(const GrayImage& image) {
  std::vector<double> scales = {image.width / 1920.0, image.height / 1200.0,
                                image.height / 1080.0};
  for (double s = 0.5; s < 2.6; s *= 1.05) scales.push_back(s);
  return scales;
}

Match FindIcon(const GrayImage& image, const IconData& icon, const Area& area,
               const std::vector<double>& scales) {
  Match best;
  for (double scale : scales) {
    const Match match = FindAtScale(image, icon, area, scale);
    if (match.score > best.score) best = match;
    if (best.score >= kSureScore) break;
  }
  return best;
}

Spot At(double x, double y) {
  return {static_cast<int>(std::lround(x)), static_cast<int>(std::lround(y))};
}

bool IconStillThere(const GrayImage& image, const IconData& icon, const Spot& spot,
                    double scale) {
  if (image.empty()) return false;
  const double half_w = icon.width * scale / 2 + 6;
  const double half_h = icon.height * scale / 2 + 6;
  const Area area = {std::max(0.0, (spot.x - half_w) / image.width),
                     std::max(0.0, (spot.y - half_h) / image.height),
                     std::min(1.0, (spot.x + half_w) / image.width),
                     std::min(1.0, (spot.y + half_h) / image.height)};
  return FindAtScale(image, icon, area, scale).good();
}

// Two arrow buttons right under each other near the top of the page. They also
// show through the dimmed page behind the code window.
Match FindCodeButton(const GrayImage& image, const std::vector<double>& scales) {
  const Match arrow = FindIcon(image, kArrowIcon, {0.35, 0.16, 0.75, 0.255}, scales);
  if (!arrow.good()) return {};
  const Spot second = At(arrow.x, arrow.y + 67.5 * arrow.scale);
  return IconStillThere(image, kArrowIcon, second, arrow.scale) ? arrow : Match{};
}

GameView Recognise(const GrayImage& image, const std::vector<double>& scales) {
  GameView view;
  const Match button = FindCodeButton(image, scales);
  if (button.good()) {
    // The code window has a voice button on the left of its text field. Other
    // windows look the same, but not on top of this page.
    const Match voice =
        FindIcon(image, kVoiceIcon, {0.15, 0.38, 0.55, 0.64}, {button.scale});
    view.scale = button.scale;
    if (voice.good()) {
      view.screen = GameScreen::kCodeWindow;
      view.icon = At(voice.x, voice.y);
      view.target = At(voice.x + 276 * voice.scale, voice.y);
      view.confirm = At(voice.x + 420 * voice.scale, voice.y + 159 * voice.scale);
    } else {
      view.screen = GameScreen::kCodeTab;
      view.icon = view.target = At(button.x, button.y);
    }
    return view;
  }

  // The Esc menu has the same voice button, a little smaller, at its search
  // field, and a gear at the right edge.
  std::vector<double> menu_scales;
  for (double scale : scales) menu_scales.push_back(scale * kMenuVoiceSize);
  const Match search = FindIcon(image, kVoiceIcon, {0.5, 0.1, 0.9, 0.4}, menu_scales);
  if (search.good()) {
    const double scale = search.scale / kMenuVoiceSize;
    const Match gear = FindIcon(image, kGearIcon, {0.93, 0.25, 1.0, 0.7}, {scale});
    if (gear.good()) {
      view.screen = GameScreen::kMenu;
      view.scale = scale;
      view.icon = view.target = At(gear.x, gear.y);
      return view;
    }
  }

  const Match back = FindIcon(image, kBackIcon, {0.88, 0.0, 1.0, 0.13}, scales);
  if (back.good()) {
    view.screen = GameScreen::kFullPage;
    view.scale = back.scale;
    view.icon = view.target = At(back.x, back.y);
  }
  return view;
}

}  // namespace

GameView RecogniseScreen(const GrayImage& image, double known_scale) {
  if (image.empty()) return {};
  if (known_scale > 0) return Recognise(image, {known_scale});
  return Recognise(image, ScalesToTry(image));
}

GrayImage CropImage(const GrayImage& image, int left, int top, int right, int bottom) {
  left = std::clamp(left, 0, image.width);
  right = std::clamp(right, left, image.width);
  top = std::clamp(top, 0, image.height);
  bottom = std::clamp(bottom, top, image.height);
  GrayImage out;
  out.width = right - left;
  out.height = bottom - top;
  out.pixels.reserve(static_cast<size_t>(out.width) * out.height);
  for (int y = top; y < bottom; ++y) {
    const auto row = image.pixels.begin() + static_cast<ptrdiff_t>(y) * image.width;
    out.pixels.insert(out.pixels.end(), row + left, row + right);
  }
  return out;
}

bool IsCodeWindowOpen(const GrayImage& image, const GameView& code_window) {
  return IconStillThere(image, kVoiceIcon, code_window.icon, code_window.scale);
}

bool IsCodeTabOpen(const GrayImage& image, const GameView& code_tab) {
  return IconStillThere(image, kArrowIcon, code_tab.icon, code_tab.scale);
}

bool HasAnswerBar(const GrayImage& image, double scale) {
  if (image.empty()) return false;
  const int left = static_cast<int>(image.width * 0.42);
  const int right = static_cast<int>(image.width * 0.58);
  const int needed = std::max(6, static_cast<int>(14 * scale));
  int dark_rows = 0;
  int bright_pixels = 0;
  for (int y = static_cast<int>(image.height * 0.10); y < image.height * 0.30; ++y) {
    int64_t sum = 0;
    int bright = 0;
    for (int x = left; x < right; ++x) {
      const int p = image.At(x, y);
      sum += p;
      if (p > 170) ++bright;
    }
    if (sum < static_cast<int64_t>(120) * (right - left)) {
      ++dark_rows;
      bright_pixels += bright;
      // Dark rows alone could be anything. The bar also has white text.
      if (dark_rows >= needed && bright_pixels > dark_rows * 3) return true;
    } else {
      dark_rows = 0;
      bright_pixels = 0;
    }
  }
  return false;
}

bool IsAnswerGone(const GrayImage& image) {
  int bright = 0;
  for (int y = static_cast<int>(image.height * 0.10); y < image.height * 0.30; ++y)
    for (int x = static_cast<int>(image.width * 0.3); x < image.width * 0.7; ++x)
      if (image.At(x, y) > 150) ++bright;
  return bright < 40;
}

GrayImage NewAnswerText(const GrayImage& before, const GrayImage& now) {
  if (before.empty() || before.width != now.width || before.height != now.height) return {};
  const int x0 = static_cast<int>(now.width * 0.15);
  const int x1 = static_cast<int>(now.width * 0.85);
  const int y0 = static_cast<int>(now.height * 0.08);
  const int y1 = static_cast<int>(now.height * 0.32);
  int left = x1, right = x0, top = y1, bottom = y0, count = 0;
  for (int y = y0; y < y1; ++y) {
    int in_row = 0;
    int row_left = x1, row_right = x0;
    for (int x = x0; x < x1; ++x) {
      if (now.At(x, y) > 165 && before.At(x, y) < 130) {
        ++in_row;
        row_left = std::min(row_left, x);
        row_right = std::max(row_right, x);
      }
    }
    if (in_row < 3) continue;
    count += in_row;
    left = std::min(left, row_left);
    right = std::max(right, row_right);
    top = std::min(top, y);
    bottom = std::max(bottom, y);
  }
  // One line of text: wide, not high.
  if (count < 120 || right - left < 40 || bottom - top > now.height * 0.09) return {};
  return CropImage(now, left - 2, top - 2, right + 3, bottom + 3);
}

double AnswerLikeness(const GrayImage& a, const GrayImage& b) {
  if (a.empty() || b.empty()) return 0;
  const double shape_a = static_cast<double>(a.width) / a.height;
  const double shape_b = static_cast<double>(b.width) / b.height;
  if (std::abs(shape_a - shape_b) > 0.08 * std::max(shape_a, shape_b)) return 0;
  const int height = 14;
  const int width = static_cast<int>(height * (shape_a + shape_b) / 2);
  const auto fit = [&](const GrayImage& image) {
    // Both sides are stretched to the same size, so work on each axis.
    GrayImage out;
    out.width = width;
    out.height = height;
    out.pixels.resize(static_cast<size_t>(width) * height);
    for (int y = 0; y < height; ++y) {
      const int sy0 = y * image.height / height;
      const int sy1 = std::max(sy0 + 1, (y + 1) * image.height / height);
      for (int x = 0; x < width; ++x) {
        const int sx0 = x * image.width / width;
        const int sx1 = std::max(sx0 + 1, (x + 1) * image.width / width);
        int sum = 0;
        for (int sy = sy0; sy < sy1; ++sy)
          for (int sx = sx0; sx < sx1; ++sx) sum += image.At(sx, sy);
        out.pixels[static_cast<size_t>(y) * width + x] =
            static_cast<uint8_t>(sum / ((sy1 - sy0) * (sx1 - sx0)));
      }
    }
    return out;
  };
  return BestPlace(fit(a), fit(b)).score;
}

KnownAnswer RecogniseAnswer(const GrayImage& answer) {
  const struct {
    KnownAnswer answer;
    const IconData& text;
  } known[] = {{KnownAnswer::kAlreadyUsed, kAlreadyUsedText},
               {KnownAnswer::kNotFound, kNotFoundText},
               {KnownAnswer::kTooOften, kTooOftenText}};
  KnownAnswer best = KnownAnswer::kNone;
  double best_score = 0.6;
  for (const auto& entry : known) {
    const double score = AnswerLikeness(answer, IconImage(entry.text));
    if (score > best_score) {
      best_score = score;
      best = entry.answer;
    }
  }
  return best;
}
