#include "tracker.hpp"

namespace fs {

namespace {

/** Confidence below which a detection says nothing. */
constexpr float kKeep = 0.28f;
/** One detection this clear is enough. */
constexpr float kSure = 0.8f;
/** What a detection is worth on the way to showing an outline; at 1 it is shown. */
inline float worthOf(float confidence) { return ramp(confidence, 0.25f, 0.65f); }
/** An outline without a detection is dropped after this long, and fades for the last part of it. */
constexpr double kDrop = 0.2, kFade = 0.12;
constexpr double kAppear = 0.1;
/** Detections in a row that another outline needs before it replaces the present one. */
constexpr int kVotes = 3;
/** Two outlines closer than this are the same one, seen again. */
constexpr float kSame = 0.035f;
/** The outline is carried past the last analysed frame for at most this long. */
constexpr double kAhead = 0.09;
/** Window over which the outline must keep its place. */
constexpr double kStillWindow = 0.3;
/** Movement within that window (share of the longest side): none, too much. */
constexpr float kStill = 0.006f, kMoving = 0.022f;

/** The corners of `q`, started so that they match those of `like`. */
Quad matched(const Quad& q, const Quad& like) {
  size_t best = 0;
  float least = 1e9f;
  for (size_t s = 0; s < 4; s++) {
    float d = 0;
    for (size_t i = 0; i < 4; i++) d += dist(q[(i + s) & 3], like[i]);
    if (d < least) {
      least = d;
      best = s;
    }
  }
  return {q[best], q[(best + 1) & 3], q[(best + 2) & 3], q[(best + 3) & 3]};
}

float farthest(const Quad& a, const Quad& b) {
  float d = 0;
  for (size_t i = 0; i < 4; i++) d = std::max(d, dist(a[i], b[i]));
  return d;
}

float mix(float a, float b, float t) { return a + (b - a) * t; }

}  // namespace

void Tracker::reset() {
  const int generation = generation_ + 1;
  *this = Tracker();
  generation_ = generation;
}

Quad Tracker::predict(double time) const {
  const float dt = float(clamp(time - time_, 0.0, kAhead));
  Quad q = quad_;
  for (size_t i = 0; i < 4; i++) q[i] = q[i] + speed_[i] * dt;
  return q;
}

void Tracker::start(const Quad& q, float confidence, double time) {
  if (!visible_) count_ = 0;
  since_ = time;
  visible_ = true;
  quad_ = q;
  speed_ = {};
  confidence_ = confidence;
  stability_ = 0;
  time_ = seen_ = time;
  rival_ = {};
  generation_++;
}

void Tracker::follow(const Quad& found, float confidence, double time) {
  const float dt = float(clamp(time - time_, 0.001, 0.25));
  const Quad guess = predict(time);
  const Quad m = matched(found, guess);

  // What all corners do together: shift, turn and scale (least squares, corners as complex numbers).
  const Pt mid = centre(guess);
  Pt shift{0, 0};
  std::array<Pt, 4> e;
  for (size_t i = 0; i < 4; i++) {
    e[i] = m[i] - guess[i];
    shift = shift + e[i] * 0.25f;
  }
  float re = 0, im = 0, size = 0;
  for (size_t i = 0; i < 4; i++) {
    const Pt z = guess[i] - mid, d = e[i] - shift;
    re += z.x * d.x + z.y * d.y;
    im += z.x * d.y - z.y * d.x;
    size += z.x * z.x + z.y * z.y;
  }
  re /= std::max(size, 1e-6f);
  im /= std::max(size, 1e-6f);
  std::array<Pt, 4> common, own;
  float most = 0, stray = 0;
  for (size_t i = 0; i < 4; i++) {
    const Pt z = guess[i] - mid;
    common[i] = shift + Pt{z.x * re - z.y * im, z.x * im + z.y * re};
    own[i] = e[i] - common[i];
    most = std::max(most, std::hypot(common[i].x, common[i].y));
    stray = std::max(stray, std::hypot(own[i].x, own[i].y));
  }

  // The gains follow what a detection is worth: it is good to `noise_`, so a surprise of that size
  // is damped and a much larger one is the phone moving.
  // Noise comes and goes from frame to frame; a corner that is off the same way again is moving.
  float square = 0, again = 0;
  for (size_t i = 0; i < 4; i++) {
    square += (own[i].x * own[i].x + own[i].y * own[i].y) / 4;
    again += (own[i].x * stray_[i].x + own[i].y * stray_[i].y) / 4;
  }
  stray_ = own;
  square_ = mix(square_, std::min(square, 4e-5f), 0.1f);
  again_ = mix(again_, clamp(again, -4e-5f, 4e-5f), 0.1f);
  const float noise = clamp(std::sqrt(std::max(0.f, square_ - std::max(0.f, again_))), 0.0003f, 0.003f);
  const float frames = clamp(dt * 30.f, 0.5f, 4.f);
  const auto over = [&](float g) { return 1.f - std::pow(1.f - g, frames); };
  const float gain = over(mix(0.5f, 0.92f, ramp(most / noise, 1.f, 5.f)));
  const float single = over(mix(0.4f, 0.9f, ramp(stray / noise, 1.5f, 6.f)));
  const auto turn = [](float g) { return g * g / (2.f - g); };
  // One corner leaping is a side found anew, not a movement to carry on.
  const float leap = 1.f - ramp(stray, 0.006f, 0.014f);

  Quad next;
  for (size_t i = 0; i < 4; i++) {
    next[i] = guess[i] + common[i] * gain + own[i] * single;
    speed_[i] = speed_[i] + common[i] * (turn(gain) / dt) + own[i] * (leap * turn(single) / dt);
  }
  if (isConvex(next)) quad_ = next;
  else quad_ = m;
  confidence_ = mix(confidence_, confidence, 1.f - std::exp(-dt / 0.12f));
  time_ = seen_ = time;
  rival_.count = 0;
}

void Tracker::update(const Quad* found, float confidence, double time) {
  if (time_ >= 0 && time <= time_) return;  // frames come in order; a repeated one adds nothing
  if (time_ >= 0 && time - time_ > 1.0) {
    // the camera stood still for a while (paused, a photo was taken)
    const int generation = generation_;
    reset();
    generation_ = generation;
  }
  const bool usable = found && confidence >= kKeep;
  if (visible_) {
    const float d = usable ? farthest(matched(*found, predict(time)), predict(time)) : 1.f;
    // The gate opens with the time since the last sighting and with the speed.
    float speed = 0;
    for (const Pt& v : speed_) speed = std::max(speed, std::hypot(v.x, v.y));
    const float gate = 0.05f + float(time - seen_) * (0.35f + 0.6f * speed);
    if (usable && d < gate) {
      follow(*found, confidence, time);
    } else {
      bool taken = false;
      if (usable) {
        const bool again = rival_.count > 0 && time - rival_.time < 0.2 && farthest(matched(*found, rival_.quad), rival_.quad) < kSame * 2;
        rival_.count = again ? rival_.count + 1 : 1;
        rival_.worth = (again ? rival_.worth : 0.f) + worthOf(confidence);
        rival_.quad = *found;
        rival_.confidence = confidence;
        rival_.time = time;
        // With the present outline gone, two votes are enough.
        const int needed = time - seen_ > 0.1 ? kVotes - 1 : kVotes;
        if (rival_.count >= needed && rival_.worth >= 1) {
          start(*found, confidence, time);
          taken = true;
        }
      }
      if (!taken) {
        // Nothing here: stay where it was, moving on a little and slowing down.
        const float dt = float(clamp(time - time_, 0.0, 0.1));
        for (size_t i = 0; i < 4; i++) {
          quad_[i] = quad_[i] + speed_[i] * dt;
          speed_[i] = speed_[i] * std::exp(-dt / 0.05f);
        }
        time_ = time;
        if (time - seen_ >= kDrop) {
          visible_ = false;
          confidence_ = 0;
          stability_ = 0;
        }
      }
    }
  } else {
    if (usable) {
      const bool again = rival_.count > 0 && time - rival_.time < 0.2 && farthest(matched(*found, rival_.quad), rival_.quad) < kSame * 2;
      rival_ = {*found, confidence, (again ? rival_.worth : 0.f) + worthOf(confidence), time, again ? rival_.count + 1 : 1};
      if (rival_.worth >= 1 && (rival_.count > 1 || confidence >= kSure)) start(*found, confidence, time);
    }
    time_ = time;
  }
  judge(time);
  remember(time);
}

/** Has the outline kept its place over the last moments? */
void Tracker::judge(double time) {
  if (!visible_) {
    stability_ = 0;
    return;
  }
  float wander = 0;
  double oldest = time;
  for (size_t k = 0; k < std::min(count_, kSteps); k++) {
    const Step& s = steps_[(count_ - 1 - k) % kSteps];
    if (s.opacity <= 0 || s.time < since_ || time - s.time > kStillWindow) break;
    wander = std::max(wander, farthest(s.quad, quad_));
    oldest = s.time;
  }
  // Not judged as still before it has been watched for most of the window.
  const float watched = ramp(float(time - oldest), 0.1f, float(kStillWindow) * 0.8f);
  stability_ = watched * (1.f - ramp(wander, kStill, kMoving));
}

void Tracker::remember(double time) {
  Step& s = steps_[count_ % kSteps];
  s.time = time;
  s.quad = quad_;
  s.opacity = 0;
  if (visible_) {
    const double gone = time - seen_;
    s.opacity = float(clamp((kDrop - gone) / kFade, 0.0, 1.0));
    s.opacity = std::min(s.opacity, float(clamp((time - since_) / kAppear, 0.05, 1.0)));
    // A new outline in place of an old one does not blink.
    if (count_ > 0 && steps_[(count_ - 1) % kSteps].opacity > 0.6f && gone <= 0) s.opacity = std::max(s.opacity, 0.6f);
  }
  count_++;
}

float Tracker::at(double time, Quad& out) const {
  if (count_ == 0) return 0;
  const size_t have = std::min(count_, kSteps);
  const Step& last = steps_[(count_ - 1) % kSteps];
  if (time >= last.time) {
    if (last.opacity <= 0) return 0;
    const double ahead = time - last.time;
    if (ahead > kDrop) return 0;  // no analysis any more
    const float dt = float(std::min(ahead, kAhead));
    out = last.quad;
    for (size_t i = 0; i < 4; i++) out[i] = out[i] + speed_[i] * dt;
    return last.opacity * float(clamp((kDrop - ahead) / kFade, 0.0, 1.0));
  }
  for (size_t k = 1; k < have; k++) {
    const Step& a = steps_[(count_ - 1 - k) % kSteps];
    const Step& b = steps_[(count_ - k) % kSteps];
    if (time < a.time) continue;
    if (a.opacity <= 0 || b.opacity <= 0) {
      const Step& s = a.opacity > 0 ? a : b;
      out = s.quad;
      const float t = float((time - a.time) / std::max(1e-6, b.time - a.time));
      return a.opacity * (1 - t) + b.opacity * t;
    }
    const float t = float((time - a.time) / std::max(1e-6, b.time - a.time));
    const Quad to = matched(b.quad, a.quad);
    for (size_t i = 0; i < 4; i++) out[i] = a.quad[i] + (to[i] - a.quad[i]) * t;
    return a.opacity + (b.opacity - a.opacity) * t;
  }
  return 0;
}

}  // namespace fs
