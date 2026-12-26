// Test runner for the live finder on macOS. README.md in this folder says how to build and use it.
//
//   fs_test check                     drawn pictures and clips against limits; exit code 1 when one is broken
//   fs_test stills [variants] [dir]   the drawn pictures alone; `dir` gets them as files
//   fs_test clips [dir]               the drawn clips alone, or recorded ones (<clip>_<number>.jpg + truth.csv)
//   fs_test scenes <dir>              scenes of packages/imaging/bench (scene.jpg + truth.json)
//   fs_test list <dir>                any pictures with a truth.csv: name,x0,y0 .. x3,y3
//   fs_test show <picture> <out.jpg>  one picture, with the lines the finder saw
//   fs_test why <dir>                 what beat the true outline in wrong pictures of a list
//   fs_test calm | prints <dir>       the measurements behind two limits (calm paper, same page again)
//   fs_test dump <dir> <out.rgb>      pictures for other detectors, see compare.mjs
//
//   --side n     longest side of the simulated camera frame (640)     --only text   names with this text
//   --every n    only every n-th picture                              --repeat n    for timing
//   --sheet out  contact sheet, worst first (clips: a folder)         --luma        no colour
//   --card       look for a card    --focal f, --aspect a  see fs_options    --verbose  clips: every frame
#include <chrono>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <map>
#include <sstream>

#include "../finder.hpp"
#include "../imprint.hpp"
#include "check.hpp"
#include "clips.hpp"
#include "picture.hpp"
#include "world.hpp"

using fs::Pt;
using fs::Quad;

namespace {

struct Args {
  int side = 640;
  bool luma = false, card = false;
  float focal = 0, aspect = 0;
  int every = 1, repeat = 1;
  std::string sheet, only, results, save;
  float shown = 0.35f;
  int skip = 1;
  double fps = 10;
  bool verbose = false;
  bool check = false;
};

/** Shares 0..1 over a set of pictures. */
struct Totals {
  double missed = 0, wrong = 0, overlap = 0;
};

struct Row {
  std::string id;
  bool found = false;
  float confidence = 0, error = 0, overlap = 0, ms = 0;
  fs_quad quad{};
  Quad truth;
  Picture picture;
};

float diagonal(const Quad& q) { return (fs::dist(q[0], q[2]) + fs::dist(q[1], q[3])) / 2; }

Quad cornersOf(const fs_quad& q) {
  Quad o;
  for (size_t i = 0; i < 4; i++) o[i] = {q.x[i], q.y[i]};
  return o;
}

/** Worst corner as a share of the page's diagonal, with both quads clipped into the frame first. */
float cornerError(const Quad& found, const Quad& truth, float w, float h) {
  Quad a = found, b = truth;
  for (Quad* q : {&a, &b})
    for (Pt& p : *q) p = {fs::clamp(p.x, 0.f, w), fs::clamp(p.y, 0.f, h)};
  return fs::cornerDistance(a, b) / std::max(1.f, diagonal(b));
}

Row evaluate(fs::Finder& finder, const std::string& id, const Picture& pic, const Quad& truth, const Args& args) {
  Row r;
  r.id = id;
  r.truth = truth;
  r.picture = pic;
  const Frame f = toFrame(pic);
  fs_image im = f.view();
  if (args.luma) im.u = im.v = nullptr;
  fs_options opt{};
  opt.detect = args.card || id.rfind("idcard", 0) == 0 || id.rfind("card_", 0) == 0 ? FS_DETECT_CARD : FS_DETECT_PAGE;
  opt.focal = args.focal;
  opt.aspect = args.aspect;
  const auto t0 = std::chrono::steady_clock::now();
  for (int i = 0; i < args.repeat; i++) r.found = finder.find(im, opt, nullptr, r.quad);
  r.ms = std::chrono::duration<float, std::milli>(std::chrono::steady_clock::now() - t0).count() / float(args.repeat);
  if (r.found) {
    r.confidence = r.quad.confidence;
    r.error = cornerError(cornersOf(r.quad), truth, float(pic.w), float(pic.h));
    r.overlap = iou(cornersOf(r.quad), truth, float(pic.w), float(pic.h));
  }
  return r;
}

void sheet(const std::string& path, const std::vector<Row>& rows, size_t limit = 80) {
  const int cw = 240, ch = 254, cols = 8;
  const size_t n = std::min(limit, rows.size());
  Picture s;
  s.w = cols * cw;
  s.h = int((n + cols - 1) / cols) * ch;
  s.rgb.assign(size_t(s.w) * size_t(s.h) * 3, 255);
  const uint8_t green[3] = {0, 230, 60}, red[3] = {255, 30, 30}, amber[3] = {255, 170, 0}, black[3] = {0, 0, 0};
  for (size_t i = 0; i < n; i++) {
    const Row& r = rows[i];
    const float k = std::min(float(cw - 4) / float(r.picture.w), float(ch - 18) / float(r.picture.h));
    Picture t = resizeTo(r.picture, int(float(r.picture.w) * k), int(float(r.picture.h) * k));
    const auto scaled = [&](Quad q) {
      for (Pt& p : q) p = p * k;
      return q;
    };
    drawQuad(t, scaled(r.truth), green);
    if (r.found) drawQuad(t, scaled(cornersOf(r.quad)), r.confidence >= 0.35f ? red : amber);
    const int x = int(i % cols) * cw, y = int(i / cols) * ch;
    paste(s, t, x, y + 10);
    char label[96];
    std::snprintf(label, sizeof label, "%s %.2f %.1f%%", r.id.size() > 24 ? r.id.substr(r.id.size() - 24).c_str() : r.id.c_str(), double(r.confidence), double(r.error * 100));
    drawText(s, x, y + 1, label, black);
  }
  savePicture(path, s, 0.86f);
}

Totals summary(const char* name, std::vector<Row>& rows, const Args& args) {
  std::vector<float> errors, overlaps, times;
  int missed = 0, wrong = 0, good = 0;
  for (const Row& r : rows) {
    times.push_back(r.ms);
    overlaps.push_back(r.found && r.confidence >= args.shown ? r.overlap : 0);
    if (!r.found || r.confidence < args.shown) {
      missed++;
      continue;
    }
    if (r.overlap < 0.85f) wrong++;
    else errors.push_back(r.error);
    if (r.error <= 0.02f) good++;
  }
  const auto at = [](std::vector<float> v, float p) {
    if (v.empty()) return 0.f;
    std::sort(v.begin(), v.end());
    return v[std::min(v.size() - 1, size_t(p * float(v.size())))];
  };
  float mean = 0;
  for (float v : overlaps) mean += v;
  std::printf("%-22s n %5zu | missed %4d (%4.1f%%) wrong %4d (%4.1f%%) | mean IoU %.4f | corner error p50 %.2f%% p90 %.2f%% p99 %.2f%% | within 2%%: %5.1f%% | ms p50 %.2f p95 %.2f\n", name, rows.size(), missed,
              100.0 * missed / double(rows.size()), wrong, 100.0 * wrong / double(rows.size()), double(mean) / double(rows.size()), double(at(errors, 0.5f) * 100), double(at(errors, 0.9f) * 100),
              double(at(errors, 0.99f) * 100), 100.0 * good / double(rows.size()), double(at(times, 0.5f)), double(at(times, 0.95f)));
  const double n = double(std::max<size_t>(1, rows.size()));
  return {missed / n, wrong / n, double(mean) / n};
}

/** What a stricter or laxer limit for showing the outline would do. */
void limits(const std::vector<Row>& rows) {
  std::printf("%-22s", "shown from confidence");
  for (float t = 0.25f; t < 0.75f; t += 0.05f) {
    int wrong = 0, missed = 0;
    for (const Row& r : rows) {
      if (!r.found || r.confidence < t) missed++;
      else if (r.overlap < 0.85f) wrong++;
    }
    std::printf(" | %.2f: %.1f%% wrong %.1f%% missed", double(t), 100.0 * wrong / double(rows.size()), 100.0 * missed / double(rows.size()));
  }
  std::printf("\n");
}

/** Numbers after `"key":` in a JSON text (truth.json is flat enough for this). */
std::vector<double> numbers(const std::string& s, const std::string& key, size_t count) {
  std::vector<double> out;
  size_t p = s.find("\"" + key + "\":");
  if (p == std::string::npos) return out;
  p += key.size() + 3;
  while (out.size() < count && p < s.size()) {
    while (p < s.size() && !std::isdigit(static_cast<unsigned char>(s[p])) && s[p] != '-') p++;
    char* end = nullptr;
    out.push_back(std::strtod(s.c_str() + p, &end));
    p = size_t(end - s.c_str());
  }
  return out;
}

int scenes(const std::string& dir, const Args& args) {
  std::vector<std::string> ids;
  for (const auto& e : std::filesystem::directory_iterator(dir))
    if (e.is_directory()) ids.push_back(e.path().filename().string());
  std::sort(ids.begin(), ids.end());
  fs::Finder finder;
  std::vector<Row> rows;
  for (const std::string& id : ids) {
    if (!args.only.empty() && id.find(args.only) == std::string::npos) continue;
    std::ifstream in(dir + "/" + id + "/truth.json");
    std::stringstream text;
    text << in.rdbuf();
    const std::string json = text.str();
    Picture full;
    if (!loadPicture(dir + "/" + id + "/scene.jpg", full)) continue;
    std::vector<double> q = numbers(json, "quad", 8);
    Quad truth;
    for (size_t i = 0; i < 4; i++) truth[i] = {float(q[2 * i]), float(q[2 * i + 1])};
    if (id.rfind("passport", 0) == 0) {
      // The scene holds an open booklet; its outline is what a live view should show. The truth has
      // the data page (the lower half) and its map from print pixels to the picture.
      const std::vector<double> m = numbers(json, "H", 9), px = numbers(json, "docPx", 2);
      const auto map = [&](double x, double y) {
        const double z = m[6] * x + m[7] * y + m[8];
        return Pt{float((m[0] * x + m[1] * y + m[2]) / z), float((m[3] * x + m[4] * y + m[5]) / z)};
      };
      const double mm = px[0] / 125, rim = 1.5 * mm;
      truth = {map(-rim, -px[1] - 2 * rim), map(px[0] + rim, -px[1] - 2 * rim), map(px[0] + rim, px[1] + rim), map(-rim, px[1] + rim)};
    }
    const float k = float(args.side) / float(std::max(full.w, full.h));
    const Picture pic = resizeTo(full, int(float(full.w) * k + 0.5f), int(float(full.h) * k + 0.5f));
    for (Pt& p : truth) p = p * k;
    if (!args.save.empty()) {
      std::filesystem::create_directories(args.save);
      savePicture(args.save + "/" + id + ".jpg", pic, 0.92f);
      std::ofstream csv(args.save + "/truth.csv", rows.empty() ? std::ios::trunc : std::ios::app);
      csv << id << ".jpg";
      for (const Pt& p : truth) csv << ',' << p.x << ',' << p.y;
      csv << '\n';
    }
    rows.push_back(evaluate(finder, id, pic, truth, args));
    const Row& r = rows.back();
    std::printf("%-24s conf %.2f  error %6.2f%%  IoU %.3f  support %.2f %.2f %.2f %.2f  tilt %2.0f aspect %.2f %s %.2f ms\n", id.c_str(), double(r.confidence), double(r.error * 100), double(r.overlap), double(r.quad.support[0]),
                double(r.quad.support[1]), double(r.quad.support[2]), double(r.quad.support[3]), double(r.quad.tilt), double(r.quad.aspect), r.quad.cut_off ? "cut" : "   ", double(r.ms));
  }
  summary("scenes", rows, args);
  if (!args.sheet.empty()) sheet(args.sheet, rows);
  return 0;
}

/** Outlines another detector found, by picture name (compare.mjs writes them). */
std::map<std::string, Row> resultsOf(const std::string& path) {
  std::map<std::string, Row> out;
  std::ifstream in(path);
  std::string line;
  while (std::getline(in, line)) {
    std::stringstream s(line);
    std::string name, v;
    std::getline(s, name, ',');
    float n[10] = {0};
    for (float& x : n) {
      std::getline(s, v, ',');
      x = std::strtof(v.c_str(), nullptr);
    }
    Row r;
    r.confidence = n[0];
    r.found = n[0] > 0;
    r.ms = n[1];
    for (size_t i = 0; i < 4; i++) r.quad.x[i] = n[2 + 2 * i], r.quad.y[i] = n[3 + 2 * i];
    out[name] = r;
  }
  return out;
}

/** The pictures of a list as raw RGB, with an index of names and sizes, for detectors in other languages. */
int dump(const std::string& dir, const std::string& out, const Args& args) {
  std::ifstream in(dir + "/truth.csv");
  std::ofstream raw(out, std::ios::binary), index(out + ".csv");
  std::string line;
  for (int i = 0; std::getline(in, line); i++) {
    const std::string name = line.substr(0, line.find(','));
    if (i % args.every || (!args.only.empty() && name.find(args.only) == std::string::npos)) continue;
    Picture pic;
    if (!loadPicture(dir + "/" + name, pic)) continue;
    raw.write(reinterpret_cast<const char*>(pic.rgb.data()), std::streamsize(pic.rgb.size()));
    index << name << ',' << pic.w << ',' << pic.h << '\n';
  }
  return 0;
}

int list(const std::string& dir, const Args& args) {
  std::ifstream in(dir + "/truth.csv");
  std::string line;
  fs::Finder finder;
  const std::map<std::string, Row> others = resultsOf(args.results);
  std::map<std::string, std::vector<Row>> groups;
  std::vector<Row> all;
  for (int i = 0; std::getline(in, line); i++) {
    if (i % args.every) continue;
    std::stringstream s(line);
    std::string name, v;
    std::getline(s, name, ',');
    if (!args.only.empty() && name.find(args.only) == std::string::npos) continue;
    Quad truth;
    for (size_t c = 0; c < 4; c++) {
      std::getline(s, v, ',');
      truth[c].x = std::strtof(v.c_str(), nullptr);
      std::getline(s, v, ',');
      truth[c].y = std::strtof(v.c_str(), nullptr);
    }
    Picture pic;
    if (!loadPicture(dir + "/" + name, pic)) continue;
    Row r;
    if (args.results.empty()) {
      r = evaluate(finder, name, pic, truth, args);
    } else {
      const auto other = others.find(name);
      if (other == others.end()) continue;
      r = other->second;
      r.id = name;
      r.truth = truth;
      r.picture = pic;
      r.error = r.found ? cornerError(cornersOf(r.quad), truth, float(pic.w), float(pic.h)) : 0;
      r.overlap = r.found ? iou(cornersOf(r.quad), truth, float(pic.w), float(pic.h)) : 0;
    }
    if (truth[0].x == 0 && truth[2].x == 0) {
      // nothing to find: right when nothing is shown
      const bool shown = r.found && r.confidence >= args.shown;
      r.overlap = shown ? 0.f : 1.f;
      r.error = 0;
      if (!shown) r.confidence = 1, r.found = true;
    }
    if (args.sheet.empty()) r.picture = {};
    groups[name.substr(0, name.find('_'))].push_back(r);
    all.push_back(std::move(r));
  }
  for (auto& [name, rows] : groups) summary(name.c_str(), rows, args);
  summary("all", all, args);
  limits(all);
  if (!args.sheet.empty()) {
    // worst first
    std::sort(all.begin(), all.end(), [](const Row& a, const Row& b) { return a.overlap < b.overlap; });
    sheet(args.sheet, all);
  }
  return 0;
}

/** The hard-case set, drawn on the spot. With `dir` the pictures and a truth.csv are written as well. */
int stills(int variants, const std::string& dir, const Args& args) {
  fs::Finder finder;
  std::vector<std::string> order;
  std::map<std::string, std::vector<Row>> groups;
  std::vector<Row> all;
  std::ofstream csv;
  if (!dir.empty()) {
    std::filesystem::create_directories(dir);
    csv.open(dir + "/truth.csv");
  }
  const int w = args.side, h = args.side * 3 / 4;
  for (world::Still& s : world::stills(variants)) {
    if (!args.only.empty() && s.name.find(args.only) == std::string::npos) continue;
    const Picture pic = world::render(s.scene, s.camera, w, h);
    const bool empty = s.scene.target < 0;
    const Quad truth = empty ? Quad{} : world::cornersOf(s.scene.sheets[size_t(s.scene.target)], s.camera, w, h);
    if (csv) {
      savePicture(dir + "/" + s.name + ".jpg", pic, 0.92f);
      csv << s.name << ".jpg";
      for (const Pt& p : truth) csv << ',' << p.x << ',' << p.y;
      csv << '\n';
    }
    Args one = args;
    one.card = s.scene.card;
    Row r = evaluate(finder, s.name, pic, truth, one);
    const std::string kind = s.name.substr(0, s.name.find('_'));
    if (empty) {
      // right when nothing is shown
      r.overlap = r.found && r.confidence >= args.shown ? 0.f : 1.f;
      r.error = 0;
      if (r.overlap > 0) r.confidence = 1, r.found = true;
    }
    if (!groups.count(kind)) order.push_back(kind);
    groups[kind].push_back(r);
    all.push_back(std::move(r));
  }
  for (const std::string& k : order) summary(k.c_str(), groups[k], args);
  const Totals t = summary("all", all, args);
  if (args.check) {
    // A little worse than what the finder reaches: noise passes, a real step back does not.
    bool ok = within("pictures: page missed", t.missed, false, 0.045);
    ok &= within("pictures: another outline shown", t.wrong, false, 0.095);
    ok &= within("pictures: mean overlap with the page", t.overlap, true, 0.92);
    return !ok;
  }
  limits(all);
  if (!args.sheet.empty()) {
    std::stable_sort(all.begin(), all.end(), [](const Row& a, const Row& b) { return a.overlap < b.overlap; });
    sheet(args.sheet, all);
  }
  return 0;
}

/** How calm the paper's side of true page sides is, against all other edges (to set the limits). */
int calm(const std::string& dir, const Args& args) {
  std::ifstream in(dir + "/truth.csv");
  std::string line;
  fs::Finder finder;
  std::map<std::string, std::array<std::vector<std::pair<float, float>>, 2>> groups;
  for (int i = 0; std::getline(in, line); i++) {
    if (i % args.every) continue;
    std::stringstream s(line);
    std::string name, v;
    std::getline(s, name, ',');
    Quad truth;
    for (size_t c = 0; c < 4; c++) {
      std::getline(s, v, ',');
      truth[c].x = std::strtof(v.c_str(), nullptr);
      std::getline(s, v, ',');
      truth[c].y = std::strtof(v.c_str(), nullptr);
    }
    Picture pic;
    if (!loadPicture(dir + "/" + name, pic)) continue;
    evaluate(finder, name, pic, truth, args);
    const float k = float(finder.frame().factor);
    for (Pt& p : truth) p = p * (1.f / k) - Pt{0.5f, 0.5f};
    for (const fs::Segment& g : finder.lines().segments()) {
      bool page = false;
      for (size_t j = 0; j < 4; j++) {
        const fs::Line l = fs::lineThrough(truth[j], truth[(j + 1) & 3]);
        const float t0 = l.along(truth[j]), t1 = l.along(truth[(j + 1) & 3]), t = l.along((g.a + g.b) * 0.5f);
        page = page || (std::fabs(l.at(g.a)) < 2.5f && std::fabs(l.at(g.b)) < 2.5f && t > std::min(t0, t1) && t < std::max(t0, t1));
      }
      auto& all = groups["all"][page];
      auto& own = groups[name.substr(0, name.find('_'))][page];
      all.push_back({g.unrest, g.len});
      own.push_back({g.unrest, g.len});
    }
  }
  for (auto& [name, g] : groups) {
    std::printf("%-14s", name.c_str());
    for (int page = 1; page >= 0; page--) {
      auto& v = g[size_t(page)];
      std::sort(v.begin(), v.end());
      float total = 0;
      for (const auto& e : v) total += e.second;
      std::printf(" %s", page ? "page sides" : "| others");
      float acc = 0;
      size_t i = 0;
      for (float q : {0.1f, 0.25f, 0.5f, 0.75f, 0.9f}) {
        while (i + 1 < v.size() && acc + v[i].second < q * total) acc += v[i++].second;
        std::printf(" %5.2f", v.empty() ? 0.0 : double(v[i].first));
      }
    }
    std::printf("\n");
  }
  return 0;
}

/** For every wrong or missed picture of a list: what the true outline scored against the winner. */
int why(const std::string& dir, const Args& args) {
  std::ifstream in(dir + "/truth.csv");
  std::string line;
  fs::Finder finder;
  int noLine = 0, limit = 0, outscored = 0, notTried = 0, bad = 0, n = 0;
  for (int i = 0; std::getline(in, line); i++) {
    if (i % args.every) continue;
    std::stringstream s(line);
    std::string name, v;
    std::getline(s, name, ',');
    if (!args.only.empty() && name.find(args.only) == std::string::npos) continue;
    Quad truth;
    for (size_t c = 0; c < 4; c++) {
      std::getline(s, v, ',');
      truth[c].x = std::strtof(v.c_str(), nullptr);
      std::getline(s, v, ',');
      truth[c].y = std::strtof(v.c_str(), nullptr);
    }
    Picture pic;
    if (!loadPicture(dir + "/" + name, pic)) continue;
    n++;
    const Row r = evaluate(finder, name, pic, truth, args);
    if (r.found && r.confidence >= args.shown && r.overlap >= 0.85f) continue;
    bad++;
    const float k = float(finder.frame().factor);
    for (Pt& p : truth) p = p * (1.f / k) - Pt{0.5f, 0.5f};
    fs::Candidate c;
    fs::QuadFinder judge = finder.quads();
    const bool ok = judge.judge(finder.lines(), finder.frame(), truth, c);
    const auto& top = finder.quads().candidates();
    const char* reason;
    if (ok && !top.empty() && c.score >= top[0].score) {
      reason = "not tried";
      notTried++;
    } else if (ok) {
      reason = "outscored";
      outscored++;
    } else if (*std::min_element(c.line, c.line + 4) < 0) {
      reason = "no line";
      noLine++;
    } else {
      reason = "limit";
      limit++;
    }
    const auto print = [](const char* label, const fs::Candidate& q) {
      std::printf("    %s %.3f cover %.2f %.2f %.2f %.2f over %.2f bright %.2f shape %.2f skew %.1f tilt %.0f aspect %.2f area %.2f borders %d even %.2f beyond %.2f %.2f %.2f %.2f\n", label, double(q.score), double(q.cover[0]), double(q.cover[1]), double(q.cover[2]), double(q.cover[3]),
                  double(q.overrun), double(q.bright), double(q.shape), double(q.pose.skew), double(q.pose.tilt), double(q.pose.aspect), double(q.area), q.borders, double(q.even), double(q.beyond[0]), double(q.beyond[1]), double(q.beyond[2]), double(q.beyond[3]));
    };
    std::printf("%-44s IoU %.2f conf %.2f  %s [%d %d %d %d]\n", name.c_str(), double(r.overlap), double(r.confidence), reason, c.line[0], c.line[1], c.line[2], c.line[3]);
    if (ok) print("true ", c);
    if (!top.empty()) print("found", top[0]);
  }
  std::printf("%d of %d bad: no line %d, below a limit %d, outscored %d, not tried %d\n", bad, n, noLine, limit, outscored, notTried);
  return 0;
}

/**
 * How well the print tells pages apart: the same document seen in different clips against other
 * documents. Names are `<background>_<document>_…` as in the SmartDoc set.
 */
int prints(const std::string& dir, const Args& args) {
  struct Page {
    std::string clip, document, kind;
    fs::Imprint print;
  };
  std::vector<Page> pages;
  std::map<std::string, int> taken;
  std::ifstream in(dir + "/truth.csv");
  std::string line;
  fs::Finder finder;
  for (int i = 0; std::getline(in, line); i++) {
    if (i % args.every) continue;
    std::stringstream s(line);
    std::string name, v, background, document;
    std::getline(s, name, ',');
    if (!args.only.empty() && name.find(args.only) == std::string::npos) continue;
    std::stringstream parts(name);
    std::getline(parts, background, '_');
    std::getline(parts, document, '_');
    if (taken[background + document]++ >= 2) continue;
    Quad truth;
    for (Pt& p : truth) {
      std::getline(s, v, ',');
      p.x = std::strtof(v.c_str(), nullptr);
      std::getline(s, v, ',');
      p.y = std::strtof(v.c_str(), nullptr);
    }
    Picture pic;
    if (!loadPicture(dir + "/" + name, pic)) continue;
    const Row r = evaluate(finder, name, pic, truth, args);
    if (!r.found || r.overlap < 0.93f) continue;
    Quad q = cornersOf(r.quad);
    for (Pt& p : q) p = p * (1.f / float(finder.frame().factor)) - Pt{0.5f, 0.5f};
    Page page{background + document, document, document.substr(0, document.find_first_of("0123456789")), {}};
    fs::takeImprint(finder.frame(), q, page.print);
    pages.push_back(page);
  }
  std::vector<float> clip, same, kin, other;
  const auto t0 = std::chrono::steady_clock::now();
  size_t n = 0;
  for (size_t i = 0; i < pages.size(); i++) {
    for (size_t j = i + 1; j < pages.size(); j++) {
      if ((i * 7 + j) % 5 && pages[i].document != pages[j].document) continue;
      const float l = fs::likeness(pages[i].print, pages[j].print, true);
      n++;
      (pages[i].clip == pages[j].clip ? clip : pages[i].document == pages[j].document ? same : pages[i].kind == pages[j].kind ? kin : other).push_back(l);
    }
  }
  const double ms = std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - t0).count() / double(std::max<size_t>(1, n));
  for (auto& [label, v] : {std::pair<const char*, std::vector<float>&>{"same clip", clip}, {"same page, other table", same}, {"other page, same form", kin}, {"other page", other}}) {
    std::sort(v.begin(), v.end());
    std::printf("%-24s n %6zu ", label, v.size());
    for (float q : {0.f, 0.01f, 0.05f, 0.25f, 0.5f, 0.75f, 0.95f, 0.99f, 1.f}) std::printf(" %5.2f", v.empty() ? 0.0 : double(v[std::min(v.size() - 1, size_t(q * float(v.size())))]));
    std::printf("\n");
  }
  std::printf("(quantiles 0 1 5 25 50 75 95 99 100 %%), %.3f ms a comparison with turns\n", ms);
  return 0;
}

int show(const std::string& path, const std::string& out, const Args& args) {
  Picture full;
  if (!loadPicture(path, full)) return 1;
  const float k = std::min(1.f, float(args.side) / float(std::max(full.w, full.h)));
  const Picture pic = resizeTo(full, int(float(full.w) * k + 0.5f), int(float(full.h) * k + 0.5f));
  const Frame f = toFrame(pic);
  fs::Finder finder;
  fs_options opt{};
  opt.detect = args.card ? FS_DETECT_CARD : FS_DETECT_PAGE;
  opt.focal = args.focal;
  opt.aspect = args.aspect;
  fs_quad q{};
  const fs_image im = f.view();
  const bool found = finder.find(im, opt, nullptr, q);
  const float up = float(finder.frame().factor);
  const int zoom = 2;
  const auto on = [&](Pt p) { return Pt{(p.x + 0.5f) * up * zoom, (p.y + 0.5f) * up * zoom}; };
  Picture big = resizeTo(pic, pic.w * zoom, pic.h * zoom);
  Picture seg = big, lin = big, paper = big;
  for (int y = 0; y < paper.h; y++)
    for (int x = 0; x < paper.w; x++) {
      const auto& p = finder.lines().paper();
      const uint8_t v = uint8_t(p.at(std::min(p.w - 1, int(float(x) / up / zoom)), std::min(p.h - 1, int(float(y) / up / zoom))) / 16);
      std::memset(paper.at(x, y), v, 3);
    }
  for (const fs::Segment& s : finder.lines().segments()) {
    const float w = s.mass / float(s.last - s.first);
    const uint8_t c[3] = {uint8_t(255 * w), uint8_t(60 + 195 * (1 - w)), 40};
    drawLine(seg, on(s.a), on(s.b), c, 2);
  }
  const uint8_t cyan[3] = {0, 220, 255}, red[3] = {255, 40, 40}, green[3] = {40, 255, 80}, yellow[3] = {255, 220, 0};
  for (const fs::EdgeLine& l : finder.lines().lines()) {
    const Pt n{l.line.nx, l.line.ny}, d{-l.line.ny, l.line.nx};
    for (float t = l.from; t < l.to; t += 1) {
      const float c = std::max(l.covered(true, t, t + 1), l.covered(false, t, t + 1));
      if (c > 0.1f) drawLine(lin, on(n * l.line.c + d * t), on(n * l.line.c + d * (t + 1)), cyan, 2);
      else if (int(t) % 6 == 0) drawLine(lin, on(n * l.line.c + d * t), on(n * l.line.c + d * (t + 1)), yellow, 1);
    }
  }
  int shown = 0;
  for (const fs::Candidate& c : finder.quads().candidates()) {
    if (shown < 6)
      std::printf("score %.3f conf-cover %.2f %.2f %.2f %.2f overrun %.2f bright %.2f shape %.2f skew %.1f tilt %.0f aspect %.2f area %.2f borders %d  (%.0f,%.0f) (%.0f,%.0f) (%.0f,%.0f) (%.0f,%.0f)\n", double(c.score), double(c.cover[0]), double(c.cover[1]), double(c.cover[2]),
                  double(c.cover[3]), double(c.overrun), double(c.bright), double(c.shape), double(c.pose.skew), double(c.pose.tilt), double(c.pose.aspect), double(c.area), c.borders, double(c.quad[0].x), double(c.quad[0].y), double(c.quad[1].x), double(c.quad[1].y), double(c.quad[2].x), double(c.quad[2].y), double(c.quad[3].x), double(c.quad[3].y));
    shown++;
  }
  if (found) {
    Quad c = cornersOf(q);
    for (Pt& p : c) p = p * zoom;
    drawQuad(big, c, q.confidence >= args.shown ? green : red, 3);
  }
  std::printf("%s confidence %.2f, %zu segments, %zu lines\n", found ? "found" : "nothing", double(q.confidence), finder.lines().segments().size(), finder.lines().lines().size());
  Picture all;
  all.w = big.w * 2;
  all.h = big.h * 2;
  all.rgb.assign(size_t(all.w) * size_t(all.h) * 3, 0);
  paste(all, big, 0, 0);
  paste(all, paper, big.w, 0);
  paste(all, seg, 0, big.h);
  paste(all, lin, big.w, big.h);
  savePicture(out, all, 0.85f);
  return 0;
}

}  // namespace

int main(int argc, char** argv) {
  std::vector<std::string> rest;
  Args args;
  for (int i = 1; i < argc; i++) {
    const std::string a = argv[i];
    const auto next = [&] { return i + 1 < argc ? std::string(argv[++i]) : std::string(); };
    if (a == "--side") args.side = std::atoi(next().c_str());
    else if (a == "--luma") args.luma = true;
    else if (a == "--card") args.card = true;
    else if (a == "--focal") args.focal = std::strtof(next().c_str(), nullptr);
    else if (a == "--aspect") args.aspect = std::strtof(next().c_str(), nullptr);
    else if (a == "--every") args.every = std::atoi(next().c_str());
    else if (a == "--repeat") args.repeat = std::atoi(next().c_str());
    else if (a == "--sheet") args.sheet = next();
    else if (a == "--only") args.only = next();
    else if (a == "--results") args.results = next();
    else if (a == "--save") args.save = next();
    else if (a == "--skip") args.skip = std::max(1, std::atoi(next().c_str()));
    else if (a == "--fps") args.fps = std::atof(next().c_str());
    else if (a == "--verbose") args.verbose = true;
    else rest.push_back(a);
  }
  if (rest.size() == 2 && rest[0] == "scenes") return scenes(rest[1], args);
  if (rest.size() == 2 && rest[0] == "list") return list(rest[1], args);
  if (rest.size() == 3 && rest[0] == "dump") return dump(rest[1], rest[2], args);
  if (!rest.empty() && rest[0] == "stills") return stills(rest.size() > 1 ? std::atoi(rest[1].c_str()) : 10, rest.size() > 2 ? rest[2] : "", args);
  const bool check = rest.size() == 1 && rest[0] == "check";
  if (check || (!rest.empty() && rest[0] == "clips")) {
    args.check = check;
    const int broken = check ? stills(10, "", args) : 0;
    ClipOptions o;
    o.check = check;
    o.side = args.side;
    o.skip = args.skip;
    o.fps = args.fps;
    o.only = args.only;
    o.sheets = args.sheet;
    o.save = args.save;
    o.verbose = args.verbose;
    return broken | (rest.size() > 1 ? runRecorded(rest[1], o) : runClips(o));
  }
  if (rest.size() == 2 && rest[0] == "calm") return calm(rest[1], args);
  if (rest.size() == 2 && rest[0] == "prints") return prints(rest[1], args);
  if (rest.size() == 2 && rest[0] == "why") return why(rest[1], args);
  if (rest.size() == 3 && rest[0] == "show") return show(rest[1], rest[2], args);
  std::fprintf(stderr, "usage: fs_test check | stills [n] | clips [dir] | scenes|list|why <dir> | show <picture> <out> [options]\n");
  return 2;
}
