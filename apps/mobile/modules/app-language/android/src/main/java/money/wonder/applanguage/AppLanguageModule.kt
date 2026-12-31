package money.wonder.applanguage

import android.app.LocaleManager
import android.content.Context
import android.os.Build
import android.os.LocaleList
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * The language set for this app alone in Android's settings, which Android 13 added. The app's own
 * locale list starts with it, so the phone's languages and region are read from the system's list.
 */
class AppLanguageModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  private val localeManager: LocaleManager?
    get() = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      context.getSystemService(LocaleManager::class.java)
    } else {
      null
    }

  private val phoneLocales: LocaleList
    get() = localeManager?.systemLocales ?: LocaleList.getDefault()

  override fun definition() = ModuleDefinition {
    Name("AppLanguage")

    Constant("hasSetting") { localeManager != null }

    Function("getSetting") {
      localeManager?.applicationLocales?.takeUnless { it.isEmpty }?.get(0)?.toLanguageTag()
    }

    Function("setSetting") { language: String? ->
      localeManager?.applicationLocales =
        if (language == null) LocaleList.getEmptyLocaleList() else LocaleList.forLanguageTags(language)
    }

    Function("getPhoneLanguages") {
      List(phoneLocales.size()) { phoneLocales[it].toLanguageTag() }
    }

    Function("getPhoneRegion") {
      miuiRegion() ?: phoneLocales[0]?.country?.ifEmpty { null }
    }
  }

  /** Xiaomi phones have a region setting of their own, which expo-localization reads too. */
  private fun miuiRegion(): String? = runCatching {
    val properties = Class.forName("android.os.SystemProperties")
    properties.getMethod("get", String::class.java).invoke(properties, "ro.miui.region") as String
  }.getOrNull()?.ifEmpty { null }
}
