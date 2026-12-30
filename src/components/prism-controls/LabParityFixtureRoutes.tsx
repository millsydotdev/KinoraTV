import { useLayoutEffect, type ReactNode } from 'react'
import { LabParityBenchmark } from './LabParityBenchmark'
import { LabReferenceDialogStudy } from './LabReferenceDialogStudy'
import { PrismPopoverParityStudy } from './PrismPopoverParityStudy'
import { LabSelectParityRoute } from './LabSelectDeliveryFixture'
import { LabSearchParityFixture } from './LabSearchParityFixture'
import { LabButtonParityFixture } from './LabButtonParityFixture'
import { LabCheckboxParityFixture, type CheckboxParityState } from './LabCheckboxParityFixture'
import { LabRangeSliderParityFixture } from './LabRangeSliderParityFixture'
import { PrismCarouselComparison } from './PrismCarouselComparison'
import { ToastTypesParityFixture, type ToastCaptureState } from './ToastTypesParityFixture'
import { ToastBasicParityFixture } from './ToastBasicParityFixture'
import { SlideToConfirmStockReference } from './SlideToConfirmStockReference'
import { labCustomDefaults, resolveLabAppearance } from './labAppearance'

const toastStates = new Set<ToastCaptureState>(['success', 'info', 'warning', 'error'])

function StockControlRoute({ family, specimen, state, children, theme = 'kinora-default' }: {
  family: 'button' | 'checkbox' | 'slider'; specimen: string; state: string; children: ReactNode; theme?: 'light' | 'kinora-default'
}) {
  useLayoutEffect(() => {
    const root = document.documentElement
    const previous = new Map(Array.from(root.attributes, attribute => [attribute.name, attribute.value]))
    root.dataset.mode = 'desktop'
    resolveLabAppearance(root, theme, 'full', false, labCustomDefaults, true)
    return () => {
      for (const attribute of Array.from(root.attributes)) if (!previous.has(attribute.name)) root.removeAttribute(attribute.name)
      for (const [name, value] of previous) root.setAttribute(name, value)
    }
  }, [theme])
  return <main data-parity-family={family} data-parity-specimen={specimen} data-parity-state={state}
    data-parity-reference="38ed8b9b2792e80cc6878230f395318a9c1d4d61">{children}</main>
}

function DialogParityRoute({ light }: { light: boolean }) {
  useLayoutEffect(() => {
    if (!import.meta.env.DEV) return
    const root = document.documentElement
    const previous = new Map(Array.from(root.attributes, attribute => [attribute.name, attribute.value]))
    root.dataset.mode = 'desktop'
    resolveLabAppearance(root, light ? 'light' : 'kinora-default', 'full', false, labCustomDefaults)
    return () => {
      for (const attribute of Array.from(root.attributes)) if (!previous.has(attribute.name)) root.removeAttribute(attribute.name)
      for (const [name, value] of previous) root.setAttribute(name, value)
    }
  }, [light])
  if (!import.meta.env.DEV) return null
  return <main data-parity-family="dialog" data-parity-route="rename-board"><LabReferenceDialogStudy /></main>
}

function SearchParityRoute({ light }: { light: boolean }) {
  useLayoutEffect(() => {
    const root = document.documentElement
    const previous = new Map(Array.from(root.attributes, attribute => [attribute.name, attribute.value]))
    root.dataset.mode = 'desktop'
    resolveLabAppearance(root, light ? 'light' : 'kinora-default', 'full', false, labCustomDefaults, true)
    return () => {
      for (const attribute of Array.from(root.attributes)) if (!previous.has(attribute.name)) root.removeAttribute(attribute.name)
      for (const [name, value] of previous) root.setAttribute(name, value)
    }
  }, [light])
  if (!import.meta.env.DEV) return null
  return <main data-parity-family="search" data-parity-specimen="glass-search-basic"
    data-parity-reference="38ed8b9b2792e80cc6878230f395318a9c1d4d61"><LabSearchParityFixture /></main>
}

function CarouselParityRoute({ orientation, state, light }: { orientation: 'horizontal' | 'vertical'; state: 'default' | 'next'; light: boolean }) {
  useLayoutEffect(() => {
    const root = document.documentElement
    const previous = new Map(Array.from(root.attributes, attribute => [attribute.name, attribute.value]))
    root.dataset.mode = 'desktop'
    resolveLabAppearance(root, light ? 'light' : 'kinora-default', 'full', false, labCustomDefaults)
    return () => {
      for (const attribute of Array.from(root.attributes)) if (!previous.has(attribute.name)) root.removeAttribute(attribute.name)
      for (const [name, value] of previous) root.setAttribute(name, value)
    }
  }, [light])
  return <main data-parity-family="carousel"
    data-parity-specimen={orientation === 'vertical' ? 'glass-carousel-vertical' : 'glass-carousel-basic'}
    data-parity-state={state} data-parity-reference="38ed8b9b2792e80cc6878230f395318a9c1d4d61"
    data-parity-art-source="pinned-mit-css">
    <PrismCarouselComparison stockFixture={orientation} orientation={orientation} defaultPage={state === 'next' ? 3 : 2} />
  </main>
}

function SlideToConfirmParityRoute({ light }: { light: boolean }) {
  useLayoutEffect(() => {
    const root = document.documentElement
    const previous = new Map(Array.from(root.attributes, attribute => [attribute.name, attribute.value]))
    root.dataset.mode = 'desktop'
    resolveLabAppearance(root, light ? 'light' : 'kinora-default', 'full', false, labCustomDefaults, true)
    return () => {
      for (const attribute of Array.from(root.attributes)) if (!previous.has(attribute.name)) root.removeAttribute(attribute.name)
      for (const [name, value] of previous) root.setAttribute(name, value)
    }
  }, [light])
  if (!import.meta.env.DEV) return null
  return <main className="kp-slide-reference-page" data-parity-family="slide-to-confirm"
    data-parity-specimen="glass-slide-to-confirm-compact" data-parity-state="idle"
    data-parity-reference="38ed8b9b2792e80cc6878230f395318a9c1d4d61"
    data-parity-art-source="pinned-demo-specification" data-optical-readiness="flat-fallback">
    <SlideToConfirmStockReference />
  </main>
}

/** Real DEV-only route owner for comparison fixtures that used to exist only
 * in test mounts. Ordinary Controls Lab routes remain the existing Lab. */
export function LabParityFixtureRoutes() {
  if (!import.meta.env.DEV) return null
  const params = new URLSearchParams(window.location.search)
  const family = params.get('family')
  if (family === 'date-reel') return <LabParityBenchmark />
  if (family === 'card') return <LabParityBenchmark />
  if (family === 'carousel') {
    const orientation = params.get('orientation') === 'vertical' ? 'vertical' : 'horizontal'
    const state = params.get('state') === 'next' ? 'next' : 'default'
    return <CarouselParityRoute orientation={orientation} state={state} light={params.get('theme') === 'light'} />
  }
  if (family === 'slide-to-confirm') return <SlideToConfirmParityRoute light={params.get('theme') === 'light'} />
  if (family === 'dialog') return <DialogParityRoute light={params.get('theme') === 'light'} />
  if (family === 'button' && params.get('specimen') === 'glass-slide-to-confirm-compact') return <LabParityBenchmark />
  if (family === 'button') return <StockControlRoute family="button" specimen="glass-button-props" state="rest" theme={params.get('theme') === 'light' ? 'light' : 'kinora-default'}>
    <LabButtonParityFixture />
  </StockControlRoute>
  if (family === 'popover') return <PrismPopoverParityStudy open={params.get('state') === 'open'} />
  if (family === 'checkbox') {
    const state: CheckboxParityState = params.get('state') === 'unchecked' ? 'unchecked' : 'checked'
    return <StockControlRoute family="checkbox" specimen="checkbox" state={state}>
      <LabCheckboxParityFixture key={state} initialState={state} />
    </StockControlRoute>
  }
  if (family === 'slider') {
    const requested = Number(params.get('state') ?? 40)
    const initialValue = Number.isInteger(requested) && requested >= 0 && requested <= 100 ? requested : 40
    return <StockControlRoute family="slider" specimen="range-slider-basic" state={String(initialValue)}>
      <LabRangeSliderParityFixture key={initialValue} initialValue={initialValue} />
    </StockControlRoute>
  }
  if (family === 'select') {
    const allowed = new Set(['', 'standard', 'express', 'same-day'])
    const requested = params.get('state') ?? ''
    const initialValue = allowed.has(requested) ? requested : ''
    return <LabSelectParityRoute initialValue={initialValue} light={params.get('theme') === 'light'} />
  }
  if (family === 'search') return <SearchParityRoute light={params.get('theme') === 'light'} />
  if (family === 'toast') {
    if (params.get('specimen') === 'glass-toast-basic') {
      return <ToastBasicParityFixture initialIndex={Number(params.get('state') ?? 0)} />
    }
    const state = params.get('state') as ToastCaptureState | null
    return <main data-parity-family="toast" data-parity-route="toast-types">
      <ToastTypesParityFixture initialToast={state && toastStates.has(state) ? state : undefined} />
    </main>
  }
  return <LabParityBenchmark />
}
