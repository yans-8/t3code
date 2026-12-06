Pod::Spec.new do |s|
  s.name = 'T3LiveVoiceAudio'
  s.version = '1.0.0'
  s.summary = 'Audio session for T3 Code live voice over WebRTC.'
  s.author = 'T3 Tools'
  s.homepage = 'https://t3tools.com'
  s.platform = :ios, '18.0'
  s.source = { :path => '.' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  # The WebRTC build react-native-webrtc links, so this configures the same RTCAudioSession.
  s.dependency 'JitsiWebRTC', '~> 155.0.0'
  s.source_files = '*.swift'
end
