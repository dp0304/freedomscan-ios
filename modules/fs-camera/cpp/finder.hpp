// One frame in, one outline out (behind fs_finder in the C API).
#pragma once

#include "fs_scan.h"
#include "image.hpp"
#include "lines.hpp"
#include "quads.hpp"

namespace fs {

class Finder {
 public:
  /** Longest side of the frame the finder works on. */
  static constexpr int kWorkSide = 384;

  /** The outline in pixels of `image`, or false. */
  bool find(const fs_image& image, const fs_options& options, const fs_quad* prior, fs_quad& out);

  const SmallFrame& frame() const { return frame_; }
  const LineFinder& lines() const { return lines_; }
  const QuadFinder& quads() const { return quads_; }

 private:
  SmallFrame frame_;
  LineFinder lines_;
  QuadFinder quads_;
};

}  // namespace fs
