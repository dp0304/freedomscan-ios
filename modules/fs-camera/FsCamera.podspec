Pod::Spec.new do |s|
  s.name           = 'FsCamera'
  s.version        = '1.0.0'
  s.summary        = 'The scanning camera: outlines the page live, says when to hold still, takes the photo and reads codes'
  s.description    = s.summary
  s.license        = 'AGPL-3.0-only'
  s.author         = 'Freedomscan'
  s.homepage       = 'https://docs.expo.dev/modules/'
  s.platforms      = { :ios => '16.4' }
  s.swift_version  = '5.9'
  s.source         = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  # The finder is the same C++ as on Android. (Neither cpp/test nor ios/check belongs to the app.)
  s.source_files = 'ios/*.{swift,h,m}', 'ios/core/**/*.swift', 'cpp/*.{cpp,hpp,h}'
  # Swift finds these through the pod's own module; the C++ headers would break it.
  s.public_header_files = 'ios/FsCatch.h', 'cpp/fs_scan.h'
  s.private_header_files = 'cpp/*.hpp'
  s.libraries = 'c++'
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule',
    'CLANG_CXX_LANGUAGE_STANDARD' => 'c++17',
    # Also in development builds: without it the finder does not keep up with the camera.
    'GCC_OPTIMIZATION_LEVEL' => '3'
  }
end
