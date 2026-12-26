#include "quads.hpp"

namespace fs {

namespace {

/** Evidence granted to a side on the frame's border: the page may well go on there. */
constexpr float kBorderCover = 0.42f;
/** A side needs at least this much evidence to be tried at all. */
constexpr float kMinCover = 0.14f;
/** Smallest outline, as a share of the frame. */
constexpr float kMinArea = 0.025f;
/** Corners may lie this far outside the frame (share of its size). */
constexpr float kOutside = 0.16f;
/** Factor for an outline whose inside has no tone in common, and what a patchwork loses on top. */
constexpr float kUneven = 0.72f, kPatched = 0.12f;
/** What an outline loses when its paper goes on beyond one of its sides. */
constexpr float kGoesOn = 0.3f;
/** What an outline at the expected place gains. */
constexpr float kPriorGain = 0.14f;
/** Candidates that get the closer look. */
constexpr size_t kKeep = 40;
/** Score an enclosing outline needs, as a share of the best one's; less when the inner one is clearly a part. */
constexpr float kOuter = 0.7f, kOuterOfPart = 0.5f;
/** An enclosing outline is so much larger; less only for a strip at one end, and when the evidence is as good. */
constexpr float kMuchMore = 1.12f, kMore = 1.03f;
/** Evidence an enclosing outline needs next to each corner, and along what it adds to a side. */
constexpr float kReach = 0.2f, kAdded = 0.45f;
/** With so much along both of the sides that lead to it, a far side may lack evidence next to a corner (a light sky on a light desk). */
constexpr float kLedTo = 0.75f, kFar = 0.5f;

/** Evidence on the stretch t0..t1 of a line, per pixel; the part outside the frame is not judged. */
struct Cover {
  float plus = 0, minus = 0;
  /** Share of the stretch that is inside the frame. */
  float seen = 0;
};
inline Cover coverOf(const EdgeLine& l, float t0, float t1) {
  if (t0 > t1) std::swap(t0, t1);
  const float a = std::max(t0, l.from), b = std::min(t1, l.to);
  Cover c;
  if (b - a < 1) return c;
  c.seen = (b - a) / (t1 - t0);
  if (l.border) {
    c.plus = c.minus = kBorderCover;
    return c;
  }
  const float k = 1.f / (b - a);
  c.plus = std::min(1.f, l.covered(true, a, b) * k);
  c.minus = std::min(1.f, l.covered(false, a, b) * k);
  return c;
}

/** One edge running on past a corner is a table's or a neighbour's; all of them running on is a grid. */
inline float overrunFactor(float overrun) { return 1.f - 0.4f * overrun - 0.35f * ramp(overrun, 0.45f, 0.85f); }

/** What speaks for an outline, whatever its size, place and tone: its edges, the weakest side, and that they end at the corners. */
float evidenceOf(const Candidate& k) {
  float sum = 0, total = 0, least = 1;
  for (int i = 0; i < 4; i++) {
    const float len = dist(k.quad[size_t(i)], k.quad[size_t((i + 1) & 3)]);
    sum += len * k.cover[i];
    total += len;
    least = std::min(least, k.cover[i]);
  }
  return (0.6f * sum / total + 0.4f * least) * overrunFactor(k.overrun);
}

inline float sample(const Plane16& p, float x, float y) {
  x = clamp(x, 0.f, float(p.w - 1) - 0.001f);
  y = clamp(y, 0.f, float(p.h - 1) - 0.001f);
  const int ix = int(x), iy = int(y);
  const float fx = x - float(ix), fy = y - float(iy);
  const int16_t *a = p.row(iy) + ix, *b = a + p.w;
  return ((float(a[0]) * (1 - fx) + float(a[1]) * fx) * (1 - fy) + (float(b[0]) * (1 - fx) + float(b[1]) * fx) * fy) / 16.f;
}

/** All of `in` lies inside `out`, give or take `slack` px. */
bool holds(const Quad& out, const Quad& in, float slack) {
  for (size_t i = 0; i < 4; i++) {
    const Line l = lineThrough(out[i], out[(i + 1) & 3]);
    for (const Pt& p : in)
      if (l.at(p) < -slack) return false;
  }
  return true;
}

template <size_t N>
float median(std::array<float, N> v, size_t n) {
  std::nth_element(v.begin(), v.begin() + long(n / 2), v.begin() + long(n));
  return v[n / 2];
}

/**
 * The strip between two nested outlines is as light as what the inner one holds. It is around a
 * picture or a table on a page; it is not on the desk around a page or the bezel around a screen.
 */
bool paperBetween(const Quad& out, const Quad& in, const Plane16& paper) {
  std::array<float, 400> strip{}, inner{};
  size_t n = 0, m = 0;
  Line side[4];
  for (size_t i = 0; i < 4; i++) side[i] = lineThrough(in[i], in[(i + 1) & 3]);
  const Homography h = unitSquareTo(out);
  for (int y = 0; y < 20; y++) {
    for (int x = 0; x < 20; x++) {
      const Pt p = h.map(0.02f + 0.96f * (float(x) + 0.5f) / 20.f, 0.02f + 0.96f * (float(y) + 0.5f) / 20.f);
      if (p.x < 0 || p.y < 0 || p.x > float(paper.w - 1) || p.y > float(paper.h - 1)) continue;
      float d = 1e9f;
      for (const Line& l : side) d = std::min(d, l.at(p));
      if (d > 2) inner[m++] = sample(paper, p.x, p.y);
      else if (d < -2) strip[n++] = sample(paper, p.x, p.y);
    }
  }
  if (n < 8 || m < 8) return n >= 8 || m >= 8;
  const auto light = [](std::array<float, 400>& v, size_t c) {
    std::nth_element(v.begin(), v.begin() + long(c * 3 / 4), v.begin() + long(c));
    return v[c * 3 / 4];
  };
  const float a = light(inner, m), b = light(strip, n);
  return b > a - 5.f - 0.03f * a;
}

}  // namespace

float QuadFinder::shapeOf(Candidate& k) const {
  k.pose = poseOf(k.quad, w_, h_, focal_);
  k.area = quadArea(k.quad) / (w_ * h_);
  float f = 1.f - 0.6f * ramp(k.pose.skew, 5.f, 25.f);
  f *= 1.f - 0.6f * ramp(k.pose.tilt, 48.f, 72.f);
  // Corners seen at a sharp angle do not happen with paper in front of a camera.
  for (int i = 0; i < 4; i++) {
    const Pt a = k.quad[size_t((i + 3) & 3)] - k.quad[size_t(i)], b = k.quad[size_t((i + 1) & 3)] - k.quad[size_t(i)];
    const float c = std::fabs((a.x * b.x + a.y * b.y) / std::max(1e-6f, std::hypot(a.x, a.y) * std::hypot(b.x, b.y)));
    f *= 1.f - 0.5f * ramp(c, 0.5f, 0.85f);
  }
  const float ratio = std::max(k.pose.aspect, 1.f / std::max(k.pose.aspect, 1e-3f));
  f *= 1.f - 0.4f * ramp(ratio, 5.f, 9.f);
  const bool card = opt_.detect == FS_DETECT_CARD;
  const float want = card ? 85.6f / 53.98f : opt_.aspect;
  // A page that runs out of the frame shows no true ratio.
  if (want > 0 && !k.borders) {
    const float off = std::fabs(std::log(ratio / std::max(want, 1.f / want)));
    f *= card ? 1.f - 0.7f * ramp(off, 0.06f, 0.25f) : 1.f - 0.3f * ramp(off, 0.08f, 0.4f);
  }
  // Nobody scans a card that sticks out of the frame, while tablecloth squares do.
  if (card && k.borders) f *= 0.6f;
  f *= 0.6f + 0.4f * std::min(1.f, std::sqrt(k.area / 0.4f));
  // People aim at what they scan: an outline that does not even hold the middle of the frame is
  // something lying next to it.
  const Pt c = centre(k.quad), aim{(w_ - 1) / 2, (h_ - 1) / 2};
  const float reach = 0.5f * std::hypot(w_, h_);
  f *= 1.f - 0.12f * std::min(1.f, dist(c, aim) / reach);
  float away = 0;
  for (size_t i = 0; i < 4; i++) away = std::max(away, -lineThrough(k.quad[i], k.quad[(i + 1) & 3]).at(aim));
  f *= 1.f - 0.5f * ramp(away / reach, 0.f, 0.3f);
  if (k.borders) f *= k.borders == 1 ? 0.94f : 0.82f;
  if (prior_) {
    float size = 0;
    for (int i = 0; i < 4; i++) size = std::max(size, dist((*prior_)[size_t(i)], (*prior_)[size_t((i + 2) & 3)]));
    f *= 1.f + kPriorGain * (1.f - ramp(cornerDistance(k.quad, *prior_) / std::max(size, 1.f), 0.03f, 0.12f));
  }
  return f;
}

void QuadFinder::overrunOf(Candidate& k) const {
  float sum = 0, n = 0;
  for (int i = 0; i < 4; i++) {
    const EdgeLine& l = (*lines_)[size_t(k.line[i])];
    if (l.border) continue;
    float t0 = l.line.along(k.quad[size_t(i)]), t1 = l.line.along(k.quad[size_t((i + 1) & 3)]);
    if (t0 > t1) std::swap(t0, t1);
    const float len = clamp(0.2f * (t1 - t0), 8.f, 30.f);
    for (int end = 0; end < 2; end++) {
      // start 3 px past the corner: blur rounds it
      const float a = std::max(l.from, end ? t1 + 3 : t0 - 3 - len), b = std::min(l.to, end ? t1 + 3 + len : t0 - 3);
      if (b - a < 5) continue;
      sum += std::max(l.covered(true, a, b), l.covered(false, a, b)) / (b - a);
      n += 1;
    }
  }
  k.overrun = n > 0 ? sum / n : 0;
}

void QuadFinder::rank(Candidate& k) const { k.score = evidenceOf(k) * (0.7f + 0.3f * k.reach) * (0.9f + 0.1f * k.bright) * k.shape; }

void QuadFinder::keep(const Candidate& k) {
  if (k.score <= bar_) return;
  const auto weaker = [](const Candidate& a, const Candidate& b) { return a.score < b.score; };
  auto place = top_.end();
  for (auto o = top_.begin(); o != top_.end() && place == top_.end(); ++o)
    if (cornerDistance(o->quad, k.quad) <= 2.5f) place = o;
  if (place != top_.end()) {
    if (k.score > place->score) *place = k;
  } else if (top_.size() < kKeep) {
    top_.push_back(k);
  } else {
    *std::min_element(top_.begin(), top_.end(), weaker) = k;
  }
  if (top_.size() == kKeep) bar_ = std::min_element(top_.begin(), top_.end(), weaker)->score;
}

/** Evidence along the fifth of side `i` next to its last (`end`) or first corner. */
float QuadFinder::nearCorner(const Candidate& k, int i, bool end) const {
  const EdgeLine& l = (*lines_)[size_t(k.line[i])];
  if (l.border) return 1;
  const float t0 = l.line.along(k.quad[size_t(i)]), t1 = l.line.along(k.quad[size_t((i + 1) & 3)]);
  const float corner = end ? t1 : t0, len = std::max(10.f, 0.2f * std::fabs(t1 - t0));
  const float inward = (end ? t0 : t1) > corner ? 1.f : -1.f;
  // Edges are not followed within 3 px of the border.
  const float a = clamp(corner + 4 * inward, l.from, l.to), b = clamp(corner + (4 + len) * inward, l.from, l.to);
  const float lo = std::min(a, b), hi = std::max(a, b);
  if (hi - lo < 4) return 0;
  return std::max(l.covered(true, lo, hi), l.covered(false, lo, hi)) / (hi - lo);
}

/** Lines a, b are opposite sides, c, d the other two. False when it cannot reach `atLeast`. */
bool QuadFinder::consider(int a, int b, int c, int d, float atLeast, Candidate& k) const {
  Quad q = {at(a, c).p, at(a, d).p, at(b, d).p, at(b, c).p};
  int side[4] = {a, d, b, c};
  if (!isConvex(q)) return false;
  if (quadArea(q) < 0) {
    std::swap(q[1], q[3]);
    std::swap(side[0], side[3]);
    std::swap(side[1], side[2]);
  }
  if (quadArea(q) < kMinArea * w_ * h_) return false;
  k.quad = q;
  const Pt mid = centre(q);
  float total = 0, sum = 0, least = 1, light = 0, dark = 0;
  for (int i = 0; i < 4; i++) {
    k.line[i] = side[i];
    const EdgeLine& l = (*lines_)[size_t(side[i])];
    const Pt p0 = q[size_t(i)], p1 = q[size_t((i + 1) & 3)];
    const float len = dist(p0, p1);
    if (len < minSide_) return false;
    const Cover v = coverOf(l, l.line.along(p0), l.line.along(p1));
    const bool plusInside = l.line.at(mid) > 0;
    k.cover[i] = plusInside ? v.plus : v.minus;
    if (k.cover[i] < kMinCover) return false;
    // mostly outside the frame: what little is seen proves little
    if (v.seen < 0.5f) k.cover[i] *= 0.5f + v.seen;
    if (l.border && ++k.borders > 2) return false;  // one edge alone could be anything
    const bool brighter = plusInside ? v.plus >= v.minus : v.minus >= v.plus;
    if (l.border || brighter) k.bright += len;
    if (!l.border) (brighter ? light : dark) += len;
    total += len;
    sum += len * k.cover[i];
    least = std::min(least, k.cover[i]);
  }
  // Everything that follows can only lower this (or raise it by what the prior gives).
  if ((0.6f * sum / total + 0.4f * least) * (prior_ ? 1.f + kPriorGain : 1.f) < atLeast) return false;
  // A page that runs out of the frame has edges right up to the border. Without them the border only
  // stands in for a side that was missed.
  if (k.borders) {
    for (int i = 0; i < 4; i++) {
      if (!(*lines_)[size_t(side[i])].border) continue;
      const float reach = std::min(nearCorner(k, (i + 3) & 3, true), nearCorner(k, (i + 1) & 3, false));
      k.cover[i] *= 0.2f + 0.8f * ramp(reach, 0.1f, 0.5f);
      if (k.cover[i] < kMinCover) return false;
    }
  }
  float reach = 0;
  for (int i = 0; i < 4; i++) reach += ramp(nearCorner(k, i, false), 0.05f, 0.5f) + ramp(nearCorner(k, i, true), 0.05f, 0.5f);
  k.reach = reach / 8;
  k.bright /= total;
  k.mixed = std::min(light, dark) / std::max(1.f, light + dark);
  k.shape = shapeOf(k);
  overrunOf(k);
  rank(k);
  return true;
}

void QuadFinder::enumerate(const LineFinder& lines) {
  lines_ = &lines.lines();
  const std::vector<EdgeLine>& ls = *lines_;
  n_ = int(ls.size());
  cross_.assign(size_t(n_) * size_t(n_), Cross{});
  const float mx = kOutside * w_, my = kOutside * h_;
  for (int i = 0; i < n_; i++) {
    for (int j = i + 1; j < n_; j++) {
      const Line &a = ls[size_t(i)].line, &b = ls[size_t(j)].line;
      if (std::fabs(a.nx * b.nx + a.ny * b.ny) > 0.85f) continue;  // cross at 32° or more
      Pt p;
      if (!intersect(a, b, p)) continue;
      if (p.x < -mx || p.y < -my || p.x > w_ - 1 + mx || p.y > h_ - 1 + my) continue;
      cross_[size_t(i) * size_t(n_) + size_t(j)] = {p, a.along(p), true};
      cross_[size_t(j) * size_t(n_) + size_t(i)] = {p, b.along(p), true};
    }
  }
  struct Rung {
    int line;
    float cover;
  };
  std::array<Rung, 64> rungs;
  for (int c = 0; c < n_; c++) {
    for (int d = c + 1; d < n_; d++) {
      const Line &lc = ls[size_t(c)].line, &ld = ls[size_t(d)].line;
      if (std::fabs(lc.nx * ld.nx + lc.ny * ld.ny) < 0.64f) continue;  // opposite sides: within 50°
      // lines crossing both, with some evidence between the two; c is the lowest index of the four,
      // so each quad comes up once
      size_t m = 0;
      for (int a = c + 1; a < n_ && m < rungs.size(); a++) {
        if (a == d || !at(a, c).ok || !at(a, d).ok) continue;
        const float t0 = at(a, c).t, t1 = at(a, d).t;
        if (std::fabs(t1 - t0) < minSide_) continue;
        const Cover v = coverOf(ls[size_t(a)], t0, t1);
        const float best = std::max(v.plus, v.minus);
        if (best < kMinCover) continue;
        rungs[m++] = {a, best * std::min(std::fabs(t1 - t0), 400.f)};
      }
      if (m < 2) continue;
      constexpr size_t kRungs = 14;
      if (m > kRungs) {
        std::nth_element(rungs.begin(), rungs.begin() + kRungs, rungs.begin() + long(m), [](const Rung& x, const Rung& y) { return x.cover > y.cover; });
        m = kRungs;
      }
      for (size_t i = 0; i < m; i++) {
        for (size_t j = i + 1; j < m; j++) {
          const int a = rungs[i].line, b = rungs[j].line;
          const Line &la = ls[size_t(a)].line, &lb = ls[size_t(b)].line;
          if (std::fabs(la.nx * lb.nx + la.ny * lb.ny) < 0.64f) continue;
          Candidate k;
          if (consider(a, b, c, d, bar_, k)) keep(k);
        }
      }
    }
  }
}

/** Look at the picture along and inside the outline. */
void QuadFinder::inspect(Candidate& k, const LineFinder& lines, const SmallFrame& f) const {
  const Plane16& paper = lines.paper();
  const Pt mid = centre(k.quad);
  for (int i = 0; i < 4; i++) {
    const EdgeLine& l = (*lines_)[size_t(k.line[i])];
    if (l.border) continue;
    const Pt a = k.quad[size_t(i)], b = k.quad[size_t((i + 1) & 3)];
    const float in = l.line.at(mid) > 0 ? 4.f : -4.f;
    const Pt n{l.line.nx * in, l.line.ny * in};
    // The same surface on both sides is a line on the page, not its edge.
    std::array<float, 16> step{};
    size_t m = 0;
    for (int s = 0; s < 16; s++) {
      const Pt p = a + (b - a) * (0.05f + 0.9f * (float(s) + 0.5f) / 16.f);
      const Pt pi = p + n, po = p - n;
      if (po.x < 0 || po.y < 0 || po.x > w_ - 1 || po.y > h_ - 1) continue;
      float d = std::fabs(sample(paper, pi.x, pi.y) - sample(paper, po.x, po.y));
      if (f.colour) {
        const auto c = [&](const Plane8& q, Pt z) { return float(q.at(clamp(int(z.x + 0.5f), 0, q.w - 1), clamp(int(z.y + 0.5f), 0, q.h - 1))); };
        d = std::max(d, 1.2f * std::max(std::fabs(c(f.u, pi) - c(f.u, po)), std::fabs(c(f.v, pi) - c(f.v, po))));
      }
      step[m++] = d;
    }
    if (m >= 6) k.cover[i] *= 0.25f + 0.75f * ramp(median(step, m), 0.5f, 4.f);
  }
  // Paper is mostly one tone, whatever is printed on it.
  struct Tone {
    float y, u, v;
  };
  const auto tone = [&](Pt p) {
    const int x = clamp(int(p.x + 0.5f), 0, paper.w - 1), y = clamp(int(p.y + 0.5f), 0, paper.h - 1);
    return Tone{float(paper.at(x, y)) / 16.f, f.colour ? float(f.u.at(x, y)) : 128.f, f.colour ? float(f.v.at(x, y)) : 128.f};
  };
  const auto inFrame = [&](Pt p) { return p.x >= 0 && p.y >= 0 && p.x <= w_ - 1 && p.y <= h_ - 1; };
  std::array<Tone, 100> inside{};
  std::array<float, 100> ys{}, us{}, vs{};
  size_t m = 0;
  for (int y = 0; y < 10; y++) {
    for (int x = 0; x < 10; x++) {
      const float u = (float(x) + 0.75f) / 10.5f, v = (float(y) + 0.75f) / 10.5f;
      const Pt p = (k.quad[0] * (1 - u) + k.quad[1] * u) * (1 - v) + (k.quad[3] * (1 - u) + k.quad[2] * u) * v;
      if (!inFrame(p)) continue;
      inside[m] = tone(p);
      ys[m] = inside[m].y;
      us[m] = inside[m].u;
      vs[m] = inside[m].v;
      m++;
    }
  }
  if (m > 20) {
    const Tone t{median(ys, m), median(us, m), median(vs, m)};
    const auto same = [&](const Tone& o) { return std::fabs(o.y - t.y) < 12.f + 0.1f * t.y && std::fabs(o.u - t.u) < 9.f && std::fabs(o.v - t.v) < 9.f; };
    float even = 0;
    for (size_t i = 0; i < m; i++) even += same(inside[i]) ? 1.f : 0.f;
    k.even = even / float(m);
    // Beyond a true side something else begins. Where the same surface goes on, the side is a heading
    // or a table row; where it goes on everywhere, it is a white desk (or a board among boards).
    for (int i = 0; i < 4; i++) {
      const EdgeLine& l = (*lines_)[size_t(k.line[i])];
      k.beyond[i] = -1;
      if (l.border) continue;
      const Pt a = k.quad[size_t(i)], b = k.quad[size_t((i + 1) & 3)];
      const float out = l.line.at(mid) > 0 ? -1.f : 1.f;
      float hit = 0, seen = 0;
      for (int s = 0; s < 12; s++) {
        const Pt p = a + (b - a) * (0.06f + 0.88f * (float(s) + 0.5f) / 12.f);
        for (float d : {4.f, 7.f, 10.f, 13.f}) {
          const Pt q{p.x + l.line.nx * out * d, p.y + l.line.ny * out * d};
          if (!inFrame(q)) continue;
          seen++;
          hit += same(tone(q)) ? 1.f : 0.f;
        }
      }
      if (seen >= 12) k.beyond[i] = hit / seen;
    }
  }
  rank(k);
  k.score *= kUneven + (1.f - kUneven) * ramp(k.even, 0.3f, 0.65f) - kPatched * (1.f - ramp(k.even, 0.f, 0.3f));
  float most = 0, sum = 0;
  int sides = 0;
  for (float v : k.beyond) {
    if (v < 0) continue;
    most = std::max(most, v);
    sum += v;
    sides++;
  }
  if (sides >= 2) k.score *= 1.f - kGoesOn * ramp(most - (sum - most) / float(sides - 1), 0.3f, 0.75f);
  // With the frame's border for a side there is less to go by, so the rest must be clear.
  if (k.borders) {
    k.closed = 1.f - 0.4f * ramp(k.mixed, 0.1f, 0.35f);
    if (sides >= 1) k.closed *= 1.f - (k.borders > 1 ? 0.6f : 0.35f) * ramp(sum / float(sides), 0.15f, 0.5f);
  }
  k.score *= k.closed;
}

/** Final corners: each side fitted again to its own edge points only. */
void QuadFinder::settle(Candidate& k, const LineFinder& lines) const {
  Line side[4];
  for (int i = 0; i < 4; i++) {
    const EdgeLine& l = (*lines_)[size_t(k.line[i])];
    side[i] = l.line;
    if (l.border) continue;
    float t0 = l.line.along(k.quad[size_t(i)]), t1 = l.line.along(k.quad[size_t((i + 1) & 3)]);
    if (t0 > t1) std::swap(t0, t1);
    const float cut = 0.03f * (t1 - t0) + 1;
    Line fitted;
    if (lines.refine(l.line, t0 + cut, t1 - cut, 2.5f, fitted)) side[i] = fitted;
  }
  Quad q;
  for (int i = 0; i < 4; i++)
    if (!intersect(side[(i + 3) & 3], side[i], q[size_t(i)])) return;
  if (isConvex(q) && cornerDistance(q, k.quad) < 0.05f * (w_ + h_)) k.quad = q;
}

/**
 * Sides the nested outline `in` shares with `out`, or -1 when `out` is only `in` stretched to the next
 * edge behind it (a page whose long sides are carried on to the edge of the table): there the added
 * stretches are bare.
 */
int QuadFinder::extends(const Candidate& out, const Candidate& in) const {
  int shared = 0, bare = -1;
  float least = 1;
  for (int j = 0; j < 4; j++) {
    const EdgeLine& l = (*lines_)[size_t(out.line[j])];
    const Pt o0 = out.quad[size_t(j)], o1 = out.quad[size_t((j + 1) & 3)];
    bool same = false;
    for (size_t i = 0; i < 4 && !same; i++) {
      const Pt a = in.quad[i], b = in.quad[(i + 1) & 3];
      if (std::fabs(l.line.at(a)) > 3.5f || std::fabs(l.line.at(b)) > 3.5f) continue;
      same = true;
      shared++;
      for (const auto& [from, to] : {std::pair<Pt, Pt>{o0, a}, std::pair<Pt, Pt>{b, o1}}) {
        float lo = l.line.along(from), hi = l.line.along(to);
        if (lo > hi) std::swap(lo, hi);
        lo = std::max(lo + 3, l.from);
        hi = std::min(hi - 3, l.to);
        if (hi - lo < 4) continue;
        const float added = std::max(l.covered(true, lo, hi), l.covered(false, lo, hi)) / (hi - lo);
        if (added < kAdded) return -1;
        least = std::min(least, added);
      }
    }
    if (same || std::min(nearCorner(out, j, false), nearCorner(out, j, true)) >= kReach) continue;
    if (bare >= 0) return -1;
    bare = j;
  }
  if (bare < 0) return shared;
  const auto seen = [&](Pt p) { return p.x >= 0 && p.y >= 0 && p.x <= w_ - 1 && p.y <= h_ - 1; };
  const bool far = out.cover[bare] >= kFar && seen(out.quad[size_t(bare)]) && seen(out.quad[size_t((bare + 1) & 3)]);
  return shared >= 3 && least >= kLedTo && far ? shared : -1;
}

bool QuadFinder::judge(const LineFinder& lines, const SmallFrame& f, const Quad& quad, Candidate& k) {
  for (size_t i = 0; i < 4; i++) {
    const Pt a = quad[i], b = quad[(i + 1) & 3];
    float best = 4.f;
    for (int j = 0; j < n_; j++) {
      const Line& l = (*lines_)[size_t(j)].line;
      const float d = std::max(std::fabs(l.at(a + (b - a) * 0.1f)), std::fabs(l.at(a + (b - a) * 0.9f)));
      if (d < best) {
        best = d;
        k.line[i] = j;
      }
    }
  }
  if (*std::min_element(k.line, k.line + 4) < 0) return false;
  Candidate c;
  if (!at(k.line[0], k.line[1]).ok || !at(k.line[1], k.line[2]).ok || !at(k.line[2], k.line[3]).ok || !at(k.line[3], k.line[0]).ok) return false;
  if (!consider(k.line[0], k.line[2], k.line[1], k.line[3], 0, c)) return false;
  inspect(c, lines, f);
  k = c;
  return true;
}

bool QuadFinder::run(const LineFinder& lines, const SmallFrame& f, const fs_options& options, const Quad* prior, Candidate& best) {
  w_ = float(lines.width());
  h_ = float(lines.height());
  opt_ = options;
  prior_ = prior;
  focal_ = (options.focal > 0 ? options.focal : 0.77f) * std::max(w_, h_);
  minSide_ = 0.09f * std::min(w_, h_);
  top_.clear();
  bar_ = 0;
  enumerate(lines);
  if (top_.empty()) return false;
  for (Candidate& k : top_) inspect(k, lines, f);
  std::sort(top_.begin(), top_.end(), [](const Candidate& a, const Candidate& b) { return a.score > b.score; });
  best = top_[0];
  // Pages have pictures, tables and columns with sharp edges of their own, while a good rectangle
  // around a page is rare: the outer of two nested outlines may be weaker and still be the page.
  for (bool again = true; again;) {
    again = false;
    for (const Candidate& k : top_) {
      if (k.borders || k.area < kMore * best.area || !holds(k.quad, best.quad, 3.f)) continue;
      // Tile joints and boards around it run on.
      if (k.overrun > best.overrun + 0.25f) continue;
      const int shared = extends(k, best);
      if (shared < 0) continue;
      if (k.area < kMuchMore * best.area && (shared < 3 || evidenceOf(k) < evidenceOf(best))) continue;
      // Three sides in common, and their edges go on: the rest is a picture or a heading at one end.
      const float enough = shared >= 3 || best.bright < 0.3f ? kOuterOfPart : kOuter;
      if (k.score < enough * top_[0].score) continue;
      if (shared < 3 && !paperBetween(k.quad, best.quad, lines.paper())) continue;
      best = k;
      again = true;
      break;
    }
  }
  // A dark frame with a bright sheet in it is the casing of a screen (or a picture frame).
  if (best.bright < 0.3f) {
    for (const Candidate& k : top_) {
      if (k.bright < 0.7f || k.borders || k.area < 0.6f * best.area || k.area > 0.97f * best.area || k.score < 0.6f * best.score) continue;
      if (!holds(best.quad, k.quad, 1.f) || paperBetween(best.quad, k.quad, lines.paper())) continue;
      best = k;
      break;
    }
  }
  settle(best, lines);
  // Confidence is the evidence alone; size, place and the prior only decide between candidates.
  float sum = 0, total = 0, least = 1;
  for (int i = 0; i < 4; i++) {
    const float len = dist(best.quad[size_t(i)], best.quad[size_t((i + 1) & 3)]);
    sum += len * best.cover[i];
    total += len;
    least = std::min(least, best.cover[i]);
  }
  best.confidence = clamp((0.6f * sum / total + 0.4f * least) * overrunFactor(best.overrun) * best.closed * (0.7f + 0.3f * best.reach) * (1.f - 0.6f * ramp(best.pose.skew, 6.f, 25.f)), 0.f, 1.f);
  return best.score > 0.2f;
}

}  // namespace fs
