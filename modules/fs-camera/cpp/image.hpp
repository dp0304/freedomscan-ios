// Small image planes and the few filters the finder needs. Loops are written so that clang turns
// them into NEON / SSE on its own.
#pragma once

#include <cstdint>
#include <vector>

#include "fs_scan.h"

namespace fs {

template <class T>
struct Plane {
  int w = 0, h = 0;
  std::vector<T> d;
  /** Buffers are kept between frames, so this allocates only when the size grows. */
  void resize(int W, int H) {
    w = W;
    h = H;
    if (d.size() < size_t(W) * size_t(H)) d.resize(size_t(W) * size_t(H));
  }
  T* row(int y) { return d.data() + size_t(y) * size_t(w); }
  const T* row(int y) const { return d.data() + size_t(y) * size_t(w); }
  T at(int x, int y) const { return d[size_t(y) * size_t(w) + size_t(x)]; }
};

using Plane8 = Plane<uint8_t>;
using Plane16 = Plane<int16_t>;
using PlaneF = Plane<float>;

/** The frame at working size: brightness and the two colour differences, all area-averaged. */
struct SmallFrame {
  int factor = 1;
  bool colour = false;
  Plane8 y, u, v;
  Plane8 tmp, half;
  std::vector<uint32_t> sums;
};

/** Shrink by the smallest whole factor that brings the longest side to `maxSide` or less. */
void shrink(const fs_image& in, int maxSide, SmallFrame& out);

/** (2r + 1)² minimum / maximum, r = 1 or 2, borders repeated. `out` may not be `in`. */
void minFilter(const Plane8& in, int r, Plane8& tmp, Plane8& out);
void maxFilter(const Plane8& in, int r, Plane8& tmp, Plane8& out);

/** 5 × 5 binomial blur; the result is scaled by 16 to keep the fraction. */
void blur16(const Plane8& in, Plane<uint16_t>& tmp, Plane16& out);

/** Mean over (2r + 1)², borders clipped. `column` is scratch space, kept between frames. */
void boxMean(const PlaneF& in, int r, std::vector<float>& column, PlaneF& tmp, PlaneF& out);

}  // namespace fs
