import ExpoModulesCore

private let languagesKey = "AppleLanguages"

/// The language set for this app alone in the iPhone's settings. iOS keeps it as `AppleLanguages`
/// in the app's own defaults, over the phone's list of the same name.
public class AppLanguageModule: Module {
  public func definition() -> ModuleDefinition {
    Name("AppLanguage")

    Constant("hasSetting") { true }

    Function("getSetting") { () -> String? in
      let own = Bundle.main.bundleIdentifier.flatMap(UserDefaults.standard.persistentDomain(forName:))
      return (own?[languagesKey] as? [String])?.first
    }

    Function("setSetting") { (language: String?) in
      if let language {
        UserDefaults.standard.set([language], forKey: languagesKey)
      } else {
        UserDefaults.standard.removeObject(forKey: languagesKey)
      }
    }

    // A language set for this app comes first here while there is one.
    Function("getPhoneLanguages") { Locale.preferredLanguages }

    // iOS takes the region from the phone, whatever language the app has.
    Function("getPhoneRegion") { () -> String? in
      Locale.current.region?.identifier
    }
  }
}
