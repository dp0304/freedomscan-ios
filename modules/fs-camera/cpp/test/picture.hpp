// Pictures for the macOS test runner: load and save through ImageIO, turn into camera frames, draw.
#pragma once

#include <cstdint>
#include <string>
#include <vector>

#include "../fs_scan.h"
#include "../geometry.hpp"

struct Picture {
  int w = 0, h = 0;
  /** RGB, 3 bytes a pixel. */
  std::vector<uint8_t> rgb;
  uint8_t* at(int x, int y) { return &rgb[size_t(y * w + x) * 3]; }
  const uint8_t* at(int x, int y) const { return &rgb[size_t(y * w + x) * 3]; }
};

/** A 4:2:0 frame like CameraX's (interleaved chroma). */
struct Frame {
  int w = 0, h = 0;
  std::vector<uint8_t> y, uv;
  fs_image view() const { return {y.data(), uv.data(), uv.data() + 1, w, h, w, w, 2}; }
};

bool loadPicture(const std::string& path, Picture& out);
bool savePicture(const std::string& path, const Picture& p, float quality = 0.9f);

/** Area-average down to `w` × `h` (exact box weights). */
Picture resizeTo(const Picture& p, int w, int h);
Picture crop(const Picture& p, int x, int y, int w, int h);
Frame toFrame(const Picture& p);
Picture toPicture(const Frame& f);

void drawLine(Picture& p, fs::Pt a, fs::Pt b, const uint8_t colour[3], float width = 1.f);
void drawQuad(Picture& p, const fs::Quad& q, const uint8_t colour[3], float width = 1.f);
/** Digits, capitals and a few signs, 5 × 7. */
void drawText(Picture& p, int x, int y, const std::string& s, const uint8_t colour[3]);
void paste(Picture& on, const Picture& p, int x, int y);

/** Overlap of two convex quads: intersection ÷ union, both clipped to the frame. */
float iou(const fs::Quad& a, const fs::Quad& b, float w, float h);
