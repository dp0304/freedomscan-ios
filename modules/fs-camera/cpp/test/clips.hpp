// Sequences through fs_live: what stands on the screen at every refresh, and when the camera shoots.
#pragma once

#include <string>

struct ClipOptions {
  /** Longest side of the simulated analysis frame. */
  int side = 640;
  /** Analyse only every n-th camera frame (a slow phone). */
  int skip = 1;
  /** Pictures a second in recorded clips (SmartDoc's look like every third frame of a video). */
  double fps = 10;
  /** From exposure to the picture on the screen, and to the end of its analysis, seconds. */
  double shownAfter = 0.040, analysedAfter = 0.055;
  /** Only clips whose name contains this. */
  std::string only;
  /** Folder for contact sheets (one per clip). */
  std::string sheets;
  /** Folder that gets every 15th frame as a picture, with a truth.csv, for the other commands. */
  std::string save;
  /** Print hints and shots over time. */
  bool verbose = false;
  /** Compare the means with limits; the result says whether one is broken. */
  bool check = false;
};

/** The synthetic clips of world.hpp. Returns 0 when every clip was shot as often as it should. */
int runClips(const ClipOptions& options);

/** Real clips: pictures `<clip>_<number>.jpg` in order, with a truth.csv (see `list`). */
int runRecorded(const std::string& dir, const ClipOptions& options);
