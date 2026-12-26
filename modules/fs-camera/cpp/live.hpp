// A camera session behind fs_live: finder + tracker + what to tell the user + when to shoot.
#pragma once

#include <mutex>
#include <vector>

#include "finder.hpp"
#include "fs_scan.h"
#include "imprint.hpp"
#include "tracker.hpp"

namespace fs {

class Live {
 public:
  void setOptions(const fs_live_options& options);
  void reset();
  void process(const fs_image& image, int rotation, double time, const fs_camera_state& camera, fs_live_result& out);
  void shotTaken();
  float outline(double time, float corners[8]);

 private:
  struct View {
    int rotation = 0;
    float w = 0, h = 0, longest = 1;
    Pt up(Pt p) const;
    Pt back(Pt p) const;
    float width() const { return rotation == 90 || rotation == 270 ? h : w; }
    float height() const { return rotation == 90 || rotation == 270 ? w : h; }
  };

  void measure(const fs_image& image, const Quad& page, float& luma, float& sharpness) const;
  void capture(bool good, float dt, fs_live_result& out);
  void waitForChange();
  fs_hint hintFor(const fs_live_result& r, const fs_camera_state& camera, float fill, float tilt, bool cutOff) const;
  Quad ordered(const Quad& q);

  std::mutex lock_;
  fs_live_options options_{};
  Finder finder_;
  Tracker tracker_;
  View view_;
  fs_quad last_{};
  double time_ = -1;

  // sharpness against the best of the last seconds
  float best_ = 0;
  int bestOf_ = -1;

  // hints change only when they mean it
  fs_hint hint_ = FS_HINT_SEARCHING, next_ = FS_HINT_SEARCHING;
  double nextSince_ = 0;

  // countdown
  float progress_ = 0;
  bool waiting_ = false, disturbed_ = false;
  double gone_ = 0;
  int different_ = 0;
  Imprint now_, anchor_, shot_;
  double anchorTime_ = -1;

  // drawing
  int first_ = 0;
  Quad shown_{}, offset_{};
  double shownTime_ = -1, shownStep_ = -1;
};

}  // namespace fs
