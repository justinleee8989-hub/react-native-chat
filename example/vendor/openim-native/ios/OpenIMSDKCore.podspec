# XIM's own OpenIM core build; see ../lock.json for its source commit and build command.
Pod::Spec.new do |s|
  s.name = 'OpenIMSDKCore'
  s.version = '3.8.3-xim.1'
  s.summary = 'OpenIM core SDK built from github.com/justinleee8989-hub/openim-sdk-core'
  s.homepage = 'https://github.com/justinleee8989-hub/openim-sdk-core'
  s.license = { :type => 'AGPL-3.0' }
  s.authors = 'XIM'
  s.source = { :path => '.' }
  s.platforms = { :ios => '11.0' }
  s.vendored_frameworks = 'OpenIMCore.xcframework'
end
