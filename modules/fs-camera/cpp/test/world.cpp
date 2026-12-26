#include "world.hpp"

#include <algorithm>
#include <array>
#include <cmath>

namespace world {

namespace {

constexpr double kPi = 3.14159265358979323846;

uint32_t mix(uint32_t h) {
  h ^= h >> 16;
  h *= 0x7feb352dU;
  h ^= h >> 15;
  h *= 0x846ca68bU;
  h ^= h >> 16;
  return h;
}
uint32_t hash(int x, int y, uint32_t seed) { return mix(uint32_t(x) * 0x9e3779b1U ^ mix(uint32_t(y) * 0x85ebca77U ^ seed)); }
float unit(uint32_t h) { return float(h >> 8) / float(1 << 24); }

struct Random {
  uint32_t s;
  float next() {
    s = mix(s + 0x9e3779b9U);
    return unit(s);
  }
  double range(double a, double b) { return a + (b - a) * double(next()); }
  int pick(int n) { return std::min(n - 1, int(next() * float(n))); }
};

/** Smooth noise, −1..1, one feature per unit. */
float noise(double x, double y, uint32_t seed) {
  const double fx = std::floor(x), fy = std::floor(y);
  const int ix = int(fx), iy = int(fy);
  float u = float(x - fx), v = float(y - fy);
  u = u * u * (3 - 2 * u);
  v = v * v * (3 - 2 * v);
  const float a = unit(hash(ix, iy, seed)), b = unit(hash(ix + 1, iy, seed)), c = unit(hash(ix, iy + 1, seed)), d = unit(hash(ix + 1, iy + 1, seed));
  return 2 * ((a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v) - 1;
}

struct Rgb {
  float r, g, b;
};
Rgb operator*(Rgb c, float k) { return {c.r * k, c.g * k, c.b * k}; }
Rgb blend(Rgb a, Rgb b, float t) { return {a.r + (b.r - a.r) * t, a.g + (b.g - a.g) * t, a.b + (b.b - a.b) * t}; }

float smooth(double v, double a, double b) {
  const double t = std::clamp((v - a) / (b - a), 0.0, 1.0);
  return float(t * t * (3 - 2 * t));
}

Rgb tableAt(Table t, double x, double y, uint32_t seed) {
  switch (t) {
    case Table::Wood: {
      const float grain = 0.55f * noise(x / 90, y / 2.2, seed) + 0.3f * noise(x / 40, y / 0.9, seed + 1) + 0.35f * noise(x / 300, y / 25, seed + 2);
      return Rgb{176, 132, 92} * (1 + 0.16f * grain);
    }
    case Table::Planks: {
      const double board = std::floor(y / 95);
      const float tone = 1 + 0.12f * (2 * unit(hash(int(board), 0, seed)) - 1);
      const float grain = 0.6f * noise(x / 80, y / 2, seed + uint32_t(int(board) + 1000)) + 0.3f * noise(x / 25, y / 0.8, seed);
      const double joint = std::fabs(y - board * 95);
      const float gap = 1 - 0.55f * (1 - smooth(std::min(joint, 95 - joint), 0.4, 1.8));
      return Rgb{150, 112, 78} * (tone * gap * (1 + 0.15f * grain));
    }
    case Table::Bedsheet: {
      // soft folds and a small print
      const float fold = 0.6f * noise(x / 70 + 0.7 * double(noise(x / 160, y / 160, seed + 5)), y / 210, seed) + 0.4f * noise(x / 35, y / 60, seed + 1);
      const float weave = 0.5f * noise(x / 0.9, y / 0.9, seed + 2);
      const double cx = std::fmod(std::fabs(x) + 1000, 38) - 19, cy = std::fmod(std::fabs(y) + 1000, 38) - 19;
      const bool dot = cx * cx + cy * cy < 30;
      return (dot ? Rgb{168, 186, 214} : Rgb{222, 219, 212}) * (1 + 0.13f * fold + 0.03f * weave);
    }
    case Table::Stripes: {
      const float fold = noise(x / 90, y / 160, seed);
      const double k = std::fmod(std::fabs(x + 6 * double(fold)) + 1000, 26);
      return (k < 9 ? Rgb{96, 122, 164} : Rgb{226, 224, 220}) * (1 + 0.1f * fold);
    }
    case Table::Plaid: {
      const double a = std::fmod(std::fabs(x) + 1000, 44), b = std::fmod(std::fabs(y) + 1000, 44);
      const float k = (a < 20 ? 0.5f : 0) + (b < 20 ? 0.5f : 0);
      return blend({232, 228, 220}, {176, 44, 48}, k) * (1 + 0.04f * noise(x / 1.1, y / 1.1, seed));
    }
    case Table::White: return Rgb{232, 232, 230} * (1 + 0.012f * noise(x / 60, y / 60, seed) + 0.006f * noise(x / 2, y / 2, seed + 1));
    case Table::Tiles: {
      const double a = std::fmod(std::fabs(x) + 5000, 150), b = std::fmod(std::fabs(y) + 5000, 150);
      const float joint = std::max(1 - smooth(std::min(a, 150 - a), 1, 2.2), 1 - smooth(std::min(b, 150 - b), 1, 2.2));
      return blend(Rgb{206, 203, 196} * (1 + 0.05f * noise(x / 40, y / 40, seed) + 0.03f * noise(x / 8, y / 8, seed + 1)), {128, 124, 118}, joint);
    }
    case Table::Carpet: return Rgb{120, 108, 112} * (1 + 0.35f * noise(x / 1.6, y / 1.6, seed) + 0.15f * noise(x / 50, y / 50, seed + 1));
    case Table::Dark: return Rgb{46, 42, 44} * (1 + 0.12f * noise(x / 60, y / 3, seed));
    case Table::Leather: return Rgb{104, 62, 44} * (1 + 0.1f * noise(x / 4, y / 4, seed) + 0.1f * noise(x / 90, y / 90, seed + 1));
  }
  return {128, 128, 128};
}

/** 0..1 ink of a block of text lines. `x`, `y` in mm from the block's corner. */
float textInk(double x, double y, double w, double pitch, double size, uint32_t seed) {
  if (x < 0 || x > w || y < 0) return 0;
  const int line = int(y / pitch);
  const double in = y - line * pitch;
  if (in > size) return 0;
  // the last line of a paragraph is short
  if ((hash(line, 7, seed) & 7) == 0 && x > w * 0.6 * double(unit(hash(line, 8, seed)))) return 0;
  double at = 0;
  for (int word = 0; at < x + 1; word++) {
    const double len = size * (1.2 + 4.5 * double(unit(hash(line, word, seed + 3))));
    if (x >= at && x < at + len) {
      const int letter = int(x / (size * 0.55));
      return 0.45f + 0.5f * unit(hash(letter, line, seed + 9)) * (in > size * 0.15 ? 1.f : 0.4f);
    }
    at += len + size * 0.6;
  }
  return 0;
}

Rgb printAt(const Sheet& s, double u, double v) {
  Rgb c{s.r, s.g, s.b};
  const uint32_t seed = uint32_t(s.page) * 7919U + 13;
  const Rgb ink{38, 38, 44};
  const auto page = [&](double x, double y, double w, double h, uint32_t id) {
    const double m = w * 0.1;
    if (x < m || x > w - m || y < m || y > h - m) return 0.f;
    if (y < m + 16) return y < m + 7 ? 0.9f * float(textInk(x - m, y - m, (w - 2 * m) * 0.7, 20, 6.5, id) > 0) : 0.f;
    // paragraphs with gaps
    const double body = y - m - 16;
    const int para = int(body / 48);
    if (body - para * 48 > 41) return 0.f;
    return textInk(x - m, body - para * 48, w - 2 * m, 5.6, 2.6, id + uint32_t(para) * 31U);
  };
  switch (s.print) {
    case Print::Text: return blend(c, ink, page(u, v, s.w, s.h, seed));
    case Print::Spread: {
      const double half = s.w / 2, x = u < half ? u : u - half;
      const float k = page(x, v, half, s.h, seed + (u < half ? 0U : 501U));
      const float gutter = float(std::exp(-std::fabs(u - half) / 9));
      return blend(c, ink, k) * (1 - 0.45f * gutter);
    }
    case Print::Form: {
      float k = 0;
      const double m = s.w * 0.09;
      if (u > m && u < s.w - m && v > m + 24 && v < s.h - m) {
        const double row = std::fmod(v - m - 24, 13), col = std::fmod(u - m, (s.w - 2 * m) / 4);
        if (row < 0.7 || col < 0.7) k = 0.85f;
        else if ((hash(int((v - m) / 13), int((u - m) / ((s.w - 2 * m) / 4)), seed) & 3) != 0) k = 0.9f * textInk(col - 3, row - 4.5, 24, 13, 3.2, seed + uint32_t(int(v / 13)));
        if (v < m + 24 + 13) c = c * 0.72f;
      } else if (v > m && v < m + 12) {
        k = 0.9f * float(textInk(u - m, v - m, s.w * 0.5, 20, 8, seed) > 0);
      }
      return blend(c, ink, k);
    }
    case Print::Photo: {
      const double m = s.w * 0.07;
      if (u > m && u < s.w - m && v > m && v < s.h * 0.45) {
        const float n = noise(u / 40, v / 40, seed) + 0.5f * noise(u / 14, v / 14, seed + 1);
        return blend({40, 62, 48}, {196, 150, 96}, 0.5f + 0.4f * n) * (0.75f + 0.25f * noise(u / 25, v / 60, seed + 2));
      }
      return blend(c, ink, v > s.h * 0.48 && v < s.h - m ? textInk(u - m, v - s.h * 0.48, s.w - 2 * m, 5.6, 2.6, seed) : 0.f);
    }
    case Print::Bleed: {
      // A magazine: a picture that runs to the edges at one end, text, and a coloured bar near the other end.
      const double up = s.page & 1 ? s.h - v : v, high = s.h * (0.28 + 0.06 * (s.page % 4)), m = s.w * 0.08;
      if (up < high) {
        const float n = noise(u / 60, v / 45, seed) + 0.5f * noise(u / 17, v / 14, seed + 1), sky = float(up / high);
        const Rgb far[] = {{150, 176, 206}, {92, 108, 150}, {206, 186, 160}}, near[] = {{34, 46, 40}, {24, 26, 34}, {70, 52, 38}};
        return blend(far[s.page % 3], near[s.page % 3], std::clamp(1.6f * sky + 0.3f * n - 0.3f, 0.f, 1.f));
      }
      if (up > s.h - 34 && up < s.h - 22 && u > m && u < s.w - m) {
        const Rgb bar[] = {{214, 120, 44}, {44, 92, 160}, {56, 128, 84}};
        return blend(bar[s.page % 3], {250, 250, 248}, 0.95f * float(up < s.h - 25 && textInk(u - m - 4, up - (s.h - 31), s.w * 0.4, 30, 5, seed) > 0));
      }
      return blend(c, ink, u > m && u < s.w - m && up > high + 10 && up < s.h - 42 ? textInk(u - m, up - high - 10, s.w - 2 * m, 5.6, 2.6, seed) : 0.f);
    }
    case Print::Receipt: {
      const double m = 5;
      const float k = v < 16 ? 0.9f * float(textInk(u - m - 8, v - 7, s.w - 30, 30, 6, seed) > 0) : textInk(u - m, v - 20, s.w - 2 * m, 4.4, 2.4, seed);
      return blend(c, {70, 70, 78}, k);
    }
    case Print::Card: {
      const float n = noise(u / 30, v / 12, seed);
      Rgb base = blend({188, 212, 226}, {226, 214, 200}, float(u / s.w)) * (1 + 0.05f * n);
      if (u > s.w * 0.66 && u < s.w * 0.93 && v > s.h * 0.16 && v < s.h * 0.74) {
        const double dx = (u - s.w * 0.795) / (s.w * 0.09), dy = (v - s.h * 0.38) / (s.h * 0.17);
        base = dx * dx + dy * dy < 1 ? Rgb{206, 164, 138} : v > s.h * 0.6 ? Rgb{56, 62, 86} : Rgb{210, 216, 222};
      } else {
        base = blend(base, {48, 48, 60}, textInk(u - 5, v - 8, s.w * 0.52, 6.6, 2.7, seed));
      }
      return base;
    }
    case Print::Cover: {
      const double dx = u - s.w / 2, dy = v - s.h * 0.42, d = std::sqrt(dx * dx + dy * dy);
      const bool gold = std::fabs(d - s.w * 0.14) < 1.2 || (v > s.h * 0.68 && v < s.h * 0.74 && textInk(u - s.w * 0.2, v - s.h * 0.68, s.w * 0.6, 40, 7, seed) > 0);
      return gold ? Rgb{188, 154, 88} : Rgb{s.r, s.g, s.b} * (1 + 0.05f * noise(u / 1.5, v / 1.5, seed));
    }
    case Print::Blank: return c * (1 + 0.004f * noise(u / 30, v / 30, seed));
  }
  return c;
}

double dot(Vec a, Vec b) { return a.x * b.x + a.y * b.y + a.z * b.z; }
Vec cross(Vec a, Vec b) { return {a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x}; }
Vec minus(Vec a, Vec b) { return {a.x - b.x, a.y - b.y, a.z - b.z}; }
Vec times(Vec a, double k) { return {a.x * k, a.y * k, a.z * k}; }

/** Camera axes in the world: right and down in the picture, and the way it looks. */
struct Rig {
  Vec eye, right, down, look;
  double f, cx, cy;
};
Rig rigOf(const Camera& c, int w, int h) {
  const double tilt = c.tilt * kPi / 180, lean = c.lean * kPi / 180, turn = c.turn * kPi / 180;
  Rig r;
  r.look = {std::sin(tilt) * std::cos(lean), std::sin(tilt) * std::sin(lean), -std::cos(tilt)};
  r.eye = minus({c.x, c.y, 0}, times(r.look, c.distance));
  // The table's y runs down in the picture when the phone is not turned.
  const Vec right0{std::cos(turn), std::sin(turn), 0};
  r.right = minus(right0, times(r.look, dot(right0, r.look)));
  r.right = times(r.right, 1 / std::sqrt(dot(r.right, r.right)));
  r.down = cross(r.look, r.right);
  if (r.down.y * std::cos(turn) - r.down.x * std::sin(turn) < 0) r.down = times(r.down, -1);
  r.f = c.focal * std::max(w, h);
  r.cx = w / 2.0;
  r.cy = h / 2.0;
  return r;
}

/** Picture point → position on a sheet's plane, as a homography row by row. */
struct Inverse {
  double m[9];
  /** Picture → (u, v) and the sign of the depth. */
  bool map(double x, double y, double& u, double& v) const {
    const double z = m[6] * x + m[7] * y + m[8];
    if (z <= 1e-12) return false;
    u = (m[0] * x + m[1] * y + m[2]) / z;
    v = (m[3] * x + m[4] * y + m[5]) / z;
    return true;
  }
};
Inverse inverseOf(const Rig& r, Vec at, Vec e1, Vec e2) {
  // columns: K [e1 e2 (at − eye)] in camera axes
  const Vec o = minus(at, r.eye);
  const auto col = [&](Vec p) { return Vec{dot(p, r.right) * r.f + dot(p, r.look) * r.cx, dot(p, r.down) * r.f + dot(p, r.look) * r.cy, dot(p, r.look)}; };
  const Vec a = col(e1), b = col(e2), c = col(o);
  const double det = a.x * (b.y * c.z - c.y * b.z) - b.x * (a.y * c.z - c.y * a.z) + c.x * (a.y * b.z - b.y * a.z);
  Inverse i;
  const double k = 1 / det;
  i.m[0] = (b.y * c.z - c.y * b.z) * k;
  i.m[1] = (c.x * b.z - b.x * c.z) * k;
  i.m[2] = (b.x * c.y - c.x * b.y) * k;
  i.m[3] = (c.y * a.z - a.y * c.z) * k;
  i.m[4] = (a.x * c.z - c.x * a.z) * k;
  i.m[5] = (c.x * a.y - a.x * c.y) * k;
  i.m[6] = (a.y * b.z - b.y * a.z) * k;
  i.m[7] = (b.x * a.z - a.x * b.z) * k;
  i.m[8] = (a.x * b.y - b.x * a.y) * k;
  return i;
}

fs::Pt project(const Rig& r, Vec p) {
  const Vec o = minus(p, r.eye);
  const double z = std::max(1e-6, dot(o, r.look));
  return {float(dot(o, r.right) * r.f / z + r.cx), float(dot(o, r.down) * r.f / z + r.cy)};
}

Vec along(const Sheet& s, double u, double v) {
  return {s.at.x + s.across.x * u + s.down.x * v, s.at.y + s.across.y * u + s.down.y * v, s.at.z + s.across.z * u + s.down.z * v};
}

/** Distance outside a sheet's outline (negative inside), corner radius included. */
double outsideOf(const Sheet& s, double u, double v) {
  const double qx = std::fabs(u - s.w / 2) - s.w / 2 + s.round, qy = std::fabs(v - s.h / 2) - s.h / 2 + s.round;
  return std::hypot(std::max(qx, 0.0), std::max(qy, 0.0)) + std::min(std::max(qx, qy), 0.0) - s.round;
}

void gaussian(std::vector<float>& p, int w, int h, float sigma) {
  if (sigma < 0.2f) return;
  const int r = std::max(1, int(std::ceil(sigma * 2.5f)));
  std::vector<float> k(size_t(2 * r + 1));
  float sum = 0;
  for (int i = -r; i <= r; i++) sum += k[size_t(i + r)] = std::exp(-0.5f * float(i * i) / (sigma * sigma));
  for (float& v : k) v /= sum;
  std::vector<float> t(p.size());
  for (int y = 0; y < h; y++)
    for (int x = 0; x < w; x++)
      for (int c = 0; c < 3; c++) {
        float s = 0;
        for (int i = -r; i <= r; i++) s += k[size_t(i + r)] * p[size_t(y * w + std::clamp(x + i, 0, w - 1)) * 3 + size_t(c)];
        t[size_t(y * w + x) * 3 + size_t(c)] = s;
      }
  for (int y = 0; y < h; y++)
    for (int x = 0; x < w; x++)
      for (int c = 0; c < 3; c++) {
        float s = 0;
        for (int i = -r; i <= r; i++) s += k[size_t(i + r)] * t[size_t(std::clamp(y + i, 0, h - 1) * w + x) * 3 + size_t(c)];
        p[size_t(y * w + x) * 3 + size_t(c)] = s;
      }
}

void smear(std::vector<float>& p, int w, int h, float dx, float dy) {
  const int n = int(std::ceil(std::max(std::fabs(dx), std::fabs(dy))));
  if (n < 2) return;
  std::vector<float> t(p.size(), 0.f);
  for (int y = 0; y < h; y++)
    for (int x = 0; x < w; x++)
      for (int i = 0; i < n; i++) {
        const float a = float(i) / float(n - 1) - 0.5f;
        const int sx = std::clamp(int(std::lround(float(x) + a * dx)), 0, w - 1), sy = std::clamp(int(std::lround(float(y) + a * dy)), 0, h - 1);
        for (int c = 0; c < 3; c++) t[size_t(y * w + x) * 3 + size_t(c)] += p[size_t(sy * w + sx) * 3 + size_t(c)] / float(n);
      }
  p.swap(t);
}

}  // namespace

fs::Quad cornersOf(const Sheet& s, const Camera& c, int w, int h) {
  const Rig r = rigOf(c, w, h);
  return {project(r, along(s, 0, 0)), project(r, along(s, s.w, 0)), project(r, along(s, s.w, s.h)), project(r, along(s, 0, s.h))};
}

Picture render(const Scene& s, const Camera& c, int w, int h, uint32_t frame) {
  const Rig r = rigOf(c, w, h);
  const Inverse ground = inverseOf(r, {0, 0, 0}, {1, 0, 0}, {0, 1, 0});
  std::vector<Inverse> planes;
  for (const Sheet& q : s.sheets) planes.push_back(inverseOf(r, q.at, q.across, q.down));
  std::vector<float> px(size_t(w) * size_t(h) * 3);
  // Light falls off towards one side of the table; shadows lie on it.
  Random rnd{mix(s.seed * 977U + 5)};
  const double la = rnd.range(0, 2 * kPi), lx = std::cos(la), ly = std::sin(la);
  for (int y = 0; y < h; y++) {
    for (int x = 0; x < w; x++) {
      double X, Y;
      Rgb v{90, 90, 96};
      float lit = 1;
      if (ground.map(x + 0.5, y + 0.5, X, Y) && std::fabs(X) < 5000 && std::fabs(Y) < 5000) {
        v = tableAt(s.table, X, Y, s.seed);
        for (size_t i = 0; i < s.sheets.size(); i++) {
          const Sheet& q = s.sheets[i];
          double a, b;
          if (!planes[i].map(x + 0.5, y + 0.5, a, b)) continue;
          const double d = outsideOf(q, a, b);
          if (d <= 0) {
            v = printAt(q, a, b);
            // lifted sheets catch the light differently
            if (q.across.z != 0) v = v * float(0.72 + 0.28 * std::fabs(q.across.x));
          } else if (q.shadow && d < 14) {
            // the light comes from one side: a thin contact shadow on the other
            const double side = ((a - q.w / 2) * lx + (b - q.h / 2) * ly) > 0 ? 1 : 0.45;
            v = v * float(1 - 0.34 * side * std::exp(-d / 2.2) - 0.07 * std::exp(-d / 7));
          }
        }
        for (const Stick& k : s.sticks) {
          const double dx = k.x1 - k.x0, dy = k.y1 - k.y0;
          const double t = std::clamp(((X - k.x0) * dx + (Y - k.y0) * dy) / std::max(1e-9, dx * dx + dy * dy), 0.0, 1.0);
          const double d = std::hypot(X - k.x0 - t * dx, Y - k.y0 - t * dy);
          if (d < k.radius) {
            const float round = float(std::sqrt(std::max(0.0, 1 - (d / k.radius) * (d / k.radius))));
            v = Rgb{k.r, k.g, k.b} * (k.skin ? 0.7f + 0.3f * round : 0.62f + 0.38f * round);
          } else if (d < k.radius * 1.9) {
            v = v * (1 - 0.3f * (1 - smooth(d, k.radius, k.radius * 1.9)));
          }
        }
        lit = 1 - s.falloff * float(std::clamp((X * lx + Y * ly) / 260, -1.0, 1.0));
        for (const Shade& q : s.shades) lit *= 1 - q.strength * (1 - smooth(std::hypot(X - q.x, Y - q.y), q.radius - q.soft, q.radius + q.soft));
      }
      const double ex = (x - r.cx) / r.f, ey = (y - r.cy) / r.f;
      lit *= s.light * float(1 / std::pow(1 + 0.45 * (ex * ex + ey * ey), 1.5));
      float* o = &px[size_t(y * w + x) * 3];
      o[0] = v.r * lit * (1 + 0.12f * s.warm);
      o[1] = v.g * lit;
      o[2] = v.b * lit * (1 - 0.18f * s.warm);
    }
  }
  gaussian(px, w, h, s.blur);
  smear(px, w, h, s.smearX, s.smearY);
  Picture p;
  p.w = w;
  p.h = h;
  p.rgb.resize(px.size());
  uint32_t g = mix(s.seed * 31U + frame * 2654435761U + 1);
  for (size_t i = 0; i < px.size(); i++) {
    g = g * 1664525U + 1013904223U;
    const uint32_t a = g;
    g = g * 1664525U + 1013904223U;
    // two uniform numbers make a triangle: near enough to sensor noise
    const float n = unit(a) + unit(g) - 1;
    p.rgb[i] = uint8_t(std::clamp(px[i] + n * 2.4f * s.noise + 0.5f, 0.f, 255.f));
  }
  return p;
}

void shake(Camera& c, double t, double amount, uint32_t seed) {
  // Relaxed hands: about a millimetre and a few tenths of a degree.
  const auto wave = [&](uint32_t id, double size, double hz) { return size * double(noise(t * hz, id * 17.3, seed + id)); };
  c.x += amount * (wave(1, 2.2, 1.1) + wave(2, 0.45, 7));
  c.y += amount * (wave(3, 2.2, 1.1) + wave(4, 0.45, 7));
  c.distance += amount * wave(5, 3, 0.9);
  c.tilt += amount * (wave(6, 0.5, 1.2) + wave(7, 0.08, 8));
  c.turn += amount * (wave(8, 0.5, 1.0) + wave(9, 0.08, 8));
}

namespace {

Sheet paper(double cx, double cy, double w, double h, double degrees, Print print, int page) {
  Sheet s;
  const double a = degrees * kPi / 180;
  s.across = {std::cos(a), std::sin(a), 0};
  s.down = {-std::sin(a), std::cos(a), 0};
  s.w = w;
  s.h = h;
  s.at = {cx - s.across.x * w / 2 - s.down.x * h / 2, cy - s.across.y * w / 2 - s.down.y * h / 2, 0};
  s.print = print;
  s.page = page;
  return s;
}

Sheet card(double cx, double cy, double degrees, int page) {
  Sheet s = paper(cx, cy, 85.6, 53.98, degrees, Print::Card, page);
  s.round = 3.2;
  return s;
}

/** Fingers reaching over the sheet's edge at `side` (0 top … 3 left), `share` of the way along. */
void addHand(Scene& s, const Sheet& q, int side, double share, double reach) {
  const double u = side == 0 || side == 2 ? q.w * share : side == 1 ? q.w : 0;
  const double v = side == 1 || side == 3 ? q.h * share : side == 2 ? q.h : 0;
  const double nu = side == 1 ? 1 : side == 3 ? -1 : 0, nv = side == 2 ? 1 : side == 0 ? -1 : 0;
  for (int i = 0; i < 3; i++) {
    const double off = (i - 1) * 19, in = reach - std::fabs(double(i - 1)) * 7;
    const Vec tip = along(q, u - nu * in + nv * off, v - nv * in + nu * off), root = along(q, u + nu * 170 + nv * off * 1.3, v + nv * 170 + nu * off * 1.3);
    s.sticks.push_back({root.x, root.y, tip.x, tip.y, 9.5, 214, 166, 140, true});
  }
}

}  // namespace

std::vector<Still> stills(int variants) {
  std::vector<Still> out;
  const Table tables[] = {Table::Wood, Table::Planks, Table::Bedsheet, Table::Stripes, Table::Plaid, Table::Tiles, Table::Carpet, Table::Dark, Table::Leather, Table::White};
  const auto add = [&](const char* kind, int i, auto&& build) {
    Still s;
    s.name = std::string(kind) + "_" + std::to_string(i);
    s.scene.seed = uint32_t(out.size() + 1) * 101U;
    Random r{mix(s.scene.seed)};
    // a phone held over the table: some lean, some turn, the page not quite in the middle
    s.camera.distance = r.range(400, 560);
    s.camera.tilt = r.range(2, 32);
    s.camera.lean = 90 + r.range(-50, 50) + 180 * r.pick(2);
    s.camera.turn = r.range(-20, 20);
    s.camera.x = r.range(-22, 22);
    s.camera.y = r.range(-22, 22);
    s.scene.light = float(r.range(0.72, 1.02));
    s.scene.falloff = float(r.range(0.05, 0.3));
    s.scene.warm = float(r.range(-0.3, 1));
    s.scene.noise = float(r.range(0.8, 2.6));
    s.scene.blur = float(r.range(0.4, 1));
    build(s, r);
    out.push_back(std::move(s));
  };
  for (int i = 0; i < variants; i++) {
    const Print prints[] = {Print::Text, Print::Form, Print::Photo, Print::Text};
    const Print print = prints[i & 3];
    add("cloth", i, [&](Still& s, Random& r) {
      const Table t[] = {Table::Bedsheet, Table::Stripes, Table::Plaid};
      s.scene.table = t[i % 3];
      s.scene.sheets = {paper(0, 0, 210, 297, r.range(-8, 8), print, i)};
    });
    add("wood", i, [&](Still& s, Random& r) {
      s.scene.table = i & 1 ? Table::Planks : Table::Wood;
      s.scene.sheets = {paper(0, 0, 210, 297, r.range(-8, 8), print, i)};
    });
    add("white", i, [&](Still& s, Random& r) {
      s.scene.table = Table::White;
      s.scene.warm = float(r.range(-0.1, 0.4));
      s.scene.sheets = {paper(0, 0, 210, 297, r.range(-8, 8), print, i)};
    });
    add("tiles", i, [&](Still& s, Random& r) {
      s.scene.table = i & 1 ? Table::Tiles : Table::Carpet;
      s.scene.sheets = {paper(0, 0, 210, 297, i & 2 ? 0 : r.range(-8, 8), print, i)};
    });
    add("hand", i, [&](Still& s, Random& r) {
      s.scene.table = tables[i % 10];
      s.scene.sheets = {paper(0, 0, 210, 297, r.range(-8, 8), print, i)};
      const int side = r.pick(4);
      // along a side, or over a corner
      addHand(s.scene, s.scene.sheets[0], side, i & 1 ? (r.pick(2) ? 0.02 : 0.98) : r.range(0.25, 0.75), r.range(18, 42));
    });
    add("shadow", i, [&](Still& s, Random& r) {
      s.scene.table = tables[(i * 3 + 1) % 10];
      s.scene.sheets = {paper(0, 0, 210, 297, r.range(-8, 8), print, i)};
      s.scene.shades = {{r.range(-120, 120), r.range(-60, 200), r.range(90, 190), r.range(6, 45), float(r.range(0.3, 0.6))}};
    });
    add("papers", i, [&](Still& s, Random& r) {
      s.scene.table = tables[(i * 7 + 2) % 10];
      Sheet a = paper(-226 - r.range(0, 20), r.range(-60, 60), 210, 297, r.range(-6, 6), Print::Text, i + 50);
      Sheet b = paper(228 + r.range(0, 20), r.range(-60, 60), 210, 297, r.range(-6, 6), Print::Form, i + 90);
      Sheet under = paper(r.range(-26, 26), r.range(-20, 20), 210, 297, r.range(4, 12), Print::Text, i + 70);
      under.r = 238, under.g = 236, under.b = 226;
      s.scene.sheets = {a, b};
      if (i & 1) s.scene.sheets.push_back(under);
      s.scene.sheets.push_back(paper(0, 0, 210, 297, r.range(-6, 6), print, i));
      s.scene.target = int(s.scene.sheets.size()) - 1;
    });
    add("clutter", i, [&](Still& s, Random& r) {
      s.scene.table = tables[(i * 3 + 4) % 10];
      s.scene.sheets = {paper(-190, -160, 150, 90, r.range(-30, 30), Print::Cover, i), paper(0, 0, 210, 297, r.range(-8, 8), print, i)};
      s.scene.sheets[0].r = 54, s.scene.sheets[0].g = 84, s.scene.sheets[0].b = 128;
      s.scene.target = 1;
      for (int k = 0; k < 3; k++) {
        const double x = r.range(-150, 150), y = r.range(-190, 190), a = r.range(0, kPi);
        s.scene.sticks.push_back({x - 70 * std::cos(a), y - 70 * std::sin(a), x + 70 * std::cos(a), y + 70 * std::sin(a), 4.5, float(r.range(20, 220)), float(r.range(20, 160)), float(r.range(20, 220))});
      }
    });
    add("receipt", i, [&](Still& s, Random& r) {
      s.scene.table = tables[(i * 3) % 10];
      s.camera.distance = r.range(230, 300);
      s.scene.sheets = {paper(0, i & 1 ? 0 : -90, 80, i & 1 ? 420 : 300, r.range(-6, 6), Print::Receipt, i)};
    });
    add("card", i, [&](Still& s, Random& r) {
      s.scene.table = tables[(i * 3 + 2) % 10];
      s.camera.distance = r.range(150, 230);
      s.camera.x *= 0.4;
      s.camera.y *= 0.4;
      s.scene.sheets = {card(0, 0, r.range(-10, 10), i)};
      s.scene.card = true;
      if (i % 3 == 0) {
        // held at one end with the thumb
        const Sheet& q = s.scene.sheets[0];
        const Vec tip = along(q, i & 1 ? 8 : q.w - 8, q.h * 0.55), root = along(q, i & 1 ? -120 : q.w + 120, q.h * 0.9);
        s.scene.sticks.push_back({root.x, root.y, tip.x, tip.y, 10, 214, 166, 140, true});
      }
    });
    add("book", i, [&](Still& s, Random& r) {
      s.scene.table = tables[(i * 3 + 1) % 10];
      s.camera.distance = r.range(430, 560);
      s.scene.sheets = {paper(0, 0, 300, 210, r.range(-7, 7), Print::Spread, i)};
      s.camera.turn += i & 1 ? 90 : 0;
      if (i % 3 == 0) addHand(s.scene, s.scene.sheets[0], 3, 0.6, 30);
    });
    add("cover", i, [&](Still& s, Random& r) {
      s.scene.table = i & 1 ? Table::White : tables[(i * 3 + 3) % 10];
      s.camera.distance = r.range(230, 320);
      s.scene.sheets = {paper(0, 0, 88, 125, r.range(-8, 8), Print::Cover, i)};
      const Rgb colours[] = {{112, 34, 40}, {34, 46, 84}, {36, 74, 58}};
      s.scene.sheets[0].r = colours[i % 3].r, s.scene.sheets[0].g = colours[i % 3].g, s.scene.sheets[0].b = colours[i % 3].b;
      // a dark book on a dark table is another matter
      if (s.scene.table == Table::Dark || s.scene.table == Table::Leather) s.scene.table = Table::Wood;
    });
    add("empty", i, [&](Still& s, Random& r) {
      s.scene.table = tables[i % 10];
      s.scene.target = -1;
      if (i >= 10) {
        const double a = r.range(0, kPi);
        s.scene.sticks.push_back({-90 * std::cos(a), -90 * std::sin(a), 90 * std::cos(a), 90 * std::sin(a), 5, 40, 60, 150});
      }
      if (i % 4 == 2) s.scene.shades = {{r.range(-80, 80), r.range(-80, 80), r.range(60, 140), 20, 0.45f}};
    });
  }
  // Added later: at the end, so that the others stay the pictures they were.
  for (int i = 0; i < variants; i++) {
    add("magazine", i, [&](Still& s, Random& r) {
      s.scene.table = tables[(i * 3 + 1) % 10];
      s.scene.sheets = {paper(0, 0, 210, 297, r.range(-8, 8), Print::Bleed, i)};
    });
  }
  return out;
}

std::vector<Clip> clips() {
  std::vector<Clip> out;
  const auto a4 = [](Scene& s, Table table, int page) {
    s.table = table;
    s.sheets = {paper(0, 0, 210, 297, 3, Print::Text, page)};
  };
  // Movement makes the picture run; the exposure is about a third of a frame.
  const auto run = [](Scene& s, double vx, double vy, const Camera& c) {
    const double px = 0.77 * 640 / c.distance / 90;
    s.smearX = float(vx * px);
    s.smearY = float(vy * px);
  };
  out.push_back({"still", 4, [=](double t, Scene& s, Camera& c) {
                   a4(s, Table::Wood, 1);
                   c.tilt = 14;
                   c.lean = 90;
                   shake(c, t, 1, 3);
                 }, 1});
  out.push_back({"still-white", 4, [=](double t, Scene& s, Camera& c) {
                   a4(s, Table::White, 2);
                   s.noise = 2.2f;
                   c.tilt = 10;
                   c.lean = 70;
                   shake(c, t, 1, 5);
                 }, 1});
  out.push_back({"still-cloth", 4, [=](double t, Scene& s, Camera& c) {
                   a4(s, Table::Bedsheet, 3);
                   c.tilt = 20;
                   c.lean = 110;
                   c.turn = 9;
                   shake(c, t, 1.2, 7);
                 }, 1});
  out.push_back({"arrive", 5, [=](double t, Scene& s, Camera& c) {
                   // the phone comes in from the side, settles, and stays
                   a4(s, Table::Planks, 4);
                   const double k = std::clamp((t - 0.6) / 0.9, 0.0, 1.0), e = k * k * (3 - 2 * k);
                   c.x = 430 * (1 - e);
                   c.tilt = 34 - 22 * e;
                   c.lean = 90;
                   c.distance = 640 - 150 * e;
                   run(s, k > 0 && k < 1 ? 430 * 6 * k * (1 - k) / 0.9 : 0, 0, c);
                   shake(c, t, 1, 9);
                 }, 1});
  out.push_back({"pan", 4, [=](double t, Scene& s, Camera& c) {
                   // to and fro without a stop: the outline must stay on the page, nothing may fire
                   a4(s, Table::Wood, 5);
                   c.x = 70 * std::sin(2 * kPi * t / 1.6);
                   c.y = 40 * std::sin(2 * kPi * t / 2.3);
                   c.tilt = 12;
                   c.lean = 90;
                   c.distance = 560;
                   run(s, 70 * 2 * kPi / 1.6 * std::cos(2 * kPi * t / 1.6), 40 * 2 * kPi / 2.3 * std::cos(2 * kPi * t / 2.3), c);
                 }, 0});
  out.push_back({"tilt", 4, [=](double t, Scene& s, Camera& c) {
                   a4(s, Table::Stripes, 6);
                   c.tilt = 24 + 20 * std::sin(2 * kPi * t / 2);
                   c.lean = 90 + 40 * std::sin(2 * kPi * t / 3);
                   c.turn = 10 * std::sin(2 * kPi * t / 2.6);
                   c.distance = 520;
                 }, 0});
  out.push_back({"leave", 4, [=](double t, Scene& s, Camera& c) {
                   // the sheet is pulled away at 2 s and nothing comes back
                   a4(s, Table::Wood, 7);
                   const double k = std::max(0.0, t - 2);
                   s.sheets[0].at.x += 2600 * k * k;
                   if (s.sheets[0].at.x > 420) {
                     s.sheets.clear();
                     s.target = -1;
                   }
                   c.tilt = 10;
                   c.lean = 90;
                   shake(c, t, 1, 11);
                 }, 1});
  out.push_back({"swap", 8, [=](double t, Scene& s, Camera& c) {
                   // a stack is worked through: every 2.6 s a hand takes one sheet and lays down the next
                   const int page = int(t / 2.6);
                   const double in = t - page * 2.6;
                   a4(s, Table::Leather, 10 + page);
                   const double away = in < 0.45 ? 1 - in / 0.45 : in > 2.2 ? (in - 2.2) / 0.4 : 0;
                   if (page > 0 || in > 2.2) s.sheets[0].at.x += (in < 0.45 ? -1 : 1) * 620 * away;
                   if (away > 0 && (page > 0 || in > 2.2)) addHand(s, s.sheets[0], in < 0.45 ? 3 : 1, 0.55, 34);
                   c.tilt = 12;
                   c.lean = 90;
                   shake(c, t, 1, 13);
                 }, 3});
  out.push_back({"turn", 8, [=](double t, Scene& s, Camera& c) {
                   // a book: its outline never goes away, only the page turns
                   const int page = int(t / 2.7);
                   const double in = t - page * 2.7;
                   s.table = Table::Wood;
                   s.sheets = {paper(0, 0, 300, 210, 1, Print::Spread, 20 + page)};
                   if (in > 2.0) {
                     // the right leaf comes up, over the spine and down on the left
                     const double a = kPi * (in - 2.0) / 0.7;
                     Sheet leaf = paper(75, 0, 150, 210, 1, Print::Text, 40 + page);
                     const Sheet& book = s.sheets[0];
                     leaf.at = {book.at.x + book.across.x * 150, book.at.y + book.across.y * 150, 0.5};
                     leaf.across = {book.across.x * std::cos(a), book.across.y * std::cos(a), std::sin(a)};
                     leaf.down = book.down;
                     leaf.shadow = false;
                     s.sheets.push_back(leaf);
                     addHand(s, book, 1, 0.8, 20 + 40 * std::sin(a));
                   }
                   c.distance = 420;
                   c.tilt = 10;
                   c.lean = 90;
                   shake(c, t, 1, 17);
                 }, 3});
  out.push_back({"same-page", 6, [=](double t, Scene& s, Camera& c) {
                   // after the shot the phone wanders over the same page: no second photo
                   a4(s, Table::Wood, 30);
                   const double k = std::clamp((t - 2.2) / 0.8, 0.0, 1.0), e = k * k * (3 - 2 * k);
                   c.x = 26 * e;
                   c.y = -18 * e;
                   c.tilt = 10 + 14 * e;
                   c.lean = 90 - 40 * e;
                   c.turn = 9 * e;
                   c.distance = 470 + 50 * e;
                   shake(c, t, 1, 19);
                 }, 1});
  out.push_back({"back-to-same", 6, [=](double t, Scene& s, Camera& c) {
                   // the user looks at the scan and comes back while the same page still lies there: no second photo
                   a4(s, Table::Wood, 35);
                   if (t > 3) c.x = 14, c.turn = 4;
                   c.tilt = 12;
                   c.lean = 90;
                   shake(c, t, 1, 41);
                 }, 1, 3});
  out.push_back({"back-to-next", 6, [=](double t, Scene& s, Camera& c) {
                   // the same, but the next page was laid down meanwhile: it is taken
                   a4(s, Table::Wood, t > 3 ? 37 : 36);
                   c.tilt = 12;
                   c.lean = 90;
                   shake(c, t, 1, 43);
                 }, 2, 3});
  out.push_back({"hand-passes", 5, [=](double t, Scene& s, Camera& c) {
                   a4(s, Table::Planks, 31);
                   if (t > 1.2 && t < 2.6) addHand(s, s.sheets[0], 1, 0.1 + 0.8 * (t - 1.2) / 1.4, 45);
                   c.tilt = 8;
                   c.lean = 90;
                   shake(c, t, 1, 23);
                 }});
  out.push_back({"dark", 4, [=](double t, Scene& s, Camera& c) {
                   a4(s, Table::Wood, 32);
                   s.light = 0.16f;
                   s.noise = 3.5f;
                   c.tilt = 10;
                   c.lean = 90;
                   shake(c, t, 1, 29);
                 }, 0});
  out.push_back({"card", 4, [=](double t, Scene& s, Camera& c) {
                   s.table = Table::Plaid;
                   s.sheets = {card(0, 0, 4, 3)};
                   s.card = true;
                   c.distance = 150;
                   c.tilt = 12;
                   c.lean = 90;
                   shake(c, t, 0.45, 31);
                 }, 1});
  out.push_back({"far", 3, [=](double t, Scene& s, Camera& c) {
                   a4(s, Table::Wood, 33);
                   c.distance = 1150;
                   shake(c, t, 1, 37);
                 }, 0});
  out.push_back({"cut", 3, [=](double t, Scene& s, Camera& c) {
                   a4(s, Table::Planks, 34);
                   c.y = 120;
                   c.distance = 420;
                   shake(c, t, 1, 41);
                 }, 0});
  out.push_back({"empty", 3, [=](double t, Scene& s, Camera& c) {
                   s.table = Table::Planks;
                   s.target = -1;
                   c.tilt = 15;
                   c.lean = 90;
                   shake(c, t, 1, 43);
                 }, 0});
  return out;
}

}  // namespace world
