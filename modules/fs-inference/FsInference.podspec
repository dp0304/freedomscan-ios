require 'fileutils'

# The networks that read text (packages/ocr/models, 31 MB) are not in git. A checkout of the main
# repository next to this one usually has them. A pod only takes files from its own folder, so they
# are copied to ios/models, which git ignores. build.gradle does the same for Android.
model_files = ['ppocrv6-det.onnx', 'ppocrv6-rec.onnx', 'LICENSE.txt']
named = ENV['FREEDOMSCAN_OCR_MODELS'].to_s
places = named.empty? ? ['freedomscan', '../haoscan', '../freedomscan'].map { |r| File.expand_path("../../#{r}/packages/ocr/models", __dir__) } : [File.expand_path(named)]
complete = lambda { |folder| model_files.all? { |f| File.size?(File.join(folder, f)) } }
models = File.join(__dir__, 'ios', 'models')
if (from = places.find(&complete))
  FileUtils.mkdir_p(models)
  model_files.each do |f|
    a, b = File.join(from, f), File.join(models, f)
    FileUtils.cp(a, b, preserve: true) unless File.exist?(b) && File.size(a) == File.size(b) && File.mtime(a).to_i == File.mtime(b).to_i
  end
elsif !complete.call(models)
  raise <<~MESSAGE

    The text recognition models are missing: #{model_files.join(', ')}

    Download them once (31 MB, Apache-2.0) in the folder of the app:
      pnpm --filter @freedomscan/ocr models
    or name a folder that has them:
      FREEDOMSCAN_OCR_MODELS=/path/to/models

    Looked in:
      #{places.join("\n  ")}
  MESSAGE
end

Pod::Spec.new do |s|
  s.name           = 'FsInference'
  s.version        = '1.0.0'
  s.summary        = 'Neural networks on the phone: text recognition and any other ONNX network on pictures'
  s.description    = s.summary
  s.license        = 'AGPL-3.0-only'
  s.author         = 'Freedomscan'
  s.homepage       = 'https://docs.expo.dev/modules/'
  s.platforms      = { :ios => '16.4' }
  s.swift_version  = '5.9'
  s.source         = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  # The last version without Microsoft's client for usage statistics (added in 1.29): a scanner that
  # promises to keep pages on the phone should not carry it at all. ios/onnxruntime.sh puts it here;
  # without that it comes as the official pod. Both are the same build by Microsoft.
  if File.directory?(File.join(__dir__, 'ios', 'onnxruntime', 'onnxruntime.xcframework'))
    s.vendored_frameworks = 'ios/onnxruntime/onnxruntime.xcframework'
  else
    s.dependency 'onnxruntime-c', '1.28.0'
  end
  s.libraries = 'c++'
  s.weak_frameworks = 'CoreML'

  s.source_files = 'ios/*.swift', 'ios/core/**/*.swift', 'ios/ort/**/*.{h,c}'
  # Swift finds the C functions through this pod's own module.
  s.public_header_files = 'ios/ort/FsOrt.h'
  s.resource_bundles = {
    'FsInference' => ['ios/models/*'],
    'FsInference_privacy' => ['ios/PrivacyInfo.xcprivacy']
  }
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule',
    # Also in development builds: a page takes three times as long without it.
    'SWIFT_OPTIMIZATION_LEVEL' => '-O'
  }
end
