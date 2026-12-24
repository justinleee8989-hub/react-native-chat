Pod::Spec.new do |s|
  s.name = 'XimCallKit'
  s.version = '0.1.0'
  s.summary = 'XIM incoming calls in the system call banner (LiveCommunicationKit + PushKit)'
  s.description = s.summary
  s.license = 'UNLICENSED'
  s.author = 'XIM'
  s.homepage = 'https://github.com/justinleee8989-hub/IM'
  s.source = { git: 'https://github.com/justinleee8989-hub/IM' }
  s.platform = :ios, '16.4'
  s.swift_version = '5.9'
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.dependency 'LiveKitWebRTC'
  # The audio session set the way WebRTC counts it (CallAudioSession).
  s.dependency 'XimSound'
  s.source_files = '**/*.swift'
  s.frameworks = 'AVFoundation', 'CryptoKit', 'PushKit'
  s.weak_frameworks = 'LiveCommunicationKit'
  s.resource_bundles = { 'XimCallKit' => ['assets/*.png'] }
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
end
