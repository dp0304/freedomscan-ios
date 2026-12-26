#include "lines.hpp"

#include <cstdlib>
#include <cstring>

namespace fs {

namespace {

/** A brightness step of one level gives this gradient (Sobel after the binomial blur, × 16). */
constexpr float kLevel = 40.f;
/** Colour steps are smaller than brightness steps for the same visible difference. */
constexpr float kColourGain = 1.5f;
/** Half-width of the neighbourhood an edge is compared with. */
constexpr int kNeighbourhood = 8;
/** The most a neighbour counts for in that comparison, levels. */
constexpr float kCap = 8.f;
/** Gradient (levels) that camera noise alone can reach after the blur. */
constexpr float kNoise = 1.0f;
/** Edge gradient ÷ surroundings: below the first an edge is texture, above the second it is clear. */
constexpr float kFaint = 1.25f, kClear = 2.6f;
/** Points of the shortest straight piece worth keeping. */
constexpr int kMinPoints = 7;
/** How far (px) a chain may bend away from a straight piece. */
constexpr float kBend = 1.2f;
/** Lines kept, strongest first (frame borders and prior sides come on top). */
constexpr size_t kMaxLines = 44;
/** Lines tried before the weakest are dropped. */
constexpr size_t kTryLines = 96;
/** Shortest piece that may start a line, px. */
constexpr float kSeed = 8.f;
/** A long straight run is an edge however faint it is: this much of what its weight lacks is added. */
constexpr float kLongGain = 0.5f, kShortRun = 8.f, kLongRun = 36.f;
/** Average edge strength (levels) on the calmer side: smooth paper, a pattern; what a pattern's edges keep. */
constexpr float kCalm = 3.f, kBusy = 6.f, kPatternLeft = 0.1f;
/** Length (px) from which a piece among busy surroundings may be an outline, and from which it is taken for one. */
constexpr float kSoloShort = 20.f, kSoloLong = 44.f;
/** Pieces running beside it: with so few it stands alone, with so many it belongs to a pattern. */
constexpr float kFew = 4.f, kMany = 9.f;
/** Evidence of an edge that is darker on the paper's side. */
constexpr float kDarkInside = 0.85f;

constexpr int kDx[8] = {1, 1, 0, -1, -1, -1, 0, 1};
constexpr int kDy[8] = {0, 1, 1, 1, 0, -1, -1, -1};

/** Nearest of the 8 grid directions. */
inline int octant(float x, float y) {
  const float ax = std::fabs(x), ay = std::fabs(y);
  if (ay < 0.41421356f * ax) return x > 0 ? 0 : 4;
  if (ax < 0.41421356f * ay) return y > 0 ? 2 : 6;
  if (x > 0) return y > 0 ? 1 : 7;
  return y > 0 ? 3 : 5;
}

}  // namespace

void LineFinder::preparePaper(const SmallFrame& f) {
  const int n = w_ * h_;
  a8_.resize(w_, h_);
  if (f.colour) {
    // The paper's colour under this light: the brightest sixth of the middle of the frame, where
    // people aim. (The whole frame would do on a dark table, but a pale desk with a shine on it is
    // brighter than the paper.)
    const int x0 = w_ / 5, x1 = w_ - x0, y0 = h_ / 5, y1 = h_ - y0;
    int hist[256] = {0}, all = 0;
    for (int y = y0; y < y1; y += 2)
      for (int x = x0; x < x1; x += 2, all++) hist[f.y.at(x, y)]++;
    int bright = 255;
    for (int acc = 0; bright > 1; bright--) {
      acc += hist[bright];
      if (acc * 6 >= all) break;
    }
    int64_t su = 0, sv = 0, c = 0;
    for (int y = y0; y < y1; y += 2) {
      for (int x = x0; x < x1; x += 2) {
        if (f.y.at(x, y) < bright) continue;
        su += f.u.at(x, y);
        sv += f.v.at(x, y);
        c++;
      }
    }
    u0_ = c ? int(su / c) : 128;
    v0_ = c ? int(sv / c) : 128;
    const uint8_t *py = f.y.d.data(), *pu = f.u.d.data(), *pv = f.v.d.data();
    uint8_t* o = a8_.d.data();
    const int16_t u0 = int16_t(u0_), v0 = int16_t(v0_);
    for (int i = 0; i < n; i++) {
      const int16_t du = int16_t(pu[i] - u0), dv = int16_t(pv[i] - v0);
      const int16_t v = int16_t(py[i] - (du < 0 ? -du : du) - (dv < 0 ? -dv : dv));
      o[i] = uint8_t(v < 0 ? 0 : v);
    }
  } else {
    std::memcpy(a8_.d.data(), f.y.d.data(), size_t(n));
  }
  // closing 5 × 5 (print, ruled lines), then opening 3 × 3 (thin bright stripes)
  maxFilter(a8_, 2, tmp8_, b8_);
  minFilter(b8_, 2, tmp8_, a8_);
  minFilter(a8_, 1, tmp8_, b8_);
  maxFilter(b8_, 1, tmp8_, a8_);
  blur16(a8_, tmp16_, paper16_);
}

void LineFinder::gradients(const SmallFrame& f) {
  gx_.resize(w_, h_);
  gy_.resize(w_, h_);
  mag_.resize(w_, h_);
  std::memset(mag_.d.data(), 0, sizeof(float) * size_t(w_ * h_));
  std::memset(gx_.d.data(), 0, sizeof(int16_t) * size_t(w_ * h_));
  std::memset(gy_.d.data(), 0, sizeof(int16_t) * size_t(w_ * h_));

  const auto sobel = [&](const Plane16& p, int y, auto&& put) {
    const int16_t *a = p.row(y - 1), *b = p.row(y), *c = p.row(y + 1);
    for (int x = 1; x < w_ - 1; x++) {
      const int32_t gx = (a[x + 1] - a[x - 1]) + 2 * (b[x + 1] - b[x - 1]) + (c[x + 1] - c[x - 1]);
      const int32_t gy = (c[x - 1] - a[x - 1]) + 2 * (c[x] - a[x]) + (c[x + 1] - a[x + 1]);
      put(x, gx, gy);
    }
  };
  // `mag_` holds squares until the last pass
  for (int y = 1; y < h_ - 1; y++) {
    int16_t *ox = gx_.row(y), *oy = gy_.row(y);
    float* om = mag_.row(y);
    sobel(paper16_, y, [&](int x, int32_t gx, int32_t gy) {
      ox[x] = int16_t(gx);
      oy[x] = int16_t(gy);
      om[x] = float(gx * gx + gy * gy);
    });
  }
  if (f.colour) {
    blur16(f.u, tmp16_, u16_);
    blur16(f.v, tmp16_, v16_);
    for (const auto* p : {&u16_, &v16_}) {
      const int16_t zero = int16_t(16 * (p == &u16_ ? u0_ : v0_));
      for (int y = 1; y < h_ - 1; y++) {
        int16_t *ox = gx_.row(y), *oy = gy_.row(y);
        float* om = mag_.row(y);
        const int16_t* mid = p->row(y);
        sobel(*p, y, [&](int x, int32_t gx, int32_t gy) {
          // gain 1.5, turned towards the less colourful side
          const int32_t s = mid[x] > zero ? -3 : 3;
          const int32_t cx = (gx * s) >> 1, cy = (gy * s) >> 1;
          const float m = float(cx * cx + cy * cy);
          const bool stronger = m > om[x];
          ox[x] = stronger ? int16_t(cx) : ox[x];
          oy[x] = stronger ? int16_t(cy) : oy[x];
          om[x] = stronger ? m : om[x];
        });
      }
    }
  }
  static_assert(kColourGain == 1.5f, "the gain is written out as × 3 ÷ 2 above");
  const int n = w_ * h_;
  float* m = mag_.d.data();
  // What surrounds an edge is averaged with a cap: texture is many edges, a picture's one strong
  // border must not drown the page's own edge beside it.
  capped_.resize(w_, h_);
  float* q = capped_.d.data();
  for (int i = 0; i < n; i++) {
    m[i] = std::sqrt(m[i]) * (1.f / kLevel);
    q[i] = m[i] < kCap ? m[i] : kCap;
  }
  boxMean(capped_, kNeighbourhood, column_, tmpF_, mean_);
  weight_.resize(w_, h_);
  const float* a = mean_.d.data();
  float* o = weight_.d.data();
  constexpr float scale = 1.f / (kClear - kFaint);
  for (int i = 0; i < n; i++) {
    const float s = (m[i] / (a[i] + kNoise) - kFaint) * scale;
    o[i] = s > 1.f ? 1.f : s;
  }
}

void LineFinder::findEdges() {
  mask_.resize(w_, h_);
  std::memset(mask_.d.data(), 0, size_t(w_ * h_));
  // The filters repeat the border, which leaves false edges there: keep 3 px away.
  for (int y = 3; y < h_ - 3; y++) {
    const float* wt = weight_.row(y);
    const float *m = mag_.row(y), *up = mag_.row(y - 1), *dn = mag_.row(y + 1);
    const int16_t *gx = gx_.row(y), *gy = gy_.row(y);
    uint8_t* o = mask_.row(y);
    for (int x = 3; x < w_ - 3; x++) {
      if (!(wt[x] > 0.f)) continue;
      const int ax = std::abs(int(gx[x])), ay = std::abs(int(gy[x]));
      float before, after;
      if (ay * 5 <= ax * 2) {
        before = m[x - 1];
        after = m[x + 1];
      } else if (ax * 5 <= ay * 2) {
        before = up[x];
        after = dn[x];
      } else if ((gx[x] > 0) == (gy[x] > 0)) {
        before = up[x - 1];
        after = dn[x + 1];
      } else {
        before = up[x + 1];
        after = dn[x - 1];
      }
      o[x] = m[x] > before && m[x] >= after;
    }
  }
}

/** Follow the edge through (x, y) along its tangent; the points go to `chain_`. */
void LineFinder::walk(int x, int y, float dir) {
  const int w = w_;
  for (bool start = true;; start = false) {
    const size_t i = size_t(y) * size_t(w) + size_t(x);
    const float gx = gx_.d[i], gy = gy_.d[i];
    const float k = 1.f / std::max(1.f, std::sqrt(gx * gx + gy * gy));
    EdgePoint p;
    p.nx = gx * k;
    p.ny = gy * k;
    p.w = std::max(0.05f, weight_.d[i]);
    // sub-pixel: peak of a parabola through the three magnitudes across the edge
    const int o = octant(p.nx, p.ny);
    const int step = kDy[o] * w + kDx[o];
    const float m0 = mag_.d[i], ma = mag_.d[i - size_t(step)], mb = mag_.d[i + size_t(step)];
    const float den = ma - 2 * m0 + mb;
    const float off = den < 0 ? clamp(0.5f * (ma - mb) / den, -0.5f, 0.5f) : 0.f;
    p.x = float(x) + off * float(kDx[o]);
    p.y = float(y) + off * float(kDy[o]);
    mask_.d[i] = 0;
    if (!start || dir > 0) chain_.push_back(p);

    const int t = octant(-p.ny * dir, p.nx * dir);
    int bx = -1, by = -1;
    float best = 0;
    const auto look = [&](int cx, int cy, float favour) {
      if (cx < 3 || cy < 3 || cx >= w - 3 || cy >= h_ - 3) return;
      const size_t j = size_t(cy) * size_t(w) + size_t(cx);
      if (!mask_.d[j]) return;
      const float hx = gx_.d[j], hy = gy_.d[j];
      const float len = std::sqrt(hx * hx + hy * hy);
      // the next point's gradient must point much the same way (within 40°)
      if (hx * p.nx + hy * p.ny < 0.766f * len) return;
      const float s = mag_.d[j] * favour;
      if (s > best) {
        best = s;
        bx = cx;
        by = cy;
      }
    };
    const int l = (t + 7) & 7, r = (t + 1) & 7;
    look(x + kDx[t], y + kDy[t], 1.2f);
    look(x + kDx[l], y + kDy[l], 1.f);
    look(x + kDx[r], y + kDy[r], 1.f);
    if (bx < 0) {
      // a one-pixel hole
      look(x + 2 * kDx[t], y + 2 * kDy[t], 1.2f);
      look(x + kDx[t] + kDx[l], y + kDy[t] + kDy[l], 1.f);
      look(x + kDx[t] + kDx[r], y + kDy[t] + kDy[r], 1.f);
    }
    if (bx < 0) return;
    x = bx;
    y = by;
  }
}

/**
 * How busy the calmer side of an edge is: the average edge strength (levels, capped) in a window next
 * to it. Paper is smooth once the print is gone, whatever it lies on. Next to an edge of a striped,
 * checked or printed cloth there are more such edges on both sides.
 */
float LineFinder::unrest(Pt a, Pt b, const Line& line) const {
  constexpr float kAway = float(kNeighbourhood) + 6.f;
  const int places = std::min(6, 2 + int(dist(a, b) / 16.f));
  float sum = 0;
  int n = 0;
  for (int i = 0; i < places; i++) {
    const Pt p = a + (b - a) * ((float(i) + 0.5f) / float(places));
    float side[2];
    bool in = true;
    for (int s = 0; s < 2; s++) {
      const float d = s ? -kAway : kAway;
      const int x = int(p.x + line.nx * d + 0.5f), y = int(p.y + line.ny * d + 0.5f);
      if (x < 0 || y < 0 || x >= w_ || y >= h_) {
        in = false;
        break;
      }
      side[s] = mean_.at(x, y);
    }
    if (!in) continue;
    sum += std::min(side[0], side[1]);
    n++;
  }
  return n ? sum / float(n) : 0.f;
}

/** Cut chain_[first, last) into straight pieces at the points that bend away most. */
void LineFinder::split(int first, int last) {
  if (last - first < kMinPoints) return;
  const Pt a{chain_[size_t(first)].x, chain_[size_t(first)].y};
  const Pt b{chain_[size_t(last - 1)].x, chain_[size_t(last - 1)].y};
  const Line chord = lineThrough(a, b);
  int worst = -1;
  float far = kBend;
  for (int i = first + 1; i < last - 1; i++) {
    const float d = std::fabs(chord.at({chain_[size_t(i)].x, chain_[size_t(i)].y}));
    if (d > far) {
      far = d;
      worst = i;
    }
  }
  if (worst >= 0) {
    split(first, worst + 1);
    split(worst, last);
    return;
  }
  Segment s;
  s.first = int(points_.size());
  s.len = dist(a, b);
  const float gain = kLongGain * ramp(s.len, kShortRun, kLongRun);
  s.unrest = unrest(a, b, chord);
  float nx = 0, ny = 0;
  for (int i = first; i < last; i++) {
    EdgePoint p = chain_[size_t(i)];
    p.w += (1.f - p.w) * gain;
    points_.push_back(p);
    s.m.add(p.x, p.y, p.w);
    s.mass += p.w;
    nx += p.nx * p.w;
    ny += p.ny * p.w;
  }
  s.last = int(points_.size());
  s.line = s.m.fit();
  if (s.line.nx * nx + s.line.ny * ny < 0) s.line = {-s.line.nx, -s.line.ny, -s.line.c};
  s.a = a;
  s.b = b;
  segments_.push_back(s);
}

/**
 * How much a piece among busy surroundings looks like an outline all the same, 0..1: long, and
 * without company. The edges of a striped, checked or printed cloth come in families that run side
 * by side; the edge of a card on a cluttered desk is the only one of its kind.
 */
float LineFinder::alone(const Segment& s) const {
  const float length = ramp(s.len, kSoloShort, kSoloLong);
  if (length <= 0) return 0;
  uint32_t rows = 0;  // places beside it, 3 px each, that hold a companion
  const float t0 = std::min(s.line.along(s.a), s.line.along(s.b)), t1 = std::max(s.line.along(s.a), s.line.along(s.b));
  for (const Segment& q : segments_) {
    if (q.len < 0.35f * s.len) continue;
    if (std::fabs(s.line.nx * q.line.nx + s.line.ny * q.line.ny) < 0.985f) continue;  // 10°
    const float off = s.line.at((q.a + q.b) * 0.5f);
    if (std::fabs(off) < 3.f || std::fabs(off) > 45.f) continue;
    const float u0 = std::min(s.line.along(q.a), s.line.along(q.b)), u1 = std::max(s.line.along(q.a), s.line.along(q.b));
    if (std::min(t1, u1) - std::max(t0, u0) < 0.5f * q.len) continue;
    rows |= 1u << uint32_t((off + 45.f) / 3.f);
  }
  int company = 0;
  for (; rows; rows &= rows - 1) company++;
  return length * (1.f - ramp(float(company), kFew, kMany));
}

/** What lies among a pattern's edges counts little, unless it stands alone. */
void LineFinder::quieten() {
  for (Segment& s : segments_) {
    const float busy = ramp(s.unrest, kCalm, kBusy);
    if (busy <= 0) continue;
    const float keep = 1.f - (1.f - kPatternLeft) * busy * (1.f - alone(s));
    for (int i = s.first; i < s.last; i++) points_[size_t(i)].w *= keep;
    s.mass *= keep;
    s.m.scale(keep);
  }
}

void LineFinder::trace() {
  points_.clear();
  segments_.clear();
  for (int y = 3; y < h_ - 3; y++) {
    const uint8_t* m = mask_.row(y);
    for (int x = 3; x < w_ - 3; x++) {
      if (!m[x]) continue;
      chain_.clear();
      walk(x, y, -1.f);
      std::reverse(chain_.begin(), chain_.end());
      walk(x, y, 1.f);
      split(0, int(chain_.size()));
    }
  }
}

void LineFinder::profile(EdgeLine& l) {
  // the stretch inside the frame
  const Pt corner[4] = {{0, 0}, {float(w_ - 1), 0}, {float(w_ - 1), float(h_ - 1)}, {0, float(h_ - 1)}};
  float lo = 1e9f, hi = -1e9f;
  for (const Pt& p : corner) {
    lo = std::min(lo, l.line.along(p));
    hi = std::max(hi, l.line.along(p));
  }
  l.origin = std::floor(lo) - 1;
  const size_t bins = size_t(hi - l.origin) + 3;
  l.from = 1e9f;
  l.to = -1e9f;
  for (int i = 0; i < 4; i++) {
    const Pt a = corner[i], b = corner[(i + 1) & 3];
    const float da = l.line.at(a), db = l.line.at(b);
    if (da * db > 0 || da == db) continue;
    const float t = l.line.along(a + (b - a) * (da / (da - db)));
    l.from = std::min(l.from, t);
    l.to = std::max(l.to, t);
  }
  binsA_.assign(bins, 0.f);
  binsB_.assign(bins, 0.f);
  for (const Segment& s : segments_) {
    const float dot = l.line.nx * s.line.nx + l.line.ny * s.line.ny;
    if (std::fabs(dot) < 0.93f) continue;  // 21°
    const float da = l.line.at(s.a), db = l.line.at(s.b);
    if ((da > 2.2f && db > 2.2f) || (da < -2.2f && db < -2.2f)) continue;
    std::vector<float>& bin = dot > 0 ? binsA_ : binsB_;
    for (int i = s.first; i < s.last; i++) {
      const EdgePoint& p = points_[size_t(i)];
      const float d = std::fabs(l.line.at({p.x, p.y}));
      if (d > 2.2f) continue;
      const size_t t = size_t(l.line.along({p.x, p.y}) - l.origin);
      const float v = p.w * (d < 1.2f ? 1.f : 1.f - 0.5f * (d - 1.2f));
      if (t < bins && v > bin[t]) bin[t] = v;
    }
  }
  l.plus.resize(bins + 1);
  l.minus.resize(bins + 1);
  l.plus[0] = l.minus[0] = 0;
  float sa = 0, sb = 0;
  for (size_t i = 0; i < bins; i++) {
    // on a slanted line the points are up to 1.4 px apart: close the holes
    const size_t p = i ? i - 1 : 0, n = i + 1 < bins ? i + 1 : i;
    const float a = std::max(binsA_[i], std::min(1.f, 0.95f * std::max(binsA_[p], binsA_[n])));
    const float b = std::max(binsB_[i], std::min(1.f, 0.95f * std::max(binsB_[p], binsB_[n])));
    sa += std::min(1.f, a + kDarkInside * b);
    sb += std::min(1.f, b + kDarkInside * a);
    l.plus[i + 1] = sa;
    l.minus[i + 1] = sb;
  }
  l.strength = std::max(sa, sb);
}

/** Add a line unless it is already there. */
bool LineFinder::addLine(const Line& line, bool border) {
  for (const EdgeLine& o : lines_) {
    const float dot = o.line.nx * line.nx + o.line.ny * line.ny;
    if (std::fabs(dot) < 0.9994f) continue;  // 2°
    // compare where they cross the frame
    const Pt mid{float(w_) / 2, float(h_) / 2};
    const Pt on = mid - Pt{line.nx, line.ny} * line.at(mid);
    const float reach = 0.35f * float(std::max(w_, h_));
    const Pt d{-line.ny, line.nx};
    if (std::fabs(o.line.at(on + d * reach)) < 1.6f && std::fabs(o.line.at(on - d * reach)) < 1.6f) return false;
  }
  EdgeLine l;
  if (!pool_.empty()) {
    l = std::move(pool_.back());
    pool_.pop_back();
  }
  l.line = line;
  l.border = border;
  profile(l);
  lines_.push_back(std::move(l));
  return true;
}

void LineFinder::joinSegments() {
  const size_t n = segments_.size();
  order_.resize(n);
  for (size_t i = 0; i < n; i++) order_[i] = int(i);
  std::sort(order_.begin(), order_.end(), [&](int a, int b) { return segments_[size_t(a)].mass > segments_[size_t(b)].mass; });
  used_.assign(n, 0);
  for (int id : order_) {
    if (lines_.size() >= kTryLines) break;
    const Segment& s = segments_[size_t(id)];
    if (used_[size_t(id)] || s.len < kSeed) continue;
    // Grow along the line: a short piece knows its own place well and its direction badly, so what
    // lies far beyond the current ends may stray more, and every piece found makes the aim better.
    Line line = s.line;
    float lo = std::min(line.along(s.a), line.along(s.b)), hi = std::max(line.along(s.a), line.along(s.b));
    size_t count = 1;
    for (int round = 0; round < 6; round++) {
      Moments next = s.m;
      const float slack = 1.3f / std::max(hi - lo, 10.f);
      const Pt mid{line.nx * line.c - line.ny * (lo + hi) / 2, line.ny * line.c + line.nx * (lo + hi) / 2};
      const float half = (hi - lo) / 2;
      float a = 1e9f, b = -1e9f;
      members_.clear();
      for (size_t j = 0; j < n; j++) {
        const Segment& q = segments_[j];
        if (int(j) != id) {
          if (std::fabs(line.nx * q.line.nx + line.ny * q.line.ny) < 0.93f) continue;  // 21°
          const Pt qm = (q.a + q.b) * 0.5f;
          const float tol = 1.4f + std::min(6.f, slack * std::max(0.f, dist(qm, mid) - half));
          if (std::fabs(line.at(q.a)) > tol || std::fabs(line.at(q.b)) > tol) continue;
          next.add(q.m);
        }
        members_.push_back(int(j));
        const float ta = line.along(q.a), tb = line.along(q.b);
        a = std::min(a, std::min(ta, tb));
        b = std::max(b, std::max(ta, tb));
      }
      const bool same = round > 0 && members_.size() == count;
      count = members_.size();
      const Line fitted = next.fit();
      line = fitted.nx * line.nx + fitted.ny * line.ny < 0 ? Line{-fitted.nx, -fitted.ny, -fitted.c} : fitted;
      lo = a;
      hi = b;
      if (same) break;
    }
    for (int j : members_) used_[size_t(j)] = 1;
    used_[size_t(id)] = 1;
    addLine(line, false);
  }
  if (lines_.size() > kMaxLines) {
    std::nth_element(lines_.begin(), lines_.begin() + long(kMaxLines), lines_.end(), [](const EdgeLine& a, const EdgeLine& b) { return a.strength > b.strength; });
    while (lines_.size() > kMaxLines) {
      pool_.push_back(std::move(lines_.back()));
      lines_.pop_back();
    }
  }
}

bool LineFinder::refine(const Line& guess, float t0, float t1, float band, Line& out) const {
  // The offset with the most evidence, then least squares around it, twice.
  constexpr int kBins = 32;
  float votes[kBins] = {0};
  const float scale = float(kBins) / (2 * band);
  const auto each = [&](auto&& fn) {
    for (const Segment& s : segments_) {
      if (std::fabs(guess.nx * s.line.nx + guess.ny * s.line.ny) < 0.966f) continue;  // 15°
      const float da = guess.at(s.a), db = guess.at(s.b);
      if ((da > band && db > band) || (da < -band && db < -band)) continue;
      for (int i = s.first; i < s.last; i++) {
        const EdgePoint& p = points_[size_t(i)];
        const float t = guess.along({p.x, p.y});
        if (t < t0 || t > t1) continue;
        fn(p);
      }
    }
  };
  each([&](const EdgePoint& p) {
    const float u = (guess.at({p.x, p.y}) + band) * scale;
    if (u >= 0 && u < float(kBins)) votes[int(u)] += p.w;
  });
  float best = 0, off = 0;
  for (int i = 1; i < kBins - 1; i++) {
    const float v = votes[i - 1] + votes[i] + votes[i + 1];
    if (v > best) {
      best = v;
      off = (float(i) + 0.5f) / scale - band;
    }
  }
  if (best < 0.12f * (t1 - t0)) return false;
  Line line{guess.nx, guess.ny, guess.c + off};
  float tol = 2.f;
  for (int round = 0; round < 3; round++) {
    Moments m;
    each([&](const EdgePoint& p) {
      if (std::fabs(line.at({p.x, p.y})) <= tol) m.add(p.x, p.y, p.w);
    });
    if (m.n < 0.1 * double(t1 - t0) || m.n < 3) return false;
    const Line next = m.fit();
    line = next.nx * guess.nx + next.ny * guess.ny < 0 ? Line{-next.nx, -next.ny, -next.c} : next;
    tol = 1.2f;
  }
  out = line;
  return true;
}

void LineFinder::addPriorLines(const Quad& prior) {
  for (int i = 0; i < 4; i++) {
    const Pt a = prior[size_t(i)], b = prior[size_t((i + 1) & 3)];
    const float len = dist(a, b);
    if (len < 12) continue;
    const Line guess = lineThrough(a, b);
    const float t0 = guess.along(a), t1 = guess.along(b);
    Line fitted;
    if (refine(guess, std::min(t0, t1) + 0.04f * len, std::max(t0, t1) - 0.04f * len, 5.f, fitted)) addLine(fitted, false);
  }
}

void LineFinder::run(const SmallFrame& f, const Quad* prior) {
  w_ = f.y.w;
  h_ = f.y.h;
  for (EdgeLine& l : lines_) pool_.push_back(std::move(l));
  lines_.clear();
  preparePaper(f);
  gradients(f);
  findEdges();
  trace();
  quieten();
  if (prior) addPriorLines(*prior);
  joinSegments();
  const float r = float(w_ - 1), b = float(h_ - 1);
  addLine({1, 0, 0}, true);
  addLine({1, 0, r}, true);
  addLine({0, 1, 0}, true);
  addLine({0, 1, b}, true);
}

}  // namespace fs
