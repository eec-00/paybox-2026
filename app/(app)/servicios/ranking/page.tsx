import { Suspense } from 'react'
import { RankingConductoresSection } from '@/components/RankingConductoresSection'

export default function RankingConductoresPage() {
  // La vista y el conductor elegido van en la URL (useSearchParams)
  return (
    <Suspense fallback={null}>
      <RankingConductoresSection />
    </Suspense>
  )
}
