#include "imprint.hpp"

#include <algorithm>
#include <array>
#include <cmath>

namespace fs {

namespace {

constexpr int kN = Imprint::kGrid;
/** Half cells, and the samples each of them takes each way. */
constexpr int kHalf = 2 * kN, kFine = 2;
/** Neighbourhood that counts as shading, cells each way. */
constexpr int kAround = 3;
/** Contrast (levels) at which print counts fully: noise on blank paper stays small. */
constexpr float kFaint = 4.f;
/** Parts of the page (each way) that may shift on their own, and how far, cells. */
constexpr int kParts = 4, kShift = 1;
/**
 * The share of the print that may differ. What counts is how well the rest agrees at least: books
 * have their gutter and margins in common on every spread, but not in most of the parts.
 */
constexpr double kMayDiffer = 0.3;
/** Print weaker than this says nothing about which page it is. */
constexpr float kBlank = 1.2f;

}  // namespace

void takeImprint(const SmallFrame& frame, const Quad& page, Imprint& out) {
  // The outermost part is left out: table shows there when the outline is a little off.
  constexpr float margin = 0.03f, step = (1 - 2 * margin) / float(kHalf * kFine);
  const Homography h = unitSquareTo(page);
  float half[kHalf][kHalf] = {};
  for (int y = 0; y < kHalf * kFine; y++) {
    const double v = margin + (y + 0.5) * step;
    double px = h.m[0] * (margin + 0.5 * step) + h.m[1] * v + h.m[2], py = h.m[3] * (margin + 0.5 * step) + h.m[4] * v + h.m[5], pz = h.m[6] * (margin + 0.5 * step) + h.m[7] * v + h.m[8];
    for (int x = 0; x < kHalf * kFine; x++) {
      const int ix = clamp(int(px / pz + 0.5), 0, frame.y.w - 1), iy = clamp(int(py / pz + 0.5), 0, frame.y.h - 1);
      half[y / kFine][x / kFine] += float(frame.y.at(ix, iy));
      px += h.m[0] * step;
      py += h.m[3] * step;
      pz += h.m[6] * step;
    }
  }
  // A cell reaches softly into its neighbours. With hard borders its value would depend on how many
  // lines of text happen to fall into it, which changes with every tremble of the hand.
  constexpr float weight[4] = {0.125f, 0.375f, 0.375f, 0.125f};
  float across[kHalf][kN], cell[kN][kN];
  for (int y = 0; y < kHalf; y++) {
    for (int x = 0; x < kN; x++) {
      float s = 0;
      for (int k = 0; k < 4; k++) s += weight[k] * half[y][clamp(2 * x - 1 + k, 0, kHalf - 1)];
      across[y][x] = s / float(kFine * kFine);
    }
  }
  for (int y = 0; y < kN; y++) {
    for (int x = 0; x < kN; x++) {
      float s = 0;
      for (int k = 0; k < 4; k++) s += weight[k] * across[clamp(2 * y - 1 + k, 0, kHalf - 1)][x];
      cell[y][x] = s;
    }
  }
  double sum[kN + 1][kN + 1] = {}, square[kN + 1][kN + 1] = {};
  for (int y = 0; y < kN; y++) {
    for (int x = 0; x < kN; x++) {
      const double c = cell[y][x];
      sum[y + 1][x + 1] = c + sum[y][x + 1] + sum[y + 1][x] - sum[y][x];
      square[y + 1][x + 1] = c * c + square[y][x + 1] + square[y + 1][x] - square[y][x];
    }
  }
  out.v.resize(size_t(kN * kN));
  double energy = 0;
  for (int y = 0; y < kN; y++) {
    for (int x = 0; x < kN; x++) {
      const int x0 = std::max(0, x - kAround), x1 = std::min(kN, x + kAround + 1), y0 = std::max(0, y - kAround), y1 = std::min(kN, y + kAround + 1);
      const double n = (x1 - x0) * (y1 - y0);
      const double mean = (sum[y1][x1] - sum[y0][x1] - sum[y1][x0] + sum[y0][x0]) / n;
      const double var = std::max(0.0, (square[y1][x1] - square[y0][x1] - square[y1][x0] + square[y0][x0]) / n - mean * mean);
      energy += var;
      out.v[size_t(y * kN + x)] = float((cell[y][x] - mean) / (std::sqrt(var) + kFaint));
    }
  }
  out.contrast = float(std::sqrt(energy / (kN * kN)));
}

float likeness(const Imprint& a, const Imprint& b, bool anyTurn) {
  if (a.empty() || b.empty()) return 0;
  // Two empty sheets cannot be told apart; an empty and a printed one can.
  if (a.contrast < kBlank || b.contrast < kBlank) return std::fabs(a.contrast - b.contrast) < kBlank ? 1.f : 0.f;
  constexpr int side = kN / kParts;
  float best = -1;
  for (int turn = 0; turn < (anyTurn ? 4 : 1); turn++) {
    const auto other = [&](int x, int y) {
      switch (turn) {
        case 0: return b.v[size_t(y * kN + x)];
        case 1: return b.v[size_t(x * kN + (kN - 1 - y))];
        case 2: return b.v[size_t((kN - 1 - y) * kN + (kN - 1 - x))];
        default: return b.v[size_t((kN - 1 - x) * kN + y)];
      }
    };
    struct Part {
      double match, weight;
    };
    std::array<Part, kParts * kParts> parts;
    for (int part = 0; part < kParts * kParts; part++) {
      const int x0 = (part % kParts) * side, y0 = (part / kParts) * side;
      double ab = -1e9, aa = 0, bb = 0;
      for (int dy = -kShift; dy <= kShift; dy++) {
        for (int dx = -kShift; dx <= kShift; dx++) {
          double s = 0, p = 0, q = 0;
          for (int y = std::max(y0, -dy); y < std::min(y0 + side, kN - dy); y++) {
            for (int x = std::max(x0, -dx); x < std::min(x0 + side, kN - dx); x++) {
              const double u = a.v[size_t(y * kN + x)], w = other(x + dx, y + dy);
              s += u * w;
              p += u * u;
              q += w * w;
            }
          }
          if (s > ab) ab = s, aa = p, bb = q;
        }
      }
      parts[size_t(part)] = {ab / std::sqrt(std::max(1e-9, aa * bb)), std::sqrt(aa * bb)};
    }
    std::sort(parts.begin(), parts.end(), [](const Part& p, const Part& q) { return p.match < q.match; });
    double total = 0, sum = 0;
    for (const Part& p : parts) total += p.weight;
    size_t i = 0;
    while (i + 1 < parts.size() && sum + parts[i].weight < kMayDiffer * total) sum += parts[i++].weight;
    best = std::max(best, float(parts[i].match));
  }
  return best;
}

}  // namespace fs
