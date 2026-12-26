// Limits for `fs_test check`.
#pragma once

#include <cstdio>

/** Prints one line and says whether `value` keeps its limit. */
inline bool within(const char* what, double value, bool atLeast, double limit) {
  const bool ok = atLeast ? value >= limit : value <= limit;
  std::printf("  %-6s %-44s %7.3f  (%s %.3f)\n", ok ? "ok" : "FAILED", what, value, atLeast ? "at least" : "at most", limit);
  return ok;
}
