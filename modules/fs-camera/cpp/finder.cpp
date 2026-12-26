#include "finder.hpp"

namespace fs {

bool Finder::find(const fs_image& image, const fs_options& options, const fs_quad* prior, fs_quad& out) {
  out = fs_quad{};
  if (!image.y || image.width < 64 || image.height < 64) return false;
  shrink(image, kWorkSide, frame_);
  const float k = float(frame_.factor);
  // Public coordinates have pixel centres at +0.5, the working frame at 0.
  Quad guess;
  const bool guided = prior && prior->confidence > 0;
  if (guided)
    for (size_t i = 0; i < 4; i++) guess[i] = {prior->x[i] / k - 0.5f, prior->y[i] / k - 0.5f};
  lines_.run(frame_, guided ? &guess : nullptr);
  Candidate best;
  if (!quads_.run(lines_, frame_, options, guided ? &guess : nullptr, best)) return false;
  const Quad q = orderQuad(best.quad);
  size_t shift = 0;
  for (size_t i = 1; i < 4; i++)
    if (dist(q[0], best.quad[i]) < dist(q[0], best.quad[shift])) shift = i;
  const float w = float(image.width), h = float(image.height);
  for (size_t i = 0; i < 4; i++) {
    out.x[i] = (q[i].x + 0.5f) * k;
    out.y[i] = (q[i].y + 0.5f) * k;
    out.support[i] = best.cover[(i + shift) & 3];
    if (out.x[i] < -0.01f * w || out.y[i] < -0.01f * h || out.x[i] > 1.01f * w || out.y[i] > 1.01f * h) out.cut_off = 1;
  }
  if (best.borders) out.cut_off = 1;
  out.confidence = best.confidence;
  out.tilt = best.pose.tilt;
  out.aspect = std::max(best.pose.aspect, 1.f / std::max(best.pose.aspect, 1e-3f));
  out.area = best.area;
  return true;
}

}  // namespace fs

struct fs_finder {
  fs::Finder impl;
};

extern "C" {

fs_finder* fs_finder_create(void) { return new fs_finder(); }
void fs_finder_destroy(fs_finder* finder) { delete finder; }

int fs_finder_find(fs_finder* finder, const fs_image* image, const fs_options* options, const fs_quad* prior, fs_quad* out) {
  const fs_options plain{};
  return finder->impl.find(*image, options ? *options : plain, prior, *out) ? 1 : 0;
}
}
