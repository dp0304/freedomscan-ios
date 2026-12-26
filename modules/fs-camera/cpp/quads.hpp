// From lines to the one outline.
//
// Every two pairs of opposite lines make a quad. Its sides are scored from the lines' running sums,
// so thousands of combinations cost next to nothing; the best few are then checked against the
// picture itself. What makes an outline:
//  - all four sides are backed by edges (a hand may hide part of one),
//  - the edges stop at the corners (a table edge, a tile joint or a text line runs on),
//  - it is a rectangle in space: with the focal length known, the vanishing points of the two side
//    pairs must be at a right angle,
//  - paper inside and something else outside, on every side,
//  - it is big and near the middle, where people aim.
#pragma once

#include <vector>

#include "fs_scan.h"
#include "lines.hpp"

namespace fs {

struct Candidate {
  Quad quad;
  /** Sides in the order of the corners: side i runs from corner i to corner i + 1. */
  int line[4] = {-1, -1, -1, -1};
  float cover[4] = {0, 0, 0, 0};
  /** Evidence going on past the corners, 0..1. */
  float overrun = 0;
  /** How well the edges reach the corners, 0..1. */
  float reach = 0;
  /** Share of the outline that is brighter inside. */
  float bright = 0;
  /** Smaller share of the seen sides that is brighter, or darker, inside: 0 = all alike. */
  float mixed = 0;
  Pose pose;
  float area = 0;
  /** Share of the inside that has the paper's tone. */
  /**
   * Below 1 when sides are the frame's border and the others do not look like one sheet's (the surface
   * goes on beyond them, or it is brighter outside here and inside there): likely table.
   */
  float closed = 1;
  float even = 1;
  /** Share of the strip just outside each side that looks like the inside; -1 = not known. */
  float beyond[4] = {-1, -1, -1, -1};
  /** Sides that lie on the border of the frame. */
  int borders = 0;
  /** Everything about the shape (angles, size, place, expected ratio), as one factor. */
  float shape = 1;
  float score = 0;
  float confidence = 0;
};

class QuadFinder {
 public:
  /** The best outline, or false. `prior` in working pixels, may be null. */
  bool run(const LineFinder& lines, const SmallFrame& frame, const fs_options& options, const Quad* prior, Candidate& best);

  /** The candidates of the last run, best first (tests). */
  const std::vector<Candidate>& candidates() const { return top_; }

  /**
   * How the last run would have scored an outline of ours (tests: why did the true page lose?).
   * False when a side has no line, or the outline fails a hard limit; `line` says which sides had one.
   */
  bool judge(const LineFinder& lines, const SmallFrame& frame, const Quad& quad, Candidate& out);

 private:
  void enumerate(const LineFinder& lines);
  bool consider(int a, int b, int c, int d, float atLeast, Candidate& k) const;
  float shapeOf(Candidate& k) const;
  void overrunOf(Candidate& k) const;
  float nearCorner(const Candidate& k, int i, bool end) const;
  int extends(const Candidate& out, const Candidate& in) const;
  void rank(Candidate& k) const;
  void keep(const Candidate& k);
  void inspect(Candidate& k, const LineFinder& lines, const SmallFrame& f) const;
  void settle(Candidate& k, const LineFinder& lines) const;

  struct Cross {
    Pt p;
    /** Position along the row's line. */
    float t = 0;
    bool ok = false;
  };
  const Cross& at(int i, int j) const { return cross_[size_t(i) * size_t(n_) + size_t(j)]; }

  int n_ = 0;
  float w_ = 0, h_ = 0, focal_ = 0, minSide_ = 0;
  fs_options opt_{};
  const Quad* prior_ = nullptr;
  const std::vector<EdgeLine>* lines_ = nullptr;
  std::vector<Cross> cross_;
  std::vector<Candidate> top_;
  /** Score a new candidate must beat once `top_` is full. */
  float bar_ = 0;
};

}  // namespace fs
