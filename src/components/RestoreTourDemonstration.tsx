import { useId, useState } from 'react'

const exampleAreas = ['Appearance preferences', 'Saved library'] as const
type ExampleArea = (typeof exampleAreas)[number]

/** Fictional choices only. This never reads a backup or imports profile data. */
export function RestoreTourDemonstration() {
  const id = useId()
  const [open, setOpen] = useState(false)
  const [selection, setSelection] = useState<ExampleArea[]>([])
  const toggleDemo = () => {
    setSelection([])
    setOpen((value) => !value)
  }

  return (
    <div className="guided-tour-demonstration">
      <button type="button" className="btn btn-secondary" aria-expanded={open} aria-controls={id} onClick={toggleDemo}>
        {open ? 'Close practice review' : 'Practice reviewing a backup'}
      </button>
      <div id={id} hidden={!open}>
        <p className="guided-tour-description">Practice only. This does not open a file or change your data.</p>
        <fieldset>
          <legend>Example areas to keep from a backup</legend>
          {exampleAreas.map((area) => (
            <label key={area}>
              <input type="checkbox" checked={selection.includes(area)} onChange={(event) => {
                const checked = event.currentTarget.checked
                setSelection((selected) => checked ? [...selected, area] : selected.filter((value) => value !== area))
              }} />
              {area}
            </label>
          ))}
        </fieldset>
        <p className="guided-tour-description" role="status">
          {selection.length ? `Practice selection: ${exampleAreas.filter((area) => selection.includes(area)).join(' and ')}.` : 'No practice areas selected.'}
        </p>
      </div>
    </div>
  )
}
