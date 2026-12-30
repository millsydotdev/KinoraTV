import { PrismAccordion } from './PrismDisclosure'
import './lab-accordion-tiles.css'

export const accordionTileGrid = { columns:13, rows:11, cell:40 } as const

export function accordionTileGridOpacity(column:number,row:number){
  const {columns,rows}=accordionTileGrid
  const distance=Math.hypot((column-(columns-1)/2)/(columns/2),(row-(rows-1)/2)/(rows/2))
  return Math.min(1,Math.max(0,(1-distance)/.45))
}

const questions=[
  {key:'hours',label:'When does the fast begin and end?',panel:'It begins at dawn, with the call to the fajr prayer, and ends at sunset, with the call to maghrib.'},
  {key:'excused',label:'Who may leave the fast?',panel:'The sick and the traveller may leave it and make up the days later. Those who cannot fast at all feed a person in need for each day.'},
  {key:'fitr',label:'What is zakat al-fitr?',panel:'A small charity given for every member of the household before the Eid prayer, so that no one goes without on the day of Eid.'},
  {key:'zakat',label:'How is zakat worked out?',panel:'One fortieth of the savings above the nisab that have been held for a lunar year.'},
]

/** Source-measured 13×11 cell backdrop and centered tile state specimen. */
export function LabAccordionTiles({multiple=false}:{multiple?:boolean}){
  return <div className="kp-lab-accordion-stage" data-sample="accordion-tiles">
    <div className="kp-lab-accordion-grid" aria-hidden="true">
      {Array.from({length:accordionTileGrid.columns*accordionTileGrid.rows},(_,index)=>{
        const column=index%accordionTileGrid.columns,row=Math.floor(index/accordionTileGrid.columns)
        return <span key={index} className="kp-lab-accordion-grid-cell" data-column={column} data-row={row}
          style={{opacity:accordionTileGridOpacity(column,row)}}>
          <span className="kp-lab-accordion-grid-top"/><span className="kp-lab-accordion-grid-left"/>
        </span>
      })}
    </div>
    <PrismAccordion tiles multiple={multiple} defaultValue={['hours']} label="Fasting questions" items={questions}/>
  </div>
}
