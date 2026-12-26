Pod::Spec.new do |s|
  s.name           = 'FsShare'
  s.version        = '1.0.0'
  s.summary        = 'Files on their way out: share sheet, ZIP, folders, and a page for a computer in the same network'
  s.description    = s.summary
  s.license        = 'AGPL-3.0-only'
  s.author         = 'Freedomscan'
  s.homepage       = 'https://docs.expo.dev/modules/'
  s.platforms      = { :ios => '16.4' }
  s.swift_version  = '5.9'
  s.source         = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  s.source_files = 'ios/**/*.swift'
  s.exclude_files = 'ios/check/**/*'
  # The page is the same file as on Android.
  s.resource_bundles = {
    'FsShare' => ['web/fs-share-page.html'],
    'FsShare_privacy' => ['ios/PrivacyInfo.xcprivacy']
  }
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule'
  }
end
