Pod::Spec.new do |s|
  s.name = 'XimProtectedMedia'
  s.version = '0.1.0'
  s.summary = 'XIM authenticated range playback'
  s.description = s.summary
  s.license = 'UNLICENSED'
  s.author = 'XIM'
  s.homepage = 'https://github.com/justinleee8989-hub/IM'
  s.source = { git: 'https://github.com/justinleee8989-hub/IM' }
  s.platform = :ios, '16.4'
  s.swift_version = '5.9'
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files = '**/*.swift'
  s.frameworks = 'AVFoundation', 'AVKit', 'UniformTypeIdentifiers'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
end
