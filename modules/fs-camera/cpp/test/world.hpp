// A small renderer for the test runner: sheets of paper on a table, seen by a moving phone camera.
//
// Everything lies in one 3-D world (millimetres, table at z = 0, camera above it), so the true
// corners are known to the pixel in every frame, also while the phone pans, shakes or a page turns.
// It is made to be hard in the ways real tables are: patterned cloth, wood grain, white on white,
// hands over an edge, shadows, sheets that run out of the frame, other papers next to the page.
#pragma once

#include <functional>
#include <string>
#include <vector>

#include "picture.hpp"

namespace world {

struct Vec {
  double x = 0, y = 0, z = 0;
};

enum class Table { Wood, Planks, Bedsheet, Stripes, Plaid, White, Tiles, Carpet, Dark, Leather };
enum class Print { Text, Form, Photo, Receipt, Card, Spread, Cover, Blank, Bleed };

/** A flat sheet: `at` is its top-left corner, `across` and `down` its edges' directions. */
struct Sheet {
  Vec at;
  Vec across{1, 0, 0}, down{0, 1, 0};
  double w = 210, h = 297;
  Print print = Print::Text;
  /** Which page: other text, other lines. */
  int page = 0;
  float r = 246, g = 245, b = 242;
  /** Corner radius (cards). */
  double round = 0;
  bool shadow = true;
};

/** A finger or a pen: a thick line, in table coordinates. */
struct Stick {
  double x0, y0, x1, y1, radius;
  float r, g, b;
  bool skin = false;
};

struct Shade {
  double x, y, radius, soft;
  float strength;
};

struct Camera {
  /** Point on the table in the middle of the picture. */
  double x = 0, y = 0;
  /** Distance to that point, mm. */
  double distance = 480;
  /** Degrees: lean away from straight down, direction of the lean, turn of the phone. */
  double tilt = 0, lean = 0, turn = 0;
  /** Focal length ÷ longest side. */
  double focal = 0.77;
};

struct Scene {
  Table table = Table::Wood;
  uint32_t seed = 1;
  std::vector<Sheet> sheets;
  std::vector<Stick> sticks;
  std::vector<Shade> shades;
  /** Light: overall level, how much it falls off to one side, colour cast. */
  float light = 1, falloff = 0.15f, warm = 0;
  /** Lens and sensor. */
  float blur = 0.5f, noise = 1.5f;
  /** Movement during the exposure, px. */
  float smearX = 0, smearY = 0;
  /** Which sheet is the page to find; -1 = there is none. */
  int target = 0;
  bool card = false;
};

/** Corners of a sheet in the picture (continuous pixel coordinates), clockwise from its top left. */
fs::Quad cornersOf(const Sheet& s, const Camera& c, int w, int h);

Picture render(const Scene& s, const Camera& c, int w, int h, uint32_t frame = 0);

/** One still of the hard-case set. */
struct Still {
  std::string name;
  Scene scene;
  Camera camera;
};
/** `variants` different pictures of each kind of scene. */
std::vector<Still> stills(int variants);

/** A sequence: what the camera sees at time `t`. */
struct Clip {
  std::string name;
  double seconds = 3;
  std::function<void(double t, Scene& s, Camera& c)> at;
  /** What auto-capture should do: photos expected, or -1 when it does not matter. */
  int shots = -1;
  /** The camera rests here and starts again at once (the user looked at the scan); -1: it never does. */
  double rest = -1;
};
std::vector<Clip> clips();

/** Hand tremor: a few pixels at most, mostly 1–9 Hz. Deterministic. `amount` 1 = a relaxed hand. */
void shake(Camera& c, double t, double amount, uint32_t seed);

}  // namespace world
