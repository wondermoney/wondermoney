package money.wonder.appswitcherpicture

import android.os.Build
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * Whether the app switcher shows a picture of the page. Only Android 13 and later can leave it out
 * on its own: before that `FLAG_SECURE` is the one way, which blocks the person's screenshots too.
 */
class AppSwitcherPictureModule : Module() {
  /** What the app asked for last; null before it has asked. */
  @Volatile
  private var isShown: Boolean? = null

  override fun definition() = ModuleDefinition {
    Name("AppSwitcherPicture")

    Function("setShown") { shown: Boolean ->
      isShown = shown
      tellActivity()
    }

    // The setting belongs to the activity, so one that Android made anew has to be told again. The
    // picture is taken when the app is left, which is always after this.
    OnActivityEntersForeground { tellActivity() }
  }

  private fun tellActivity() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return
    val shown = isShown ?: return
    appContext.currentActivity?.setRecentsScreenshotEnabled(shown)
  }
}
