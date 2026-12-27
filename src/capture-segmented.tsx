import { createRoot } from 'react-dom/client'
import { useState, type CSSProperties } from 'react'
import './card-parity-benchmark.css'

type Variant = 'basic' | 'icons' | 'vertical'
type Option = { value: string; label: string; icon?: 'list' | 'grid' | 'rows' | 'cursor' | 'crop' | 'type' | 'layers' }

const iconOptions: Option[] = [
  { value: 'list', label: 'List', icon: 'list' },
  { value: 'grid', label: 'Grid', icon: 'grid' },
  { value: 'rows', label: 'Rows', icon: 'rows' },
]
const tools: Option[] = [
  { value: 'select', label: 'Select', icon: 'cursor' },
  { value: 'crop', label: 'Crop', icon: 'crop' },
  { value: 'text', label: 'Type', icon: 'type' },
  { value: 'layers', label: 'Layers', icon: 'layers' },
]
const hints: Record<string, string> = {
  select: 'Move, align and resize layers',
  crop: 'Trim frame to 16:9 or 4:5',
  text: 'Add heading or caption text',
  layers: 'Group, mask and reorder',
}

function Glyph({ name }: { name: NonNullable<Option['icon']> }) {
  const paths: Record<NonNullable<Option['icon']>, string> = {
    list: 'M9 6h11M9 12h11M9 18h11',
    grid: '',
    rows: '',
    cursor: 'M6 3v18l5-5 4 6 3-2-4-6 7-1z',
    crop: 'M7 3v14a2 2 0 0 0 2 2h12M3 7h14a2 2 0 0 1 2 2v12',
    type: 'M4 5h16M12 5v14M8 19h8',
    layers: 'm12 3 9 5-9 5-9-5 9-5zm-9 9 9 5 9-5M3 16l9 5 9-5',
  }
  return <svg aria-hidden="true" focusable="false" viewBox="0 0 24 24" className="segment-icon">
    {name !== 'grid' && name !== 'rows' && <path d={paths[name]} />}
    {name === 'grid' && <><rect x="4.5" y="4.5" width="6" height="6" rx="1" /><rect x="13.5" y="4.5" width="6" height="6" rx="1" /><rect x="4.5" y="13.5" width="6" height="6" rx="1" /><rect x="13.5" y="13.5" width="6" height="6" rx="1" /></>}
    {name === 'rows' && <><rect x="4" y="4.5" width="16" height="4" rx="1" /><rect x="4" y="10" width="16" height="4" rx="1" /><rect x="4" y="15.5" width="16" height="4" rx="1" /></>}
    {name === 'list' && <circle cx="4.5" cy="6" r="1" />}
    {name === 'list' && <circle cx="4.5" cy="12" r="1" />}
    {name === 'list' && <circle cx="4.5" cy="18" r="1" />}
  </svg>
}

export function SegmentedRadioFixture({ variant = 'basic', disabledValue }: { variant?: Variant; disabledValue?: string }) {
  const options = variant === 'icons' ? iconOptions : variant === 'vertical' ? tools : [
    { value: 'day', label: 'Day' }, { value: 'week', label: 'Week' },
    { value: 'month', label: 'Month' }, { value: 'year', label: 'Year' },
  ]
  const [selected, setSelected] = useState(variant === 'icons' ? 'grid' : variant === 'vertical' ? 'select' : 'week')
  const [submitted, setSubmitted] = useState('')
  const caption = variant === 'vertical' ? hints[selected] : variant === 'icons' ? `${selected[0]!.toUpperCase()}${selected.slice(1)} layout` : `Distance this ${selected}`
  const title = variant === 'vertical' ? selected[0]!.toUpperCase() + selected.slice(1) : ''

  return <main className={`segment-stage segment-stage--${variant}`} data-segment-variant={variant}
    data-segment-optics="independent-css-fallback" data-segment-webgl-ready="false">
    <section className="segment-demo" aria-label={`${variant} segmented radio comparison`}>
      {variant === 'vertical' ? <form className="segment-vertical-form" onSubmit={event => {
        event.preventDefault()
        setSubmitted(String(new FormData(event.currentTarget).get('tool') ?? ''))
      }}>
        <fieldset className="segment-radio-group segment-radio-group--vertical" role="radiogroup" aria-label="Tools"
          style={{ '--segment-count': options.length, '--segment-index': options.findIndex(option => option.value === selected), '--segment-gaps': `${(options.length + 1) * 4}px` } as CSSProperties}>
          <legend className="visually-hidden">Tools</legend>
          <span className="segment-lens" aria-hidden="true" />
          {options.map(option => <label className="segment-option" key={option.value}>
            <input type="radio" name="tool" value={option.value} disabled={option.value === disabledValue} checked={selected === option.value}
              onChange={() => setSelected(option.value)} />
            <Glyph name={option.icon!} /><span>{option.label}</span>
          </label>)}
        </fieldset>
        <article className="segment-tool-panel" aria-live="polite">
          <p className="segment-tool-title">{title}</p><p className="segment-tool-hint">{caption}</p>
        </article>
      </form> : <section className={`segment-content segment-content--${variant}`}>
        {variant === 'icons' ? <div className={`segment-preview segment-preview--${selected}`} aria-hidden="true">
          {Array.from({ length: selected === 'list' ? 4 : selected === 'grid' ? 6 : 2 }, (_, i) => <span key={i} />)}
        </div> : <div className="segment-measure">
          <p className="segment-value">{({ day: '8.4', week: '52.1', month: '214', year: '2480' } as Record<string, string>)[selected]} <span>km</span></p>
        </div>}
        <form onSubmit={event => {
          event.preventDefault()
          setSubmitted(String(new FormData(event.currentTarget).get('range') ?? ''))
        }}>
          <fieldset className={`segment-radio-group ${variant === 'icons' ? 'segment-radio-group--icons' : ''}`} role="radiogroup" aria-label={variant === 'icons' ? 'Layout' : 'Range'}
            style={{ '--segment-count': options.length, '--segment-index': options.findIndex(option => option.value === selected), '--segment-gaps': `${(options.length + 1) * 4}px` } as CSSProperties}>
            <legend className="visually-hidden">{variant === 'icons' ? 'Layout' : 'Range'}</legend>
            <span className="segment-lens" aria-hidden="true" />
            {options.map(option => <label className="segment-option" key={option.value}>
              <input type="radio" name="range" value={option.value} disabled={option.value === disabledValue} checked={selected === option.value}
                onChange={() => setSelected(option.value)} />
              {option.icon && <Glyph name={option.icon} />}<span>{option.label}</span>
            </label>)}
          </fieldset>
        </form>
        {variant === 'basic' && <p className="segment-caption" aria-live="polite">{caption}</p>}
      </section>}
      <output className="visually-hidden" aria-live="polite">{submitted && `Form submitted: ${submitted}`}</output>
    </section>
    <style>{`
      *{box-sizing:border-box}
      html,body,#root{margin:0;width:100%;min-height:100%;background:#fbfbfc;color:#0a0a0a;font-family:ParityGeist,Arial,Helvetica,sans-serif}
      html[data-segment-theme=dark],html[data-segment-theme=dark] body{background:#111;color:#fff}
      .segment-stage{position:fixed;left:calc(50vw - 254.5px);top:406.53125px;width:758px;height:340px;background:rgb(236 236 238);color:#0a0a0a;display:flex;align-items:stretch;justify-content:center}
      html[data-segment-theme=dark] .segment-stage{background:rgb(18 19 21);color:#fff}
      .segment-demo{position:relative;width:100%;height:100%}
      .segment-content{position:relative;width:100%;height:100%;display:flex;flex-direction:column;align-items:center}
      .segment-measure{position:absolute;top:80px;left:50%;transform:translateX(-50%);text-align:center;white-space:nowrap}
      .segment-value{margin:0;color:currentColor;font-size:60px;line-height:1;letter-spacing:-.025em;font-weight:600;font-variant-numeric:tabular-nums}
      .segment-value span{margin-left:6px;color:#a1a1aa;font-size:24px;line-height:1;font-weight:500;letter-spacing:0}
      .segment-preview{position:absolute;top:70px;width:288px;height:120px;display:grid;align-content:start;gap:8px}
      .segment-preview span{height:24px;border-radius:8px;background:rgb(0 0 0 / 10%)}
      html[data-segment-theme=dark] .segment-preview span{background:rgb(255 255 255 / 10%)}
      .segment-preview--grid{grid-template-columns:repeat(3,1fr)}.segment-preview--grid span{height:56px}
      .segment-preview--rows{grid-template-columns:1fr}.segment-preview--rows span{height:56px}
      .segment-radio-group{position:absolute;top:212px;left:50%;transform:translateX(-50%);display:inline-flex;align-items:center;gap:4px;margin:0;padding:4px;border:0;border-radius:999px;background:rgb(255 255 255 / 70%);backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px)}
      html[data-segment-theme=dark] .segment-radio-group{background:rgb(38 38 38 / 70%)}
      .segment-option{position:relative;z-index:1;display:inline-flex;flex:1 1 0;align-items:center;justify-content:center;gap:8px;height:40px;padding:0 16px;border-radius:999px;color:#52525b;font-size:14px;line-height:20px;font-weight:600;white-space:nowrap;cursor:pointer;user-select:none}
      html[data-segment-theme=dark] .segment-option{color:#a1a1aa}
      .segment-option:has(input:checked){color:#171717}
      html[data-segment-theme=dark] .segment-option:has(input:checked){color:#fff}
      .segment-option:hover{color:#0a0a0a}.segment-option:focus-within{outline:2px solid #3291ff;outline-offset:2px}
      html[data-segment-theme=dark] .segment-option:hover{color:#fff}
      .segment-option:has(input:disabled){opacity:.42;cursor:not-allowed}.segment-option:has(input:disabled):hover{color:#a1a1aa}
      .segment-lens{position:absolute;z-index:0;left:4px;top:4px;width:calc((100% - var(--segment-gaps)) / var(--segment-count));height:40px;border-radius:999px;background:rgb(0 0 0 / 8%);transform:translateX(calc(var(--segment-index) * (100% + 4px)));transition:transform 260ms cubic-bezier(.2,.8,.2,1)}
      html[data-segment-theme=dark] .segment-lens{background:rgb(0 0 0 / 34%)}
      .segment-icon{width:16px;height:16px;flex:none;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}
      .segment-option input{position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip:rect(0,0,0,0);clip-path:inset(50%);white-space:nowrap;border:0}
      .segment-caption{position:absolute;top:266px;margin:0;color:#a1a1aa;font-size:14px;line-height:20px}
      .segment-stage--icons .segment-radio-group{top:222px}
      .segment-vertical-form{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;gap:32px}
      .segment-radio-group--vertical{position:relative;inset:auto;left:auto;top:auto;transform:none;display:flex;flex-direction:column;align-items:stretch;gap:4px;border-radius:24px}
      .segment-radio-group--vertical .segment-option{flex:0 0 40px;justify-content:flex-start;min-width:0;border-radius:18px}
      .segment-radio-group--vertical .segment-lens{width:calc(100% - 8px);height:40px;border-radius:18px;transform:translateY(calc(var(--segment-index) * 44px))}
      .segment-tool-panel{width:176px;padding:16px;border-radius:16px;background:rgb(0 0 0 / 4%)}
      html[data-segment-theme=dark] .segment-tool-panel{background:rgb(255 255 255 / 6%)}
      .segment-tool-title{margin:0;color:#171717;font-size:14px;line-height:20px;font-weight:600}.segment-tool-hint{margin:4px 0 0;color:#737373;font-size:12px;line-height:18px}
      html[data-segment-theme=dark] .segment-tool-title{color:#fff}html[data-segment-theme=dark] .segment-tool-hint{color:#a1a1aa}
      .visually-hidden{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);clip-path:inset(50%);white-space:nowrap;border:0}
      @media (prefers-reduced-transparency:reduce),(forced-colors:active){.segment-radio-group{backdrop-filter:none;-webkit-backdrop-filter:none;background:#262626}}
      @media (prefers-reduced-motion:reduce){.segment-option{scroll-behavior:auto}}
      @media (prefers-reduced-motion:reduce){.segment-lens{transition:none}}
      @media (forced-colors:active){.segment-option:has(input:checked){background:Highlight;color:HighlightText}.segment-option:focus-within{outline-color:Highlight}}
      [dir=rtl] .segment-radio-group:not(.segment-radio-group--vertical){direction:rtl}
      [dir=rtl] .segment-radio-group:not(.segment-radio-group--vertical) .segment-lens{left:auto;right:4px;transform:translateX(calc(var(--segment-index) * (-100% - 4px)))}
      @media (max-width:820px){.segment-stage{left:16px;top:406.53125px;width:calc(100vw - 32px)}.segment-vertical-form{gap:16px}.segment-tool-panel{width:156px}}
      @media (max-width:480px){.segment-stage{top:406.53125px;height:340px}.segment-radio-group:not(.segment-radio-group--vertical){max-width:calc(100vw - 20px)}}
      [dir=rtl] .segment-option{direction:rtl}
    `}</style>
  </main>
}

const mount = document.getElementById('root')
if (mount) {
  const params = new URLSearchParams(location.search)
  const variant = params.get('variant')
  const mode: Variant = variant === 'icons' || variant === 'vertical' ? variant : 'basic'
  const theme = params.get('theme') === 'dark' ? 'dark' : 'light'
  document.documentElement.dataset.segmentTheme = theme
  document.documentElement.dir = params.get('dir') === 'rtl' ? 'rtl' : 'ltr'
  const disabledValue = params.get('state') === 'disabled' ? mode === 'vertical' ? 'layers' : mode === 'icons' ? 'rows' : 'year' : undefined
  createRoot(mount).render(<SegmentedRadioFixture variant={mode} disabledValue={disabledValue} />)
}
