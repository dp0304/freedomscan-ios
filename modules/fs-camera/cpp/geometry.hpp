// Points, lines, quads. Index space: pixel centres at integers (the public API adds the +0.5).
#pragma once

#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>

namespace fs {

struct Pt {
  float x = 0, y = 0;
};

inline Pt operator+(Pt a, Pt b) { return {a.x + b.x, a.y + b.y}; }
inline Pt operator-(Pt a, Pt b) { return {a.x - b.x, a.y - b.y}; }
inline Pt operator*(Pt a, float k) { return {a.x * k, a.y * k}; }
inline float dist(Pt a, Pt b) { return std::hypot(a.x - b.x, a.y - b.y); }
inline float cross(Pt a, Pt b) { return a.x * b.y - a.y * b.x; }

/** Clockwise as seen (y down): top-left, top-right, bottom-right, bottom-left. */
using Quad = std::array<Pt, 4>;

/** nx·x + ny·y = c with |n| = 1. The direction along the line is (−ny, nx). */
struct Line {
  float nx = 0, ny = 1, c = 0;
  float at(Pt p) const { return nx * p.x + ny * p.y - c; }
  float along(Pt p) const { return -ny * p.x + nx * p.y; }
};

template <class T>
inline T clamp(T v, T lo, T hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

/** 0 at `a` and below, 1 at `b` and above, straight in between. */
inline float ramp(float v, float a, float b) { return clamp((v - a) / (b - a), 0.f, 1.f); }

inline bool intersect(const Line& a, const Line& b, Pt& out) {
  const float det = a.nx * b.ny - a.ny * b.nx;
  if (std::fabs(det) < 1e-6f) return false;
  out = {(a.c * b.ny - a.ny * b.c) / det, (a.nx * b.c - a.c * b.nx) / det};
  return true;
}

inline Line lineThrough(Pt a, Pt b) {
  const float len = std::max(dist(a, b), 1e-6f);
  Line l;
  l.nx = -(b.y - a.y) / len;
  l.ny = (b.x - a.x) / len;
  l.c = l.nx * a.x + l.ny * a.y;
  return l;
}

/** Second moments of a weighted point set: enough to fit a line, and they add up when merging. */
struct Moments {
  double n = 0, x = 0, y = 0, xx = 0, xy = 0, yy = 0;
  void add(float px, float py, float w) {
    n += w;
    x += double(w) * px;
    y += double(w) * py;
    xx += double(w) * px * px;
    xy += double(w) * px * py;
    yy += double(w) * py * py;
  }
  void scale(double k) {
    n *= k;
    x *= k;
    y *= k;
    xx *= k;
    xy *= k;
    yy *= k;
  }
  void add(const Moments& o) {
    n += o.n;
    x += o.x;
    y += o.y;
    xx += o.xx;
    xy += o.xy;
    yy += o.yy;
  }
  /** Total least squares. `spread` gets the mean squared distance from the line. */
  Line fit(float* spread = nullptr) const {
    const double mx = x / n, my = y / n;
    const double cxx = xx / n - mx * mx, cxy = xy / n - mx * my, cyy = yy / n - my * my;
    const double theta = 0.5 * std::atan2(2 * cxy, cxx - cyy);
    Line l;
    l.nx = float(-std::sin(theta));
    l.ny = float(std::cos(theta));
    l.c = float(l.nx * mx + l.ny * my);
    if (spread) *spread = float(std::max(0.0, l.nx * l.nx * cxx + 2 * l.nx * l.ny * cxy + l.ny * l.ny * cyy));
    return l;
  }
};

/** Signed area, positive for clockwise on screen. */
inline float quadArea(const Quad& q) {
  float s = 0;
  for (int i = 0; i < 4; i++) s += cross(q[i], q[(i + 1) & 3]);
  return s / 2;
}

inline Pt centre(const Quad& q) { return (q[0] + q[1] + q[2] + q[3]) * 0.25f; }

inline bool isConvex(const Quad& q) {
  int pos = 0, neg = 0;
  for (int i = 0; i < 4; i++) {
    const float z = cross(q[(i + 1) & 3] - q[i], q[(i + 2) & 3] - q[(i + 1) & 3]);
    if (z > 1e-6f) pos++;
    if (z < -1e-6f) neg++;
  }
  return pos == 4 || neg == 4;
}

/** Sort four corners clockwise from the one nearest the top left (as packages/imaging does). */
inline Quad orderQuad(Quad q) {
  if (quadArea(q) < 0) std::swap(q[1], q[3]);
  int start = 0;
  for (int i = 1; i < 4; i++)
    if (q[i].x + q[i].y < q[start].x + q[start].y) start = i;
  std::rotate(q.begin(), q.begin() + start, q.end());
  return q;
}

/** Largest distance between corresponding corners, trying all four starting corners. */
inline float cornerDistance(const Quad& a, const Quad& b) {
  float best = 1e9f;
  for (int s = 0; s < 4; s++) {
    float m = 0;
    for (int i = 0; i < 4; i++) m = std::max(m, dist(a[i], b[(i + s) & 3]));
    best = std::min(best, m);
  }
  return best;
}

/** Rectangle in space behind a quad in the picture, given the focal length in pixels. */
struct Pose {
  /** How far the two side directions are from a right angle, degrees. */
  float skew = 90;
  /** Angle between the sheet and the picture plane, degrees. */
  float tilt = 90;
  /** True width ÷ height (side 0 ÷ side 1). */
  float aspect = 1;
};

Pose poseOf(const Quad& q, float w, float h, float focal);

/** Plane-to-plane map; `map` applies it. */
struct Homography {
  std::array<double, 9> m{1, 0, 0, 0, 1, 0, 0, 0, 1};
  Pt map(float x, float y) const {
    const double z = m[6] * x + m[7] * y + m[8];
    return {float((m[0] * x + m[1] * y + m[2]) / z), float((m[3] * x + m[4] * y + m[5]) / z)};
  }
};

/** Unit square (0,0) (1,0) (1,1) (0,1) → quad. */
Homography unitSquareTo(const Quad& q);

}  // namespace fs
