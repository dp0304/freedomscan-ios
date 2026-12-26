cmake_minimum_required(VERSION 3.22)
project(fscamera CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

# The finder is shared with iOS and with the test runner for this computer (cpp/test).
set(FINDER ${CMAKE_CURRENT_SOURCE_DIR}/../../../../cpp)

add_library(fscamera SHARED
  jni.cpp
  ${FINDER}/finder.cpp
  ${FINDER}/geometry.cpp
  ${FINDER}/image.cpp
  ${FINDER}/imprint.cpp
  ${FINDER}/lines.cpp
  ${FINDER}/live.cpp
  ${FINDER}/quads.cpp
  ${FINDER}/tracker.cpp)

target_include_directories(fscamera PRIVATE ${FINDER})
target_compile_options(fscamera PRIVATE -O3 -fvisibility=hidden -ffunction-sections -fdata-sections -Wall -Wextra)
target_link_options(fscamera PRIVATE -Wl,--gc-sections -Wl,--exclude-libs,ALL)
target_link_libraries(fscamera PRIVATE jnigraphics log)
