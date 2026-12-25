import { useRouter } from 'expo-router'

import { ConnectServerScreen } from '@/features/auth/connect-server-screen'

export default function ConnectServerRoute() {
  const router = useRouter()
  return <ConnectServerScreen onBack={router.canGoBack?.() ? () => router.back() : undefined} />
}
