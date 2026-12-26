#include "clips.hpp"

#include <atomic>
#include <cstdio>
#include <filesystem>
#include <fstream>
#include <functional>
#include <map>
#include <mutex>
#include <sstream>
#include <thread>

#include "../fs_scan.h"
#include "../geometry.hpp"
#include "check.hpp"
#include "picture.hpp"
#include "world.hpp"

using fs::Pt;
using fs::Quad;

namespace {

constexpr double kDisplay = 60;

struct Shot {
  Picture picture;
  Quad truth{};
  /** Most of the page is in the picture. */
  bool there = false;
};

struct Source {
  std::string name;
  int count = 0;
  double fps = 30;
  int shots = -1;
  double rest = -1;
  bool card = false;
  std::function<Shot(int)> frame;
};

float at(std::vector<float> v, float p) {
  if (v.empty()) return 0;
  std::sort(v.begin(), v.end());
  return v[std::min(v.size() - 1, size_t(p * float(v.size())))];
}

/** Share of the page that is in the picture. */
float visible(const Quad& q, float w, float h) {
  const fs::Homography m = fs::unitSquareTo(q);
  int in = 0;
  for (int i = 0; i < 400; i++) {
    const Pt p = m.map((float(i % 20) + 0.5f) / 20, (float(i / 20) + 0.5f) / 20);
    in += p.x > 0 && p.y > 0 && p.x < w && p.y < h;
  }
  return float(in) / 400;
}

bool whole(const Quad& q, float w, float h) {
  for (const Pt& p : q)
    if (p.x < -0.01f * w || p.y < -0.01f * h || p.x > 1.01f * w || p.y > 1.01f * h) return false;
  return true;
}

struct Score {
  std::string text;
  float seen = 0, off = 0, p50 = 0, p95 = 0, tremble = 0, raw = 0;
  bool shotsRight = true;
};

const char* const kHints[] = {"searching", "too_dark", "move_back", "move_closer", "tilt", "hold_still", "ready"};

Score play(const Source& source, const ClipOptions& options) {
  const double kFps = source.fps;
  std::vector<Shot> shots;
  shots.reserve(size_t(source.count));
  for (int i = 0; i < source.count; i++) shots.push_back(source.frame(i));

  fs_live* live = fs_live_create();
  fs_finder* finder = fs_finder_create();
  fs_live_options opt{};
  opt.find.detect = source.card ? FS_DETECT_CARD : FS_DETECT_PAGE;
  opt.auto_capture = 1;
  fs_live_set_options(live, &opt);

  std::string story;
  std::vector<double> fired;
  int hint = -1;
  std::vector<float> errors, steps, raws, rawSteps;
  int ticks = 0, seen = 0, drawn = 0, off = 0;
  double thereSince = -1, goneSince = 0, appear = -1, drop = -1;
  bool wasThere = false;
  std::vector<double> appears, drops;
  std::array<Pt, 4> last{}, lastRaw{};
  bool haveLast = false, haveRaw = false;
  std::vector<Picture> tiles;

  int analysed = 0;
  bool rested = source.rest < 0;
  const double end = double(source.count) / kFps;
  int shownBefore = -1;
  for (int tick = 0;; tick++) {
    const double now = double(tick) / kDisplay;
    if (now >= end) break;
    while (analysed < source.count && double(analysed) / kFps + options.analysedAfter * options.skip <= now) {
      const Shot& s = shots[size_t(analysed)];
      const Frame f = toFrame(s.picture);
      const fs_image im = f.view();
      const fs_camera_state camera{1, 0, 0};
      fs_live_result r{};
      const double time = double(analysed) / kFps;
      if (!rested && time >= source.rest) {
        fs_live_reset(live);
        rested = true;
      }
      fs_live_process(live, &im, 0, time, &camera, &r);
      char line[160];
      if (r.hint != hint) {
        hint = r.hint;
        std::snprintf(line, sizeof line, " %.2f:%s", time, kHints[hint]);
        story += line;
      }
      if (r.fire) {
        fired.push_back(time);
        story += " [SHOT]";
      }
      if (options.verbose)
        std::printf("%-14s %.3f %-11s visible %d conf %.2f stable %.2f progress %.2f luma %.0f sharp %.1f tilt %.0f wait %d\n", source.name.c_str(), time, kHints[r.hint], r.visible, double(r.quad.confidence), double(r.stability), double(r.progress), double(r.luma), double(r.sharpness),
                    double(r.quad.tilt), r.waiting_for_change);
      // the finder alone, for comparison
      fs_quad q{};
      const bool found = fs_finder_find(finder, &im, &opt.find, nullptr, &q) && q.confidence >= 0.35f;
      if (s.there && found && whole(s.truth, float(im.width), float(im.height))) {
        Quad a;
        for (size_t i = 0; i < 4; i++) a[i] = {q.x[i], q.y[i]};
        a = fs::orderQuad(a);
        const Quad b = fs::orderQuad(s.truth);
        const float e = fs::cornerDistance(a, b);
        if (e < 0.04f * float(options.side)) {
          raws.push_back(e);
          if (haveRaw)
            for (size_t i = 0; i < 4; i++) rawSteps.push_back(fs::dist(a[i] - b[i], lastRaw[i]));
          for (size_t i = 0; i < 4; i++) lastRaw[i] = a[i] - b[i];
          haveRaw = true;
        } else {
          haveRaw = false;
        }
      } else {
        haveRaw = false;
      }
      analysed += options.skip;
    }
    const int shown = int(std::floor((now - options.shownAfter) * kFps + 1e-6));
    if (shown < 0) continue;
    const Shot& s = shots[size_t(shown)];
    const double time = double(shown) / kFps;
    if (s.there != wasThere || tick == 0) {
      wasThere = s.there;
      if (s.there) thereSince = now, appear = -1;
      else goneSince = now, drop = -1;
      if (!s.there && thereSince >= 0) drop = 0;
    }
    float c[8];
    const float opacity = fs_live_outline(live, time, c);
    const float w = float(s.picture.w), h = float(s.picture.h);
    Quad q;
    for (size_t i = 0; i < 4; i++) q[i] = {c[2 * i] * w, c[2 * i + 1] * h};
    if (s.there) {
      if (appear < 0 && opacity > 0.5f) {
        appear = now - thereSince;
        appears.push_back(appear);
      }
      if (now - thereSince > 0.35) {
        ticks++;
        if (opacity > 0.5f) seen++;
      }
    } else if (drop == 0 && opacity < 0.1f) {
      drop = now - goneSince;
      drops.push_back(drop);
      drop = -1;
    }
    if (opacity > 0.3f) {
      drawn++;
      // A page that runs out of the frame has no corner to measure there, so overlap must do.
      const bool all = whole(s.truth, w, h);
      const float e = !s.there ? 1e9f : all ? fs::cornerDistance(q, s.truth) : iou(q, s.truth, w, h) > 0.88f ? 0.f : 1e9f;
      if (options.verbose) std::printf("   tick %.3f shown %d last analysed %d error %.2f  dx %.2f dy %.2f\n", now, shown, analysed - options.skip, double(e), double(fs::orderQuad(q)[0].x - fs::orderQuad(s.truth)[0].x), double(fs::orderQuad(q)[0].y - fs::orderQuad(s.truth)[0].y));
      if (e > 0.03f * float(options.side)) {
        off++;
        haveLast = false;
      } else if (!all) {
        haveLast = false;
      } else {
        errors.push_back(e);
        const Quad a = fs::orderQuad(q), b = fs::orderQuad(s.truth);
        // Tremble is only what the outline does relative to the page, from one new picture to the next.
        if (shown != shownBefore) {
          if (haveLast)
            for (size_t i = 0; i < 4; i++) steps.push_back(fs::dist(a[i] - b[i], last[i]));
          for (size_t i = 0; i < 4; i++) last[i] = a[i] - b[i];
          haveLast = true;
        }
      }
    } else {
      haveLast = false;
    }
    if (!options.sheets.empty() && tick % 8 == 0) {
      Picture p = s.picture;
      const uint8_t red[3] = {255, 40, 40}, amber[3] = {255, 170, 0}, black[3] = {0, 0, 0}, green[3] = {0, 230, 60};
      if (s.there) drawQuad(p, s.truth, green, 1);
      if (opacity > 0.05f) drawQuad(p, q, opacity > 0.5f ? red : amber, 3);
      Picture t = resizeTo(p, 256, int(256.f * h / w));
      char label[64];
      std::snprintf(label, sizeof label, "%.2f %.1f", now, double(opacity));
      drawText(t, 2, 2, label, black);
      tiles.push_back(t);
    }
    shownBefore = shown;
  }
  fs_live_destroy(live);
  fs_finder_destroy(finder);

  if (!tiles.empty()) {
    const int cols = 8, cw = tiles[0].w + 2, ch = tiles[0].h + 2;
    Picture all;
    all.w = cols * cw;
    all.h = int((tiles.size() + cols - 1) / cols) * ch;
    all.rgb.assign(size_t(all.w) * size_t(all.h) * 3, 255);
    for (size_t i = 0; i < tiles.size(); i++) paste(all, tiles[i], int(i % cols) * cw, int(i / cols) * ch);
    std::filesystem::create_directories(options.sheets);
    savePicture(options.sheets + "/" + source.name + ".jpg", all, 0.85f);
  }

  const auto rms = [](const std::vector<float>& v) {
    double s = 0;
    for (float x : v) s += double(x) * x;
    return v.empty() ? 0.f : float(std::sqrt(s / double(v.size())));
  };
  Score r;
  r.seen = ticks ? float(seen) / float(ticks) : 1;
  r.off = drawn ? float(off) / float(drawn) : 0;
  r.p50 = at(errors, 0.5f);
  r.p95 = at(errors, 0.95f);
  r.tremble = rms(steps);
  r.raw = rms(rawSteps);
  r.shotsRight = source.shots < 0 || int(fired.size()) == source.shots;
  std::string times;
  for (const double t : fired) {
    char b[16];
    std::snprintf(b, sizeof b, " %.2f", t);
    times += b;
  }
  char expect[16];
  std::snprintf(expect, sizeof expect, source.shots < 0 ? "any" : "%d", source.shots);
  char line[512];
  std::snprintf(line, sizeof line, "%-26s seen %5.1f%% off %4.1f%% | error px p50 %.1f p95 %.1f (finder alone %.1f %.1f) | tremble %.2f (alone %.2f) | appear %3.0f ms drop %3.0f ms | shots %zu/%s%s%s\n   ", source.name.c_str(), double(100 * r.seen), double(100 * r.off), double(r.p50), double(r.p95),
                double(at(raws, 0.5f)), double(at(raws, 0.95f)), double(r.tremble), double(r.raw), appears.empty() ? -1.0 : 1000 * *std::max_element(appears.begin(), appears.end()), drops.empty() ? -1.0 : 1000 * *std::max_element(drops.begin(), drops.end()), fired.size(), expect,
                r.shotsRight ? "" : "  <<<", times.c_str());
  r.text = line + story + "\n";
  return r;
}

int playAll(const std::vector<Source>& sources, const ClipOptions& options) {
  if (!options.save.empty()) {
    std::filesystem::create_directories(options.save);
    std::ofstream csv(options.save + "/truth.csv");
    for (const Source& source : sources) {
      for (int i = 0; i < source.count; i += 15) {
        const Shot s = source.frame(i);
        const float w = float(s.picture.w), h = float(s.picture.h);
        const Quad frame{Pt{0, 0}, Pt{w, 0}, Pt{w, h}, Pt{0, h}};
        // (overlap with the frame: the part that can be seen)
        if (s.truth[2].x != 0 && iou(s.truth, frame, w, h) < 0.05f && !s.there) continue;
        char name[64];
        std::snprintf(name, sizeof name, "%s_%03d.jpg", source.name.c_str(), i);
        savePicture(options.save + "/" + name, s.picture, 0.95f);
        csv << name;
        for (const Pt& p : s.truth) csv << ',' << p.x << ',' << p.y;
        csv << '\n';
      }
    }
    return 0;
  }
  std::vector<Score> scores(sources.size());
  std::atomic<size_t> next{0};
  std::vector<std::thread> workers;
  for (int k = 0; k < (options.verbose ? 1 : 4); k++)
    workers.emplace_back([&] {
      for (size_t i; (i = next++) < sources.size();) scores[i] = play(sources[i], options);
    });
  for (std::thread& t : workers) t.join();
  float seen = 0, off = 0, p95 = 0, tremble = 0, raw = 0;
  int wrong = 0, judged = 0;
  for (size_t i = 0; i < sources.size(); i++) {
    std::fputs(scores[i].text.c_str(), stdout);
    seen += scores[i].seen;
    off += scores[i].off;
    p95 += scores[i].p95;
    tremble += scores[i].tremble;
    raw += scores[i].raw;
    judged += sources[i].shots >= 0;
    wrong += !scores[i].shotsRight;
  }
  const double n = double(std::max<size_t>(1, sources.size()));
  std::printf("mean of %zu clips: seen %.1f%% off %.1f%% error p95 %.2f px tremble %.2f px (alone %.2f)", sources.size(), 100 * double(seen) / n, 100 * double(off) / n, double(p95) / n, double(tremble) / n, double(raw) / n);
  if (judged) std::printf(" | shots wrong in %d of %d", wrong, judged);
  std::printf("\n");
  if (!options.check) return wrong;
  bool ok = within("clips: page outlined while in view", double(seen) / n, true, 0.985);
  ok &= within("clips: outline off the page", double(off) / n, false, 0.03);
  ok &= within("clips: tremble, pixels of 640", double(tremble) / n, false, 0.65);
  ok &= within("clips: shot too often or not at all", wrong, false, 0);
  return !ok;
}

}  // namespace

int runClips(const ClipOptions& options) {
  std::vector<Source> sources;
  const int w = options.side, h = options.side * 3 / 4;
  for (const world::Clip& clip : world::clips()) {
    if (!options.only.empty() && clip.name.find(options.only) == std::string::npos) continue;
    Source s;
    s.name = clip.name;
    s.count = int(clip.seconds * s.fps);
    s.shots = clip.shots;
    s.rest = clip.rest;
    world::Scene probe;
    world::Camera camera;
    clip.at(0, probe, camera);
    s.card = probe.card;
    s.frame = [clip, w, h, fps = s.fps](int i) {
      world::Scene scene;
      world::Camera c;
      clip.at(double(i) / fps, scene, c);
      Shot shot;
      shot.picture = world::render(scene, c, w, h, uint32_t(i));
      if (scene.target >= 0) {
        shot.truth = world::cornersOf(scene.sheets[size_t(scene.target)], c, w, h);
        shot.there = visible(shot.truth, float(w), float(h)) > 0.6f;
      }
      return shot;
    };
    sources.push_back(s);
  }
  return playAll(sources, options);
}

int runRecorded(const std::string& dir, const ClipOptions& options) {
  struct Entry {
    std::string file;
    Quad truth;
  };
  std::map<std::string, std::vector<Entry>> clips;
  std::ifstream in(dir + "/truth.csv");
  std::string line;
  while (std::getline(in, line)) {
    std::stringstream s(line);
    std::string v;
    Entry e;
    std::getline(s, e.file, ',');
    for (Pt& p : e.truth) {
      std::getline(s, v, ',');
      p.x = std::strtof(v.c_str(), nullptr);
      std::getline(s, v, ',');
      p.y = std::strtof(v.c_str(), nullptr);
    }
    const std::string name = e.file.substr(0, e.file.find_last_of('_'));
    if (!options.only.empty() && name.find(options.only) == std::string::npos) continue;
    clips[name].push_back(e);
  }
  std::vector<Source> sources;
  for (auto& [name, entries] : clips) {
    std::sort(entries.begin(), entries.end(), [](const Entry& a, const Entry& b) { return a.file < b.file; });
    Source s;
    s.name = name;
    s.count = int(entries.size());
    s.fps = options.fps;
    const std::vector<Entry> list = entries;
    s.frame = [dir, list](int i) {
      Shot shot;
      loadPicture(dir + "/" + list[size_t(i)].file, shot.picture);
      shot.truth = list[size_t(i)].truth;
      shot.there = shot.truth[2].x > 0 && visible(shot.truth, float(shot.picture.w), float(shot.picture.h)) > 0.6f;
      return shot;
    };
    sources.push_back(s);
  }
  return playAll(sources, options);
}
