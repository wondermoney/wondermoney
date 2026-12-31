Pod::Spec.new do |s|
  s.name           = 'AppLanguage'
  s.version        = '1.0.0'
  s.summary        = "The phone's language setting for this app"
  s.homepage       = 'https://github.com/wondermoney/wondermoney'
  s.license        = 'AGPL-3.0-only'
  s.author         = 'WonderMoney'
  s.source         = { git: '' }
  s.platforms      = { :ios => '16.4' }
  s.swift_version  = '5.9'
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files = '**/*.swift'
end
