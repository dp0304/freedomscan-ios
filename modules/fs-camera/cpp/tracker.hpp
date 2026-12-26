// The outline over time: from one detection per analysed frame to something calm on the screen.
//
//  - Appearing needs detections that agree (two clear ones, more when they are weak), vanishing a
//    fifth of a second without any, and jumping to another outline three in a row: single wrong
//    frames never show.
//  - Between frames the four corners move together (the phone moves, the page does not), so the
//    movement is split into that common part and what each corner does on its own, which is more
//    often noise. Both are damped at rest and followed closely in motion; how much is decided by
//    comparing a surprise with the finder's usual noise.
//  - The preview on screen is newer than the last analysed frame. `at()` carries the outline on to
//    the moment of the picture being shown.
//
// Coordinates: upright frame, longest side = 1.
#pragma once

#include <array>
#include <cstddef>

#include "geometry.hpp"

namespace fs {

class Tracker {
 public:
  void reset();

  /** One analysed frame: the outline found in it, or null. `time` in seconds. */
  void update(const Quad* found, float confidence, double time);

  bool visible() const { return visible_; }
  const Quad& quad() const { return quad_; }
  float confidence() const { return confidence_; }
  /** Where the outline should be at `time` (for the finder). */
  Quad predict(double time) const;
  /** 1 = the page keeps its place in the picture, 0 = it moves. */
  float stability() const { return stability_; }
  /** How long the present outline has been followed, seconds. */
  double age(double now) const { return visible_ ? now - since_ : 0; }
  /** Counts up whenever another outline is taken. */
  int generation() const { return generation_; }

  /** Outline at `time`, for drawing. Returns its opacity, 0 = nothing. */
  float at(double time, Quad& out) const;

 private:
  void start(const Quad& q, float confidence, double time);
  void follow(const Quad& q, float confidence, double time);
  void remember(double time);
  void judge(double time);

  struct Vote {
    Quad quad;
    float confidence = 0;
    /** Adds up over the detections; see `worthOf`. */
    float worth = 0;
    double time = -1;
    int count = 0;
  };
  /** Filtered outlines of the last frames. */
  struct Step {
    double time = -1;
    Quad quad;
    float opacity = 0;
  };
  static constexpr std::size_t kSteps = 16;

  bool visible_ = false;
  Quad quad_{};
  std::array<Pt, 4> speed_{};
  float confidence_ = 0, stability_ = 0;
  /** How far a corner is usually off on its own: the finder's noise in this light, on this table. */
  std::array<Pt, 4> stray_{};
  float square_ = 2.5e-7f, again_ = 0;
  double time_ = -1, seen_ = -1, since_ = 0;
  int generation_ = 0;
  Vote rival_;
  std::array<Step, kSteps> steps_{};
  std::size_t count_ = 0;
};

}  // namespace fs
