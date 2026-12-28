import { ExampleRoute } from '@/features/example-data/example-route'
import { AppLockGate } from '@/features/security/app-lock-gate'

/** Outside `(app)`, so none of its shell; behind the app lock like it. */
export default function ExampleDataRoute() {
  return (
    <AppLockGate>
      <ExampleRoute />
    </AppLockGate>
  )
}
