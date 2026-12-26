#include "live.hpp"

namespace fs {

namespace {

/** How long everything must stay good before the shot, unless the app says otherwise. */
constexpr float kHold = 0.6f;
/** What "good" means. */
constexpr float kSteady = 0.5f, kSharp = 0.7f, kConfident = 0.5f, kMostTilt = 48.f;
/** The page's longer extent in the frame: below this it is too far away. */
constexpr float kFillPage = 0.5f, kFillCard = 0.42f;
/** Tilt from which a flatter view is asked for, degrees. */
constexpr float kTilted = 34.f;
/** Mean brightness of a page: too dark to read; dark, and the camera asks for light too. */
constexpr float kDark = 40.f, kDim = 75.f;
/** Print must be this quiet before the shot, seconds: no hand or turning leaf over the page. */
constexpr double kQuiet = 0.25;
/**
 * Likeness of two imprints. On the SmartDoc pages (fs_test prints) the same page scores 0.78 and more
 * within a clip and mostly above 0.85 on another table, 99 % of different pages less than 0.43.
 * `kOther`: another page in any case. `kSamePage`: what a page must reach to count as the one just
 * photographed once something has come between (a hand, a turning leaf, the outline was lost).
 */
constexpr float kUnchanged = 0.7f, kOther = 0.45f, kSamePage = 0.68f;
/** Frames in a row that must show another page. */
constexpr int kOtherFrames = 3;
/** After the page has been out of view for this long, the next one counts as new even if it is the same. */
constexpr double kGone = 1.5;
/** Out of view for this long, it may have been exchanged. */
constexpr double kLost = 0.15;
/** A hint must be right for this long before it replaces another. */
constexpr double kHintDelay = 0.3;
/** Time in which a correction of the drawn outline is played out. */
constexpr double kGlide = 0.012;

}  // namespace

Pt Live::View::up(Pt p) const {
  switch (rotation) {
    case 90: p = {h - p.y, p.x}; break;
    case 180: p = {w - p.x, h - p.y}; break;
    case 270: p = {p.y, w - p.x}; break;
    default: break;
  }
  return p * (1.f / longest);
}

Pt Live::View::back(Pt p) const {
  p = p * longest;
  switch (rotation) {
    case 90: return {p.y, h - p.x};
    case 180: return {w - p.x, h - p.y};
    case 270: return {w - p.y, p.x};
    default: return p;
  }
}

void Live::setOptions(const fs_live_options& options) {
  const std::lock_guard<std::mutex> hold(lock_);
  if (options.find.detect != options_.find.detect || options.auto_capture != options_.auto_capture) progress_ = 0;
  options_ = options;
}

void Live::reset() {
  const std::lock_guard<std::mutex> hold(lock_);
  tracker_.reset();
  last_ = {};
  time_ = -1;
  best_ = 0;
  hint_ = next_ = FS_HINT_SEARCHING;
  progress_ = 0;
  // What was photographed last is remembered: the camera also rests while the user looks at the scan,
  // and the page that still lies there must not be taken a second time when it starts again.
  disturbed_ = true;
  gone_ = 0;
  different_ = 0;
  anchor_.clear();
  now_.clear();
  shownTime_ = shownStep_ = -1;
}

/** Mean brightness and focus of the page, on the camera's own pixels. `page` in buffer pixels. */
void Live::measure(const fs_image& image, const Quad& page, float& luma, float& sharpness) const {
  const Homography h = unitSquareTo(page);
  constexpr int across = 72, down = 56;
  double sum = 0, energy = 0;
  int n = 0;
  for (int y = 0; y < down; y++) {
    for (int x = 0; x < across; x++) {
      const Pt p = h.map(0.06f + 0.88f * (float(x) + 0.5f) / float(across), 0.06f + 0.88f * (float(y) + 0.5f) / float(down));
      const int px = int(p.x), py = int(p.y);
      if (px < 1 || py < 1 || px >= image.width - 1 || py >= image.height - 1) continue;
      const uint8_t* c = image.y + size_t(py) * size_t(image.y_stride) + px;
      const int lap = 4 * c[0] - c[-1] - c[1] - c[-image.y_stride] - c[image.y_stride];
      sum += c[0];
      energy += double(lap) * lap;
      n++;
    }
  }
  if (n < 200) {
    luma = 128;
    sharpness = 0;
    return;
  }
  luma = float(sum / n);
  sharpness = float(std::sqrt(energy / n) / std::max(8.0, sum / n) * 100);
}

fs_hint Live::hintFor(const fs_live_result& r, const fs_camera_state& camera, float fill, float tilt, bool cutOff) const {
  const bool dark = !camera.torch && (r.luma < kDark || (camera.low_light && r.luma < kDim));
  if (!r.visible) return dark ? FS_HINT_TOO_DARK : FS_HINT_SEARCHING;
  if (dark) return FS_HINT_TOO_DARK;
  if (cutOff) return FS_HINT_MOVE_BACK;
  // A hint that is up stays until its reason is clearly gone; on the threshold it would flicker.
  const float near = (options_.find.detect == FS_DETECT_CARD ? kFillCard : kFillPage) + (hint_ == FS_HINT_MOVE_CLOSER ? 0.03f : 0.f);
  if (fill < near) return FS_HINT_MOVE_CLOSER;
  if (tilt > kTilted - (hint_ == FS_HINT_TILT ? 4.f : 0.f)) return FS_HINT_TILT;
  if (r.stability < kSteady || !camera.focused) return FS_HINT_HOLD_STILL;
  return FS_HINT_READY;
}

/** The corner nearest the top left first, without flipping to and fro on a page lying askew. */
Quad Live::ordered(const Quad& q) {
  size_t best = size_t(first_);
  for (size_t i = 0; i < 4; i++)
    if (q[i].x + q[i].y < q[best].x + q[best].y - 0.02f) best = i;
  first_ = int(best);
  return {q[best], q[(best + 1) & 3], q[(best + 2) & 3], q[(best + 3) & 3]};
}

void Live::process(const fs_image& image, int rotation, double time, const fs_camera_state& camera, fs_live_result& out) {
  fs_options find;
  fs_quad prior{};
  bool guided = false;
  View view;
  {
    const std::lock_guard<std::mutex> hold(lock_);
    view.rotation = ((rotation % 360) + 360) % 360;
    view.w = float(image.width);
    view.h = float(image.height);
    view.longest = std::max(view.w, view.h);
    if (view_.w > 0 && (view.rotation != view_.rotation || view.w * view_.h != view.h * view_.w)) tracker_.reset();
    view_ = view;
    find = options_.find;
    if (tracker_.visible()) {
      const Quad q = tracker_.predict(time);
      for (size_t i = 0; i < 4; i++) {
        const Pt p = view.back(q[i]);
        prior.x[i] = p.x;
        prior.y[i] = p.y;
      }
      prior.confidence = tracker_.confidence();
      guided = true;
    }
  }

  fs_quad found{};
  const bool any = finder_.find(image, find, guided ? &prior : nullptr, found);
  Quad up;
  for (size_t i = 0; i < 4; i++) up[i] = view.up({found.x[i], found.y[i]});

  const std::lock_guard<std::mutex> hold(lock_);
  const float dt = time_ >= 0 ? float(clamp(time - time_, 0.0, 0.2)) : 0.f;
  time_ = time;
  const Quad tidy = any ? orderQuad(up) : up;
  tracker_.update(any ? &tidy : nullptr, found.confidence, time);

  out = {};
  out.visible = tracker_.visible();
  if (any && (last_.confidence <= 0 || found.confidence >= 0.5f * last_.confidence || !out.visible)) last_ = found;
  Quad page = tracker_.quad();
  float fill = 0;
  if (out.visible) {
    out.stability = tracker_.stability();
    const Quad q = ordered(page);
    const float w = view.width() / view.longest, h = view.height() / view.longest;
    float x0 = 1e9f, x1 = -1e9f, y0 = 1e9f, y1 = -1e9f;
    out.quad = last_;
    for (size_t i = 0; i < 4; i++) {
      out.quad.x[i] = q[i].x / w;
      out.quad.y[i] = q[i].y / h;
      x0 = std::min(x0, out.quad.x[i]);
      x1 = std::max(x1, out.quad.x[i]);
      y0 = std::min(y0, out.quad.y[i]);
      y1 = std::max(y1, out.quad.y[i]);
    }
    out.quad.confidence = tracker_.confidence();
    fill = std::max(std::min(1.f, x1) - std::max(0.f, x0), std::min(1.f, y1) - std::max(0.f, y0));
    if (x0 < -0.012f || y0 < -0.012f || x1 > 1.012f || y1 > 1.012f) out.quad.cut_off = 1;
  }

  // Brightness and focus of the page itself, or of the middle of the frame while there is none.
  Quad area;
  for (size_t i = 0; i < 4; i++) area[i] = out.visible ? view.back(page[i]) : Pt{view.w * (i == 1 || i == 2 ? 0.85f : 0.15f), view.h * (i >= 2 ? 0.85f : 0.15f)};
  measure(image, area, out.luma, out.sharpness);
  if (bestOf_ != tracker_.generation()) {
    bestOf_ = tracker_.generation();
    best_ = 0;
  }
  best_ = std::max(out.sharpness, best_ * std::exp(-dt / 2.5f));

  // What is printed on it, to notice a hand, a turning leaf, the next page.
  if (out.visible) {
    const float k = 1.f / float(finder_.frame().factor);
    Quad small;
    for (size_t i = 0; i < 4; i++) small[i] = area[i] * k - Pt{0.5f, 0.5f};
    takeImprint(finder_.frame(), small, now_);
    if (anchor_.empty() || likeness(now_, anchor_, false) < kUnchanged) {
      std::swap(anchor_, now_);
      anchorTime_ = time;
      now_ = anchor_;
    }
  } else {
    anchor_.clear();
  }

  const fs_hint hint = hintFor(out, camera, fill, out.quad.tilt, out.quad.cut_off != 0);
  if (hint != next_) {
    next_ = hint;
    nextSince_ = time;
  }
  // The first outline and its loss are told at once; everything else has to last a moment.
  if (hint != hint_ && (time - nextSince_ >= kHintDelay || hint_ == FS_HINT_SEARCHING)) hint_ = hint;
  out.hint = hint_;

  const bool good = out.visible && hint == FS_HINT_READY && tracker_.confidence() >= kConfident && out.quad.tilt < kMostTilt && out.sharpness >= kSharp * best_ && time - anchorTime_ >= kQuiet;
  capture(good, dt, out);
}

/** Countdown to the shot, and the wait for another page after it. */
void Live::capture(bool good, float dt, fs_live_result& out) {
  if (waiting_) {
    if (!out.visible) {
      gone_ += dt;
      different_ = 0;
      if (gone_ >= kLost) disturbed_ = true;
      if (gone_ >= kGone) waiting_ = false;
    } else {
      gone_ = 0;
      if (shot_.empty()) {
        // The photo was taken without an outline: whatever shows up now is new.
        waiting_ = false;
      } else {
        const float same = likeness(now_, shot_, true);
        if (same < kOther) disturbed_ = true;  // (one frame is enough: a leaf turns quickly)
        different_ = time_ - anchorTime_ >= kQuiet && same < (disturbed_ ? kSamePage : kOther) ? different_ + 1 : 0;
        if (different_ >= kOtherFrames) waiting_ = false;
      }
    }
  }
  const float seconds = options_.hold_seconds > 0 ? options_.hold_seconds : kHold;
  if (!options_.auto_capture || waiting_ || !out.visible) progress_ = 0;
  else if (good) progress_ += dt / seconds;
  else progress_ = std::max(0.f, progress_ - dt / 0.2f);
  if (progress_ >= 1.f) {
    out.fire = 1;
    progress_ = 1;
    waitForChange();
    shot_ = now_;
  }
  out.progress = std::min(1.f, progress_);
  out.waiting_for_change = waiting_;
}

void Live::waitForChange() {
  waiting_ = true;
  disturbed_ = false;
  gone_ = 0;
  different_ = 0;
}

void Live::shotTaken() {
  const std::lock_guard<std::mutex> hold(lock_);
  waitForChange();
  progress_ = 0;
  if (tracker_.visible() && !now_.empty()) shot_ = now_;
  else shot_.clear();
}

float Live::outline(double time, float corners[8]) {
  const std::lock_guard<std::mutex> hold(lock_);
  Quad q;
  const float opacity = tracker_.at(time, q);
  if (opacity <= 0 || view_.w <= 0) {
    shownTime_ = -1;
    return 0;
  }
  // A new detection moves the target a little. Play that out over the next frames instead of jumping,
  // and only that: the movement itself is not delayed.
  if (shownTime_ >= 0 && time >= shownTime_ && time - shownTime_ < 0.15) {
    const float left = float(std::exp(-(time - shownTime_) / kGlide));
    if (shownStep_ != time_) {
      Quad before;
      const bool known = tracker_.at(shownTime_, before) > 0;
      for (size_t i = 0; i < 4; i++) offset_[i] = known ? shown_[i] - before[i] : Pt{};
      // corners may have been renamed when another outline was taken
      if (known && cornerDistance(shown_, before) < 0.5f * dist(offset_[0], {})) offset_ = {};
    }
    for (Pt& p : offset_) p = p * left;
  } else {
    offset_ = {};
  }
  for (size_t i = 0; i < 4; i++) shown_[i] = q[i] + offset_[i];
  shownTime_ = time;
  shownStep_ = time_;
  const float w = view_.width() / view_.longest, h = view_.height() / view_.longest;
  for (size_t i = 0; i < 4; i++) {
    corners[2 * i] = shown_[i].x / w;
    corners[2 * i + 1] = shown_[i].y / h;
  }
  return opacity;
}

}  // namespace fs

struct fs_live {
  fs::Live impl;
};

extern "C" {

fs_live* fs_live_create(void) { return new fs_live(); }
void fs_live_destroy(fs_live* live) { delete live; }
void fs_live_set_options(fs_live* live, const fs_live_options* options) { live->impl.setOptions(*options); }
void fs_live_reset(fs_live* live) { live->impl.reset(); }
void fs_live_shot_taken(fs_live* live) { live->impl.shotTaken(); }

void fs_live_process(fs_live* live, const fs_image* image, int rotation, double time, const fs_camera_state* camera, fs_live_result* out) {
  const fs_camera_state unknown{1, 0, 0};
  live->impl.process(*image, rotation, time, camera ? *camera : unknown, *out);
}

float fs_live_outline(fs_live* live, double time, float corners[8]) { return live->impl.outline(time, corners); }
}
