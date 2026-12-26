#include "picture.hpp"

#include <CoreGraphics/CoreGraphics.h>
#include <ImageIO/ImageIO.h>

#include <algorithm>
#include <cmath>
#include <cstring>

using fs::Pt;
using fs::Quad;

bool loadPicture(const std::string& path, Picture& out) {
  CFURLRef url = CFURLCreateFromFileSystemRepresentation(nullptr, reinterpret_cast<const UInt8*>(path.c_str()), CFIndex(path.size()), false);
  if (!url) return false;
  CGImageSourceRef src = CGImageSourceCreateWithURL(url, nullptr);
  CFRelease(url);
  if (!src) return false;
  CGImageRef img = CGImageSourceCreateImageAtIndex(src, 0, nullptr);
  CFRelease(src);
  if (!img) return false;
  const int w = int(CGImageGetWidth(img)), h = int(CGImageGetHeight(img));
  std::vector<uint8_t> rgba(size_t(w) * size_t(h) * 4);
  // No colour matching: the numbers in the file are what a camera pipeline would hand over.
  CGColorSpaceRef own = CGImageGetColorSpace(img);
  CGColorSpaceRef rgb = own && CGColorSpaceGetModel(own) == kCGColorSpaceModelRGB ? CGColorSpaceRetain(own) : CGColorSpaceCreateDeviceRGB();
  CGContextRef ctx = CGBitmapContextCreate(rgba.data(), size_t(w), size_t(h), 8, size_t(w) * 4, rgb, uint32_t(kCGImageAlphaNoneSkipLast));
  CGColorSpaceRelease(rgb);
  if (!ctx) {
    CGImageRelease(img);
    return false;
  }
  CGContextDrawImage(ctx, CGRectMake(0, 0, w, h), img);
  CGContextRelease(ctx);
  CGImageRelease(img);
  out.w = w;
  out.h = h;
  out.rgb.resize(size_t(w) * size_t(h) * 3);
  for (size_t i = 0, n = size_t(w) * size_t(h); i < n; i++) std::memcpy(&out.rgb[i * 3], &rgba[i * 4], 3);
  return true;
}

bool savePicture(const std::string& path, const Picture& p, float quality) {
  std::vector<uint8_t> rgba(size_t(p.w) * size_t(p.h) * 4, 255);
  for (size_t i = 0, n = size_t(p.w) * size_t(p.h); i < n; i++) std::memcpy(&rgba[i * 4], &p.rgb[i * 3], 3);
  CGColorSpaceRef rgb = CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
  CGContextRef ctx = CGBitmapContextCreate(rgba.data(), size_t(p.w), size_t(p.h), 8, size_t(p.w) * 4, rgb, uint32_t(kCGImageAlphaNoneSkipLast));
  CGColorSpaceRelease(rgb);
  CGImageRef img = CGBitmapContextCreateImage(ctx);
  CGContextRelease(ctx);
  CFURLRef url = CFURLCreateFromFileSystemRepresentation(nullptr, reinterpret_cast<const UInt8*>(path.c_str()), CFIndex(path.size()), false);
  const bool png = path.size() > 4 && path.substr(path.size() - 4) == ".png";
  CGImageDestinationRef dst = CGImageDestinationCreateWithURL(url, png ? CFSTR("public.png") : CFSTR("public.jpeg"), 1, nullptr);
  CFRelease(url);
  bool ok = false;
  if (dst) {
    CFNumberRef q = CFNumberCreate(nullptr, kCFNumberFloatType, &quality);
    const void* keys[] = {kCGImageDestinationLossyCompressionQuality};
    const void* vals[] = {q};
    CFDictionaryRef opts = CFDictionaryCreate(nullptr, keys, vals, 1, &kCFTypeDictionaryKeyCallBacks, &kCFTypeDictionaryValueCallBacks);
    CGImageDestinationAddImage(dst, img, opts);
    ok = CGImageDestinationFinalize(dst);
    CFRelease(opts);
    CFRelease(q);
    CFRelease(dst);
  }
  CGImageRelease(img);
  return ok;
}

Picture resizeTo(const Picture& p, int w, int h) {
  // separable box with fractional edges
  const auto weights = [](int from, int to) {
    std::vector<std::vector<std::pair<int, float>>> out(static_cast<size_t>(to));
    const double k = double(from) / to;
    for (int i = 0; i < to; i++) {
      const double a = i * k, b = (i + 1) * k;
      for (int s = int(a); s < from && s < b; s++) {
        const double part = std::min(b, double(s + 1)) - std::max(a, double(s));
        if (part > 1e-9) out[size_t(i)].push_back({s, float(part / k)});
      }
    }
    return out;
  };
  const auto wx = weights(p.w, w), wy = weights(p.h, h);
  std::vector<float> mid(size_t(w) * size_t(p.h) * 3);
  for (int y = 0; y < p.h; y++) {
    const uint8_t* s = p.at(0, y);
    for (int x = 0; x < w; x++) {
      float c[3] = {0, 0, 0};
      for (const auto& [i, k] : wx[size_t(x)])
        for (int j = 0; j < 3; j++) c[j] += k * float(s[i * 3 + j]);
      std::memcpy(&mid[size_t(y * w + x) * 3], c, sizeof c);
    }
  }
  Picture o;
  o.w = w;
  o.h = h;
  o.rgb.resize(size_t(w) * size_t(h) * 3);
  std::vector<float> row(size_t(w) * 3);
  for (int y = 0; y < h; y++) {
    std::fill(row.begin(), row.end(), 0.f);
    for (const auto& [i, k] : wy[size_t(y)]) {
      const float* s = &mid[size_t(i * w) * 3];
      for (size_t x = 0; x < row.size(); x++) row[x] += k * s[x];
    }
    for (size_t x = 0; x < row.size(); x++) o.rgb[size_t(y * w) * 3 + x] = uint8_t(std::clamp(row[x] + 0.5f, 0.f, 255.f));
  }
  return o;
}

Picture crop(const Picture& p, int x, int y, int w, int h) {
  Picture o;
  o.w = w;
  o.h = h;
  o.rgb.resize(size_t(w) * size_t(h) * 3);
  for (int j = 0; j < h; j++) std::memcpy(o.at(0, j), p.at(x, y + j), size_t(w) * 3);
  return o;
}

Frame toFrame(const Picture& p) {
  Frame f;
  f.w = p.w & ~1;
  f.h = p.h & ~1;
  f.y.resize(size_t(f.w) * size_t(f.h));
  f.uv.resize(size_t(f.w) * size_t(f.h) / 2);
  for (int y = 0; y < f.h; y++)
    for (int x = 0; x < f.w; x++) {
      const uint8_t* c = p.at(x, y);
      f.y[size_t(y * f.w + x)] = uint8_t(std::clamp(0.299f * c[0] + 0.587f * c[1] + 0.114f * c[2] + 0.5f, 0.f, 255.f));
    }
  for (int y = 0; y < f.h; y += 2)
    for (int x = 0; x < f.w; x += 2) {
      float r = 0, g = 0, b = 0;
      for (int j = 0; j < 2; j++)
        for (int i = 0; i < 2; i++) {
          const uint8_t* c = p.at(x + i, y + j);
          r += c[0];
          g += c[1];
          b += c[2];
        }
      r /= 4;
      g /= 4;
      b /= 4;
      const size_t o = size_t(y / 2 * f.w + x);
      f.uv[o] = uint8_t(std::clamp(128.5f - 0.168736f * r - 0.331264f * g + 0.5f * b, 0.f, 255.f));
      f.uv[o + 1] = uint8_t(std::clamp(128.5f + 0.5f * r - 0.418688f * g - 0.081312f * b, 0.f, 255.f));
    }
  return f;
}

Picture toPicture(const Frame& f) {
  Picture p;
  p.w = f.w;
  p.h = f.h;
  p.rgb.resize(size_t(p.w) * size_t(p.h) * 3);
  for (int y = 0; y < p.h; y++)
    for (int x = 0; x < p.w; x++) {
      const float l = f.y[size_t(y * f.w + x)];
      const size_t o = size_t(y / 2 * f.w + (x & ~1));
      const float u = float(f.uv[o]) - 128, v = float(f.uv[o + 1]) - 128;
      const float c[3] = {l + 1.402f * v, l - 0.344136f * u - 0.714136f * v, l + 1.772f * u};
      for (int j = 0; j < 3; j++) p.at(x, y)[j] = uint8_t(std::clamp(c[j] + 0.5f, 0.f, 255.f));
    }
  return p;
}

void drawLine(Picture& p, Pt a, Pt b, const uint8_t colour[3], float width) {
  const float len = std::max(fs::dist(a, b), 1.f);
  const int n = int(len * 2) + 1;
  const int r = std::max(0, int(width / 2));
  for (int i = 0; i <= n; i++) {
    const Pt q = a + (b - a) * (float(i) / float(n));
    for (int dy = -r; dy <= r; dy++)
      for (int dx = -r; dx <= r; dx++) {
        const int x = int(std::floor(q.x)) + dx, y = int(std::floor(q.y)) + dy;
        if (x >= 0 && y >= 0 && x < p.w && y < p.h) std::memcpy(p.at(x, y), colour, 3);
      }
  }
}

void drawQuad(Picture& p, const Quad& q, const uint8_t colour[3], float width) {
  for (size_t i = 0; i < 4; i++) drawLine(p, q[i], q[(i + 1) & 3], colour, width);
}

namespace {
struct Glyph {
  char c;
  const char* rows;
};
// 5 × 7, one hex pair per row
constexpr Glyph kFont[] = {
    {'0', "0E11131519110E"}, {'1', "040C040404040E"}, {'2', "0E11010204081F"}, {'3', "1F02040201110E"}, {'4', "02060A121F0202"}, {'5', "1F101E0101110E"},
    {'6', "0608101E11110E"}, {'7', "1F010204080808"}, {'8', "0E11110E11110E"}, {'9', "0E11110F01020C"}, {'A', "0E11111F111111"}, {'B', "1E11111E11111E"},
    {'C', "0E11101010110E"}, {'D', "1E11111111111E"}, {'E', "1F10101E10101F"}, {'F', "1F10101E101010"}, {'G', "0E11101713110F"}, {'H', "1111111F111111"},
    {'I', "0E04040404040E"}, {'J', "0702020202120C"}, {'K', "11121418141211"}, {'L', "1010101010101F"}, {'M', "111B1515111111"}, {'N', "11111915131111"},
    {'O', "0E11111111110E"}, {'P', "1E11111E101010"}, {'Q', "0E11111115120D"}, {'R', "1E11111E141211"}, {'S', "0F10100E01011E"}, {'T', "1F040404040404"},
    {'U', "1111111111110E"}, {'V', "11111111110A04"}, {'W', "11111115151B11"}, {'X', "11110A040A1111"}, {'Y', "1111110A040404"}, {'Z', "1F01020408101F"},
    {'-', "0000001F000000"}, {'.', "00000000000C0C"}, {'%', "18190204081303"}, {'_', "0000000000001F"}, {'/', "00010204081000"}, {'!', "04040404040004"}, {'=', "00001F001F0000"}, {':', "000C0C000C0C00"},
};
}  // namespace

void drawText(Picture& p, int x, int y, const std::string& s, const uint8_t colour[3]) {
  for (char ch : s) {
    const char c = char(std::toupper(ch));
    for (const Glyph& g : kFont) {
      if (g.c != c) continue;
      for (int r = 0; r < 7; r++) {
        const auto hex = [](char v) { return v <= '9' ? v - '0' : v - 'A' + 10; };
        const int bits = hex(g.rows[r * 2]) * 16 + hex(g.rows[r * 2 + 1]);
        for (int b = 0; b < 5; b++)
          if (bits >> (4 - b) & 1 && x + b >= 0 && x + b < p.w && y + r >= 0 && y + r < p.h) std::memcpy(p.at(x + b, y + r), colour, 3);
      }
    }
    x += 6;
  }
}

void paste(Picture& on, const Picture& p, int x, int y) {
  for (int j = 0; j < p.h; j++)
    for (int i = 0; i < p.w; i++)
      if (x + i >= 0 && y + j >= 0 && x + i < on.w && y + j < on.h) std::memcpy(on.at(x + i, y + j), p.at(i, j), 3);
}

namespace {
using Poly = std::vector<Pt>;

float areaOf(const Poly& p) {
  float s = 0;
  for (size_t i = 0; i < p.size(); i++) s += fs::cross(p[i], p[(i + 1) % p.size()]);
  return std::fabs(s) / 2;
}

/** Sutherland–Hodgman; `by` convex and clockwise. */
Poly clip(Poly p, const Poly& by) {
  for (size_t e = 0; e < by.size() && !p.empty(); e++) {
    const Pt a = by[e], b = by[(e + 1) % by.size()];
    Poly out;
    for (size_t i = 0; i < p.size(); i++) {
      const Pt u = p[i], v = p[(i + 1) % p.size()];
      const float du = fs::cross(b - a, u - a), dv = fs::cross(b - a, v - a);
      if (du >= 0) out.push_back(u);
      if ((du >= 0) != (dv >= 0)) out.push_back(u + (v - u) * (du / (du - dv)));
    }
    p = out;
  }
  return p;
}

Poly clockwise(const Quad& q) {
  Poly p(q.begin(), q.end());
  if (fs::quadArea(q) < 0) std::reverse(p.begin(), p.end());
  return p;
}
}  // namespace

float iou(const Quad& a, const Quad& b, float w, float h) {
  const Poly frame = {{0, 0}, {w, 0}, {w, h}, {0, h}};
  const Poly pa = clip(clockwise(a), frame), pb = clip(clockwise(b), frame);
  if (pa.size() < 3 || pb.size() < 3) return 0;
  const Poly both = clip(pa, pb);
  const float i = both.size() < 3 ? 0 : areaOf(both);
  return i / (areaOf(pa) + areaOf(pb) - i);
}
