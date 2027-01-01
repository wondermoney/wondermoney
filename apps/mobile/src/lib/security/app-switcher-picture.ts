import { requireOptionalNativeModule } from 'expo'

// The native half is `modules/app-switcher-picture`, on Android only. A build from before it has none.
const native = requireOptionalNativeModule<Readonly<{ setShown: (shown: boolean) => void }>>('AppSwitcherPicture')

/**
 * Whether Android's app switcher may show a picture of the page. Works from Android 13 on and never
 * stops the person's own screenshots. Does nothing on an older Android, or on iOS, where the lock
 * screen covers the page before the picture is taken.
 */
export function showPageInAppSwitcher(shown: boolean): void {
  native?.setShown(shown)
}
