#include "geometry.hpp"

namespace fs {

namespace {

struct Vec3 {
  double x, y, z;
};
Vec3 cross3(Vec3 a, Vec3 b) { return {a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x}; }
double dot3(Vec3 a, Vec3 b) { return a.x * b.x + a.y * b.y + a.z * b.z; }
double len3(Vec3 a) { return std::sqrt(dot3(a, a)); }

constexpr double kDeg = 180.0 / 3.14159265358979323846;

}  // namespace

Pose poseOf(const Quad& q, float w, float h, float focal) {
  // Rays through the corners. Two opposite sides meet at a vanishing point, whose ray is the
  // direction of those sides in space: no need to know how big or how far the sheet is.
  Vec3 r[4];
  for (int i = 0; i < 4; i++) r[i] = {(q[i].x - (w - 1) / 2) / focal, (q[i].y - (h - 1) / 2) / focal, 1.0};
  const Vec3 across = cross3(cross3(r[0], r[1]), cross3(r[3], r[2]));
  const Vec3 down = cross3(cross3(r[0], r[3]), cross3(r[1], r[2]));
  const double la = len3(across), ld = len3(down);
  Pose p;
  if (la < 1e-12 || ld < 1e-12) return p;
  p.skew = float(std::asin(std::min(1.0, std::fabs(dot3(across, down)) / (la * ld))) * kDeg);
  const Vec3 normal = cross3(across, down);
  const double ln = len3(normal);
  if (ln < 1e-15) return p;
  p.tilt = float(std::acos(std::min(1.0, std::fabs(normal.z) / ln)) * kDeg);
  // Side lengths: scale the rays so that the corners lie in one plane (normal · X = 1).
  Vec3 x[4];
  for (int i = 0; i < 4; i++) {
    const double d = dot3(normal, r[i]);
    if (std::fabs(d) < 1e-15) return p;
    x[i] = {r[i].x / d, r[i].y / d, r[i].z / d};
  }
  const auto side = [&](int a, int b) { return len3({x[a].x - x[b].x, x[a].y - x[b].y, x[a].z - x[b].z}); };
  const double wide = side(0, 1) + side(3, 2), high = side(0, 3) + side(1, 2);
  if (high > 1e-12) p.aspect = float(wide / high);
  return p;
}

Homography unitSquareTo(const Quad& q) {
  // Heckbert's closed form.
  const double x0 = q[0].x, y0 = q[0].y, x1 = q[1].x, y1 = q[1].y, x2 = q[2].x, y2 = q[2].y, x3 = q[3].x, y3 = q[3].y;
  const double dx1 = x1 - x2, dx2 = x3 - x2, sx = x0 - x1 + x2 - x3;
  const double dy1 = y1 - y2, dy2 = y3 - y2, sy = y0 - y1 + y2 - y3;
  Homography h;
  const double det = dx1 * dy2 - dx2 * dy1;
  if (std::fabs(det) < 1e-12) return h;
  const double g = (sx * dy2 - dx2 * sy) / det, k = (dx1 * sy - sx * dy1) / det;
  h.m = {x1 - x0 + g * x1, x3 - x0 + k * x3, x0, y1 - y0 + g * y1, y3 - y0 + k * y3, y0, g, k, 1};
  return h;
}

}  // namespace fs
