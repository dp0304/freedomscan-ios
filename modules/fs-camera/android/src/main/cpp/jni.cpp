// Native.kt ↔ fs_scan.h. The order of the numbers in `out` is mirrored in LiveFinder.kt.
#include <android/bitmap.h>
#include <jni.h>

#include <algorithm>
#include <chrono>
#include <cstring>
#include <vector>

#include "fs_scan.h"

#define NATIVE(type, name) extern "C" JNIEXPORT type JNICALL Java_expo_modules_fscamera_Native_##name

namespace {

fs_live* live(jlong handle) { return reinterpret_cast<fs_live*>(handle); }

const uint8_t* bytes(JNIEnv* env, jobject buffer, jlong needed) {
  if (!buffer || env->GetDirectBufferCapacity(buffer) < needed) return nullptr;
  return static_cast<const uint8_t*>(env->GetDirectBufferAddress(buffer));
}

/** 8 corners + 4 supports of a quad, from `at` on. */
void put(const fs_quad& q, float* at) {
  for (int i = 0; i < 4; i++) {
    at[2 * i] = q.x[i];
    at[2 * i + 1] = q.y[i];
    at[8 + i] = q.support[i];
  }
}

/** A camera frame made from a picture, for testing the finder without a camera. */
struct Frame {
  std::vector<uint8_t> y, u, v;
  int width = 0, height = 0;

  fs_image image() const { return {y.data(), u.data(), v.data(), width, height, width, (width + 1) / 2, 1}; }
};

/** RGBA → YUV 4:2:0 (BT.601, full range: what phone cameras deliver). */
bool toFrame(JNIEnv* env, jobject bitmap, Frame& frame) {
  AndroidBitmapInfo info;
  void* pixels = nullptr;
  if (AndroidBitmap_getInfo(env, bitmap, &info) < 0 || info.format != ANDROID_BITMAP_FORMAT_RGBA_8888) return false;
  if (AndroidBitmap_lockPixels(env, bitmap, &pixels) < 0) return false;
  const int w = int(info.width), h = int(info.height), cw = (w + 1) / 2, ch = (h + 1) / 2;
  frame.width = w;
  frame.height = h;
  frame.y.resize(size_t(w) * size_t(h));
  frame.u.resize(size_t(cw) * size_t(ch));
  frame.v.resize(size_t(cw) * size_t(ch));
  const auto* base = static_cast<const uint8_t*>(pixels);
  for (int y = 0; y < h; y++) {
    const uint8_t* p = base + size_t(y) * info.stride;
    uint8_t* out = &frame.y[size_t(y) * size_t(w)];
    for (int x = 0; x < w; x++, p += 4) out[x] = uint8_t((77 * p[0] + 150 * p[1] + 29 * p[2] + 128) >> 8);
  }
  for (int y = 0; y < ch; y++) {
    for (int x = 0; x < cw; x++) {
      int r = 0, g = 0, b = 0;
      for (int k = 0; k < 4; k++) {
        const int sx = std::min(w - 1, 2 * x + (k & 1)), sy = std::min(h - 1, 2 * y + (k >> 1));
        const uint8_t* p = base + size_t(sy) * info.stride + size_t(sx) * 4;
        r += p[0];
        g += p[1];
        b += p[2];
      }
      const size_t i = size_t(y) * size_t(cw) + size_t(x);
      frame.u[i] = uint8_t(std::clamp(128.f + (-0.1687f * float(r) - 0.3313f * float(g) + 0.5f * float(b)) / 4.f, 0.f, 255.f));
      frame.v[i] = uint8_t(std::clamp(128.f + (0.5f * float(r) - 0.4187f * float(g) - 0.0813f * float(b)) / 4.f, 0.f, 255.f));
    }
  }
  AndroidBitmap_unlockPixels(env, bitmap);
  return true;
}

}  // namespace

NATIVE(jlong, create)(JNIEnv*, jclass) { return reinterpret_cast<jlong>(fs_live_create()); }
NATIVE(void, destroy)(JNIEnv*, jclass, jlong handle) { fs_live_destroy(live(handle)); }
NATIVE(void, reset)(JNIEnv*, jclass, jlong handle) { fs_live_reset(live(handle)); }
NATIVE(void, shotTaken)(JNIEnv*, jclass, jlong handle) { fs_live_shot_taken(live(handle)); }

NATIVE(void, setOptions)(JNIEnv*, jclass, jlong handle, jint detect, jfloat aspect, jfloat focal, jboolean autoCapture) {
  const fs_live_options options{{detect, aspect, focal}, autoCapture, 0};
  fs_live_set_options(live(handle), &options);
}

NATIVE(jboolean, process)
(JNIEnv* env, jclass, jlong handle, jobject y, jobject u, jobject v, jint width, jint height, jint yStride, jint uvStride, jint uvStep, jint rotation, jdouble time, jboolean focused, jboolean lowLight,
 jboolean torch, jfloatArray out) {
  // (the last row of a plane may end right after its last sample)
  const jlong luma = jlong(yStride) * (height - 1) + width;
  const jlong chroma = jlong(uvStride) * ((height + 1) / 2 - 1) + jlong(uvStep) * ((width + 1) / 2 - 1) + 1;
  fs_image image{bytes(env, y, luma), bytes(env, u, chroma), bytes(env, v, chroma), width, height, yStride, uvStride, uvStep};
  if (!image.y || width < 32 || height < 32) return JNI_FALSE;
  if (!image.u || !image.v) image.u = image.v = nullptr;
  const fs_camera_state camera{focused, lowLight, torch};
  fs_live_result r{};
  fs_live_process(live(handle), &image, rotation, time, &camera, &r);
  float n[24] = {float(r.visible), r.stability, r.progress, float(r.hint), float(r.fire), float(r.waiting_for_change), r.luma, r.sharpness, r.quad.confidence, r.quad.tilt, r.quad.area, r.quad.aspect};
  put(r.quad, n + 12);
  env->SetFloatArrayRegion(out, 0, 24, n);
  return JNI_TRUE;
}

NATIVE(jfloat, outline)(JNIEnv* env, jclass, jlong handle, jdouble time, jfloatArray corners) {
  float c[8];
  const float opacity = fs_live_outline(live(handle), time, c);
  if (opacity > 0) env->SetFloatArrayRegion(corners, 0, 8, c);
  return opacity;
}

/** The finder on one picture, `repeat` times: found, ms per frame, luma, sharpness, confidence, 8 corners, 4 supports. */
NATIVE(jboolean, analyze)(JNIEnv* env, jclass, jobject bitmap, jint detect, jfloat aspect, jint repeat, jfloatArray out) {
  Frame frame;
  if (!toFrame(env, bitmap, frame)) return JNI_FALSE;
  const fs_image image = frame.image();
  const fs_options options{detect, aspect, 0};
  fs_finder* finder = fs_finder_create();
  fs_quad q{};
  int found = 0;
  const auto start = std::chrono::steady_clock::now();
  for (int i = 0; i < std::max(1, repeat); i++) found = fs_finder_find(finder, &image, &options, nullptr, &q);
  const std::chrono::duration<float, std::milli> spent = std::chrono::steady_clock::now() - start;
  fs_finder_destroy(finder);

  // Brightness and focus as the camera session sees them.
  fs_live* session = fs_live_create();
  const fs_live_options liveOptions{options, 0, 0};
  fs_live_set_options(session, &liveOptions);
  fs_live_result r{};
  for (int i = 0; i < 3; i++) fs_live_process(session, &image, 0, i / 30.0, nullptr, &r);
  fs_live_destroy(session);

  float n[17] = {float(found), spent.count() / float(std::max(1, repeat)), r.luma, r.sharpness, q.confidence};
  put(q, n + 5);
  for (int i = 0; i < 4; i++) {
    n[5 + 2 * i] /= float(frame.width);
    n[6 + 2 * i] /= float(frame.height);
  }
  env->SetFloatArrayRegion(out, 0, 17, n);
  return JNI_TRUE;
}

/** The luminance of a frame into an ALPHA_8 bitmap, for the barcode reader. */
NATIVE(jboolean, copyLuma)(JNIEnv* env, jclass, jobject y, jint stride, jint width, jint height, jobject bitmap) {
  AndroidBitmapInfo info;
  void* pixels = nullptr;
  const uint8_t* from = bytes(env, y, jlong(stride) * (height - 1) + width);
  if (!from || AndroidBitmap_getInfo(env, bitmap, &info) < 0 || info.format != ANDROID_BITMAP_FORMAT_A_8) return JNI_FALSE;
  if (int(info.width) != width || int(info.height) != height || AndroidBitmap_lockPixels(env, bitmap, &pixels) < 0) return JNI_FALSE;
  for (int row = 0; row < height; row++) std::memcpy(static_cast<uint8_t*>(pixels) + size_t(row) * info.stride, from + size_t(row) * size_t(stride), size_t(width));
  AndroidBitmap_unlockPixels(env, bitmap);
  return JNI_TRUE;
}
