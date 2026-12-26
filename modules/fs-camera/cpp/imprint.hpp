// What is printed on a page, small enough to compare in every frame.
//
// Auto-capture has to know whether it is still looking at the page it has just photographed. The
// outline cannot tell (a book keeps its outline when a leaf is turned), so this looks at the print:
// brightness in a grid laid over the outline, broad shading removed. The same page agrees from any
// angle and in any light, another page of the same book does not.
#pragma once

#include <vector>

#include "geometry.hpp"
#include "image.hpp"

namespace fs {

struct Imprint {
  static constexpr int kGrid = 40;
  /** kGrid × kGrid values, mean 0. Empty = nothing taken yet. */
  std::vector<float> v;
  /** Typical strength of the print, in grey levels. */
  float contrast = 0;
  bool empty() const { return v.empty(); }
  void clear() { v.clear(); }
};

/** `page` in pixels of the small frame (centres at integers). */
void takeImprint(const SmallFrame& frame, const Quad& page, Imprint& out);

/**
 * 1 = the same print, around 0 = nothing in common. Small shifts are allowed for in every part of
 * the page (paper is not flat, corners are not exact); `anyTurn` also tries it turned by 90, 180 and
 * 270 degrees.
 */
float likeness(const Imprint& a, const Imprint& b, bool anyTurn);

}  // namespace fs
