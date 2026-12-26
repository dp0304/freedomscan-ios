#include "image.hpp"

#include <algorithm>
#include <cstring>

namespace fs {

namespace {

/** Copy every `step`-th sample of a plane. */
void unpack(const uint8_t* src, int stride, int step, int w, int h, Plane8& out) {
  out.resize(w, h);
  for (int y = 0; y < h; y++) {
    const uint8_t* s = src + size_t(y) * size_t(stride);
    uint8_t* o = out.row(y);
    if (step == 1) {
      std::memcpy(o, s, size_t(w));
    } else if (step == 2) {
      for (int x = 0; x < w; x++) o[x] = s[2 * x];
    } else {
      for (int x = 0; x < w; x++) o[x] = s[size_t(x) * size_t(step)];
    }
  }
}

/** Average 2 × 2 blocks. */
void halve(const uint8_t* src, int stride, int w, int h, Plane8& out) {
  const int W = w / 2, H = h / 2;
  out.resize(W, H);
  for (int y = 0; y < H; y++) {
    const uint8_t* a = src + size_t(2 * y) * size_t(stride);
    const uint8_t* b = a + stride;
    uint8_t* o = out.row(y);
    for (int x = 0; x < W; x++) o[x] = uint8_t((a[2 * x] + a[2 * x + 1] + b[2 * x] + b[2 * x + 1] + 2) >> 2);
  }
}

/** Average k × k blocks. */
void reduce(const uint8_t* src, int stride, int w, int h, int k, std::vector<uint32_t>& acc, Plane8& out) {
  const int W = w / k, H = h / k;
  out.resize(W, H);
  acc.resize(size_t(W));
  const uint32_t half = uint32_t(k * k) / 2, area = uint32_t(k * k);
  for (int y = 0; y < H; y++) {
    std::fill(acc.begin(), acc.end(), 0u);
    for (int j = 0; j < k; j++) {
      const uint8_t* s = src + size_t(y * k + j) * size_t(stride);
      for (int x = 0; x < W; x++) {
        uint32_t t = 0;
        for (int i = 0; i < k; i++) t += s[x * k + i];
        acc[size_t(x)] += t;
      }
    }
    uint8_t* o = out.row(y);
    for (int x = 0; x < W; x++) o[x] = uint8_t((acc[size_t(x)] + half) / area);
  }
}

void shrinkPlane(const uint8_t* src, int stride, int step, int w, int h, int k, SmallFrame& f, Plane8& out) {
  if (k == 1) {
    unpack(src, stride, step, w, h, out);
    return;
  }
  if (step != 1) {
    unpack(src, stride, step, w, h, f.tmp);
    src = f.tmp.d.data();
    stride = w;
  }
  if (k == 2) {
    halve(src, stride, w, h, out);
  } else if (k == 4) {
    // halving twice vectorises, summing 4 × 4 blocks does not
    halve(src, stride, w, h, f.half);
    halve(f.half.d.data(), f.half.w, f.half.w, f.half.h, out);
  } else {
    reduce(src, stride, w, h, k, f.sums, out);
  }
}

/** Chroma of an odd shrink factor: a chroma sample covers two luma pixels, so take the nearest. */
void resampleChroma(const uint8_t* src, int stride, int step, int cw, int ch, int k, int w, int h, Plane8& out) {
  out.resize(w, h);
  for (int y = 0; y < h; y++) {
    const uint8_t* s = src + size_t(std::min(ch - 1, (2 * y + 1) * k / 4)) * size_t(stride);
    uint8_t* o = out.row(y);
    for (int x = 0; x < w; x++) o[x] = s[size_t(std::min(cw - 1, (2 * x + 1) * k / 4)) * size_t(step)];
  }
}

template <bool kMax>
inline uint8_t pick(uint8_t a, uint8_t b) {
  if (kMax) return a > b ? a : b;
  return a < b ? a : b;
}

template <bool kMax>
void rankFilter(const Plane8& in, int r, Plane8& tmp, Plane8& out) {
  const int w = in.w, h = in.h;
  tmp.resize(w, h);
  out.resize(w, h);
  for (int y = 0; y < h; y++) {
    const uint8_t* i = in.row(y);
    uint8_t* o = tmp.row(y);
    if (r == 1) {
      for (int x = 1; x < w - 1; x++) o[x] = pick<kMax>(pick<kMax>(i[x - 1], i[x + 1]), i[x]);
    } else {
      for (int x = 2; x < w - 2; x++)
        o[x] = pick<kMax>(pick<kMax>(pick<kMax>(i[x - 2], i[x - 1]), pick<kMax>(i[x + 1], i[x + 2])), i[x]);
    }
    for (int k = 0; k < r; k++) {
      uint8_t a = i[k], b = i[w - 1 - k];
      for (int j = 0; j <= k + r; j++) {
        a = pick<kMax>(a, i[j]);
        b = pick<kMax>(b, i[w - 1 - j]);
      }
      o[k] = a;
      o[w - 1 - k] = b;
    }
  }
  for (int y = 0; y < h; y++) {
    const uint8_t* a = tmp.row(std::max(0, y - r));
    const uint8_t* b = tmp.row(std::max(0, y - 1));
    const uint8_t* c = tmp.row(y);
    const uint8_t* d = tmp.row(std::min(h - 1, y + 1));
    const uint8_t* e = tmp.row(std::min(h - 1, y + r));
    uint8_t* o = out.row(y);
    for (int x = 0; x < w; x++) o[x] = pick<kMax>(pick<kMax>(pick<kMax>(a[x], b[x]), pick<kMax>(d[x], e[x])), c[x]);
  }
}

}  // namespace

void shrink(const fs_image& in, int maxSide, SmallFrame& out) {
  const int side = std::max(in.width, in.height);
  const int k = std::max(1, (side + maxSide - 1) / maxSide);
  out.factor = k;
  const int w = in.width / k, h = in.height / k;
  shrinkPlane(in.y, in.y_stride, 1, in.width, in.height, k, out, out.y);
  out.colour = in.u && in.v;
  if (!out.colour) return;
  const int cw = in.width / 2, ch = in.height / 2;
  if (k % 2 == 0) {
    shrinkPlane(in.u, in.uv_stride, in.uv_step, cw, ch, k / 2, out, out.u);
    shrinkPlane(in.v, in.uv_stride, in.uv_step, cw, ch, k / 2, out, out.v);
    // An odd input size can leave the chroma planes a row or column short.
    if (out.u.w != w || out.u.h != h) {
      resampleChroma(in.u, in.uv_stride, in.uv_step, cw, ch, k, w, h, out.u);
      resampleChroma(in.v, in.uv_stride, in.uv_step, cw, ch, k, w, h, out.v);
    }
  } else {
    resampleChroma(in.u, in.uv_stride, in.uv_step, cw, ch, k, w, h, out.u);
    resampleChroma(in.v, in.uv_stride, in.uv_step, cw, ch, k, w, h, out.v);
  }
}

void minFilter(const Plane8& in, int r, Plane8& tmp, Plane8& out) { rankFilter<false>(in, r, tmp, out); }
void maxFilter(const Plane8& in, int r, Plane8& tmp, Plane8& out) { rankFilter<true>(in, r, tmp, out); }

void blur16(const Plane8& in, Plane<uint16_t>& tmp, Plane16& out) {
  const int w = in.w, h = in.h;
  tmp.resize(w, h);
  out.resize(w, h);
  for (int y = 0; y < h; y++) {
    const uint8_t* i = in.row(y);
    uint16_t* o = tmp.row(y);
    for (int x = 2; x < w - 2; x++) o[x] = uint16_t(i[x - 2] + i[x + 2] + 4 * (i[x - 1] + i[x + 1]) + 6 * i[x]);
    const auto at = [&](int x) { return int(i[std::clamp(x, 0, w - 1)]); };
    for (int x : {0, 1, w - 2, w - 1}) o[x] = uint16_t(at(x - 2) + at(x + 2) + 4 * (at(x - 1) + at(x + 1)) + 6 * at(x));
  }
  for (int y = 0; y < h; y++) {
    const uint16_t* a = tmp.row(std::max(0, y - 2));
    const uint16_t* b = tmp.row(std::max(0, y - 1));
    const uint16_t* c = tmp.row(y);
    const uint16_t* d = tmp.row(std::min(h - 1, y + 1));
    const uint16_t* e = tmp.row(std::min(h - 1, y + 2));
    int16_t* o = out.row(y);
    for (int x = 0; x < w; x++) {
      const uint32_t s = uint32_t(a[x]) + e[x] + 4u * (uint32_t(b[x]) + d[x]) + 6u * c[x];
      o[x] = int16_t((s + 8) >> 4);
    }
  }
}

void boxMean(const PlaneF& in, int r, std::vector<float>& col, PlaneF& tmp, PlaneF& out) {
  const int w = in.w, h = in.h;
  tmp.resize(w, h);
  out.resize(w, h);
  // columns first (row-wise loops vectorise), then a running sum along each row
  col.assign(size_t(w), 0.f);
  int n = 0;
  for (int y = 0; y < std::min(r, h); y++) {
    const float* i = in.row(y);
    for (int x = 0; x < w; x++) col[size_t(x)] += i[x];
    n++;
  }
  for (int y = 0; y < h; y++) {
    if (y + r < h) {
      const float* i = in.row(y + r);
      for (int x = 0; x < w; x++) col[size_t(x)] += i[x];
      n++;
    }
    if (y - r - 1 >= 0) {
      const float* i = in.row(y - r - 1);
      for (int x = 0; x < w; x++) col[size_t(x)] -= i[x];
      n--;
    }
    float* o = tmp.row(y);
    const float k = 1.f / float(n);
    for (int x = 0; x < w; x++) o[x] = col[size_t(x)] * k;
  }
  for (int y = 0; y < h; y++) {
    const float* i = tmp.row(y);
    float* o = out.row(y);
    float s = 0;
    int m = 0;
    for (int x = 0; x < std::min(r, w); x++) {
      s += i[x];
      m++;
    }
    for (int x = 0; x < w; x++) {
      if (x + r < w) {
        s += i[x + r];
        m++;
      }
      if (x - r - 1 >= 0) {
        s -= i[x - r - 1];
        m--;
      }
      o[x] = s / float(m);
    }
  }
}

}  // namespace fs
