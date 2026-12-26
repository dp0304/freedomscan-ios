// The straight edges of a frame.
//
// 1. "Paper" plane: brightness minus colourfulness, relative to the colour of the brightest part of
//    the frame, so white paper stands out from wood and cloth even when both are equally bright.
//    A closing removes print, an opening removes thin bright stripes.
// 2. Gradient (strongest of paper and colour), judged against the average gradient around it: a
//    faint paper edge on a plain white desk counts, the weave of a bedsheet does not.
// 3. Edge pixels are followed into chains, chains are cut into straight segments, short ones are
//    dropped. That is what tells an outline from texture.
// 4. Segments on one line are joined, whatever lies between them (a hand, a pen), and each line
//    gets a profile of the evidence along it, as running sums: how much of a side between two
//    corners is backed by an edge is then one subtraction.
#pragma once

#include <vector>

#include "geometry.hpp"
#include "image.hpp"

namespace fs {

struct EdgePoint {
  float x, y;
  /** Unit gradient, towards the more paper-like side (brighter, less colourful). */
  float nx, ny;
  /** 0..1: how much the edge stands out from its surroundings. */
  float w;
};

struct Segment {
  Line line;
  Pt a, b;
  float len = 0;
  /** Sum of the weights of its points. */
  float mass = 0;
  /** Edge density on the calmer side, levels. */
  float unrest = 0;
  Moments m;
  int first = 0, last = 0;
};

struct EdgeLine {
  Line line;
  /** Position along the line of the first bin; bins are one pixel wide. */
  float origin = 0;
  /** The stretch of the line inside the frame. */
  float from = 0, to = 0;
  /**
   * Running sums of the evidence, for paper on the side the normal points to and on the other one.
   * An edge with the brighter side outside counts a little less.
   */
  std::vector<float> plus, minus;
  float strength = 0;
  /** A border of the frame: stands in for a side of a page that continues out of view. */
  bool border = false;

  /** Evidence between two positions, in pixels. */
  float covered(bool plusSide, float t0, float t1) const {
    const std::vector<float>& s = plusSide ? plus : minus;
    const float hi = float(s.size() - 1);
    const auto at = [&](float t) {
      const float u = clamp(t - origin, 0.f, hi);
      const int i = std::min(int(u), int(hi) - 1);
      return s[size_t(i)] + (s[size_t(i) + 1] - s[size_t(i)]) * (u - float(i));
    };
    return at(t1) - at(t0);
  }
};

class LineFinder {
 public:
  /** Find the lines of `frame`. `prior` (corners in working pixels) adds its sides to the search. */
  void run(const SmallFrame& frame, const Quad* prior);

  const std::vector<EdgeLine>& lines() const { return lines_; }
  const std::vector<Segment>& segments() const { return segments_; }
  const std::vector<EdgePoint>& points() const { return points_; }

  /** Paper plane, print removed, blurred, × 16. */
  const Plane16& paper() const { return paper16_; }
  int width() const { return w_; }
  int height() const { return h_; }

  /**
   * Least-squares line through the edge points near `guess` between the positions `t0` and `t1`,
   * or false when there are too few.
   */
  bool refine(const Line& guess, float t0, float t1, float band, Line& out) const;

 private:
  void preparePaper(const SmallFrame& f);
  void gradients(const SmallFrame& f);
  void findEdges();
  void trace();
  void walk(int x, int y, float dir);
  void split(int first, int last);
  float unrest(Pt a, Pt b, const Line& line) const;
  float alone(const Segment& s) const;
  void quieten();
  void joinSegments();
  void addPriorLines(const Quad& prior);
  bool addLine(const Line& line, bool border);
  void profile(EdgeLine& l);

  int w_ = 0, h_ = 0;
  Plane8 a8_, b8_, tmp8_;
  Plane<uint16_t> tmp16_;
  Plane16 paper16_, u16_, v16_;
  Plane16 gx_, gy_;
  PlaneF mag_, capped_, mean_, tmpF_, weight_;
  Plane8 mask_;
  std::vector<EdgePoint> points_, chain_;
  std::vector<Segment> segments_;
  std::vector<int> order_, members_;
  std::vector<uint8_t> used_;
  std::vector<EdgeLine> lines_;
  std::vector<EdgeLine> pool_;
  std::vector<float> binsA_, binsB_, column_;
  int u0_ = 128, v0_ = 128;
};

}  // namespace fs
