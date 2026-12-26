/*
 * Live document finder: camera frame in, page outline out. Plain C API over C++17, no dependencies,
 * so Android (JNI) and iOS can share it.
 *
 *   fs_finder  one frame → one quad (stateless apart from its buffers and an optional prior)
 *   fs_live    a camera session: finder + temporal filter + hints + auto-capture
 *
 * Coordinates: pixels are continuous (the frame spans 0..width, 0..height, a pixel centre lies at
 * +0.5). Quads run clockwise as seen: top-left, top-right, bottom-right, bottom-left.
 */
#ifndef FS_SCAN_H
#define FS_SCAN_H

#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

/* A YUV 4:2:0 frame as cameras deliver it. `u` and `v` may be NULL (luma only: weaker on coloured
 * tables). `uv_step` is the distance between two chroma samples: 1 planar, 2 interleaved. */
typedef struct fs_image {
  const uint8_t *y;
  const uint8_t *u;
  const uint8_t *v;
  int width;
  int height;
  int y_stride;
  int uv_stride;
  int uv_step;
} fs_image;

enum { FS_DETECT_PAGE = 0, FS_DETECT_CARD = 1 };

typedef struct fs_options {
  /* FS_DETECT_PAGE or FS_DETECT_CARD (ID-1 cards: 85.6 x 54 mm). */
  int detect;
  /* Expected long side / short side of the paper, 0 = unknown. Favours that shape. */
  float aspect;
  /* Focal length / longest frame side. 0 = typical phone main camera (0.77). Lets the finder check
   * that four lines are a real rectangle seen in perspective. */
  float focal;
} fs_options;

typedef struct fs_quad {
  float x[4];
  float y[4];
  /* 0..1, how sure the finder is; 0 = nothing found. */
  float confidence;
  /* Edge evidence 0..1 along each side (side i runs from corner i to corner i + 1). */
  float support[4];
  /* Angle between the paper and the picture plane, degrees. */
  float tilt;
  /* Part of the frame the paper covers, 0..1. */
  float area;
  /* Long side / short side of the paper itself (perspective removed). */
  float aspect;
  /* The paper runs out of the frame. */
  int cut_off;
} fs_quad;

/* One frame ------------------------------------------------------------------------------------ */

typedef struct fs_finder fs_finder;

fs_finder *fs_finder_create(void);
void fs_finder_destroy(fs_finder *finder);

/* Returns 1 and fills `out` when a page is found. `prior` (may be NULL) is where the page is expected,
 * usually the outline of the previous frame: it wins ties and its sides are searched first. */
int fs_finder_find(fs_finder *finder, const fs_image *image, const fs_options *options, const fs_quad *prior, fs_quad *out);

/* Camera session ------------------------------------------------------------------------------- */

typedef enum fs_hint {
  FS_HINT_SEARCHING = 0,
  FS_HINT_TOO_DARK,
  FS_HINT_MOVE_BACK,
  FS_HINT_MOVE_CLOSER,
  FS_HINT_TILT,
  FS_HINT_HOLD_STILL,
  FS_HINT_READY
} fs_hint;

/* What the camera itself knows about the frame. */
typedef struct fs_camera_state {
  /* Autofocus has settled. 1 when unknown. */
  int focused;
  /* Auto-exposure has run out of light (or asks for the flash). 0 when unknown. */
  int low_light;
  /* The light is on: a dark frame is not worth a hint. */
  int torch;
} fs_camera_state;

typedef struct fs_live_options {
  fs_options find;
  /* 0: outline only; 1: count down and ask for the shot. */
  int auto_capture;
  /* How long everything must stay good before the shot, seconds. 0 = 0.6. */
  float hold_seconds;
} fs_live_options;

typedef struct fs_live_result {
  /* The filtered outline at this frame's time, in upright fractions 0..1; valid when `visible`. */
  fs_quad quad;
  int visible;
  /* 0..1, 1 = the page does not move in the picture. */
  float stability;
  /* 0..1 countdown to the shot. */
  float progress;
  fs_hint hint;
  /* 1 on the one frame where the shot should be taken. */
  int fire;
  /* The last shot's page is still in view, so no new countdown runs. */
  int waiting_for_change;
  /* Mean brightness (0..255) and focus measure of the page, or of the frame when none is found. */
  float luma;
  float sharpness;
} fs_live_result;

typedef struct fs_live fs_live;

fs_live *fs_live_create(void);
void fs_live_destroy(fs_live *live);
void fs_live_set_options(fs_live *live, const fs_live_options *options);

/* Forget everything (camera restarted, zoomed or switched). */
void fs_live_reset(fs_live *live);

/* Analyse one frame. `rotation` turns the buffer upright (0, 90, 180, 270 degrees clockwise), `time`
 * is the exposure time in seconds on any steady clock. */
void fs_live_process(fs_live *live, const fs_image *image, int rotation, double time, const fs_camera_state *camera, fs_live_result *out);

/* A photo was taken (by hand or automatically): wait for another page before firing again. */
void fs_live_shot_taken(fs_live *live);

/* The outline at the moment `time` (the preview frame on screen): between two detections, or a short
 * way past the last one. Writes x0,y0 .. x3,y3 (upright fractions) and returns the opacity 0..1; 0 =
 * draw nothing. Safe to call from another thread than fs_live_process. */
float fs_live_outline(fs_live *live, double time, float corners[8]);

#ifdef __cplusplus
}
#endif

#endif /* FS_SCAN_H */
