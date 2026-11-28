Pod::Spec.new do |s|
  s.name           = 'BackupExclusion'
  s.version        = '1.0.0'
  s.summary        = 'Keeps the diary out of iCloud and computer backups.'
  s.author         = 'Simple Voice Diary contributors'
  s.homepage       = 'https://github.com/MarecekW/simple-voice-diary'
  s.license        = 'MIT'
  s.platforms      = { :ios => '16.4' }
  s.source         = { git: 'https://github.com/MarecekW/simple-voice-diary.git' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files = '**/*.swift'
end
