import { ExampleRoute } from '@/features/example-data/example-route'
import { useFirstScreenReady } from '@/features/root/first-screen'
import { AppLockGate } from '@/features/security/app-lock-gate'

/** Outside `(app)`, so none of its shell; behind the app lock like it. */
export default function ExampleDataRoute() {
  useFirstScreenReady()
  return (
    <AppLockGate>
      <ExampleRoute />
    </AppLockGate>
  )
}
